import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId, baseInfoWrite } from '../base-info/base-info-caller';
import { dateOnly } from '../common/date-only';
import { isSameMillisecond } from '../common/updated-at';
import { PrismaService } from '../prisma/prisma.service';
import { promotionStatusOf } from '../products/product-rules';
import { ensureStandardLists } from '../products/standard-lists';
import { kstToday, parseDateOnly } from '../staff-members/kst-date';
import type { SaveStoreApplyDto } from './dto/store-product.dto';
import type {
  ApplyChoiceDto,
  SaveStoreApplyResponseDto,
  ScheduleRowDto,
  StoreApplyResponseDto,
  StoreProductStoreDto,
} from './dto/store-product.response.dto';
import { scheduleError, type Choice } from './schedule-rules';

type Db = Prisma.TransactionClient | PrismaService;

export const STORE_NOT_FOUND = '점포를 찾을 수 없습니다.';
const APPLY_BP_ONLY = '점포 적용은 BP 마스터 · BP 관리자만 바꿀 수 있습니다.';
const CLOSED_READ_ONLY = '폐점 점포는 보기만 할 수 있습니다.';
const CHANGED_MEANWHILE =
  '다른 사람이 먼저 바꿨습니다. 새로 고친 뒤 다시 저장해 주세요.';
/** 점포 적용(상품 리스트 · 가격 리스트 고르기)과 복사는 BP 역할만 — 가맹 역할(FM · FA)은 품절 · 판매 채널 · 분류 사용만 */
const BP_ROLES = ['PM', 'PA', 'BM', 'BA'];
const CLOSED = 'CLOSED';

const STORE_SELECT = {
  storeId: true,
  storeCode: true,
  name: true,
  storeTypeCode: true,
  storeStatusCode: true,
} satisfies Prisma.StoreSelect;
const NAME = { select: { name: true } } as const;
const ROW_SELECT = {
  productListScheduleId: true,
  listRole: true,
  productListId: true,
  startDate: true,
  endDate: true,
  generalPriceListId: true,
  promotionPriceListId: true,
  productList: { select: { name: true, isStandard: true } },
  generalPriceList: NAME,
  promotionPriceList: NAME,
} satisfies Prisma.ProductListScheduleSelect;
type Row = Prisma.ProductListScheduleGetPayload<{ select: typeof ROW_SELECT }>;

/**
 * 관리자 웹 기초정보관리 「점포 상품 관리」(`/store-products`). 점포마다 어떤 상품 리스트 · 가격 리스트를 언제 쓰는지(점포 적용,
 * PL-38 ~ 43)와 그 점포의 상품 설정. 데모 master/store-products.
 */
@Injectable()
export class StoreProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AdminScopeService,
  ) {}

  async apply(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
  ): Promise<StoreApplyResponseDto> {
    const { bpCodeId, roleTypeCode, store } = await this.storeOf(
      callerId,
      bp,
      storeId,
    );
    const [standardId, rows, setting] = await Promise.all([
      this.standardListId(bpCodeId),
      this.prisma.productListSchedule.findMany({
        where: { storeId },
        orderBy: [{ startDate: 'asc' }, { productListScheduleId: 'asc' }],
        select: ROW_SELECT,
      }),
      this.prisma.storeMasterDataSetting.findUnique({
        where: { storeId },
        select: { updatedAt: true },
      }),
    ]);
    const choices = await choicesOf(this.prisma, bpCodeId, storeId, standardId);
    const base = rows.find((r) => r.listRole === 'DEFAULT');
    const isClosed = store.storeStatusCode === CLOSED;
    return {
      store,
      canEditApply: BP_ROLES.includes(roleTypeCode) && !isClosed,
      isClosed,
      updatedAt: setting?.updatedAt.toISOString() ?? null,
      // 옛 데이터라 기본 줄이 없으면 표준 상품 리스트로 보인다 — 읽기에서는 쓰지 않는다
      base: base ? rowOf(base) : standardRowOf(choices[0]),
      periods: rows.filter((r) => r.listRole === 'PERIOD').map(rowOf),
      choices,
    };
  }

  /** 점포 적용 저장 — 그 점포의 노출 줄을 통째로 바꾼다. */
  async saveApply(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    dto: SaveStoreApplyDto,
  ): Promise<SaveStoreApplyResponseDto> {
    const { bpCodeId, roleTypeCode, store } = await this.storeOf(
      callerId,
      bp,
      storeId,
    );
    if (!BP_ROLES.includes(roleTypeCode))
      throw new ForbiddenException(APPLY_BP_ONLY);
    if (store.storeStatusCode === CLOSED)
      throw new ConflictException(CLOSED_READ_ONLY);
    const today = dateOnly(kstToday());
    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      const standardId = await ensureStandardLists(tx, bpCodeId);
      const choices = await choicesOf(tx, bpCodeId, storeId, standardId);
      const error = scheduleError(
        dto.base,
        dto.periods,
        choices.map(ruleChoiceOf),
        today,
      );
      if (error) throw new BadRequestException(error);
      const setting = await tx.storeMasterDataSetting.findUnique({
        where: { storeId },
        select: { updatedAt: true },
      });
      if (!sameVersion(setting?.updatedAt ?? null, dto.updatedAt))
        throw new ConflictException(CHANGED_MEANWHILE);
      const by = { createdBy: callerId, updatedBy: callerId };
      const priceOf = (row: SaveStoreApplyDto['base']) => ({
        storeId,
        productListId: row.productListId,
        generalPriceListId: row.generalPriceListId ?? null,
        promotionPriceListId: row.promotionPriceListId ?? null,
        ...by,
      });
      await tx.productListSchedule.deleteMany({ where: { storeId } });
      await tx.productListSchedule.createMany({
        data: [
          { ...priceOf(dto.base), listRole: 'DEFAULT' },
          ...dto.periods.map((row) => ({
            ...priceOf(row),
            listRole: 'PERIOD' as const,
            startDate: parseDateOnly(row.startDate!),
            endDate: parseDateOnly(row.endDate!),
          })),
        ],
      });
      const { updatedAt } = await tx.storeMasterDataSetting.upsert({
        where: { storeId },
        create: { storeId, updatedBy: callerId },
        update: { updatedBy: callerId },
        select: { updatedAt: true },
      });
      return { updatedAt: updatedAt.toISOString() };
    });
  }

  /** 탭 BP 의 관리 범위 안 점포(본사 아님)와 호출자의 권한 유형 — 아니면 404. */
  private async storeOf(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
  ): Promise<{
    bpCodeId: number;
    roleTypeCode: string;
    store: StoreProductStoreDto;
  }> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const managed = await this.scope.getManageableStores(callerId, bp);
    const store =
      managed?.stores.some((s) => s.storeId === storeId) &&
      (await this.prisma.store.findFirst({
        where: { storeId, bpCodeId, isDeleted: false, isHq: false },
        select: STORE_SELECT,
      }));
    if (!store) throw new NotFoundException(STORE_NOT_FOUND);
    return { bpCodeId, roleTypeCode: managed!.roleTypeCode, store };
  }

  /** 표준 상품 리스트 ID — 옛 코드가 만든 BP 에는 없을 수 있어 그때만 쓰기로 만든다(ensureStandardLists). */
  private async standardListId(bpCodeId: number): Promise<number> {
    const found = await this.prisma.productList.findFirst({
      where: { bpCodeId, isStandard: true },
      select: { productListId: true },
    });
    return (
      found?.productListId ??
      baseInfoWrite(this.prisma, 'products', bpCodeId, (tx) =>
        ensureStandardLists(tx, bpCodeId),
      )
    );
  }
}

/** 이 점포에서 고를 수 있는 상품 리스트 — 표준 맨 위, 다음은 매핑된 활성 · 미삭제 리스트 이름순. */
async function choicesOf(
  db: Db,
  bpCodeId: number,
  storeId: number,
  standardId: number,
): Promise<ApplyChoiceDto[]> {
  const today = kstToday();
  const lists = await db.productList.findMany({
    where: {
      bpCodeId,
      OR: [
        { productListId: standardId },
        {
          isActive: true,
          isDeleted: false,
          storeProductLists: { some: { storeId } },
        },
      ],
    },
    orderBy: [
      { isStandard: 'desc' },
      { name: 'asc' },
      { productListId: 'asc' },
    ],
    select: {
      productListId: true,
      name: true,
      isStandard: true,
      priceLists: {
        where: {
          isDeleted: false,
          OR: [
            { priceListType: 'GENERAL' },
            { priceListType: 'PROMOTION', endDate: { gte: today } },
          ],
        },
        orderBy: [{ name: 'asc' }, { priceListId: 'asc' }],
        select: {
          priceListId: true,
          name: true,
          priceListType: true,
          startDate: true,
          endDate: true,
        },
      },
    },
  });
  const todayText = dateOnly(today);
  return lists.map(({ priceLists, ...list }) => ({
    ...list,
    // 표준 상품 리스트에는 일반 가격 리스트가 없다(PL-33)
    generalPriceLists: list.isStandard
      ? []
      : priceLists
          .filter((p) => p.priceListType === 'GENERAL')
          .map(({ priceListId, name }) => ({ priceListId, name })),
    promotionPriceLists: priceLists
      .filter((p) => p.priceListType === 'PROMOTION')
      .map((p) => ({
        priceListId: p.priceListId,
        name: p.name,
        startDate: dateOnly(p.startDate!),
        endDate: dateOnly(p.endDate!),
        status: promotionStatusOf(p, todayText)!,
      })),
  }));
}

function ruleChoiceOf(choice: ApplyChoiceDto): Choice {
  return {
    productListId: choice.productListId,
    isStandard: choice.isStandard,
    general: choice.generalPriceLists.map((p) => p.priceListId),
    promotions: choice.promotionPriceLists.map((p) => ({
      id: p.priceListId,
      startDate: p.startDate,
      endDate: p.endDate,
    })),
  };
}

function rowOf(row: Row): ScheduleRowDto {
  return {
    productListScheduleId: row.productListScheduleId,
    listRole: row.listRole,
    productListId: row.productListId,
    productListName: row.productList.name,
    isStandard: row.productList.isStandard,
    startDate: dateOnly(row.startDate),
    endDate: dateOnly(row.endDate),
    generalPriceListId: row.generalPriceListId,
    generalPriceListName: row.generalPriceList?.name ?? null,
    promotionPriceListId: row.promotionPriceListId,
    promotionPriceListName: row.promotionPriceList?.name ?? null,
  };
}

function standardRowOf(standard: ApplyChoiceDto): ScheduleRowDto {
  return {
    productListScheduleId: null,
    listRole: 'DEFAULT',
    productListId: standard.productListId,
    productListName: standard.name,
    isStandard: true,
    startDate: null,
    endDate: null,
    generalPriceListId: null,
    generalPriceListName: null,
    promotionPriceListId: null,
    promotionPriceListName: null,
  };
}

/** 점포 적용 버전 — 행이 없으면 null 이고, 화면도 null 을 보내야 같다. */
function sameVersion(current: Date | null, sent: string | null): boolean {
  if (current === null || sent === null) return current === sent;
  return isSameMillisecond(current, sent);
}
