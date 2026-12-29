import type { Prisma, ProductListRole } from '@prisma/client';

/**
 * 점포 적용 줄의 날짜 규칙 — 기간 줄은 시작일 ~ 종료일, 기본 줄도 날짜를 가질 수 있고 비어 있으면 그쪽으로 열려 있다
 * (익일부터 복사하면 지금 기본은 오늘 끝나고 새 기본이 익일부터 시작한다). 판매는 이 표만 읽는다 — 이력은 기록이다(PL-3).
 */
type Dated = {
  listRole: ProductListRole;
  startDate: Date | null;
  endDate: Date | null;
};

/** 날짜 date 에 걸린 줄 */
export const coversWhere = (
  date: Date,
): Prisma.ProductListScheduleWhereInput => ({
  AND: [
    { OR: [{ startDate: null }, { startDate: { lte: date } }] },
    { OR: [{ endDate: null }, { endDate: { gte: date } }] },
  ],
});
export const covers = (row: Dated, date: Date) =>
  (!row.startDate || row.startDate <= date) &&
  (!row.endDate || date <= row.endDate);

/** 끝나지 않은 줄 — 종료일이 없거나 today 이후 */
export const notEndedWhere = (
  today: Date,
): Prisma.ProductListScheduleWhereInput => ({
  OR: [{ endDate: null }, { endDate: { gte: today } }],
});
export const isEnded = (row: Dated, today: Date) =>
  !!row.endDate && row.endDate < today;

/**
 * 날짜 date 의 줄 — date 를 품은 기간 줄, 없으면 date 를 품은 기본 줄. 기간이 겹치면 늦게 시작한 것(1팀 미정, 문의 Q9), 같으면 나중 줄.
 */
export function pickOnDate<T extends Dated & { productListScheduleId: number }>(
  rows: T[],
  date: Date,
): T | null {
  const on = rows
    .filter((r) => covers(r, date))
    .sort(
      (a, b) =>
        (b.startDate?.getTime() ?? 0) - (a.startDate?.getTime() ?? 0) ||
        b.productListScheduleId - a.productListScheduleId,
    );
  return (
    on.find((r) => r.listRole === 'PERIOD') ??
    on.find((r) => r.listRole === 'DEFAULT') ??
    null
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * 기본 줄이 빈틈 · 겹침 없이 이어지는가 — 시작일 순으로 앞 줄의 종료일 다음 날에 다음 줄이 시작하고, 마지막 줄은 종료일이 없다.
 * 기본 줄이 없으면(옛 데이터) 참이다.
 */
export function isBaseChain(rows: Dated[]): boolean {
  const bases = rows
    .filter((r) => r.listRole === 'DEFAULT')
    .sort(
      (a, b) => (a.startDate?.getTime() ?? -1) - (b.startDate?.getTime() ?? -1),
    );
  return bases.every((r, i) => {
    if (r.startDate && r.endDate && r.endDate < r.startDate) return false;
    if (i === bases.length - 1 && r.endDate) return false;
    if (i === 0) return true;
    const prev = bases[i - 1].endDate;
    return (
      !!prev &&
      !!r.startDate &&
      r.startDate.getTime() === prev.getTime() + DAY_MS
    );
  });
}
