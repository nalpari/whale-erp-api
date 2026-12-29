import type { ProductListRole } from '@prisma/client';
import { covers } from '../base-info/store-schedule';
import { dateOnly } from '../common/date-only';
import type { ScheduleValue } from './schedule-history';

/** 원본 점포의 점포 적용 한 줄 */
export type CopySourceRow = {
  listRole: ProductListRole;
  productListId: number;
  productListName: string;
  startDate: Date | null;
  endDate: Date | null;
  generalPriceListId: number | null;
  promotionPriceListId: number | null;
};
export type CopyRow = Omit<CopySourceRow, 'productListName'>;
/** 대상에 매핑되지 않아 옮기지 못한 줄 — 날짜는 YYYY-MM-DD */
export type SkippedRow = {
  productListName: string;
  listRole: ProductListRole;
  startDate: string | null;
  endDate: string | null;
};

/**
 * 원본의 점포 적용을 대상 점포로 — 표준 상품 리스트 줄은 늘, 대상에 매핑된 리스트의 줄은 그대로 옮긴다. 매핑되지 않은 기간 줄은
 * 빼고, 매핑되지 않은 기본 줄은 날짜는 그대로 표준 · 가격 비움으로 바꾼다(기본 줄은 날마다 하나 있어야 한다). 둘 다 skipped 에 적는다.
 */
export function copySchedules(
  source: CopySourceRow[],
  targetMappedListIds: Set<number>,
  standardListId: number,
): { rows: CopyRow[]; skipped: SkippedRow[] } {
  const standardBase: CopyRow = {
    listRole: 'DEFAULT',
    productListId: standardListId,
    startDate: null,
    endDate: null,
    generalPriceListId: null,
    promotionPriceListId: null,
  };
  const rows: CopyRow[] = [];
  const skipped: SkippedRow[] = [];
  for (const { productListName, ...row } of source) {
    if (
      row.productListId === standardListId ||
      targetMappedListIds.has(row.productListId)
    ) {
      rows.push(row);
      continue;
    }
    skipped.push({
      productListName,
      listRole: row.listRole,
      startDate: dateOnly(row.startDate),
      endDate: dateOnly(row.endDate),
    });
    if (row.listRole === 'DEFAULT')
      rows.push({
        ...standardBase,
        startDate: row.startDate,
        endDate: row.endDate,
      });
  }
  // 기본 줄이 없는 옛 데이터는 표준이 적용된 것으로 본다(점포 적용 조회와 같다)
  if (!rows.some((r) => r.listRole === 'DEFAULT')) rows.unshift(standardBase);
  return { rows, skipped };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** 적용 시작일 전날 — 대상의 진행 중 기간을 이날로 끝낸다 */
export const dayBefore = (date: Date) => new Date(date.getTime() - DAY_MS);
/** 적용 시작일 — TODAY 오늘, TOMORROW 익일 */
export const applyFromDate = (applyFrom: 'TODAY' | 'TOMORROW', today: Date) =>
  applyFrom === 'TOMORROW' ? new Date(today.getTime() + DAY_MS) : today;

/**
 * 원본 줄을 적용 시작일(from)부터로 — from 전에 끝난 줄은 옮기지 않고, 걸친 기간은 from 부터로 자른다. 기본 줄은 끝난 것만 빼고
 * 그대로 — 예정된 기본도 옮겨지고, from 을 품은 기본의 시작일은 대상에 맞춰 부르는 쪽이 정한다(keptTargetRows 의 baseStart).
 * 대상의 지난 날을 바꾸지 않게 한다(2026-12-23 사용자 결정).
 */
export function fromDate<
  T extends {
    listRole: ProductListRole;
    startDate: Date | null;
    endDate: Date | null;
  },
>(rows: T[], from: Date): T[] {
  return rows.flatMap((row) => {
    if (row.endDate && row.endDate < from) return [];
    if (row.listRole === 'DEFAULT' || (row.startDate && row.startDate >= from))
      return [row];
    return [{ ...row, startDate: from }];
  });
}

/**
 * 대상 점포에서 유지되는 줄과 옮겨 올 첫 기본 줄의 시작일. 기간: from 전에 시작한 줄은 유지하고 걸치면 from 전날로 끝낸다.
 * 기본: from 전에 끝난 줄은 유지한다. from 을 품은 줄은 익일부터면 from 전날로 끝내고(오늘은 그 줄로 판다), 오늘부터면 지우고
 * 그 시작일을 새 기본이 잇는다(오늘 바뀐 것은 이력에 기록된다). 그 뒤의 기본은 원본 것으로 바뀐다.
 */
export function keptTargetRows(
  saved: ScheduleValue[],
  from: Date,
  today: Date,
): { kept: ScheduleValue[]; baseStart: Date | null } {
  const value = (r: ScheduleValue): ScheduleValue => ({
    listRole: r.listRole,
    productListId: r.productListId,
    generalPriceListId: r.generalPriceListId,
    promotionPriceListId: r.promotionPriceListId,
    startDate: r.startDate,
    endDate: r.endDate,
  });
  const before = dayBefore(from);
  const kept = saved.flatMap((r) => {
    if (r.endDate && r.endDate < from) return [value(r)];
    const startsBefore = !r.startDate || r.startDate < from;
    if (r.listRole === 'PERIOD')
      return startsBefore ? [{ ...value(r), endDate: before }] : [];
    return startsBefore && from > today
      ? [{ ...value(r), endDate: before }]
      : [];
  });
  const covering = saved.find(
    (r) => r.listRole === 'DEFAULT' && covers(r, from),
  );
  return {
    kept,
    baseStart: from > today ? from : (covering?.startDate ?? null),
  };
}

/**
 * 붙어 있는 같은 값의 기본 줄을 하나로 — 익일부터 복사가 같은 기본을 오늘로 끝내고 익일부터 다시 넣어도 줄이 그대로 남게 한다
 * (바뀐 줄이 없으면 이력도 없다).
 */
export function mergeBases<T extends ScheduleValue>(rows: T[]): T[] {
  const bases = rows
    .filter((r) => r.listRole === 'DEFAULT')
    .sort(
      (a, b) => (a.startDate?.getTime() ?? -1) - (b.startDate?.getTime() ?? -1),
    );
  const merged: T[] = [];
  for (const r of bases) {
    const prev = merged.at(-1);
    if (
      prev &&
      prev.productListId === r.productListId &&
      prev.generalPriceListId === r.generalPriceListId &&
      prev.promotionPriceListId === r.promotionPriceListId &&
      prev.endDate &&
      r.startDate &&
      r.startDate.getTime() === prev.endDate.getTime() + DAY_MS
    )
      merged[merged.length - 1] = { ...prev, endDate: r.endDate };
    else merged.push(r);
  }
  return [...merged, ...rows.filter((r) => r.listRole !== 'DEFAULT')];
}
