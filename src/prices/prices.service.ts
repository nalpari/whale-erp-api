import { rewriteSchedules } from '../store-products/schedule-history';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PriceChangeType, Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId, baseInfoWrite } from '../base-info/base-info-caller';
import { adminNames } from '../common/admin-names';
import { dateOnly } from '../common/date-only';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertNotInUse,
  inUseStoresOfPriceList,
} from '../products/list-in-use';
import { PRODUCT_LIST_NOT_FOUND } from '../products/product-lists.service';
import {
  assertFresh,
  idsMatching,
  LIVE_STORE,
  PRICE_LIST_SELECT,
  priceListOf,
} from '../products/product-parts';
import {
  promotionStatusOf,
  type PromotionStatus,
} from '../products/product-rules';
import { changeMeta, type ChangeMeta } from '../products/product-history';
import { kstToday } from '../staff-members/kst-date';
import type {
  CreatePriceListDto,
  ListPriceListsQueryDto,
  SavePriceItemsDto,
  SavePricePeriodDto,
} from './dto/price.dto';
import {
  recordPriceChanges,
  recordPriceListChanges,
  recordPriceListsDeleted,
  recordReferencesCleared,
} from './price-history';
import type {
  CreatePriceListResponseDto,
  GeneralPriceListDto,
  PriceChoicesResponseDto,
  PriceListDetailResponseDto,
  PriceListPageResponseDto,
  PriceTableResponseDto,
  SavePriceListResponseDto,
} from './dto/price.response.dto';
import {
  planPriceChanges,
  SALES_SERVICES,
  type PriceInput,
  type SalesService,
} from './price-rules';

type Tx = Prisma.TransactionClient;

export const PRICE_LIST_NOT_FOUND = '가격 리스트를 찾을 수 없습니다';

const HEAD_SELECT = {
  ...PRICE_LIST_SELECT,
  productList: {
    select: { productListId: true, name: true, isStandard: true },
  },
  updatedAt: true,
  updatedBy: true,
} satisfies Prisma.PriceListSelect;
/** 이 가격 리스트를 고른 점포 — 한 점포가 기본과 여러 기간에 걸 수 있어 onePerStore 로 줄인다 */
const CHOSEN_BY = {
  where: LIVE_STORE,
  select: {
    store: { select: { storeId: true, name: true, storeStatusCode: true } },
  },
} as const;
const PRODUCT_SELECT = {
  productId: true,
  productCode: true,
  name: true,
  isActive: true,
  standardPriceAmount: true,
} satisfies Prisma.ProductSelect;

/** 고치고 있는 가격 리스트 */
const REF_SELECT = {
  priceListId: true,
  name: true,
  priceListType: true,
  productListId: true,
  startDate: true,
  endDate: true,
  referencePriceListId: true,
  updatedAt: true,
} satisfies Prisma.PriceListSelect;
type PriceListRef = Prisma.PriceListGetPayload<{ select: typeof REF_SELECT }>;

/**
 * 관리자 웹 「가격 정보 관리」(`/prices`)의 일반 · 프로모션 가격 리스트. 기초정보 정책서 6장(PL-30 ~ 37)과 데모 master/prices*.
 *
 * 적은 가격은 저장하는 즉시 쓰인다. 프로모션 상태는 저장하지 않고 한국 날짜로 셈한다(PL-35).
 */
@Injectable()
export class PricesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    callerId: number,
    bp: TargetBpContext,
    query: ListPriceListsQueryDto,
  ): Promise<PriceListPageResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const { page, pageSize, keyword, priceListType, productListId } = query;
    const live = { bpCodeId, isDeleted: false };
    const where: Prisma.PriceListWhereInput = {
      ...live,
      priceListType,
      productListId,
      ...(keyword && {
        priceListId: {
          in: await idsMatching(this.prisma, bpCodeId, keyword, 'price_lists'),
        },
      }),
      ...(priceListType === 'PROMOTION' &&
        query.promotionStatuses && {
          OR: query.promotionStatuses.map(periodOf),
        }),
    };
    const countOf = (type: 'GENERAL' | 'PROMOTION') =>
      this.prisma.priceList.count({ where: { ...live, priceListType: type } });
    const [rows, total, general, promotion] = await this.prisma.$transaction([
      this.prisma.priceList.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { priceListId: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          ...HEAD_SELECT,
          productList: {
            select: {
              ...HEAD_SELECT.productList.select,
              _count: { select: { productListItems: true } },
            },
          },
          generalSchedules: CHOSEN_BY,
          promotionSchedules: CHOSEN_BY,
        },
      }),
      this.prisma.priceList.count({ where }),
      countOf('GENERAL'),
      countOf('PROMOTION'),
    ]);
    const names = await adminNames(
      this.prisma,
      rows.map((r) => r.updatedBy),
    );
    const items = rows.map((row) => {
      const { _count, ...productList } = row.productList;
      return {
        ...priceListOf(row),
        productList,
        productCount: _count.productListItems,
        storeCount: onePerStore(row).length,
        updatedAt: row.updatedAt,
        updatedByName: names.get(row.updatedBy) ?? null,
      };
    });
    return { items, total, counts: { general, promotion } };
  }

  async choices(
    callerId: number,
    bp: TargetBpContext,
  ): Promise<PriceChoicesResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const [productLists, priceLists] = await Promise.all([
      this.prisma.productList.findMany({
        where: { bpCodeId, isDeleted: false },
        orderBy: [
          { isStandard: 'desc' },
          { name: 'asc' },
          { productListId: 'asc' },
        ],
        select: {
          ...HEAD_SELECT.productList.select,
          isActive: true,
          _count: { select: { productListItems: true } },
        },
      }),
      this.prisma.priceList.findMany({
        where: { bpCodeId },
        orderBy: [{ createdAt: 'desc' }, { priceListId: 'desc' }],
        select: {
          priceListId: true,
          name: true,
          priceListType: true,
          isDeleted: true,
        },
      }),
    ]);
    return {
      productLists: productLists.map(({ _count, ...row }) => ({
        ...row,
        productCount: _count.productListItems,
      })),
      priceLists,
    };
  }

  /** 등록 화면에서 상품 리스트를 고르면 펼치는 가격 표. */
  async table(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
  ): Promise<PriceTableResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const found = await this.prisma.productList.count({
      where: { productListId, bpCodeId, isDeleted: false },
    });
    if (!found) throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
    const [products, generalPriceLists] = await Promise.all([
      this.prisma.product.findMany({
        where: { productListItems: { some: { productListId } } },
        orderBy: { productId: 'asc' },
        select: PRODUCT_SELECT,
      }),
      this.generalPriceLists(productListId),
    ]);
    return { products, generalPriceLists };
  }

  /** updatedAt 을 가격 줄보다 먼저 읽는다 — 그 사이 바뀌면 다음 저장이 409 가 될 뿐, 낡은 가격에 새 updatedAt 이 붙지 않는다. */
  async detail(
    callerId: number,
    bp: TargetBpContext,
    priceListId: number,
  ): Promise<PriceListDetailResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const head = await this.prisma.priceList.findFirst({
      where: { priceListId, bpCodeId, isDeleted: false },
      select: {
        ...HEAD_SELECT,
        referencePriceListId: true,
        generalSchedules: CHOSEN_BY,
        promotionSchedules: CHOSEN_BY,
      },
    });
    if (!head) throw new NotFoundException(PRICE_LIST_NOT_FOUND);
    const { productListId } = head.productList;
    const [rows, generalPriceLists, inUseStores] = await Promise.all([
      this.prisma.product.findMany({
        where: { productListItems: { some: { productListId } } },
        orderBy: { productId: 'asc' },
        select: {
          ...PRODUCT_SELECT,
          priceListItems: {
            where: { priceListId },
            select: {
              basePriceAmount: true,
              updatedAt: true,
              updatedBy: true,
              priceListItemServicePrices: {
                select: { serviceCode: true, priceAmount: true },
              },
            },
          },
        },
      }),
      head.priceListType === 'PROMOTION'
        ? this.generalPriceLists(productListId)
        : [],
      inUseStoresOfPriceList(this.prisma, priceListId, kstToday()),
    ]);
    const names = await adminNames(this.prisma, [
      head.updatedBy,
      ...rows.flatMap((r) => r.priceListItems.map((i) => i.updatedBy)),
    ]);
    return {
      ...priceListOf(head),
      productList: head.productList,
      referencePriceListId: head.referencePriceListId,
      isEditable: !isEnded(head),
      stores: onePerStore(head).map(({ storeStatusCode, ...store }) => ({
        ...store,
        isClosed: storeStatusCode === 'CLOSED',
      })),
      inUseStores,
      items: rows.map(({ priceListItems: [line], ...product }) => ({
        ...product,
        basePriceAmount: line?.basePriceAmount ?? null,
        servicePrices: (line?.priceListItemServicePrices ?? [])
          .map((s) => ({ ...s, serviceCode: s.serviceCode as SalesService }))
          .sort(
            (a, b) =>
              SALES_SERVICES.indexOf(a.serviceCode) -
              SALES_SERVICES.indexOf(b.serviceCode),
          ),
        updatedAt: line?.updatedAt ?? null,
        updatedByName: names.get(line?.updatedBy ?? null) ?? null,
      })),
      generalPriceLists,
      updatedAt: head.updatedAt,
      updatedByName: names.get(head.updatedBy) ?? null,
    };
  }

  async create(
    callerId: number,
    bp: TargetBpContext,
    dto: CreatePriceListDto,
  ): Promise<CreatePriceListResponseDto> {
    const { name, priceListType, productListId, items } = dto;
    const referencePriceListId = dto.referencePriceListId ?? null;
    if (priceListType === 'GENERAL') {
      assertGeneral(referencePriceListId, items);
      if (dto.startDate || dto.endDate)
        throw new BadRequestException(
          '일반 가격 리스트에는 기간을 둘 수 없습니다.',
        );
    }
    const period: { startDate?: Date; endDate?: Date } =
      priceListType === 'PROMOTION' ? periodFrom(dto) : {};
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      const productList = await tx.productList.findFirst({
        where: { productListId, bpCodeId, isDeleted: false },
        select: { isStandard: true },
      });
      if (!productList) throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
      if (productList.isStandard && priceListType === 'GENERAL')
        throw new BadRequestException(
          '표준 상품 리스트의 일반 가격은 표준가격입니다. 프로모션만 등록할 수 있습니다.',
        );
      await assertReference(tx, productListId, referencePriceListId);
      const created = await tx.priceList.create({
        data: {
          bpCodeId,
          productListId,
          priceListType,
          name,
          ...period,
          referencePriceListId,
          createdBy: callerId,
          updatedBy: callerId,
        },
        select: { priceListId: true, updatedAt: true },
      });
      const meta = changeMeta(callerId);
      await recordPriceListChanges(
        tx,
        null,
        {
          priceListId: created.priceListId,
          name,
          priceListType,
          productListId,
          startDate: period.startDate ?? null,
          endDate: period.endDate ?? null,
          referencePriceListId,
        },
        meta,
      );
      await saveLines(tx, { ...created, productListId }, items, 'CREATE', meta);
      return created;
    });
  }

  /** 가격 저장 — 보낸 상품만 고치고, 바뀐 칸마다 이력을 남긴다(PL-37). */
  saveItems(
    callerId: number,
    bp: TargetBpContext,
    priceListId: number,
    { updatedAt, referencePriceListId, items }: SavePriceItemsDto,
  ): Promise<SavePriceListResponseDto> {
    return this.write(
      callerId,
      bp,
      priceListId,
      updatedAt,
      async (tx, list) => {
        if (list.priceListType === 'GENERAL')
          assertGeneral(referencePriceListId ?? null, items);
        assertNotEnded(list);
        const isReferenceChanged =
          referencePriceListId !== undefined &&
          referencePriceListId !== list.referencePriceListId;
        if (isReferenceChanged)
          await assertReference(tx, list.productListId, referencePriceListId);
        const meta = changeMeta(callerId);
        if (isReferenceChanged)
          await recordPriceListChanges(
            tx,
            list,
            { ...list, referencePriceListId },
            meta,
          );
        const hasChanges = await saveLines(tx, list, items, 'UPDATE', meta);
        return isReferenceChanged || hasChanges
          ? touch(tx, priceListId, callerId, { referencePriceListId })
          : { updatedAt: list.updatedAt };
      },
    );
  }

  savePeriod(
    callerId: number,
    bp: TargetBpContext,
    priceListId: number,
    { updatedAt, ...dto }: SavePricePeriodDto,
  ): Promise<SavePriceListResponseDto> {
    const period = periodFrom(dto);
    return this.write(
      callerId,
      bp,
      priceListId,
      updatedAt,
      async (tx, list) => {
        if (list.priceListType === 'GENERAL')
          throw new BadRequestException(
            '일반 가격 리스트에는 기간을 둘 수 없습니다.',
          );
        assertNotEnded(list);
        const isSame =
          list.startDate?.getTime() === period.startDate.getTime() &&
          list.endDate?.getTime() === period.endDate.getTime();
        if (isSame) return { updatedAt: list.updatedAt };
        await recordPriceListChanges(
          tx,
          list,
          { ...list, ...period },
          changeMeta(callerId),
        );
        return touch(tx, priceListId, callerId, period);
      },
    );
  }

  /**
   * 삭제 — 지움 표시만 하고 가격 줄과 이력은 남긴다(PL-37). 쓰는 점포(기본 줄이나 끝나지 않은 기간 줄로 선택한, 폐점 · 삭제하지
   * 않은 점포)가 있으면 409 `LIST_IN_USE_BY_STORES` 다. 외래키는 지움 표시를 모르므로 남은 선택(폐점 · 삭제 점포, 끝난 기간 줄)과 이
   * 리스트를 기준가격으로 쓰던 프로모션은 여기서 비운다 — 비우지 않으면 지운 가격이 계속 쓰인다.
   */
  async remove(
    callerId: number,
    bp: TargetBpContext,
    priceListId: number,
    updatedAt?: string,
  ): Promise<void> {
    await this.write(callerId, bp, priceListId, updatedAt, async (tx) => {
      const stores = await inUseStoresOfPriceList(tx, priceListId, kstToday());
      assertNotInUse(
        stores,
        `점포 ${stores.length}곳이 쓰는 가격 리스트라 삭제할 수 없습니다. 점포의 가격 리스트 선택을 먼저 바꿔 주세요.`,
      );
      const updatedBy = callerId;
      const meta = changeMeta(callerId);
      await recordReferencesCleared(
        tx,
        { referencePriceListId: priceListId },
        meta,
      );
      await recordPriceListsDeleted(tx, { priceListId }, meta);
      // 끝난 줄(기간 · 익일부터 복사로 끝난 기본)은 지난 기록이라 지운 가격 리스트를 그대로 가리킨다. 나머지(막기 밖의 폐점 · 삭제 점포 줄)만 비운다
      const clear = (id: number | null) => (id === priceListId ? null : id);
      await rewriteSchedules(
        tx,
        {
          OR: [
            { generalPriceListId: priceListId },
            { promotionPriceListId: priceListId },
          ],
        },
        (row) => ({
          ...row,
          generalPriceListId: clear(row.generalPriceListId),
          promotionPriceListId: clear(row.promotionPriceListId),
        }),
        updatedBy,
      );
      await tx.priceList.updateMany({
        where: { referencePriceListId: priceListId },
        data: { referencePriceListId: null, updatedBy },
      });
      await touch(tx, priceListId, callerId, { isDeleted: true });
    });
  }

  /** 쓰기의 앞부분 — BP 의 products 잠금을 잡고, 이 BP 의 리스트인지(404)와 낡은 화면인지(409)를 본다. */
  private async write<T>(
    callerId: number,
    bp: TargetBpContext,
    priceListId: number,
    updatedAt: string | undefined,
    work: (tx: Tx, list: PriceListRef) => Promise<T>,
  ): Promise<T> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      const list = await tx.priceList.findFirst({
        where: { priceListId, bpCodeId, isDeleted: false },
        select: REF_SELECT,
      });
      if (!list) throw new NotFoundException(PRICE_LIST_NOT_FOUND);
      assertFresh(list, updatedAt);
      return work(tx, list);
    });
  }

  private async generalPriceLists(
    productListId: number,
  ): Promise<GeneralPriceListDto[]> {
    const rows = await this.prisma.priceList.findMany({
      where: { productListId, priceListType: 'GENERAL', isDeleted: false },
      orderBy: [{ name: 'asc' }, { priceListId: 'asc' }],
      select: {
        priceListId: true,
        name: true,
        priceListItems: {
          where: { basePriceAmount: { not: null } },
          orderBy: { productId: 'asc' },
          select: { productId: true, basePriceAmount: true },
        },
      },
    });
    return rows.map(({ priceListItems, ...row }) => ({
      ...row,
      prices: priceListItems.map((i) => ({
        productId: i.productId,
        basePriceAmount: i.basePriceAmount!,
      })),
    }));
  }
}

type Schedules = Prisma.ProductListScheduleGetPayload<typeof CHOSEN_BY>[];

function onePerStore(row: {
  generalSchedules: Schedules;
  promotionSchedules: Schedules;
}) {
  const stores = [...row.generalSchedules, ...row.promotionSchedules].map(
    (s) => s.store,
  );
  return [...new Map(stores.map((s) => [s.storeId, s])).values()].sort(
    (a, b) => a.name.localeCompare(b.name, 'ko') || a.storeId - b.storeId,
  );
}

/** 상태 거르기 — promotionStatusOf 와 같은 판정을 조건으로 */
function periodOf(status: PromotionStatus): Prisma.PriceListWhereInput {
  const today = kstToday();
  if (status === 'SCHEDULED') return { startDate: { gt: today } };
  if (status === 'ENDED') return { endDate: { lt: today } };
  return { startDate: { lte: today }, endDate: { gte: today } };
}

function isEnded(list: {
  startDate: Date | null;
  endDate: Date | null;
}): boolean {
  return promotionStatusOf(list, dateOnly(kstToday())) === 'ENDED';
}

function assertNotEnded(list: PriceListRef): void {
  if (isEnded(list))
    throw new ConflictException('기간이 끝난 프로모션은 고칠 수 없습니다.');
}

function periodFrom({
  startDate,
  endDate,
}: {
  startDate?: string | null;
  endDate?: string | null;
}) {
  if (!startDate || !endDate)
    throw new BadRequestException('기간을 입력해 주세요.');
  if (endDate < startDate)
    throw new BadRequestException('종료일은 시작일 이후로 선택해 주세요.');
  return { startDate: new Date(startDate), endDate: new Date(endDate) };
}

/** 일반 가격 리스트의 기준가격은 늘 표준가격이고 부가서비스별 칸이 없다(2026-12-01 사용자 지정). */
function assertGeneral(
  referencePriceListId: number | null,
  items: PriceInput[],
): void {
  if (referencePriceListId !== null)
    throw new BadRequestException(
      '일반 가격 리스트에는 기준가격을 고를 수 없습니다.',
    );
  if (items.some((i) => i.servicePrices?.length))
    throw new BadRequestException(
      '일반 가격 리스트에는 부가서비스별 가격을 넣을 수 없습니다.',
    );
}

async function assertReference(
  tx: Tx,
  productListId: number,
  priceListId: number | null,
): Promise<void> {
  if (priceListId === null) return;
  const found = await tx.priceList.count({
    where: {
      priceListId,
      productListId,
      priceListType: 'GENERAL',
      isDeleted: false,
    },
  });
  if (!found)
    throw new ConflictException(
      '기준가격으로 고른 일반 가격 리스트를 쓸 수 없습니다. 화면을 다시 불러온 뒤 골라 주세요.',
    );
}

/** 바뀐 가격 줄 · 부가서비스 칸을 쓰고 이력을 남긴다. 바뀐 것이 있었는지를 준다. */
async function saveLines(
  tx: Tx,
  {
    priceListId,
    productListId,
  }: { priceListId: number; productListId: number },
  items: PriceInput[],
  changeType: PriceChangeType,
  meta: ChangeMeta,
): Promise<boolean> {
  if (!items.length) return false;
  const { by: callerId, changedAt } = meta;
  const productIds = items.map((i) => i.productId);
  const listed = await tx.productListItem.count({
    where: { productListId, productId: { in: productIds } },
  });
  if (listed !== productIds.length)
    throw new ConflictException(
      '상품 리스트에 담겨 있지 않은 상품이 있습니다. 화면을 다시 불러온 뒤 저장해 주세요.',
    );
  const saved = await tx.priceListItem.findMany({
    where: { priceListId, productId: { in: productIds } },
    select: {
      productId: true,
      basePriceAmount: true,
      priceListItemServicePrices: {
        select: { serviceCode: true, priceAmount: true },
      },
    },
  });
  const { lines, cells } = planPriceChanges(
    new Map(
      saved.map((l) => [
        l.productId,
        {
          basePriceAmount: l.basePriceAmount,
          services: new Map(
            l.priceListItemServicePrices.map((s) => [
              s.serviceCode as SalesService,
              s.priceAmount,
            ]),
          ),
        },
      ]),
    ),
    items,
  );
  if (!lines.length) return false;

  // 한 번의 저장은 줄의 최종수정과 이력에서 같은 시각이다(meta.changedAt)
  // 상품이 많아도 문장 하나로 — 줄마다 upsert 하면 쓰기 시간 제한을 넘길 수 있다
  const rows = await tx.$queryRaw<{ id: number; productId: number }[]>`
    INSERT INTO "price_list_items" ("price_list_id", "product_id", "base_price_amount", "created_by", "updated_by", "created_at", "updated_at")
    SELECT ${priceListId}::int, x."productId", x."basePriceAmount", ${callerId}::int, ${callerId}::int, ${changedAt}, ${changedAt}
      FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb) AS x("productId" int, "basePriceAmount" int)
    ON CONFLICT ("price_list_id", "product_id") DO UPDATE
       SET "base_price_amount" = EXCLUDED."base_price_amount",
           "updated_by" = EXCLUDED."updated_by", "updated_at" = EXCLUDED."updated_at"
    RETURNING "price_list_item_id" AS "id", "product_id" AS "productId"`;
  const lineIds = new Map(rows.map((r) => [r.productId, r.id]));

  const serviceCells = cells.flatMap((c) =>
    c.serviceCode === null
      ? []
      : [
          {
            priceListItemId: lineIds.get(c.productId)!,
            serviceCode: c.serviceCode,
            priceAmount: c.afterAmount,
          },
        ],
  );
  for (const serviceCode of SALES_SERVICES) {
    const ids = serviceCells
      .filter((c) => c.serviceCode === serviceCode)
      .map((c) => c.priceListItemId);
    if (ids.length)
      await tx.priceListItemServicePrice.deleteMany({
        where: { serviceCode, priceListItemId: { in: ids } },
      });
  }
  await tx.priceListItemServicePrice.createMany({
    data: serviceCells.flatMap(({ priceAmount, ...cell }) =>
      priceAmount === null
        ? []
        : [{ ...cell, priceAmount, updatedBy: callerId }],
    ),
  });

  await recordPriceChanges(
    tx,
    changeType,
    cells.map((c) => ({ ...c, priceListId })),
    meta,
  );
  return true;
}

/** 리스트의 수정자 · 수정일시를 올린다 — 가격 줄만 바뀌어도(@updatedAt 은 자식 변경을 모른다). */
function touch(
  tx: Tx,
  priceListId: number,
  updatedBy: number,
  data: Prisma.PriceListUncheckedUpdateInput = {},
): Promise<{ updatedAt: Date }> {
  return tx.priceList.update({
    where: { priceListId },
    data: { ...data, updatedBy },
    select: { updatedAt: true },
  });
}
