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
import { SALES_SERVICES } from '../prices/price-rules';
import type {
  SaveStoreApplyDto,
  SaveStoreProductSettingsDto,
} from './dto/store-product.dto';
import type {
  ApplyChoiceDto,
  SaveStoreApplyResponseDto,
  ScheduleRowDto,
  StoreApplyResponseDto,
  StoreProductRowsResponseDto,
  StoreProductStoreDto,
} from './dto/store-product.response.dto';
import { scheduleError, type Choice } from './schedule-rules';
import {
  buildStoreProductRow,
  productRowInclude,
  type RowContext,
} from './store-product-rows';

type Db = Prisma.TransactionClient | PrismaService;

export const STORE_NOT_FOUND = '점포를 찾을 수 없습니다.';
const APPLY_BP_ONLY = '점포 적용은 BP 마스터 · BP 관리자만 바꿀 수 있습니다.';
const CLOSED_READ_ONLY = '폐점 점포는 보기만 할 수 있습니다.';
const CHANGED_MEANWHILE =
  '다른 사람이 먼저 바꿨습니다. 새로 고친 뒤 다시 저장해 주세요.';
/** 점포 적용(상품 리스트 · 가격 리스트 고르기)과 복사는 BP 역할만 — 가맹 역할(FM · FA)은 품절 · 판매 채널 · 분류 사용만 */
const BP_ROLES = ['PM', 'PA', 'BM', 'BA'];
const CLOSED = 'CLOSED';
const NOT_APPLIED = '이 점포에 적용되지 않은 상품 리스트입니다.';
const PRODUCT_NOT_FOUND = '이 BP 의 상품이 아닙니다.';
const OPTION_NOT_FOUND = '그 상품의 옵션이 아닙니다.';
const PRICE_LIST_SELECT = {
  select: {
    priceListId: true,
    isDeleted: true,
    startDate: true,
    endDate: true,
  },
} as const;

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

  /**
   * 점포 상품 줄 — 그 점포 점포 적용에 있는 상품 리스트의 상품, 가격 · 노출 · 품절 · 판매 채널 · 옵션 줄.
   * 가격은 그 리스트가 걸린 첫 줄(기본 먼저, 없으면 시작일이 가장 이른 기간 줄)의 가격 리스트로 셈한다.
   */
  async products(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    productListId: number,
  ): Promise<StoreProductRowsResponseDto> {
    const { bpCodeId } = await this.storeOf(callerId, bp, storeId);
    const [schedules, list] = await Promise.all([
      this.prisma.productListSchedule.findMany({
        where: { storeId },
        // 기본 줄이 먼저(enum 순서), 기간 줄은 시작일순
        orderBy: [
          { listRole: 'asc' },
          { startDate: 'asc' },
          { productListScheduleId: 'asc' },
        ],
        select: {
          listRole: true,
          productListId: true,
          generalPriceList: PRICE_LIST_SELECT,
          promotionPriceList: PRICE_LIST_SELECT,
        },
      }),
      this.prisma.productList.findFirst({
        where: { productListId, bpCodeId },
        select: {
          productListId: true,
          isStandard: true,
          isActive: true,
          isDeleted: true,
          storeProductLists: {
            where: { storeId },
            select: { isCategoryUsed: true },
          },
        },
      }),
    ]);
    const schedule = schedules.find((s) => s.productListId === productListId);
    // 기본 줄이 없는 옛 데이터는 표준 상품 리스트가 적용된 것으로 본다 — 점포 적용 조회와 같다
    const isFallback =
      !schedules.some((s) => s.listRole === 'DEFAULT') && !!list?.isStandard;
    if (!list || (!schedule && !isFallback))
      throw new BadRequestException(NOT_APPLIED);

    const general = schedule?.generalPriceList;
    const promotion = schedule?.promotionPriceList;
    const generalPriceListId =
      general && !general.isDeleted ? general.priceListId : null;
    const today = dateOnly(kstToday());
    const promotionCtx: RowContext['promotion'] =
      promotion && !promotion.isDeleted
        ? {
            priceListId: promotion.priceListId,
            startDate: dateOnly(promotion.startDate!),
            endDate: dateOnly(promotion.endDate!),
            status: promotionStatusOf(promotion, today)!,
          }
        : null;
    const priceListIds = [generalPriceListId, promotionCtx?.priceListId].filter(
      (id): id is number => id != null,
    );

    const products = await this.prisma.product.findMany({
      where: list.isStandard
        ? { bpCodeId }
        : { bpCodeId, productListItems: { some: { productListId } } },
      orderBy: [{ productCode: 'asc' }, { productId: 'asc' }],
      include: productRowInclude(bpCodeId, storeId, list, priceListIds),
    });
    const ctx: RowContext = {
      list,
      mapping: list.isStandard ? null : (list.storeProductLists[0] ?? null),
      serviceCodes: SALES_SERVICES,
      generalPriceListId,
      promotion: promotionCtx,
    };
    return {
      productListId,
      isStandard: list.isStandard,
      serviceCodes: SALES_SERVICES,
      items: products.map((product) => buildStoreProductRow(product, ctx)),
    };
  }

  /** 품절 · 판매 채널 저장 — 가맹 역할도 된다. 폐점 점포는 409. 보낸 칸만 바꾼다. */
  async saveSettings(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    dto: SaveStoreProductSettingsDto,
  ): Promise<void> {
    const { bpCodeId, store } = await this.storeOf(callerId, bp, storeId);
    if (store.storeStatusCode === CLOSED)
      throw new ConflictException(CLOSED_READ_ONLY);
    await baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      const productIds = [...new Set(dto.items.map((i) => i.productId))];
      const optionIds = [
        ...new Set(dto.items.flatMap((i) => i.productOptionId ?? [])),
      ];
      const products = await tx.product.findMany({
        where: { bpCodeId, productId: { in: productIds } },
        select: { productId: true },
      });
      if (products.length !== productIds.length)
        throw new BadRequestException(PRODUCT_NOT_FOUND);
      const options = optionIds.length
        ? await tx.productOption.findMany({
            where: { productOptionId: { in: optionIds } },
            select: {
              productOptionId: true,
              productOptionSet: { select: { productId: true } },
            },
          })
        : [];
      const ownerOf = new Map(
        options.map((o) => [o.productOptionId, o.productOptionSet.productId]),
      );
      if (
        dto.items.some(
          (i) =>
            i.productOptionId != null &&
            ownerOf.get(i.productOptionId) !== i.productId,
        )
      )
        throw new BadRequestException(OPTION_NOT_FOUND);

      const updatedBy = callerId;
      const select = { storeProductSettingId: true } as const;
      for (const item of dto.items) {
        const productOptionId = item.productOptionId ?? null;
        // 상품 줄은 productOptionId 가 NULL 이라 고유 키가 없다 — 찾아서 고치거나 만든다(잠금 안이라 겹치지 않는다)
        const found = await tx.storeProductSetting.findFirst({
          where: { storeId, productId: item.productId, productOptionId },
          select,
        });
        const { storeProductSettingId } = found
          ? await tx.storeProductSetting.update({
              where: { storeProductSettingId: found.storeProductSettingId },
              data: {
                ...(item.isSoldOut !== undefined && {
                  isSoldOut: item.isSoldOut,
                }),
                updatedBy,
              },
              select,
            })
          : await tx.storeProductSetting.create({
              data: {
                storeId,
                productId: item.productId,
                productOptionId,
                isSoldOut: item.isSoldOut ?? false,
                updatedBy,
              },
              select,
            });
        for (const { serviceCode, isOnSale } of item.services ?? [])
          await tx.storeProductServiceSetting.upsert({
            where: {
              storeProductSettingId_serviceCode: {
                storeProductSettingId,
                serviceCode,
              },
            },
            create: { storeProductSettingId, serviceCode, isOnSale, updatedBy },
            update: { isOnSale, updatedBy },
          });
      }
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
