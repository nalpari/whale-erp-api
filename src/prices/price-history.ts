import type { PriceChangeType, Prisma } from '@prisma/client';
import { dateOnly } from '../common/date-only';
import { type ChangeMeta, textOf } from '../products/product-history';

type Tx = Prisma.TransactionClient;

/** 가격 리스트 이력에 쓰는 칸 — 등록은 모두, 수정은 기간과 기준 가격 리스트만(이름은 등록 뒤 바꾸는 경로가 없다 — 생겨도 이름만 바꾼 것은 기록하지 않는다, 2026-12-24). */
export interface PriceListSnapshot {
  priceListId: number;
  name: string;
  priceListType: string;
  productListId: number;
  startDate: Date | null;
  endDate: Date | null;
  referencePriceListId: number | null;
}

const CREATE_FIELDS = [
  ['name', 'name'],
  ['priceListType', 'price_list_type'],
  ['productListId', 'product_list_id'],
  ['startDate', 'start_date'],
  ['endDate', 'end_date'],
  ['referencePriceListId', 'reference_price_list_id'],
] as const;
const UPDATE_FIELDS = CREATE_FIELDS.slice(3);

const valueOf = (v: string | number | Date | null) =>
  v instanceof Date ? dateOnly(v) : textOf(v);

export function priceListChangeRows(
  before: PriceListSnapshot | null,
  after: PriceListSnapshot,
): Omit<
  Prisma.PriceListHistoryCreateManyInput,
  'changeBatchId' | 'changedAt' | 'changedBy'
>[] {
  const list = before ? UPDATE_FIELDS : CREATE_FIELDS;
  return list.flatMap(([key, fieldName]) => {
    const afterValue = valueOf(after[key]);
    const beforeValue = before ? valueOf(before[key]) : null;
    if (beforeValue === afterValue) return [];
    return [
      {
        changeType: before ? ('UPDATE' as const) : ('CREATE' as const),
        priceListId: after.priceListId,
        priceListName: after.name,
        fieldName,
        beforeValue,
        afterValue,
      },
    ];
  });
}

const stamp = (meta: ChangeMeta) => ({
  changeBatchId: meta.batchId,
  changedAt: meta.changedAt,
  changedBy: meta.by,
});

export async function recordPriceListChanges(
  tx: Tx,
  before: PriceListSnapshot | null,
  after: PriceListSnapshot,
  meta: ChangeMeta,
): Promise<void> {
  const rows = priceListChangeRows(before, after);
  if (rows.length)
    await tx.priceListHistory.createMany({
      data: rows.map((r) => ({ ...r, ...stamp(meta) })),
    });
}

/** 지움 표시한 가격 리스트마다 삭제 사건 한 줄. */
export async function recordPriceListsDeleted(
  tx: Tx,
  where: Prisma.PriceListWhereInput,
  meta: ChangeMeta,
): Promise<void> {
  const lists = await tx.priceList.findMany({
    where,
    select: { priceListId: true, name: true },
  });
  if (lists.length)
    await tx.priceListHistory.createMany({
      data: lists.map((l) => ({
        changeType: 'DELETE' as const,
        priceListId: l.priceListId,
        priceListName: l.name,
        ...stamp(meta),
      })),
    });
}

/** 기준 가격 리스트를 비우기 전에 — 비워지는 프로모션마다 기준 가격 리스트 수정 줄. */
export async function recordReferencesCleared(
  tx: Tx,
  where: Prisma.PriceListWhereInput,
  meta: ChangeMeta,
): Promise<void> {
  const lists = await tx.priceList.findMany({
    // 이미 지운 리스트는 이력을 잇지 않는다 — 지울 때 삭제 사건 줄로 끝났다.
    // AND 로 묶는다 — 펼치면 호출부의 referencePriceListId 조건이 덮어써진다
    where: {
      AND: [where, { isDeleted: false, referencePriceListId: { not: null } }],
    },
    select: { priceListId: true, name: true, referencePriceListId: true },
  });
  if (lists.length)
    await tx.priceListHistory.createMany({
      data: lists.map((l) => ({
        changeType: 'UPDATE' as const,
        priceListId: l.priceListId,
        priceListName: l.name,
        fieldName: 'reference_price_list_id',
        beforeValue: textOf(l.referencePriceListId),
        afterValue: null,
        ...stamp(meta),
      })),
    });
}

export interface PriceChangeInput {
  productId: number;
  priceListId: number | null;
  serviceCode?: string | null;
  beforeAmount: number | null;
  afterAmount: number | null;
}

/** 가격 변경 이력 — 상품명 · 가격 리스트명은 그 시각 값을 읽어 붙인다. productNames 를 주면 그 이름을 쓴다(같은 저장에서 바뀐 이름). */
export async function recordPriceChanges(
  tx: Tx,
  changeType: PriceChangeType,
  changes: PriceChangeInput[],
  meta: ChangeMeta,
  productNames?: Map<number, string>,
): Promise<void> {
  if (!changes.length) return;
  const productIds = [...new Set(changes.map((c) => c.productId))].filter(
    (id) => !productNames?.has(id),
  );
  const listIds = [
    ...new Set(
      changes.flatMap((c) => (c.priceListId === null ? [] : [c.priceListId])),
    ),
  ];
  const names = new Map(productNames);
  if (productIds.length)
    for (const p of await tx.product.findMany({
      where: { productId: { in: productIds } },
      select: { productId: true, name: true },
    }))
      names.set(p.productId, p.name);
  const listNames = new Map(
    listIds.length
      ? (
          await tx.priceList.findMany({
            where: { priceListId: { in: listIds } },
            select: { priceListId: true, name: true },
          })
        ).map((l) => [l.priceListId, l.name])
      : [],
  );
  await tx.priceChangeHistory.createMany({
    data: changes.map((c) => ({
      ...c,
      changeType,
      productName: names.get(c.productId)!,
      priceListName:
        c.priceListId === null ? null : listNames.get(c.priceListId)!,
      ...stamp(meta),
    })),
  });
}
