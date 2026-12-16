import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lockBaseInfo } from '../base-info/base-info-caller';
import { nameKey } from '../base-info/name-key';
import { dateOnly } from '../common/date-only';
import type { PrismaService } from '../prisma/prisma.service';
import { kstToday } from '../staff-members/kst-date';
import type {
  ProductCategoryDto,
  ProductTabCountsDto,
} from './dto/product.response.dto';
import { promotionStatusOf } from './product-rules';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

export const CHANGED_MEANWHILE =
  '다른 관리자가 먼저 수정했습니다. 최신 정보를 불러온 뒤 다시 저장해 주세요.';

/** 저장 한 번이 줄마다 여러 문장이다 — 옵션이 많은 세트도 끝나게 기본 5초보다 길게 둔다. */
const PRODUCT_TX = { maxWait: 5_000, timeout: 15_000 };

/**
 * 상품 · 상품 리스트의 쓰기 한 번. products 잠금에 줄을 서고, BP 행을 공유로 잠근다 — BP 탈퇴가 BP · 마스터 계정 · 점포
 * 순서로 잠그므로, 점포나 등록자 외래키부터 잡으면 교착이다. 줄이 길어 시간을 넘기면 장애가 아니라 다시 시도할 일이라 503 이다.
 */
export async function productWrite<T>(
  prisma: PrismaService,
  bpCodeId: number,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  try {
    return await prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'products', bpCodeId);
      await tx.$queryRaw`SELECT 1 FROM "bp_codes" WHERE "bp_code_id" = ${bpCodeId} FOR KEY SHARE`;
      return work(tx);
    }, PRODUCT_TX);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2028'
    )
      throw new ServiceUnavailableException(
        '저장이 몰렸습니다. 잠시 뒤 다시 시도해 주세요.',
        { cause: error },
      );
    throw error;
  }
}

/** 쓰는 분류 — 그 분류와 상위 분류가 모두 사용 중. 쓰는 분류에 하나도 없으면 미배정이다. */
export const USED_CATEGORY = {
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

/** 이름(상품은 코드도)에 글자가 들어 있는 행 — 공백 · 대소문자를 빼고 본다. */
export async function idsMatching(
  db: Db,
  bpCodeId: number,
  keyword: string,
  table: 'products' | 'product_lists',
): Promise<number[]> {
  const key = nameKey(Prisma.sql`${keyword}::text`);
  const inName = Prisma.sql`strpos(${nameKey(Prisma.sql`"name"`)}, ${key}) > 0`;
  const rows = await db.$queryRaw<{ id: number }[]>(
    table === 'products'
      ? Prisma.sql`SELECT "product_id" AS "id" FROM "products" WHERE "bp_code_id" = ${bpCodeId}
          AND (${inName} OR strpos(lower("product_code"), ${key}) > 0)`
      : Prisma.sql`SELECT "product_list_id" AS "id" FROM "product_lists" WHERE "bp_code_id" = ${bpCodeId} AND ${inName}`,
  );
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

/** 상품 리스트에서 상품을 뺄 때 그 리스트의 가격 줄을 지우고, 있던 가격마다 이력을 남긴다(PL-37). */
export async function deletePriceLines(
  tx: Tx,
  productListId: number,
  productId: number,
  by: number,
): Promise<void> {
  const lines = await tx.priceListItem.findMany({
    where: { productId, priceList: { productListId } },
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
  await tx.priceChangeHistory.createMany({
    data: lines.flatMap((l) => {
      const row = { productId, priceListId: l.priceListId, changedBy: by };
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
  });
  // 열어 둔 가격 화면이 뺀 상품의 줄을 되살려 저장하지 않게 가격 리스트의 수정일시도 올린다.
  await tx.priceList.updateMany({
    where: { priceListId: { in: lines.map((l) => l.priceListId) } },
    data: { updatedBy: by },
  });
}
