/** 점포 적용 저장 한 줄 — 기본(첫째)이면 기간이 없다. 날짜는 'YYYY-MM-DD'. */
export type ScheduleInput = {
  productListId: number;
  startDate?: string;
  endDate?: string;
  generalPriceListId?: number | null;
  promotionPriceListId?: number | null;
};
/** 이 점포에서 고를 수 있는 상품 리스트와 그 리스트의 일반 · (끝나지 않은) 프로모션 가격 리스트. */
export type Choice = {
  productListId: number;
  isStandard: boolean;
  general: number[];
  promotions: { id: number; startDate: string; endDate: string }[];
};

/** 지금 저장돼 있는 줄 — 날짜는 'YYYY-MM-DD', 기본 줄은 null */
export type SavedSchedule = {
  listRole: 'DEFAULT' | 'PERIOD';
  productListId: number;
  startDate: string | null;
  endDate: string | null;
  generalPriceListId: number | null;
  promotionPriceListId: number | null;
};

const sameAsSaved = (
  row: ScheduleInput,
  isBase: boolean,
  saved: SavedSchedule,
) =>
  saved.listRole === (isBase ? 'DEFAULT' : 'PERIOD') &&
  saved.productListId === row.productListId &&
  saved.startDate === (isBase ? null : (row.startDate ?? null)) &&
  saved.endDate === (isBase ? null : (row.endDate ?? null)) &&
  saved.generalPriceListId === (row.generalPriceListId ?? null) &&
  saved.promotionPriceListId === (row.promotionPriceListId ?? null);

/**
 * 점포 적용(기본 하나 + 기간 여럿)의 첫 오류 문구, 없으면 null. today 는 한국 날짜 'YYYY-MM-DD'(PL-38 ~ 43, D2).
 * 저장된 줄과 값이 같은 줄 · 종료일이 오늘 이전인 기간 줄은 선택지 검사(리스트 · 일반 가격 · 프로모션)를 건너뛴다 — 프로모션이
 * 저절로 끝나거나 리스트가 꺼져도 건드리지 않은 줄 때문에 저장이 막히지 않게. 날짜 앞뒤 · 기간 겹침은 늘 본다.
 */
export function scheduleError(
  base: ScheduleInput | null,
  periods: ScheduleInput[],
  choices: Choice[],
  today: string,
  saved: SavedSchedule[] = [],
): string | null {
  if (!base) return '기본 상품 리스트를 골라 주세요.';
  for (const [i, row] of [base, ...periods].entries()) {
    if (i > 0 && (!row.startDate || !row.endDate))
      return '기간 상품 리스트는 시작일 · 종료일을 골라 주세요.';
    if (i > 0 && row.endDate! < row.startDate!)
      return '종료일은 시작일 이후로 골라 주세요.';
    if (
      (i > 0 && row.endDate! < today) ||
      saved.some((s) => sameAsSaved(row, i === 0, s))
    )
      continue;
    const choice = choices.find((c) => c.productListId === row.productListId);
    if (!choice) return '이 점포에서 고를 수 없는 상품 리스트입니다.';
    if (choice.isStandard && row.generalPriceListId != null)
      return '표준 상품 리스트에는 일반 가격 리스트를 고를 수 없습니다.';
    if (
      row.generalPriceListId != null &&
      !choice.general.includes(row.generalPriceListId)
    )
      return '그 상품 리스트의 일반 가격 리스트가 아닙니다.';
    if (row.promotionPriceListId != null) {
      const promo = choice.promotions.find(
        (p) => p.id === row.promotionPriceListId,
      );
      if (!promo || promo.endDate < today)
        return '고를 수 없는 프로모션 가격 리스트입니다.';
      if (
        i > 0 &&
        (promo.endDate < row.startDate! || promo.startDate > row.endDate!)
      )
        return '기간과 겹치지 않는 프로모션은 고를 수 없습니다.';
    }
  }
  const sorted = [...periods].sort((a, b) =>
    a.startDate!.localeCompare(b.startDate!),
  );
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i].startDate! <= sorted[i - 1].endDate!)
      return '기간 상품 리스트끼리 기간이 겹칩니다.';
  return null;
}

type DatedSchedule = Pick<
  SavedSchedule,
  'listRole' | 'productListId' | 'startDate' | 'endDate'
> & { productListScheduleId: number };

/**
 * 가격 기준일에 이 상품 리스트가 걸려 있는가와 그 줄. 그 날을 품은 기간 줄이 기본 줄보다 먼저고, 겹치면 늦게 시작한 줄이다
 * (픽업의 base-info/store-schedule scheduleOn 과 같은 규칙 — 그쪽이 바뀌면 같이 바꾼다). 기본 줄이 없는 옛 데이터는 표준을
 * 기본으로 본다(isApplied 인데 schedule 은 null). 기준일을 빼면 기본 리스트는 오늘, 기간 리스트는 첫 기간의 시작일.
 * 이 점포에 적용된 리스트만 넘긴다.
 */
export function priceScheduleOn<T extends DatedSchedule>(
  schedules: T[],
  list: { productListId: number; isStandard: boolean },
  today: string,
  priceDate?: string,
): {
  priceDate: string;
  isApplied: boolean;
  schedule: T | null;
} {
  const isThis = (s: T) => s.productListId === list.productListId;
  const base = schedules.find((s) => s.listRole === 'DEFAULT');
  const isBase = base ? isThis(base) : list.isStandard;
  const periods = schedules
    .filter((s) => s.listRole === 'PERIOD')
    .sort(
      (a, b) =>
        a.startDate!.localeCompare(b.startDate!) ||
        a.productListScheduleId - b.productListScheduleId,
    );
  const date = priceDate ?? (isBase ? today : periods.find(isThis)!.startDate!);
  const period = periods.findLast(
    (s) => s.startDate! <= date && date <= s.endDate!,
  );
  const isApplied = period ? isThis(period) : isBase;
  return {
    priceDate: date,
    isApplied,
    schedule: (isApplied && (period ?? base)) || null,
  };
}
