import type { Prisma, ProductListRole } from '@prisma/client';
import { covers, isEnded, notEndedWhere } from '../base-info/store-schedule';
import { addDays, kstDayStart, kstToday } from '../staff-members/kst-date';

/** 점포 적용 한 줄의 값 — 이 여섯이 모두 같으면 같은 줄이다 */
export type ScheduleValue = {
  listRole: ProductListRole;
  productListId: number;
  generalPriceListId: number | null;
  promotionPriceListId: number | null;
  startDate: Date | null;
  endDate: Date | null;
};
/** 지금 저장된 줄 — created_at 은 그 줄을 등록한 실제 시각이다(줄 내용을 제자리에서 바꾸지 않는다). 언제 파는지는 날짜가 정한다 */
export type SavedScheduleRow = ScheduleValue & {
  productListScheduleId: number;
  createdAt: Date;
};
export const SAVED_SCHEDULE_SELECT = {
  productListScheduleId: true,
  listRole: true,
  productListId: true,
  generalPriceListId: true,
  promotionPriceListId: true,
  startDate: true,
  endDate: true,
  createdAt: true,
} satisfies Prisma.ProductListScheduleSelect;

const sameDate = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);
export const sameSchedule = (a: ScheduleValue, b: ScheduleValue) =>
  a.listRole === b.listRole &&
  a.productListId === b.productListId &&
  a.generalPriceListId === b.generalPriceListId &&
  a.promotionPriceListId === b.promotionPriceListId &&
  sameDate(a.startDate, b.startDate) &&
  sameDate(a.endDate, b.endDate);

/** 같은 줄은 그대로, 바뀌거나 없어진 줄은 remove, 새 줄은 add. 진행 중 기간의 종료일만 바꿔도 바뀐 줄이다. */
export function schedulePlan<T extends ScheduleValue>(
  saved: T[],
  next: ScheduleValue[],
): { remove: T[]; add: ScheduleValue[] } {
  const add = [...next];
  const remove = saved.filter((row) => {
    const at = add.findIndex((n) => sameSchedule(row, n));
    if (at === -1) return true;
    add.splice(at, 1);
    return false;
  });
  return { remove, add };
}

/**
 * 점포마다 점포 적용 줄을 next 로 — 바뀐 줄만 교체한다(PL-3). 없어지는 줄은 이력(applied_at = 원래 등록 일시, created_at = at)에
 * 등록한 뒤 지우고, 새 줄은 created_at = at 으로 넣는다. at 은 실제 바뀐 시각이다 — 같은 시각에 넣은 줄은 이력 없이 지운다.
 */
export async function replaceSchedules(
  tx: Prisma.TransactionClient,
  changes: {
    storeId: number;
    saved: SavedScheduleRow[];
    next: ScheduleValue[];
  }[],
  at: Date,
  by: number,
): Promise<void> {
  const plans = changes.map((c) => ({
    ...c,
    ...schedulePlan(c.saved, c.next),
  }));
  const histories = plans.flatMap(({ storeId, remove }) =>
    remove
      .filter((row) => row.createdAt < at)
      .map(({ createdAt, ...row }) => ({
        ...row,
        storeId,
        appliedAt: createdAt,
        createdAt: at,
        createdBy: by,
      })),
  );
  if (histories.length)
    await tx.productListScheduleHistory.createMany({ data: histories });
  const removeIds = plans.flatMap((p) =>
    p.remove.map((r) => r.productListScheduleId),
  );
  if (removeIds.length)
    await tx.productListSchedule.deleteMany({
      where: { productListScheduleId: { in: removeIds } },
    });
  const adds = plans.flatMap(({ storeId, add }) =>
    add.map((row) => ({
      ...row,
      storeId,
      createdAt: at,
      createdBy: by,
      updatedBy: by,
    })),
  );
  if (adds.length) await tx.productListSchedule.createMany({ data: adds });
}

export const scheduleValueOf = (r: ScheduleValue): ScheduleValue => ({
  listRole: r.listRole,
  productListId: r.productListId,
  generalPriceListId: r.generalPriceListId,
  promotionPriceListId: r.promotionPriceListId,
  startDate: r.startDate,
  endDate: r.endDate,
});

/**
 * where 에 걸린 줄이 있는 점포들의 점포 적용 줄을 fix 로 고친다 — null 이면 지우고, 값이면 그 값으로(바뀐 줄만 교체, 이력 등록).
 * 끝난 줄(종료일이 오늘 한국 날짜 전 — 기간 줄과 익일부터 복사로 끝난 기본 줄)은 지난 기록이라 그대로 유지한다 — 삭제된 리스트 ·
 * 가격 리스트를 가리켜도 유지한다. fix 는 날짜를 바꾸지 않아야 한다(기본 줄끼리 이어짐).
 */
export async function rewriteSchedules(
  tx: Prisma.TransactionClient,
  where: Prisma.ProductListScheduleWhereInput,
  fix: (row: SavedScheduleRow) => ScheduleValue | null,
  by: number,
): Promise<void> {
  const today = kstToday();
  const hit = await tx.productListSchedule.findMany({
    where: { AND: [where, notEndedWhere(today)] },
    select: { storeId: true },
    distinct: ['storeId'],
  });
  if (!hit.length) return;
  const storeIds = hit.map((r) => r.storeId);
  const saved = await tx.productListSchedule.findMany({
    where: { storeId: { in: storeIds } },
    select: { ...SAVED_SCHEDULE_SELECT, storeId: true },
  });
  await replaceSchedules(
    tx,
    storeIds.map((storeId) => {
      const rows = saved.filter((r) => r.storeId === storeId);
      return {
        storeId,
        saved: rows,
        next: rows.flatMap((r) => {
          const next = isEnded(r, today) ? r : fix(r);
          return next ? [scheduleValueOf(next)] : [];
        }),
      };
    }),
    new Date(),
    by,
  );
}

/** 줄을 고를 때 쓰는 모양 — 적용 시작(appliedAt)이 늦은 줄이 이긴다 */
export type TimedSchedule = {
  productListScheduleId: number;
  listRole: ProductListRole;
  startDate: Date | null;
  endDate: Date | null;
  appliedAt: Date;
};

/**
 * 날짜 date 의 줄 — date 를 품은 기간 줄, 없으면 date 를 품은 기본 줄. 여럿이면 적용 시작이 늦은 줄, 같으면 늦게 시작한 기간 ·
 * 나중 줄(판매의 pickOnDate 와 같은 규칙에 시각을 더한 것 — 지난 일정을 보일 때만 쓴다).
 */
export function scheduleOnDate<T extends TimedSchedule>(
  rows: T[],
  date: Date,
): T | null {
  const ordered = [...rows].sort(
    (a, b) =>
      b.appliedAt.getTime() - a.appliedAt.getTime() ||
      (b.startDate?.getTime() ?? 0) - (a.startDate?.getTime() ?? 0) ||
      b.productListScheduleId - a.productListScheduleId,
  );
  return (
    ordered.find(
      (r) =>
        r.listRole === 'PERIOD' && r.startDate! <= date && date <= r.endDate!,
    ) ??
    ordered.find((r) => r.listRole === 'DEFAULT' && covers(r, date)) ??
    null
  );
}

/** 시각 at 에 적용 중이던 줄만 — 지금 줄 중 createdAt <= at, 이력 줄 중 appliedAt <= at < createdAt */
export function appliedAt<T extends TimedSchedule & { createdAt: Date }>(
  rows: (T & { isHistory: boolean })[],
  at: Date,
): T[] {
  const live = rows.filter(
    (r) => r.appliedAt <= at && (!r.isHistory || at < r.createdAt),
  );
  // 첫 기본 줄을 넣기 전의 시각은 그 첫 기본을 처음부터 쓴 것으로 본다
  if (!live.some((r) => r.listRole === 'DEFAULT')) {
    const first = rows
      .filter((r) => r.listRole === 'DEFAULT')
      .sort((a, b) => a.appliedAt.getTime() - b.appliedAt.getTime())[0];
    if (first) live.push(first);
  }
  return live;
}

/**
 * 점포(들)의 지금 줄과 이력 줄을 한 모양으로(appliedAt · isHistory). at 을 주면 at 에 적용 중이던 줄만(appliedAt 함수, 점포마다).
 * include 는 두 표에 같은 이름으로 있는 관계(productList · generalPriceList · promotionPriceList)만 쓴다.
 */
export async function storeSchedules<
  T extends Prisma.ProductListScheduleInclude,
>(
  db: Pick<
    Prisma.TransactionClient,
    'productListSchedule' | 'productListScheduleHistory'
  >,
  storeId: number | number[],
  include: T,
  at?: Date,
) {
  type Row = Prisma.ProductListScheduleGetPayload<{ include: T }> & {
    appliedAt: Date;
    isHistory: boolean;
  };
  const store = Array.isArray(storeId) ? { in: storeId } : storeId;
  const [rows, histories] = await Promise.all([
    db.productListSchedule.findMany({ where: { storeId: store }, include }),
    db.productListScheduleHistory.findMany({
      where: { storeId: store, ...(at && { createdAt: { gt: at } }) },
      include,
    }),
  ]);
  const all = [
    ...rows.map((r) => ({ ...r, appliedAt: r.createdAt, isHistory: false })),
    ...histories.map((h) => ({ ...h, isHistory: true })),
  ] as unknown as Row[];
  if (!at) return all;
  const ids = [...new Set(all.map((r) => r.storeId))];
  return ids.flatMap((id) =>
    appliedAt(
      all.filter((r) => r.storeId === id),
      at,
    ),
  );
}

/** 한국 날짜 date 의 마지막 순간 — 지난 날의 줄은 그 날이 끝날 때 적용 중이던 줄이다 */
export const dayEnd = (date: Date) =>
  new Date(kstDayStart(addDays(date, 1)).getTime() - 1);

type BaseRow = TimedSchedule & {
  createdAt: Date;
  isHistory: boolean;
  productListId: number;
  generalPriceListId: number | null;
  promotionPriceListId: number | null;
};
/**
 * 지난 기본 — 이력과 끝난 기본 줄(익일부터 복사로 끝난 줄)의 첫 적용 시작일부터 오늘까지, 날마다 그 날이 끝날 때의 기본
 * (scheduleOnDate)을 정해 같은 값끼리 이어 묶는다. 끝나지 않은 기본 줄(지금 · 예정)이 정한 날은 뺀다. 첫 구간의 시작일은
 * null(처음부터). 기본 줄만 넘긴다.
 * shortcut: 날마다 줄을 다 훑는다(날 수 × 줄 수) — 이력이 몇 년 · 수백 줄로 쌓이면 바뀐 날만 보도록 바꾼다
 */
export function baseSpans<T extends BaseRow>(
  rows: T[],
  today: Date,
): { row: T; startDate: Date | null; endDate: Date }[] {
  const isPast = (r: T) => r.isHistory || isEnded(r, today);
  const past = rows.filter(isPast);
  if (!past.length) return [];
  let day = kstToday(
    new Date(Math.min(...past.map((r) => r.appliedAt.getTime()))),
  );
  const spans: { row: T; startDate: Date | null; endDate: Date }[] = [];
  let open: (typeof spans)[number] | null = null;
  for (; day <= today; day = addDays(day, 1)) {
    const row = scheduleOnDate(appliedAt(rows, dayEnd(day)), day);
    if (!row || !isPast(row)) {
      open = null;
      continue;
    }
    if (
      open &&
      open.row.productListId === row.productListId &&
      open.row.generalPriceListId === row.generalPriceListId &&
      open.row.promotionPriceListId === row.promotionPriceListId
    )
      open.endDate = day;
    else {
      open = { row, startDate: spans.length ? day : null, endDate: day };
      spans.push(open);
    }
  }
  return spans;
}
