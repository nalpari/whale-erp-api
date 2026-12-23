import type { Prisma } from '@prisma/client';
import { dayBefore } from './copy-rules';

/** 기본 줄의 값 — 이 셋이 바뀌면 기본이 바뀐 것이다 */
export type BaseValue = {
  productListId: number;
  generalPriceListId: number | null;
  promotionPriceListId: number | null;
};
type HistoryRow = {
  productListScheduleHistoryId: number;
  startDate: Date | null;
  endDate: Date;
};
export type HistoryPlan = {
  /** 이 이력의 종료일을 from 전날로 줄인다 */
  trim: { id: number; endDate: Date } | null;
  /** 아직 쓰지 않은 기본의 이력 — 지운다 */
  deleteIds: number[];
  /** 지금 기본을 from 전날까지 쓴 것으로 저장한다 */
  insert: { startDate: Date | null; endDate: Date } | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const sameBase = (a: BaseValue, b: BaseValue) =>
  a.productListId === b.productListId &&
  a.generalPriceListId === b.generalPriceListId &&
  a.promotionPriceListId === b.promotionPriceListId;

/**
 * 기본이 from 부터 바뀔 때 이력에 할 일. 이력은 종료일 순으로 이어 붙고, 마지막 이력 다음 날부터가 지금 기본이다(PL-3).
 * from 전날을 이력이 이미 품으면(익일부터 복사한 날 · 오늘 이미 바꾼 날) 지금 기본은 아직 쓰지 않은 값이라 저장하지 않고,
 * 그 이력을 from 전날까지로 줄이고 뒤 이력을 지운다. 아니면 지금 기본을 「마지막 이력 다음 날 ~ from 전날」로 저장한다.
 * 이력은 from 전날 이후만 바뀌므로 지난 날의 기본은 바뀌지 않는다.
 */
export function baseHistoryPlan(rows: HistoryRow[], from: Date): HistoryPlan {
  const last = dayBefore(from);
  const sorted = [...rows].sort(
    (a, b) => a.endDate.getTime() - b.endDate.getTime(),
  );
  const at = sorted.findIndex((row) => row.endDate >= last);
  if (at === -1) {
    const prev = sorted.at(-1);
    return {
      trim: null,
      deleteIds: [],
      insert: {
        startDate: prev ? new Date(prev.endDate.getTime() + DAY_MS) : null,
        endDate: last,
      },
    };
  }
  const covering = sorted[at];
  return {
    trim:
      covering.endDate > last
        ? { id: covering.productListScheduleHistoryId, endDate: last }
        : null,
    deleteIds: sorted.slice(at + 1).map((r) => r.productListScheduleHistoryId),
    insert: null,
  };
}

/** 점포마다 기본이 바뀌었으면 바뀌기 전 기본을 이력에 저장한다. 점포 적용 줄을 바꾸기 전에 부른다. */
export async function recordBaseChanges(
  tx: Prisma.TransactionClient,
  changes: { storeId: number; current: BaseValue | null; next: BaseValue }[],
  from: Date,
  createdBy: number,
): Promise<void> {
  const changed = changes.filter(
    (c): c is typeof c & { current: BaseValue } =>
      !!c.current && !sameBase(c.current, c.next),
  );
  if (!changed.length) return;
  const rows = await tx.productListScheduleHistory.findMany({
    where: { storeId: { in: changed.map((c) => c.storeId) } },
    select: {
      productListScheduleHistoryId: true,
      storeId: true,
      startDate: true,
      endDate: true,
    },
  });
  const deleteIds: number[] = [];
  const inserts: Prisma.ProductListScheduleHistoryCreateManyInput[] = [];
  for (const { storeId, current } of changed) {
    const plan = baseHistoryPlan(
      rows.filter((r) => r.storeId === storeId),
      from,
    );
    if (plan.trim)
      await tx.productListScheduleHistory.update({
        where: { productListScheduleHistoryId: plan.trim.id },
        data: { endDate: plan.trim.endDate },
      });
    deleteIds.push(...plan.deleteIds);
    if (plan.insert)
      inserts.push({
        storeId,
        productListId: current.productListId,
        generalPriceListId: current.generalPriceListId,
        promotionPriceListId: current.promotionPriceListId,
        ...plan.insert,
        createdBy,
      });
  }
  if (deleteIds.length)
    await tx.productListScheduleHistory.deleteMany({
      where: { productListScheduleHistoryId: { in: deleteIds } },
    });
  if (inserts.length)
    await tx.productListScheduleHistory.createMany({ data: inserts });
}

/** 그 날을 품은 기본 이력의 조건 — 없으면 지금 기본 줄이 그 날의 기본이다 */
export const historyOnWhere = (storeId: number, date: Date) =>
  ({
    storeId,
    endDate: { gte: date },
    OR: [{ startDate: null }, { startDate: { lte: date } }],
  }) satisfies Prisma.ProductListScheduleHistoryWhereInput;
