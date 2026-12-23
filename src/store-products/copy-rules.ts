import type { ProductListRole } from '@prisma/client';
import { dateOnly } from '../common/date-only';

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
 * 빼고, 매핑되지 않은 기본 줄은 표준 · 가격 비움으로 바꾼다(기본 줄은 점포마다 하나 있어야 한다). 둘 다 skipped 에 적는다.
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
    if (row.listRole === 'DEFAULT') rows.push(standardBase);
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
 * 원본 기간을 적용 시작일(from)부터로 — 끝난 기간은 옮기지 않고, 걸친 기간은 from 부터로 자른다.
 * 대상의 지난 기간을 바꾸지 않게 한다(2026-12-23 사용자 결정). 기본 줄은 그대로.
 */
export function fromDate<
  T extends {
    listRole: ProductListRole;
    startDate: Date | null;
    endDate: Date | null;
  },
>(rows: T[], from: Date): T[] {
  return rows.flatMap((row) => {
    if (row.listRole !== 'PERIOD' || !row.startDate || !row.endDate)
      return [row];
    if (row.endDate < from) return [];
    return [{ ...row, startDate: row.startDate < from ? from : row.startDate }];
  });
}
