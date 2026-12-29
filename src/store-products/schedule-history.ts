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
/** 지금 저장된 줄 — created_at 은 그 줄을 처음 등록한 실제 시각이다(고쳐도 그대로, 고친 때는 이력). 언제 파는지는 날짜가 정한다 */
/** 새로 쓸 줄 — pairWith 는 이 값으로 고칠 저장된 줄의 번호(화면이 보낸 줄 번호). 없으면 값으로 짝을 추측한다 */
export type NextSchedule = ScheduleValue & { pairWith?: number | null };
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
 * 바꾼 줄을 고친 줄로 짝짓는다 — 기본끼리는 같은 시작일(오늘부터 바꾼 기본은 그 시작일을 잇는다), 그다음 같은 역할 · 상품 리스트.
 * 짝이 없는 줄은 삭제 · 등록이다.
 */
export function pairChanges<T extends ScheduleValue>(
  remove: T[],
  add: ScheduleValue[],
): {
  remove: T[];
  update: { row: T; next: ScheduleValue }[];
  add: ScheduleValue[];
} {
  const left = [...remove];
  const update: { row: T; next: ScheduleValue }[] = [];
  const take = (
    from: ScheduleValue[],
    match: (r: T, n: ScheduleValue) => boolean,
  ) =>
    from.filter((n) => {
      const at = left.findIndex((r) => match(r, n));
      if (at === -1) return true;
      update.push({ row: left.splice(at, 1)[0], next: n });
      return false;
    });
  const unmatched = take(
    take(
      add,
      (r, n) =>
        r.listRole === 'DEFAULT' &&
        n.listRole === 'DEFAULT' &&
        sameDate(r.startDate, n.startDate),
    ),
    (r, n) => r.listRole === n.listRole && r.productListId === n.productListId,
  );
  return { remove: left, update, add: unmatched };
}

/**
 * 점포마다 점포 적용 줄을 next 로 — 바뀐 줄만(PL-3). 짝지은 줄은 제자리에서 고치고(UPDATE), 짝 없는 줄은 지우고(DELETE) 새 줄을
 * 넣는다(CREATE). 줄마다 이력에 바뀐 뒤 값(삭제는 삭제된 줄의 값)을 at 으로 한 줄씩 기록한다. 기본 줄 고유 인덱스(종료일 없는 기본
 * 하나) 때문에 삭제 → 닫는 수정 → 여는 수정 → 등록 순서로 쓴다.
 */
export async function replaceSchedules(
  tx: Prisma.TransactionClient,
  changes: {
    storeId: number;
    saved: SavedScheduleRow[];
    next: NextSchedule[];
  }[],
  at: Date,
  by: number | null,
): Promise<void> {
  type History = Prisma.ProductListScheduleHistoryCreateManyInput;
  const histories: History[] = [];
  const log = (
    storeId: number,
    productListScheduleId: number,
    changeType: History['changeType'],
    value: ScheduleValue,
  ) =>
    histories.push({
      ...scheduleValueOf(value),
      productListScheduleId,
      storeId,
      changeType,
      createdAt: at,
      createdBy: by,
    });
  const plans = changes.map(({ storeId, saved, next }) => {
    const byId = pairById(saved, next);
    const plan = schedulePlan(byId.saved, byId.next);
    const paired = pairChanges(plan.remove, plan.add);
    return { storeId, ...paired, update: [...byId.update, ...paired.update] };
  });
  const removed = plans.flatMap((p) => p.remove.map((row) => ({ ...p, row })));
  if (removed.length)
    await tx.productListSchedule.deleteMany({
      where: {
        productListScheduleId: {
          in: removed.map((r) => r.row.productListScheduleId),
        },
      },
    });
  for (const { storeId, row } of removed)
    log(storeId, row.productListScheduleId, 'DELETE', row);
  const updates = plans
    .flatMap((p) => p.update.map((u) => ({ storeId: p.storeId, ...u })))
    .sort((a, b) => Number(!a.next.endDate) - Number(!b.next.endDate));
  for (const { storeId, row, next } of updates) {
    await tx.productListSchedule.update({
      where: { productListScheduleId: row.productListScheduleId },
      data: { ...scheduleValueOf(next), updatedBy: by },
    });
    log(storeId, row.productListScheduleId, 'UPDATE', next);
  }
  const adds = plans.flatMap(({ storeId, add }) =>
    add.map((row) => ({
      ...scheduleValueOf(row),
      storeId,
      createdAt: at,
      createdBy: by,
      updatedBy: by,
    })),
  );
  if (adds.length) {
    const created = await tx.productListSchedule.createManyAndReturn({
      data: adds,
      select: { ...SAVED_SCHEDULE_SELECT, storeId: true },
    });
    for (const row of created)
      log(row.storeId, row.productListScheduleId, 'CREATE', row);
  }
  if (histories.length)
    await tx.productListScheduleHistory.createMany({ data: histories });
}

/**
 * 줄 번호(pairWith)가 있는 새 줄은 그 저장된 줄과 짝 — 값이 같으면 그대로, 다르면 수정. 남은 줄은 값으로 짝을 추측한다. 번호가 그
 * 점포의 줄이 아니거나 겹치면 오류다(부르는 쪽이 먼저 400 으로 거른다).
 */
function pairById<T extends SavedScheduleRow>(
  saved: T[],
  next: NextSchedule[],
): {
  saved: T[];
  next: NextSchedule[];
  update: { row: T; next: ScheduleValue }[];
} {
  const left = [...saved];
  const update: { row: T; next: ScheduleValue }[] = [];
  const rest = next.filter((n) => {
    if (n.pairWith == null) return true;
    const at = left.findIndex((r) => r.productListScheduleId === n.pairWith);
    if (at === -1) throw new Error(`저장된 줄이 아니다 pairWith=${n.pairWith}`);
    const [row] = left.splice(at, 1);
    if (!sameSchedule(row, n)) update.push({ row, next: n });
    return false;
  });
  return { saved: left, next: rest, update };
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

/** 줄을 고를 때 쓰는 모양 — 한 일정 줄의 한 값(버전). appliedAt 부터 until 전까지 그 값이었다(until 이 null 이면 지금 값) */
export type TimedSchedule = {
  productListScheduleId: number;
  listRole: ProductListRole;
  startDate: Date | null;
  endDate: Date | null;
  appliedAt: Date;
  until: Date | null;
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

/** 시각 at 의 값만 — appliedAt <= at < until */
export function appliedAt<T extends TimedSchedule>(rows: T[], at: Date): T[] {
  const live = rows.filter(
    (r) => r.appliedAt <= at && (r.until === null || at < r.until),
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

/** 이력 줄을 일정 줄마다 버전으로 — 등록 · 수정 줄이 다음 줄(수정 · 삭제)까지의 값이다. 삭제 줄은 버전이 아니다 */
export function versionsOf<
  T extends {
    productListScheduleId: number;
    productListScheduleHistoryId: number;
    changeType: string;
    createdAt: Date;
  },
>(histories: T[]): (T & { appliedAt: Date; until: Date | null })[] {
  const ordered = [...histories].sort(
    (a, b) =>
      a.productListScheduleId - b.productListScheduleId ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.productListScheduleHistoryId - b.productListScheduleHistoryId,
  );
  return ordered.flatMap((h, i) => {
    if (h.changeType === 'DELETE') return [];
    const next = ordered[i + 1];
    const same = next?.productListScheduleId === h.productListScheduleId;
    return [
      { ...h, appliedAt: h.createdAt, until: same ? next.createdAt : null },
    ];
  });
}

/**
 * 점포(들)의 일정 줄 버전(이력으로 만든 것) — 이력이 없는 줄(정상이면 없다 — 마이그레이션이 등록 이력을 채웠고 쓰기는 모두 replaceSchedules 를 거친다. 그 밖의 쓰기에 대비한 방어)은 지금 줄을 처음부터의 값으로 쓴다. at 을
 * 주면 at 의 값만(appliedAt 함수, 점포마다). include 는 두 표에 같은 이름으로 있는 관계(productList · generalPriceList ·
 * promotionPriceList)만 쓴다.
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
  type Row = Prisma.ProductListScheduleGetPayload<{ include: T }> &
    TimedSchedule;
  const store = Array.isArray(storeId) ? { in: storeId } : storeId;
  const [rows, histories] = await Promise.all([
    db.productListSchedule.findMany({ where: { storeId: store }, include }),
    db.productListScheduleHistory.findMany({
      where: { storeId: store },
      include,
    }),
  ]);
  const logged = new Set(histories.map((h) => h.productListScheduleId));
  const all = [
    ...rows
      .filter((r) => !logged.has(r.productListScheduleId))
      .map((r) => ({ ...r, appliedAt: r.createdAt, until: null })),
    ...versionsOf(histories),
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
  productListId: number;
  generalPriceListId: number | null;
  promotionPriceListId: number | null;
};
/**
 * 지난 기본 — 지난 값(바뀐 · 삭제된 버전)과 끝난 기본 줄(익일부터 복사로 끝난 줄)의 첫 적용 시작일부터 오늘까지, 날마다 그 날이 끝날 때의 기본
 * (scheduleOnDate)을 정해 같은 값끼리 이어 묶는다. 끝나지 않은 기본 줄(지금 · 예정)이 정한 날은 뺀다. 첫 구간의 시작일은
 * null(처음부터). 기본 줄만 넘긴다.
 * shortcut: 날마다 줄을 다 훑는다(날 수 × 줄 수) — 이력이 몇 년 · 수백 줄로 쌓이면 바뀐 날만 보도록 바꾼다
 */
export function baseSpans<T extends BaseRow>(
  rows: T[],
  today: Date,
): { row: T; startDate: Date | null; endDate: Date }[] {
  const sameValue = (a: T, b: T) =>
    a.productListId === b.productListId &&
    a.generalPriceListId === b.generalPriceListId &&
    a.promotionPriceListId === b.promotionPriceListId;
  // 날짜만 고친 버전(익일부터 복사로 오늘 끝난 기본)은 지금 줄과 같은 기본이라 지난 기본이 아니다
  const current = rows.filter((r) => r.until === null);
  const isPast = (r: T) =>
    isEnded(r, today) ||
    (r.until !== null &&
      !current.some(
        (c) =>
          c.productListScheduleId === r.productListScheduleId &&
          !isEnded(c, today) &&
          sameValue(c, r),
      ));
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
