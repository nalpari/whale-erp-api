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
import { covers, coversWhere, isBaseChain } from '../base-info/store-schedule';
import { dateOnly } from '../common/date-only';
import { isSameMillisecond } from '../common/updated-at';
import { PrismaService } from '../prisma/prisma.service';
import { promotionStatusOf } from '../products/product-rules';
import { ensureStandardLists } from '../products/standard-lists';
import { kstToday, parseDateOnly } from '../staff-members/kst-date';
import { SALES_SERVICES } from '../prices/price-rules';
import type {
  CopyStoreApplyDto,
  SaveStoreApplyDto,
  SaveStoreCategoriesDto,
  SaveStoreProductSettingsDto,
  StoreScheduleHistoriesQueryDto,
} from './dto/store-product.dto';
import { PERIOD_MAX } from './dto/store-product.dto';
import type {
  ApplyChoiceDto,
  CopyStoreApplyResponseDto,
  SaveStoreApplyResponseDto,
  ScheduleRowDto,
  StoreApplyResponseDto,
  StoreCategoriesResponseDto,
  BaseHistoryDto,
  StoreCategoryDto,
  StoreProductRowsResponseDto,
  StoreProductStoreDto,
  StoreProductStoresResponseDto,
  StoreScheduleHistoriesResponseDto,
  StoreScheduleProductsResponseDto,
} from './dto/store-product.response.dto';
import {
  applyFromDate,
  copySchedules,
  fromDate,
  keptTargetRows,
  mergeBases,
  type CopyRow,
} from './copy-rules';
import { priceScheduleOn, scheduleError, type Choice } from './schedule-rules';
import {
  baseSpans,
  dayEnd,
  replaceSchedules,
  SAVED_SCHEDULE_SELECT,
  scheduleOnDate,
  scheduleValueOf,
  storeSchedules,
  type NextSchedule,
} from './schedule-history';
import {
  buildStoreProductRow,
  isHqLiveCategory,
  productRowInclude,
  type RowContext,
} from './store-product-rows';

type Db = Prisma.TransactionClient | PrismaService;

export const STORE_NOT_FOUND = '점포를 찾을 수 없습니다.';
const APPLY_BP_ONLY = '점포 적용은 BP 마스터 · BP 관리자만 바꿀 수 있습니다.';
const CLOSED_READ_ONLY = '폐점 점포는 조회만 할 수 있습니다.';
const PERIOD_ROW_NOT_FOUND =
  '저장된 기간 줄을 찾을 수 없습니다. 화면을 다시 불러와 주세요.';
const PERIOD_TOO_MANY = `기간 상품 리스트는 ${PERIOD_MAX}개까지 저장할 수 있습니다.`;
const CHANGED_MEANWHILE =
  '다른 사람이 먼저 바꿨습니다. 새로 고친 뒤 다시 저장해 주세요.';
/** 점포 적용(상품 리스트 · 가격 리스트 고르기)과 복사는 BP 역할만 — 가맹 역할(FM · FA)은 품절 · 판매 채널 · 분류 사용만 */
const BP_ROLES = ['PM', 'PA', 'BM', 'BA'];
const CLOSED = 'CLOSED';
const NOT_APPLIED = '이 점포에 적용되지 않은 상품 리스트입니다.';
const SCHEDULE_NOT_FOUND = '상품 리스트 일정을 찾을 수 없습니다.';
const LIST_DELETED = '삭제된 상품 리스트는 조회만 할 수 있습니다.';
const PRODUCT_NOT_FOUND = '이 BP 의 상품이 아닙니다.';
const PRODUCT_NOT_IN_LIST = '이 상품 리스트의 상품이 아닙니다.';
const LIST_NOT_USABLE = '이 점포에서 쓸 수 없는 상품 리스트입니다.';
const OPTION_NOT_FOUND = '그 상품의 옵션이 아닙니다.';
const DUPLICATE_ROW = '같은 상품 · 옵션 줄을 두 번 보냈습니다.';
const COPY_TARGET_INVALID = '복사할 수 없는 점포가 있습니다.';
const NOTHING_TO_SAVE = '변경할 내용이 없습니다.';
const CATEGORY_NOT_FOUND = '이 카테고리 리스트의 분류가 아닙니다.';
const CATEGORY_HQ_OFF = '본사에서 미사용으로 설정한 분류입니다.';
const STANDARD_NO_CATEGORY_SWITCH =
  '표준 상품 리스트에는 카테고리 사용 설정이 없습니다.';
const LIST_NOT_MAPPED =
  '이 점포에 매핑되지 않은 상품 리스트라 카테고리 사용을 바꿀 수 없습니다.';
/** 카테고리 관리 화면(src/categories)과 같은 노출 순서 */
const BY_ORDER = [
  { displayOrder: 'asc' },
  { categoryId: 'asc' },
] satisfies Prisma.CategoryOrderByWithRelationInput[];
const PRICE_LIST_SELECT = {
  select: {
    priceListId: true,
    name: true,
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
// 지난 줄 · 이력은 삭제된 리스트도 그대로 보인다 — 화면은 isDeleted 로 「(삭제)」를 붙인다
const NAME = { select: { name: true, isDeleted: true } } as const;
const ROW_SELECT = {
  productListScheduleId: true,
  listRole: true,
  productListId: true,
  startDate: true,
  endDate: true,
  generalPriceListId: true,
  promotionPriceListId: true,
  productList: { select: { name: true, isStandard: true, isDeleted: true } },
  generalPriceList: NAME,
  promotionPriceList: NAME,
} satisfies Prisma.ProductListScheduleSelect;
type Row = Prisma.ProductListScheduleGetPayload<{ select: typeof ROW_SELECT }>;
const HISTORY_INCLUDE = {
  productList: NAME,
  generalPriceList: NAME,
  promotionPriceList: NAME,
} satisfies Prisma.ProductListScheduleInclude;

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
    const [standardId, rows, setting, histories] = await Promise.all([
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
      storeSchedules(this.prisma, storeId, HISTORY_INCLUDE),
    ]);
    const choices = await choicesOf(this.prisma, bpCodeId, storeId, standardId);
    const today = kstToday();
    // 오늘 파는 기본과 익일부터 복사로 예정된 기본 — 끝난 기본 줄은 지난 기본(baseHistories)에 보인다
    const bases = rows.filter((r) => r.listRole === 'DEFAULT');
    const base = bases.find((r) => covers(r, today));
    const isClosed = store.storeStatusCode === CLOSED;
    return {
      store,
      canEditApply: BP_ROLES.includes(roleTypeCode) && !isClosed,
      isClosed,
      updatedAt: setting?.updatedAt.toISOString() ?? null,
      // 옛 데이터라 기본 줄이 없으면 표준 상품 리스트로 보인다 — 읽기에서는 쓰지 않는다
      base: base ? rowOf(base) : standardRowOf(choices[0]),
      plannedBases: bases
        .filter((r) => r.startDate && r.startDate > today)
        .map(rowOf),
      periods: rows.filter((r) => r.listRole === 'PERIOD').map(rowOf),
      baseHistories: baseSpans(
        histories.filter((r) => r.listRole === 'DEFAULT'),
        today,
      ).map(historyOf),
      choices,
    };
  }

  /**
   * 일정 변경 이력(PL-5) — 등록 · 수정 · 삭제마다 한 줄(바뀐 뒤 값, 삭제는 삭제된 줄의 값), 최근순. 조회 권한은 점포 적용과 같다(가맹
   * 역할 · 폐점 점포도 볼 수 있다). productLists 는 productListId 와 관계없이 그 점포 이력 전체의 상품 리스트다.
   */
  async scheduleHistories(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    query: StoreScheduleHistoriesQueryDto,
  ): Promise<StoreScheduleHistoriesResponseDto> {
    await this.storeOf(callerId, bp, storeId);
    const { productListId, page, pageSize } = query;
    const where = { storeId, ...(productListId && { productListId }) };
    const [rows, total, lists] = await this.prisma.$transaction([
      this.prisma.productListScheduleHistory.findMany({
        where,
        orderBy: [
          { createdAt: 'desc' },
          { productListScheduleHistoryId: 'desc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: HISTORY_INCLUDE,
      }),
      this.prisma.productListScheduleHistory.count({ where }),
      this.prisma.productListScheduleHistory.findMany({
        where: { storeId },
        distinct: ['productListId'],
        select: { productListId: true, productList: NAME },
      }),
    ]);
    // created_by 의 외래키는 SQL 에만 있다 — 이름은 따로 읽는다
    const admins = await this.prisma.adminAccount.findMany({
      where: {
        adminAccountId: {
          in: [...new Set(rows.flatMap((r) => r.createdBy ?? []))],
        },
      },
      select: { adminAccountId: true, name: true },
    });
    const nameOf = new Map(admins.map((a) => [a.adminAccountId, a.name]));
    return {
      items: rows.map((row) => ({
        productListScheduleHistoryId: row.productListScheduleHistoryId,
        changedAt: row.createdAt.toISOString(),
        changeType: row.changeType,
        changedByName: nameOf.get(row.createdBy ?? 0) ?? null,
        listRole: row.listRole,
        productListId: row.productListId,
        productListName: row.productList.name,
        isProductListDeleted: row.productList.isDeleted,
        startDate: dateOnly(row.startDate),
        endDate: dateOnly(row.endDate),
        generalPriceListName: row.generalPriceList?.name ?? null,
        isGeneralPriceListDeleted: row.generalPriceList?.isDeleted ?? false,
        promotionPriceListName: row.promotionPriceList?.name ?? null,
        isPromotionPriceListDeleted: row.promotionPriceList?.isDeleted ?? false,
      })),
      total,
      productLists: lists
        .map((l) => ({
          productListId: l.productListId,
          productListName: l.productList.name,
          isProductListDeleted: l.productList.isDeleted,
        }))
        .sort(
          (a, b) =>
            a.productListName.localeCompare(b.productListName) ||
            a.productListId - b.productListId,
        ),
    };
  }

  /**
   * 점포 적용 저장 — 요청은 그 점포의 노출 줄 전체지만 바뀐 줄만 쓴다(replaceSchedules). 기본은 오늘 파는 기본이다 — 끝난 기본 줄은 그대로 두고, 값이 그대로면
   * 예정된 기본도 그대로, 바뀌면 오늘부터 새 기본을 쓰고 예정된 기본은 없앤다(2026-12-24 사용자 결정 A안). 새 기본은 오늘 기본의
   * 시작일을 잇는다.
   */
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
      await assertOpenStores(tx, [storeId]);
      const standardId = await ensureStandardLists(tx, bpCodeId);
      const [choices, saved] = await Promise.all([
        choicesOf(tx, bpCodeId, storeId, standardId),
        tx.productListSchedule.findMany({
          where: { storeId },
          select: SAVED_SCHEDULE_SELECT,
        }),
      ]);
      // 끝난 기간 줄은 보내지 않아도 된다 — 저장된 값으로 채운다. 보낸 끝난 줄은 저장된 줄과 같으면 그 줄로 본다(다르면 아래 검사가 막는다)
      const endedSaved = saved.flatMap((r) =>
        r.listRole === 'PERIOD' && r.endDate! < parseDateOnly(today)!
          ? [
              {
                ...r,
                startDate: dateOnly(r.startDate)!,
                endDate: dateOnly(r.endDate)!,
              },
            ]
          : [],
      );
      const isEndedSaved = (row: (typeof dto.periods)[number]) =>
        endedSaved.some(
          (s) =>
            s.productListId === row.productListId &&
            s.startDate === row.startDate &&
            s.endDate === row.endDate &&
            s.generalPriceListId === (row.generalPriceListId ?? null) &&
            s.promotionPriceListId === (row.promotionPriceListId ?? null),
        );
      const sent = dto.periods.filter((row) => !isEndedSaved(row));
      if (sent.filter((row) => row.endDate! >= today).length > PERIOD_MAX)
        throw new BadRequestException(PERIOD_TOO_MANY);
      const periods = [
        ...sent,
        ...endedSaved.map((s) => ({
          productListId: s.productListId,
          generalPriceListId: s.generalPriceListId,
          promotionPriceListId: s.promotionPriceListId,
          startDate: s.startDate,
          endDate: s.endDate,
          productListScheduleId: s.productListScheduleId,
        })),
      ];
      const error = scheduleError(
        dto.base,
        periods,
        choices.map(ruleChoiceOf),
        today,
        saved.map((row) => ({
          ...row,
          startDate: dateOnly(row.startDate),
          endDate: dateOnly(row.endDate),
        })),
      );
      if (error) throw new BadRequestException(error);
      // 기간 줄 번호는 이 점포의 저장된 기간 줄이고 한 번씩만
      const periodIds = new Set(
        saved
          .filter((r) => r.listRole === 'PERIOD')
          .map((r) => r.productListScheduleId),
      );
      const sentIds = sent.flatMap((row) =>
        row.productListScheduleId == null ? [] : [row.productListScheduleId],
      );
      if (
        sentIds.some((id) => !periodIds.has(id)) ||
        new Set(sentIds).size !== sentIds.length
      )
        throw new BadRequestException(PERIOD_ROW_NOT_FOUND);
      const setting = await tx.storeMasterDataSetting.findUnique({
        where: { storeId },
        select: { updatedAt: true },
      });
      if (!sameVersion(setting?.updatedAt ?? null, dto.updatedAt))
        throw new ConflictException(CHANGED_MEANWHILE);
      const valueOf = (row: SaveStoreApplyDto['base']) => ({
        productListId: row.productListId,
        generalPriceListId: row.generalPriceListId ?? null,
        promotionPriceListId: row.promotionPriceListId ?? null,
      });
      const todayDate = parseDateOnly(today)!;
      const bases = saved.filter((r) => r.listRole === 'DEFAULT');
      const current = bases.find((r) => covers(r, todayDate));
      const base = valueOf(dto.base);
      const keepsBase =
        !!current &&
        current.productListId === base.productListId &&
        current.generalPriceListId === base.generalPriceListId &&
        current.promotionPriceListId === base.promotionPriceListId;
      const next: NextSchedule[] = [
        ...(keepsBase
          ? bases
              .filter((r) => !r.endDate || r.endDate >= todayDate)
              .map(scheduleValueOf)
          : [
              {
                ...base,
                listRole: 'DEFAULT' as const,
                startDate: current?.startDate ?? null,
                endDate: null,
              },
            ]),
        ...bases
          .filter((r) => r.endDate && r.endDate < todayDate)
          .map(scheduleValueOf),
        ...periods.map((row) => ({
          ...valueOf(row),
          pairWith: row.productListScheduleId ?? null,
          listRole: 'PERIOD' as const,
          startDate: parseDateOnly(row.startDate!),
          endDate: parseDateOnly(row.endDate!),
        })),
      ];
      if (!isBaseChain(next))
        throw new Error(`기본 줄이 이어지지 않는다 storeId=${storeId}`);
      // 바뀐 줄만 교체 — 줄마다 이력에 등록 · 수정 · 삭제를 한 줄씩 기록한다(바뀐 뒤 값, 삭제는 삭제된 줄의 값, PL-3)
      await replaceSchedules(
        tx,
        [{ storeId, saved, next }],
        new Date(),
        callerId,
      );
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
   * 가격은 가격 기준일에 걸린 줄의 가격 리스트로 셈하고(priceScheduleOn), 그 날 이 리스트가 걸려 있지 않으면 표준가격이다.
   */
  async products(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    productListId: number,
    requestedDate?: string,
  ): Promise<StoreProductRowsResponseDto> {
    const { bpCodeId, store } = await this.storeOf(callerId, bp, storeId);
    const { list, schedules } = await this.appliedList(
      bpCodeId,
      storeId,
      productListId,
    );
    const today = dateOnly(kstToday());
    // 기준일이 정해진 뒤, 그 날이 끝날 때 적용 중이던 줄(이력 포함)로 가격을 셈한다(PL-3). 기준일을 빼면 오늘의 기본 리스트는 오늘, 아니면 이 리스트의 첫 줄(기간 · 예정된 기본)의 시작일이다
    const { priceDate } = priceScheduleOn(
      schedules.map((s) => ({
        ...s,
        startDate: dateOnly(s.startDate),
        endDate: dateOnly(s.endDate),
      })),
      list,
      today,
      requestedDate,
    );
    const date = parseDateOnly(priceDate)!;
    const on = scheduleOnDate(
      await storeSchedules(
        this.prisma,
        storeId,
        {
          generalPriceList: PRICE_LIST_SELECT,
          promotionPriceList: PRICE_LIST_SELECT,
        },
        dayEnd(date),
      ),
      date,
    );
    // 줄이 없는 옛 데이터는 표준이 기본이다
    const isApplied = on ? on.productListId === productListId : list.isStandard;
    const schedule = isApplied ? on : null;
    // 그 날 쓴 가격 리스트 — 그 뒤 삭제됐어도 그 날의 가격이다(끝난 줄 — 기간 · 익일부터 복사로 끝난 기본 — 과 이력의 지난 값만 삭제된 리스트를 가리킬 수 있다)
    const general = schedule?.generalPriceList ?? null;
    const promotion = schedule?.promotionPriceList ?? null;
    const generalPriceListId = general?.priceListId ?? null;
    const promotionCtx: RowContext['promotion'] =
      // 기준일이 프로모션 기간 안일 때만. 상태(status)는 오늘 기준
      promotion && promotionStatusOf(promotion, priceDate) === 'ONGOING'
        ? {
            priceListId: promotion.priceListId,
            // 프로모션은 DB CHECK(price_lists_price_list_type_fields)로 기간이 늘 있다
            startDate: dateOnly(promotion.startDate!),
            endDate: dateOnly(promotion.endDate!),
            status: promotionStatusOf(promotion, today)!,
          }
        : null;
    const priceListIds = [generalPriceListId, promotionCtx?.priceListId].filter(
      (id): id is number => id != null,
    );

    const products = await this.listProducts(
      bpCodeId,
      storeId,
      list,
      priceDate < today || !isSelling(store, list, schedules, kstToday()),
      priceListIds,
    );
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
      isProductListDeleted: list.isDeleted,
      priceDate,
      priceSchedule: isApplied
        ? {
            listRole: schedule?.listRole ?? 'DEFAULT',
            startDate: dateOnly(schedule?.startDate ?? null),
            endDate: dateOnly(schedule?.endDate ?? null),
            generalPriceListName: general?.name ?? null,
            isGeneralPriceListDeleted: general?.isDeleted ?? false,
            promotionPriceListName: promotion?.name ?? null,
            isPromotionPriceListDeleted: promotion?.isDeleted ?? false,
          }
        : null,
      serviceCodes: SALES_SERVICES,
      items: products.map((product) => buildStoreProductRow(product, ctx)),
    };
  }

  /**
   * 일정 줄 하나에 적용되는 상품과 가격(「상품 보기」 팝업). 하루가 아니라 줄 전체를 보는 화면이라 프로모션은 기간이 일정과 겹치는지
   * 보지 않고 내려 준다 — 화면이 안내한다. 금액은 가격 리스트의 현재 금액이다(끝난 줄도).
   */
  async scheduleProducts(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    productListScheduleId?: number,
  ): Promise<StoreScheduleProductsResponseDto> {
    const { bpCodeId, store } = await this.storeOf(callerId, bp, storeId);
    const schedule = await this.prisma.productListSchedule.findFirst({
      where: productListScheduleId
        ? { storeId, productListScheduleId }
        : { storeId, listRole: 'DEFAULT', ...coversWhere(kstToday()) },
      select: {
        productListScheduleId: true,
        listRole: true,
        productListId: true,
        startDate: true,
        endDate: true,
        generalPriceList: PRICE_LIST_SELECT,
        promotionPriceList: PRICE_LIST_SELECT,
      },
    });
    if (productListScheduleId && !schedule)
      throw new NotFoundException(SCHEDULE_NOT_FOUND);
    // 옛 데이터라 기본 줄이 없으면 표준 상품 리스트 · 표준가격이다(점포 적용의 base 와 같다)
    const productListId =
      schedule?.productListId ?? (await this.standardListId(bpCodeId));
    const list = await this.prisma.productList.findFirst({
      where: { productListId, bpCodeId },
      select: {
        productListId: true,
        name: true,
        isStandard: true,
        isActive: true,
        isDeleted: true,
        storeProductLists: {
          where: { storeId },
          select: { isCategoryUsed: true },
        },
      },
    });
    // 삭제된 리스트도 끝난 줄의 상품 보기는 된다 — 지운 뒤에도 유지된 상품 · 가격 · 분류(2026-12-30)
    if (!list) throw new BadRequestException(NOT_APPLIED);
    const general = schedule?.generalPriceList ?? null;
    const promotion = schedule?.promotionPriceList ?? null;
    const [products, promotionItems] = await Promise.all([
      this.listProducts(
        bpCodeId,
        storeId,
        list,
        !isSelling(store, list, schedule ? [schedule] : [], kstToday()),
        general ? [general.priceListId] : [],
        false,
      ),
      this.prisma.priceListItem.findMany({
        where: {
          priceListId: { in: promotion ? [promotion.priceListId] : [] },
        },
        select: {
          productId: true,
          basePriceAmount: true,
          priceListItemServicePrices: {
            select: { serviceCode: true, priceAmount: true },
          },
        },
      }),
    ]);
    const promotionOf = new Map(promotionItems.map((i) => [i.productId, i]));
    const ctx: RowContext = {
      list,
      mapping: list.storeProductLists[0] ?? null,
      serviceCodes: SALES_SERVICES,
      generalPriceListId: general?.priceListId ?? null,
      promotion: null,
    };
    return {
      productListScheduleId: schedule?.productListScheduleId ?? null,
      listRole: schedule?.listRole ?? 'DEFAULT',
      startDate: dateOnly(schedule?.startDate ?? null),
      endDate: dateOnly(schedule?.endDate ?? null),
      productListId,
      productListName: list.name,
      isStandard: list.isStandard,
      isProductListDeleted: list.isDeleted,
      generalPriceListName: general?.name ?? null,
      isGeneralPriceListDeleted: general?.isDeleted ?? false,
      promotion: promotion && {
        name: promotion.name,
        // 프로모션은 DB CHECK(price_lists_price_list_type_fields)로 기간이 늘 있다
        startDate: dateOnly(promotion.startDate!),
        endDate: dateOnly(promotion.endDate!),
        isDeleted: promotion.isDeleted,
      },
      serviceCodes: SALES_SERVICES,
      items: products.map((product) => {
        const row = buildStoreProductRow(product, ctx);
        const item = promotionOf.get(product.productId);
        return {
          productId: row.productId,
          productCode: row.productCode,
          name: row.name,
          categoryPaths: row.categoryPaths,
          visibility: row.visibility,
          priceAmount: row.priceAmount,
          priceSource: row.priceSource,
          promotionAmount: item?.basePriceAmount ?? null,
          promotionServicePrices: SALES_SERVICES.flatMap(
            (code) =>
              item?.priceListItemServicePrices.filter(
                (s) => s.serviceCode === code,
              ) ?? [],
          ),
        };
      }),
    };
  }

  /** 품절 · 판매 채널 저장 — 상품 리스트 하나의 줄들. 가맹 역할도 된다. 폐점 점포는 409. 보낸 칸만 바꾼다. */
  async saveSettings(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    dto: SaveStoreProductSettingsDto,
  ): Promise<void> {
    const { bpCodeId, store } = await this.storeOf(callerId, bp, storeId);
    if (store.storeStatusCode === CLOSED)
      throw new ConflictException(CLOSED_READ_ONLY);
    const keyOf = (productId: number, productOptionId?: number | null) =>
      `${productId}:${productOptionId ?? ''}`;
    // 같은 줄이 두 번 오면 어느 값을 쓸지 정할 수 없다 — 받지 않는다
    if (
      new Set(dto.items.map((i) => keyOf(i.productId, i.productOptionId)))
        .size !== dto.items.length
    )
      throw new BadRequestException(DUPLICATE_ROW);
    const updatedBy = callerId;
    const { productListId } = dto;
    await baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      await assertOpenStores(tx, [storeId]);
      // 표준이거나 이 점포에 매핑된, 삭제되지 않은 리스트만 — 매핑이 빠진 리스트의 설정은 그대로 유지된다
      const list = await tx.productList.findFirst({
        where: {
          productListId,
          bpCodeId,
          isDeleted: false,
          OR: [
            { isStandard: true },
            { storeProductLists: { some: { storeId } } },
          ],
        },
        select: { isStandard: true },
      });
      if (!list) throw new BadRequestException(LIST_NOT_USABLE);
      const productIds = [...new Set(dto.items.map((i) => i.productId))];
      const optionIds = dto.items.flatMap((i) => i.productOptionId ?? []);
      const products = await tx.product.findMany({
        where: {
          bpCodeId,
          productId: { in: productIds },
          ...(!list.isStandard && {
            productListItems: { some: { productListId } },
          }),
        },
        select: { productId: true },
      });
      if (products.length !== productIds.length)
        throw new BadRequestException(
          list.isStandard ? PRODUCT_NOT_FOUND : PRODUCT_NOT_IN_LIST,
        );
      // 줄 조회에 보이는 옵션만(productRowInclude 와 같은 조건) — 화면에 없는 옵션 설정을 만들지 않는다
      const options = optionIds.length
        ? await tx.productOption.findMany({
            where: {
              productOptionId: { in: optionIds },
              isActive: true,
              optionProduct: { isDeleted: false },
              productOptionSet: { isActive: true, productComponentId: null },
            },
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

      // 줄 수와 상관없이 몇 번의 쿼리로 — 줄마다 묻으면 1,000줄이 잠금을 쥔 채 시간을 넘긴다
      const select = {
        storeProductSettingId: true,
        productId: true,
        productOptionId: true,
      } as const;
      const existing = await tx.storeProductSetting.findMany({
        where: { storeId, productListId, productId: { in: productIds } },
        select,
      });
      const idOf = new Map(
        existing.map((r) => [
          keyOf(r.productId, r.productOptionId),
          r.storeProductSettingId,
        ]),
      );
      const missing = dto.items.filter(
        (i) => !idOf.has(keyOf(i.productId, i.productOptionId)),
      );
      if (missing.length) {
        const created = await tx.storeProductSetting.createManyAndReturn({
          data: missing.map((i) => ({
            storeId,
            productListId,
            productId: i.productId,
            productOptionId: i.productOptionId ?? null,
            isSoldOut: i.isSoldOut ?? false,
            updatedBy,
          })),
          select,
        });
        for (const r of created)
          idOf.set(
            keyOf(r.productId, r.productOptionId),
            r.storeProductSettingId,
          );
      }
      const isNew = new Set(missing);
      const idOfItem = (i: (typeof dto.items)[number]) =>
        idOf.get(keyOf(i.productId, i.productOptionId))!;

      // 품절 — 보낸 줄만, 값별로 한 번씩. 새 줄은 만들 때 정했다
      for (const isSoldOut of [true, false]) {
        const ids = dto.items
          .filter((i) => !isNew.has(i) && i.isSoldOut === isSoldOut)
          .map(idOfItem);
        if (ids.length)
          await tx.storeProductSetting.updateMany({
            where: { storeProductSettingId: { in: ids } },
            data: { isSoldOut, updatedBy },
          });
      }

      // 판매 채널 — 없는 칸은 만들고, 있는 칸은 (채널, 값)별로 한 번씩 고친다
      const services = dto.items.flatMap((i) =>
        (i.services ?? []).map((s) => ({
          storeProductSettingId: idOfItem(i),
          ...s,
        })),
      );
      if (!services.length) return;
      await tx.storeProductServiceSetting.createMany({
        data: services.map((s) => ({ ...s, updatedBy })),
        skipDuplicates: true,
      });
      for (const serviceCode of new Set(services.map((s) => s.serviceCode)))
        for (const isOnSale of [true, false]) {
          const ids = services
            .filter(
              (s) => s.serviceCode === serviceCode && s.isOnSale === isOnSale,
            )
            .map((s) => s.storeProductSettingId);
          if (ids.length)
            await tx.storeProductServiceSetting.updateMany({
              where: { serviceCode, storeProductSettingId: { in: ids } },
              data: { isOnSale, updatedBy },
            });
        }
    });
  }

  /** 카테고리 분류 — 그 상품 리스트의 카테고리 리스트(표준이면 표준 카테고리)의 분류와 이 점포의 사용 여부. */
  async categories(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    productListId: number,
  ): Promise<StoreCategoriesResponseDto> {
    const { bpCodeId, store } = await this.storeOf(callerId, bp, storeId);
    const { list, schedules } = await this.appliedList(
      bpCodeId,
      storeId,
      productListId,
    );
    const node = {
      categoryId: true,
      name: true,
      isActive: true,
      _count: { select: { categoryProducts: true } },
      storeCategorySettings: { where: { storeId }, select: { isUsed: true } },
    } satisfies Prisma.CategorySelect;
    const found = await categoryListOf(
      this.prisma,
      bpCodeId,
      list,
      !isSelling(store, list, schedules, kstToday()),
    );
    const categoryList = await this.prisma.categoryList.findFirst({
      where: { categoryListId: found?.categoryListId ?? 0 },
      select: {
        name: true,
        isActive: true,
        isDeleted: true,
        categories: {
          where: { depth: 1, isDeleted: false },
          orderBy: BY_ORDER,
          select: {
            ...node,
            children: {
              where: { isDeleted: false },
              orderBy: BY_ORDER,
              select: node,
            },
          },
        },
      },
    });
    type Node = Prisma.CategoryGetPayload<{ select: typeof node }>;
    const listActive = { isActive: categoryList?.isActive ?? false };
    const itemOf = (
      c: Node,
      parent: Node | null,
      productCount: number | null,
    ): StoreCategoryDto => ({
      categoryId: c.categoryId,
      parentCategoryId: parent?.categoryId ?? null,
      depth: parent ? 2 : 1,
      name: c.name,
      productCount,
      isHqActive: isHqLiveCategory({
        isActive: c.isActive,
        categoryList: listActive,
        parentCategory: parent,
      }),
      isUsed: c.storeCategorySettings[0]?.isUsed ?? true,
    });
    return {
      productListId,
      isStandard: list.isStandard,
      isProductListDeleted: list.isDeleted,
      categoryListName: categoryList?.name ?? '',
      isCategoryListDeleted: categoryList?.isDeleted ?? false,
      isCategoryUsed: list.isStandard
        ? null
        : (list.storeProductLists[0]?.isCategoryUsed ?? true),
      items: (categoryList?.categories ?? []).flatMap(
        ({ children, ...parent }) => [
          // 2단계가 있는 1단계에는 상품을 배정하지 않는다
          itemOf(
            parent,
            null,
            children.length ? null : parent._count.categoryProducts,
          ),
          ...children.map((c) => itemOf(c, parent, c._count.categoryProducts)),
        ],
      ),
    };
  }

  /** 카테고리 분류 사용 저장 — 가맹 역할도 된다. 폐점 점포는 409. 보낸 분류만 바꾼다. */
  async saveCategories(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    dto: SaveStoreCategoriesDto,
  ): Promise<void> {
    const { bpCodeId, store } = await this.storeOf(callerId, bp, storeId);
    const categories = dto.categories ?? [];
    if (dto.isCategoryUsed === undefined && !categories.length)
      throw new BadRequestException(NOTHING_TO_SAVE);
    if (store.storeStatusCode === CLOSED)
      throw new ConflictException(CLOSED_READ_ONLY);
    const { list } = await this.appliedList(
      bpCodeId,
      storeId,
      dto.productListId,
      true,
    );
    const updatedBy = callerId;
    await baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      await assertOpenStores(tx, [storeId]);
      // 잠금 밖에서 본 리스트가 그 사이 삭제됐을 수 있다 — 삭제해도 매핑이 유지되므로 다시 본다
      const live = await tx.productList.findFirst({
        where: { productListId: dto.productListId, bpCodeId, isDeleted: false },
        select: { productListId: true },
      });
      if (!live) throw new BadRequestException(LIST_DELETED);
      if (categories.length) {
        const found = await tx.category.findMany({
          where: {
            categoryId: { in: categories.map((c) => c.categoryId) },
            categoryList: categoryListWhere(bpCodeId, list),
            isDeleted: false,
          },
          select: {
            categoryId: true,
            isActive: true,
            categoryList: { select: { isActive: true } },
            parentCategory: { select: { isActive: true } },
          },
        });
        const isActiveOf = new Map(
          found.map((c) => [c.categoryId, isHqLiveCategory(c)]),
        );
        if (categories.some((c) => !isActiveOf.has(c.categoryId)))
          throw new BadRequestException(CATEGORY_NOT_FOUND);
        if (categories.some((c) => c.isUsed && !isActiveOf.get(c.categoryId)))
          throw new BadRequestException(CATEGORY_HQ_OFF);
      }
      if (dto.isCategoryUsed !== undefined) {
        if (list.isStandard)
          throw new BadRequestException(STANDARD_NO_CATEGORY_SWITCH);
        if (!list.storeProductLists.length)
          throw new ConflictException(LIST_NOT_MAPPED);
        // 잠금 밖에서 본 매핑이 그 사이 빠졌어도 500 이 아니라 409
        const { count } = await tx.storeProductList.updateMany({
          where: { storeId, productListId: dto.productListId },
          data: { isCategoryUsed: dto.isCategoryUsed },
        });
        if (!count) throw new ConflictException(LIST_NOT_MAPPED);
      }
      if (!categories.length) return;
      // 분류 수와 상관없이 세 번 — 없는 행은 만들고, 있는 행은 값별로 한 번씩 고친다
      await tx.storeCategorySetting.createMany({
        data: categories.map((c) => ({ storeId, ...c, updatedBy })),
        skipDuplicates: true,
      });
      for (const isUsed of [true, false]) {
        const ids = categories
          .filter((c) => c.isUsed === isUsed)
          .map((c) => c.categoryId);
        if (ids.length)
          await tx.storeCategorySetting.updateMany({
            where: { storeId, categoryId: { in: ids } },
            data: { isUsed, updatedBy },
          });
      }
    });
  }

  /** 점포 찾기 — 관리 범위 안 점포, 본사 제외 · 폐점 포함, 직영 먼저 · 이름순. */
  async stores(
    callerId: number,
    bp: TargetBpContext,
  ): Promise<StoreProductStoresResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const managed = await this.scope.getManageableStores(callerId, bp);
    const rows = await this.prisma.store.findMany({
      where: {
        storeId: { in: managed?.stores.map((s) => s.storeId) ?? [] },
        bpCodeId,
        isDeleted: false,
        isHq: false,
      },
      orderBy: [{ name: 'asc' }, { storeId: 'asc' }],
      select: STORE_SELECT,
    });
    // 정렬이 안정적이라 이름순 · storeId 순은 그대로 남는다
    const rank = (s: { storeTypeCode: string }) =>
      s.storeTypeCode === 'DIRECT' ? 0 : 1;
    return { items: [...rows].sort((a, b) => rank(a) - rank(b)) };
  }

  /**
   * 점포 적용을 다른 점포에 복사 — BP 역할만. 대상 수 · 원본 설정 수와 상관없이 몇 번의 쿼리로 묶는다. 점포 적용은 적용 시작일
   * (dto.applyFrom)부터 덮는다 — 대상의 지난 기간은 유지하고 걸친 기간은 전날로 끝내며, 원본은 그날부터의 기간만 옮긴다(fromDate).
   * 대상에 매핑되지 않은 리스트 줄은 빼거나(기간) 표준으로 바꾼다(기본, copySchedules).
   */
  async copy(
    callerId: number,
    bp: TargetBpContext,
    storeId: number,
    dto: CopyStoreApplyDto,
  ): Promise<CopyStoreApplyResponseDto> {
    const { bpCodeId, roleTypeCode, store, managedIds } = await this.storeOf(
      callerId,
      bp,
      storeId,
    );
    if (!BP_ROLES.includes(roleTypeCode))
      throw new ForbiddenException(APPLY_BP_ONLY);
    if (store.storeStatusCode === CLOSED)
      throw new ConflictException(CLOSED_READ_ONLY);
    const targetIds = dto.targetStoreIds;
    const targets = await this.prisma.store.findMany({
      where: {
        storeId: { in: targetIds },
        bpCodeId,
        isDeleted: false,
        isHq: false,
        storeStatusCode: { not: CLOSED },
      },
      select: { storeId: true, name: true },
    });
    if (
      new Set(targetIds).size !== targetIds.length ||
      targets.length !== targetIds.length ||
      targetIds.some((id) => id === storeId || !managedIds.has(id))
    )
      throw new BadRequestException(COPY_TARGET_INVALID);
    const nameOf = new Map(targets.map((t) => [t.storeId, t.name]));
    const updatedBy = callerId;

    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      await assertOpenStores(tx, [storeId, ...targetIds]);
      // 적용 시작일과 오늘은 같은 날로 — 잠금을 기다리는 사이 자정이 지나면 따로 구한 두 날짜가 어긋나 지난 날의 줄이 바뀌었다
      const today = kstToday();
      const from = applyFromDate(dto.applyFrom, today);
      const setting = await tx.storeMasterDataSetting.findUnique({
        where: { storeId },
        select: { updatedAt: true },
      });
      if (!sameVersion(setting?.updatedAt ?? null, dto.updatedAt))
        throw new ConflictException(CHANGED_MEANWHILE);
      const standardId = await ensureStandardLists(tx, bpCodeId);
      const [source, mappings] = await Promise.all([
        tx.productListSchedule.findMany({
          where: { storeId },
          orderBy: [
            { listRole: 'asc' },
            { startDate: 'asc' },
            { productListScheduleId: 'asc' },
          ],
          select: {
            listRole: true,
            productListId: true,
            startDate: true,
            endDate: true,
            generalPriceListId: true,
            promotionPriceListId: true,
            productList: { select: { name: true } },
          },
        }),
        // 원본 · 대상의 매핑 — 고를 수 있는 리스트(점포 적용 조회의 choices)와 같은 조건
        tx.storeProductList.findMany({
          where: {
            storeId: { in: [storeId, ...targetIds] },
            productList: { bpCodeId, isActive: true, isDeleted: false },
          },
          select: { storeId: true, productListId: true, isCategoryUsed: true },
        }),
      ]);
      const mappedOf = (id: number) =>
        new Set(
          mappings.filter((m) => m.storeId === id).map((m) => m.productListId),
        );
      const plans = targetIds.map((targetId) => ({
        targetId,
        ...copySchedules(
          fromDate(
            source.map(({ productList, ...row }) => ({
              ...row,
              productListName: productList.name,
            })),
            from,
          ),
          mappedOf(targetId),
          standardId,
        ),
      }));

      // 점포 적용 — 대상의 from 전 날은 그대로, 걸친 줄은 전날로 끝내고(keptTargetRows), from 부터는 원본 것으로. 익일부터면
      // 오늘은 지금 줄로 팔고 익일부터 새 줄로 판다 — 날짜로 정한다. 바뀐 줄만 교체하고 대상의 이력에 바뀐 뒤 값(삭제는 삭제된 줄의 값)을 기록한다
      // (원본의 이력은 복사하지 않는다, PL-3)
      const targetRows = await tx.productListSchedule.findMany({
        where: { storeId: { in: targetIds } },
        select: { ...SAVED_SCHEDULE_SELECT, storeId: true },
      });
      await replaceSchedules(
        tx,
        plans.map(({ targetId, rows }) => {
          const saved = targetRows.filter((r) => r.storeId === targetId);
          const { kept, baseStart } = keptTargetRows(saved, from, today);
          const firstBase = rows
            .filter((r) => r.listRole === 'DEFAULT')
            .sort(
              (a, b) =>
                (a.startDate?.getTime() ?? -1) - (b.startDate?.getTime() ?? -1),
            )[0];
          const next = mergeBases([
            ...kept,
            ...rows.map((r) =>
              r === firstBase ? { ...r, startDate: baseStart } : r,
            ),
          ]);
          if (!isBaseChain(next))
            throw new Error(`기본 줄이 이어지지 않는다 storeId=${targetId}`);
          return { storeId: targetId, saved, next };
        }),
        new Date(),
        updatedBy,
      );

      if (dto.includeCategory)
        await copyCategories(tx, {
          bpCodeId,
          storeId,
          plans,
          mappings,
          updatedBy,
        });
      if (dto.includeSales)
        await copySales(tx, { storeId, targetIds, standardId, updatedBy });

      // 대상마다 점포 적용 버전을 올린다 — 열어 둔 대상 화면의 저장은 409
      await tx.storeMasterDataSetting.createMany({
        data: targetIds.map((id) => ({ storeId: id, updatedBy })),
        skipDuplicates: true,
      });
      await tx.storeMasterDataSetting.updateMany({
        where: { storeId: { in: targetIds } },
        data: { updatedBy },
      });

      return {
        results: plans.map(({ targetId, skipped }) => ({
          storeId: targetId,
          storeName: nameOf.get(targetId)!,
          result: skipped.length ? ('PARTIAL' as const) : ('ALL' as const),
          skipped,
        })),
      };
    });
  }

  /**
   * 이 점포에 적용된 상품 리스트(그 점포 스케줄 줄의 리스트)와 그 점포의 스케줄 줄 전부. 기본 줄이 없는 옛 데이터는 표준 상품
   * 리스트가 적용된 것으로 본다(점포 적용 조회와 같다). 아니면 400. 삭제된 리스트도 줄에 있으면 조회된다 — writable 이면 400.
   */
  private async appliedList(
    bpCodeId: number,
    storeId: number,
    productListId: number,
    writable = false,
  ) {
    const [schedules, list] = await Promise.all([
      this.prisma.productListSchedule.findMany({
        where: { storeId },
        select: {
          productListScheduleId: true,
          listRole: true,
          productListId: true,
          startDate: true,
          endDate: true,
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
    const isFallback =
      !schedules.some((s) => s.listRole === 'DEFAULT') && !!list?.isStandard;
    const isScheduled = schedules.some(
      (s) => s.productListId === productListId,
    );
    if (!list || (!isScheduled && !isFallback))
      throw new BadRequestException(NOT_APPLIED);
    // 삭제된 리스트는 끝난 줄(기간 · 익일부터 복사로 끝난 기본)에만 있다 — 지난 일자를 보도록 조회는 되고 저장은 막는다(2026-12-30)
    if (writable && list.isDeleted) throw new BadRequestException(LIST_DELETED);
    return { list, schedules };
  }

  /** 상품 리스트의 상품 — 표준이면 BP 의 모든 단위 상품, 상품 코드순. */
  private async listProducts(
    bpCodeId: number,
    storeId: number,
    list: { productListId: number; isStandard: boolean },
    isPast: boolean,
    priceListIds: number[],
    hasOptions = true,
  ) {
    const { productListId, isStandard } = list;
    const categoryList = await categoryListOf(
      this.prisma,
      bpCodeId,
      list,
      isPast,
    );
    return this.prisma.product.findMany({
      where: isStandard
        ? { bpCodeId }
        : { bpCodeId, productListItems: { some: { productListId } } },
      orderBy: [{ productCode: 'asc' }, { productId: 'asc' }],
      include: productRowInclude(
        storeId,
        list,
        categoryList?.categoryListId ?? null,
        priceListIds,
        hasOptions,
      ),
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
    managedIds: Set<number>;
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
    return {
      bpCodeId,
      roleTypeCode: managed!.roleTypeCode,
      store,
      managedIds: new Set(managed!.stores.map((s) => s.storeId)),
    };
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

/**
 * 카테고리 분류 사용 복사 — 대상에 남은(복사한 줄의) 매핑된 리스트의 isCategoryUsed 를 원본 값으로, 그 리스트들의 카테고리와
 * 표준 카테고리의 분류 사용을 원본 값으로 덮는다. 원본에 행이 없는 분류는 대상 행을 지운다(= 사용).
 */
async function copyCategories(
  tx: Prisma.TransactionClient,
  input: {
    bpCodeId: number;
    storeId: number;
    plans: { targetId: number; rows: CopyRow[] }[];
    mappings: {
      storeId: number;
      productListId: number;
      isCategoryUsed: boolean;
    }[];
    updatedBy: number;
  },
): Promise<void> {
  const { bpCodeId, storeId, plans, mappings, updatedBy } = input;
  const sourceUsedOf = new Map(
    mappings
      .filter((m) => m.storeId === storeId)
      .map((m) => [m.productListId, m.isCategoryUsed]),
  );
  // 대상마다 남은 리스트 — 복사한 줄 가운데 대상에 매핑된 것(표준은 매핑이 없다)
  const keptOf = new Map(
    plans.map(({ targetId, rows }) => [
      targetId,
      new Set(
        rows
          .map((r) => r.productListId)
          .filter((id) =>
            mappings.some(
              (m) => m.storeId === targetId && m.productListId === id,
            ),
          ),
      ),
    ]),
  );
  const keptListIds = [
    ...new Set(plans.flatMap(({ targetId }) => [...keptOf.get(targetId)!])),
  ];

  // 리스트 단위 「카테고리 사용」 — 리스트마다 원본 값으로(대상 수와 상관없이 리스트 수만큼)
  for (const productListId of keptListIds) {
    const isCategoryUsed = sourceUsedOf.get(productListId);
    // 원본에 매핑이 없거나 비활성인 리스트 — 대상 값을 그대로 둔다
    if (isCategoryUsed === undefined) continue;
    const storeIds = plans
      .filter(({ targetId }) => keptOf.get(targetId)!.has(productListId))
      .map(({ targetId }) => targetId);
    await tx.storeProductList.updateMany({
      where: { storeId: { in: storeIds }, productListId },
      data: { isCategoryUsed },
    });
  }

  const [categories, sourceSettings] = await Promise.all([
    tx.category.findMany({
      where: {
        categoryList: {
          bpCodeId,
          OR: [{ isStandard: true }, { productListId: { in: keptListIds } }],
        },
        isDeleted: false,
      },
      select: {
        categoryId: true,
        categoryList: { select: { productListId: true } },
      },
    }),
    tx.storeCategorySetting.findMany({
      where: { storeId },
      select: { categoryId: true, isUsed: true },
    }),
  ]);
  const scopeOf = (targetId: number) =>
    categories
      .filter(
        (c) =>
          c.categoryList.productListId === null ||
          keptOf.get(targetId)!.has(c.categoryList.productListId),
      )
      .map((c) => c.categoryId);
  const scopes = plans.map(({ targetId }) => ({
    targetId,
    categoryIds: scopeOf(targetId),
  }));
  const live = scopes.filter((s) => s.categoryIds.length);
  if (!live.length) return;
  // 분류 범위가 같은 대상끼리 묶어 지운다(대개 한 묶음) — 대상마다 OR 로 실으면 바인드 변수가 대상 × 분류로 늘어 한도를 넘는다
  const groups = new Map<
    string,
    { storeIds: number[]; categoryIds: number[] }
  >();
  for (const { targetId, categoryIds } of live) {
    const key = categoryIds.join(',');
    const group = groups.get(key) ?? { storeIds: [], categoryIds };
    group.storeIds.push(targetId);
    groups.set(key, group);
  }
  for (const { storeIds, categoryIds } of groups.values())
    await tx.storeCategorySetting.deleteMany({
      where: { storeId: { in: storeIds }, categoryId: { in: categoryIds } },
    });
  const usedOf = new Map(sourceSettings.map((s) => [s.categoryId, s.isUsed]));
  const data = live.flatMap(({ targetId, categoryIds }) =>
    categoryIds
      .filter((id) => usedOf.has(id))
      .map((categoryId) => ({
        storeId: targetId,
        categoryId,
        isUsed: usedOf.get(categoryId)!,
        updatedBy,
      })),
  );
  if (data.length) await tx.storeCategorySetting.createMany({ data });
}

/**
 * 쓰기 트랜잭션 안에서 점포 행을 잠그고(FOR SHARE) 삭제 · 폐점을 다시 본다 — 밖에서 본 뒤 저장 전에 다른 관리자가 삭제 · 폐점하면
 * 그 점포의 설정이 바뀌었다(PR #404 리뷰). 폐점(FOR NO KEY UPDATE) · 삭제(FOR UPDATE) 모두 점포 행 잠금이 FOR SHARE 와 충돌하므로 늦은 쪽이 기다린다.
 */
async function assertOpenStores(
  tx: Prisma.TransactionClient,
  storeIds: number[],
): Promise<void> {
  const rows = await tx.$queryRaw<
    { storeStatusCode: string; isDeleted: boolean }[]
  >`
    SELECT "store_status_code" AS "storeStatusCode", "is_deleted" AS "isDeleted" FROM "stores"
    WHERE "store_id" = ANY(${storeIds}::int[]) FOR SHARE`;
  if (rows.some((r) => r.isDeleted))
    throw new NotFoundException(STORE_NOT_FOUND);
  if (rows.some((r) => r.storeStatusCode === CLOSED))
    throw new ConflictException(CLOSED_READ_ONLY);
}

/**
 * 판매 상태 · 품절 복사 — 상품 리스트별로. 대상마다 표준 상품 리스트와 그 대상에 매핑된 리스트의 설정만 원본 것으로 바꾼다:
 * 그 리스트들의 대상 설정을 지우고(= 판매 · 품절 아님) 원본의 같은 리스트 설정 · 채널을 다시 만든다. 대상에 매핑되지 않은
 * 리스트의 설정은 복사하지 않고, 대상에 남아 있는 그런 리스트의 설정(매핑을 뺀 리스트)도 건드리지 않는다(2026-12-24 사용자 결정).
 * 매핑된 리스트는 사용 중(활성 · 미삭제)인 것만이다 — 점포 적용 · 카테고리 복사와 같은 조건.
 */
async function copySales(
  tx: Prisma.TransactionClient,
  input: {
    storeId: number;
    targetIds: number[];
    standardId: number;
    updatedBy: number;
  },
): Promise<void> {
  const { storeId, targetIds, standardId, updatedBy } = input;
  const [source, mappings] = await Promise.all([
    tx.storeProductSetting.findMany({
      where: { storeId },
      select: {
        productListId: true,
        productId: true,
        productOptionId: true,
        isSoldOut: true,
        storeProductServiceSettings: {
          select: { serviceCode: true, isOnSale: true },
        },
      },
    }),
    tx.storeProductList.findMany({
      // 점포 적용 · 카테고리 복사와 같은 조건 — 미사용 리스트는 건너뛴 줄로 알리므로 그 설정도 덮지 않는다
      where: {
        storeId: { in: targetIds },
        productList: { isActive: true, isDeleted: false },
      },
      select: { storeId: true, productListId: true },
    }),
  ]);
  const listsOf = new Map(
    targetIds.map((id) => [id, new Set<number>([standardId])]),
  );
  for (const m of mappings) listsOf.get(m.storeId)!.add(m.productListId);
  await tx.storeProductServiceSetting.deleteMany({
    where: {
      storeProductSetting: {
        OR: targetIds.map((id) => ({
          storeId: id,
          productListId: { in: [...listsOf.get(id)!] },
        })),
      },
    },
  });
  await tx.storeProductSetting.deleteMany({
    where: {
      OR: targetIds.map((id) => ({
        storeId: id,
        productListId: { in: [...listsOf.get(id)!] },
      })),
    },
  });
  const data = targetIds.flatMap((targetId) =>
    source
      .filter((s) => listsOf.get(targetId)!.has(s.productListId))
      .map((s) => ({
        storeId: targetId,
        productListId: s.productListId,
        productId: s.productId,
        productOptionId: s.productOptionId,
        isSoldOut: s.isSoldOut,
        updatedBy,
      })),
  );
  if (!data.length) return;
  const created = await tx.storeProductSetting.createManyAndReturn({
    data,
    select: {
      storeProductSettingId: true,
      productListId: true,
      productId: true,
      productOptionId: true,
    },
  });
  const keyOf = (r: {
    productListId: number;
    productId: number;
    productOptionId: number | null;
  }) => `${r.productListId}:${r.productId}:${r.productOptionId ?? ''}`;
  const servicesOf = new Map(
    source.map((s) => [keyOf(s), s.storeProductServiceSettings]),
  );
  const services = created.flatMap((row) =>
    (servicesOf.get(keyOf(row)) ?? []).map((s) => ({
      storeProductSettingId: row.storeProductSettingId,
      ...s,
      updatedBy,
    })),
  );
  if (services.length)
    await tx.storeProductServiceSetting.createMany({ data: services });
}

/** 그 상품 리스트의 카테고리 리스트 — 표준 상품 리스트는 BP 의 표준 카테고리 */
function categoryListWhere(
  bpCodeId: number,
  list: { productListId: number; isStandard: boolean },
): Prisma.CategoryListWhereInput {
  return list.isStandard
    ? { bpCodeId, isStandard: true }
    : { bpCodeId, productListId: list.productListId };
}

/**
 * 이 점포가 그 상품 리스트를 지금 팔거나 앞으로 파는가 — 끝나지 않은 줄이 있는가. 폐점 점포는 종료일 없는 줄이 그대로라 줄만
 * 보면 안 되고, 삭제된 리스트는 팔지 않는다. today 는 한국 날짜(kstToday)다.
 */
function isSelling(
  store: { storeStatusCode: string },
  list: { productListId: number; isDeleted: boolean },
  schedules: { productListId: number; endDate: Date | null }[],
  today: Date,
): boolean {
  return (
    store.storeStatusCode !== CLOSED &&
    !list.isDeleted &&
    schedules.some(
      (s) =>
        s.productListId === list.productListId &&
        (!s.endDate || s.endDate >= today),
    )
  );
}

/**
 * 상품 리스트의 카테고리 리스트 — 표준이면 표준 카테고리, 아니면 연결된 살아 있는 리스트. 없으면 지난 일정을 볼 때(isPast)만 연결돼
 * 있다가 지운 리스트 중 마지막 것 — 상품 리스트를 지웠는지는 보지 않는다(2026-12-31 사용자 결정). 지금 파는 리스트의 오늘에는 쓰지
 * 않는다: 픽업 메뉴가 연결된 리스트만 읽어서, 쓰면 관리자 화면과 판매가 달라진다.
 */
async function categoryListOf(
  db: Db,
  bpCodeId: number,
  list: { productListId: number; isStandard: boolean },
  isPast: boolean,
): Promise<{ categoryListId: number } | null> {
  const select = { categoryListId: true } as const;
  if (list.isStandard)
    return db.categoryList.findFirst({
      where: { bpCodeId, isStandard: true },
      select,
    });
  const live = await db.categoryList.findFirst({
    where: { bpCodeId, productListId: list.productListId },
    select,
  });
  if (live || !isPast) return live;
  return db.categoryList.findFirst({
    where: { bpCodeId, deletedProductListId: list.productListId },
    orderBy: { categoryListId: 'desc' },
    select,
  });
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
    isProductListDeleted: row.productList.isDeleted,
    isStandard: row.productList.isStandard,
    startDate: dateOnly(row.startDate),
    endDate: dateOnly(row.endDate),
    generalPriceListId: row.generalPriceListId,
    generalPriceListName: row.generalPriceList?.name ?? null,
    isGeneralPriceListDeleted: row.generalPriceList?.isDeleted ?? false,
    promotionPriceListId: row.promotionPriceListId,
    promotionPriceListName: row.promotionPriceList?.name ?? null,
    isPromotionPriceListDeleted: row.promotionPriceList?.isDeleted ?? false,
  };
}

function historyOf({
  row,
  startDate,
  endDate,
}: {
  row: Prisma.ProductListScheduleGetPayload<{
    include: typeof HISTORY_INCLUDE;
  }>;
  startDate: Date | null;
  endDate: Date;
}): BaseHistoryDto {
  return {
    productListId: row.productListId,
    productListName: row.productList.name,
    isProductListDeleted: row.productList.isDeleted,
    startDate: dateOnly(startDate),
    endDate: dateOnly(endDate),
    generalPriceListName: row.generalPriceList?.name ?? null,
    isGeneralPriceListDeleted: row.generalPriceList?.isDeleted ?? false,
    promotionPriceListName: row.promotionPriceList?.name ?? null,
    isPromotionPriceListDeleted: row.promotionPriceList?.isDeleted ?? false,
  };
}

function standardRowOf(standard: ApplyChoiceDto): ScheduleRowDto {
  return {
    productListScheduleId: null,
    listRole: 'DEFAULT',
    productListId: standard.productListId,
    productListName: standard.name,
    isProductListDeleted: false,
    isStandard: true,
    startDate: null,
    endDate: null,
    generalPriceListId: null,
    generalPriceListName: null,
    isGeneralPriceListDeleted: false,
    promotionPriceListId: null,
    promotionPriceListName: null,
    isPromotionPriceListDeleted: false,
  };
}

/** 점포 적용 버전 — 행이 없으면 null 이고, 화면도 null 을 보내야 같다. */
function sameVersion(current: Date | null, sent: string | null): boolean {
  if (current === null || sent === null) return current === sent;
  return isSameMillisecond(current, sent);
}
