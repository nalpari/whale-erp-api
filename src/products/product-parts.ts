import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { nameKey } from '../base-info/name-key';
import { dateOnly } from '../common/date-only';
import { isSameMillisecond } from '../common/updated-at';
import type { PrismaService } from '../prisma/prisma.service';
import { kstToday } from '../staff-members/kst-date';
import type {
  ProductCategoryDto,
  ProductTabCountsDto,
} from './dto/product.response.dto';
import { recordPriceChanges } from '../prices/price-history';
import { changeMeta } from './product-history';
import { promotionStatusOf } from './product-rules';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

export const PRODUCT_NOT_FOUND = '상품을 찾을 수 없습니다';
export const PRODUCT_LIST_NOT_FOUND = '상품 리스트를 찾을 수 없습니다';

/** 고칠 수 있는 상품 리스트 — 이 BP 의, 표준이 아니고 지우지 않은 것 */
export const editableList = (bpCodeId: number) => ({
  bpCodeId,
  isStandard: false,
  isDeleted: false,
});
const CHANGED_MEANWHILE =
  '다른 관리자가 먼저 수정했습니다. 최신 정보를 불러온 뒤 다시 저장해 주세요.';

/** 남길 ID 전부를 받아 저장할 때 — 더할 것과 뺄 것. */
export function diff(before: number[], after: number[]) {
  const had = new Set(before);
  const wanted = new Set(after);
  return {
    added: after.filter((id) => !had.has(id)),
    dropped: before.filter((id) => !wanted.has(id)),
  };
}

/**
 * 쓰기 안에서 상품을 잠그고 읽는다(readProduct). 옵션 상품의 가격 변경은 products 잠금 없이 상품의 updatedAt 을 올리므로,
 * 행을 잠그지 않으면 그 변경을 못 본 채 새 updatedAt 을 돌려줄 수 있다.
 */
export async function findProduct(
  tx: Tx,
  bpCodeId: number,
  productId: number,
  updatedAt?: string,
) {
  await tx.$executeRaw`SELECT 1 FROM "products"
    WHERE "product_id" = ${productId} AND "bp_code_id" = ${bpCodeId} FOR NO KEY UPDATE`;
  return readProduct(tx, bpCodeId, productId, updatedAt);
}

/** 이 BP 의 상품 — 없으면 404, 화면이 보낸 updatedAt 이 낡았으면 409. */
export async function readProduct(
  db: Db,
  bpCodeId: number,
  productId: number,
  updatedAt?: string,
) {
  const row = await db.product.findFirst({
    where: { productId, bpCodeId },
    select: {
      productType: true,
      standardPriceAmount: true,
      firstActivatedAt: true,
      updatedAt: true,
    },
  });
  if (!row) throw new NotFoundException(PRODUCT_NOT_FOUND);
  assertFresh(row, updatedAt);
  return row;
}

/** 화면이 가진 값을 보냈으면 지금 값과 견준다. */
export function assertFresh(
  row: { updatedAt: Date },
  updatedAt: string | undefined,
): void {
  if (updatedAt !== undefined && !isSameMillisecond(row.updatedAt, updatedAt))
    throw new ConflictException(CHANGED_MEANWHILE);
}

/** 쓰는 분류 — 지우지 않았고 그 분류와 상위 분류가 모두 사용 중. 쓰는 분류에 하나도 없으면 미배정이다. */
export const USED_CATEGORY = {
  isDeleted: false,
  isActive: true,
  OR: [{ parentCategoryId: null }, { parentCategory: { isActive: true } }],
} satisfies Prisma.CategoryWhereInput;

export const CATEGORY_SELECT = {
  category: {
    select: {
      categoryId: true,
      categoryListId: true,
      name: true,
      isActive: true,
      displayOrder: true,
      parentCategory: {
        select: { name: true, isActive: true, displayOrder: true },
      },
    },
  },
} as const;
type CategoryRow = Prisma.CategoryProductGetPayload<{
  select: typeof CATEGORY_SELECT;
}>;

/** 쓰는 분류가 앞, 그 안에서는 카테고리 화면의 순서. */
export function categoriesOf(rows: CategoryRow[]): ProductCategoryDto[] {
  return rows
    .map(({ category: c }) => ({
      order: [c.parentCategory?.displayOrder ?? c.displayOrder, c.displayOrder],
      dto: {
        categoryId: c.categoryId,
        parentName: c.parentCategory?.name ?? c.name,
        childName: c.parentCategory ? c.name : null,
        isUsed: c.isActive && c.parentCategory?.isActive !== false,
      },
    }))
    .sort(
      (a, b) =>
        Number(b.dto.isUsed) - Number(a.dto.isUsed) ||
        a.order[0] - b.order[0] ||
        a.order[1] - b.order[1] ||
        a.dto.categoryId - b.dto.categoryId,
    )
    .map((c) => c.dto);
}

export const PRICE_LIST_SELECT = {
  priceListId: true,
  name: true,
  priceListType: true,
  startDate: true,
  endDate: true,
} as const;

export function priceListOf(
  row: Prisma.PriceListGetPayload<{ select: typeof PRICE_LIST_SELECT }>,
) {
  return {
    priceListId: row.priceListId,
    name: row.name,
    priceListType: row.priceListType,
    startDate: dateOnly(row.startDate),
    endDate: dateOnly(row.endDate),
    promotionStatus: promotionStatusOf(row, dateOnly(kstToday())),
  };
}

export const STORE_SELECT = {
  storeId: true,
  storeCode: true,
  name: true,
  storeTypeCode: true,
} as const;
export const LIVE_STORE = {
  store: { isDeleted: false },
} as const;

/** 탭 건수. 표준 상품 리스트는 세지 않는다. */
export async function tabCounts(
  db: Db,
  bpCodeId: number,
): Promise<ProductTabCountsDto> {
  const [products, productLists] = await Promise.all([
    db.product.count({ where: { bpCodeId } }),
    db.productList.count({
      where: { bpCodeId, isStandard: false, isDeleted: false },
    }),
  ]);
  return { products, productLists };
}

const ID_COLUMN = {
  products: 'product_id',
  product_lists: 'product_list_id',
  price_lists: 'price_list_id',
} as const;

/** 이름(상품은 코드도)에 글자가 들어 있는 행 — 공백 · 대소문자를 빼고 본다. */
export async function idsMatching(
  db: Db,
  bpCodeId: number,
  keyword: string,
  table: keyof typeof ID_COLUMN,
): Promise<number[]> {
  const key = nameKey(Prisma.sql`${keyword}::text`);
  const inCode =
    table === 'products'
      ? Prisma.sql`OR strpos(lower("product_code"), ${key}) > 0`
      : Prisma.empty;
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT ${Prisma.raw(`"${ID_COLUMN[table]}"`)} AS "id" FROM ${Prisma.raw(`"${table}"`)}
     WHERE "bp_code_id" = ${bpCodeId}
       AND (strpos(${nameKey(Prisma.sql`"name"`)}, ${key}) > 0 ${inCode})`;
  return rows.map((r) => r.id);
}

/**
 * 고른 점포를 지금 매핑과 견준다. 폐점한 점포의 매핑은 조회만 하는 과거 자료라 보내지 않아도 남기고(PL-3), 새로 고르는 점포는
 * 이 BP 의 살아 있는 점포(본사 · 폐점 제외)여야 한다. 점포 행을 공유 잠금해 저장하는 사이 폐점 · 삭제되지 않게 한다.
 * isEmptied 는 남는 점포가 없거나, 이번에 영업 점포를 빼서 폐점 점포만 남는가 — 폐점으로 이미 그렇게 된 것은 아니다.
 */
export async function resolveStores(
  tx: Tx,
  bpCodeId: number,
  before: {
    storeId: number;
    store: { storeStatusCode: string; isDeleted: boolean };
  }[],
  storeIds: number[],
): Promise<{ added: number[]; dropped: number[]; isEmptied: boolean }> {
  const wanted = new Set(storeIds);
  const had = new Set(before.map((m) => m.storeId));
  const added = storeIds.filter((id) => !had.has(id));
  const dropped = before
    .filter(
      (m) => !wanted.has(m.storeId) && m.store.storeStatusCode !== 'CLOSED',
    )
    .map((m) => m.storeId);
  if (added.length) {
    const rows = await tx.$queryRaw<{ status: string }[]>`
      SELECT "store_status_code" AS "status" FROM "stores"
       WHERE "store_id" IN (${Prisma.join(added)}) AND "bp_code_id" = ${bpCodeId}
         AND NOT "is_hq" AND NOT "is_deleted"
       ORDER BY "store_id" FOR SHARE`;
    if (rows.length !== added.length || rows.some((s) => s.status === 'CLOSED'))
      throw new BadRequestException(
        '고를 수 없는 점포가 있습니다(폐점 · 삭제 등). 화면을 다시 불러온 뒤 저장해 주세요.',
      );
  }
  const live = before.filter((m) => !m.store.isDeleted);
  const open = live.filter((m) => m.store.storeStatusCode !== 'CLOSED');
  const hasOpen =
    added.length > 0 || open.some((m) => !dropped.includes(m.storeId));
  const isEmptied = !hasOpen && (open.length > 0 || live.length === 0);
  return { added, dropped, isEmptied };
}

/**
 * 상품 리스트에서 상품을 뺄 때 그 상품 리스트의 살아 있는 가격 리스트에서 가격 줄을 지우고, 있던 가격마다 이력을 남긴다(PL-37).
 * 지운 가격 리스트의 줄은 건드리지 않는다 — 상품 자체를 지울 때(PL-14)는 그쪽이 productId 로 모두 지운다.
 */
export async function deletePriceLines(
  tx: Tx,
  productListId: number,
  productId: number,
  by: number,
): Promise<void> {
  const lines = await tx.priceListItem.findMany({
    where: { productId, priceList: { productListId, isDeleted: false } },
    select: {
      priceListItemId: true,
      priceListId: true,
      basePriceAmount: true,
      priceListItemServicePrices: {
        select: { serviceCode: true, priceAmount: true },
      },
    },
  });
  if (!lines.length) return;
  const where = {
    priceListItemId: { in: lines.map((l) => l.priceListItemId) },
  };
  await tx.priceListItemServicePrice.deleteMany({ where });
  await tx.priceListItem.deleteMany({ where });
  await recordPriceChanges(
    tx,
    'DELETE',
    lines.flatMap((l) => {
      const row = { productId, priceListId: l.priceListId, afterAmount: null };
      return [
        ...(l.basePriceAmount === null
          ? []
          : [{ ...row, beforeAmount: l.basePriceAmount }]),
        ...l.priceListItemServicePrices.map((s) => ({
          ...row,
          serviceCode: s.serviceCode,
          beforeAmount: s.priceAmount,
        })),
      ];
    }),
    changeMeta(by),
  );
  // 열어 둔 가격 화면이 뺀 상품의 줄을 되살려 저장하지 않게 가격 리스트의 수정일시도 올린다.
  await tx.priceList.updateMany({
    where: { priceListId: { in: lines.map((l) => l.priceListId) } },
    data: { updatedBy: by },
  });
}
