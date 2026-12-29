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

/** 지금 저장돼 있는 줄 — 날짜는 'YYYY-MM-DD'. 기본 줄은 비어 있으면 그쪽으로 열려 있다(익일부터 복사로 날짜가 생긴다) */
export type SavedSchedule = {
  listRole: 'DEFAULT' | 'PERIOD';
  productListId: number;
  startDate: string | null;
  endDate: string | null;
  generalPriceListId: number | null;
  promotionPriceListId: number | null;
};

// 기본은 날짜를 보내지 않는다 — 오늘을 덮는 기본 줄과 리스트 · 가격이 같으면 같은 줄이다. 끝난 · 예정된 기본 줄은 삭제 ·
// 매핑 해제된 리스트를 가리킬 수 있어 견주지 않는다(저장의 keepsBase 와 같은 기준)
const sameAsSaved = (
  row: ScheduleInput,
  isBase: boolean,
  saved: SavedSchedule,
  today: string,
) =>
  saved.listRole === (isBase ? 'DEFAULT' : 'PERIOD') &&
  saved.productListId === row.productListId &&
  (isBase
    ? (saved.startDate ?? today) <= today && (saved.endDate ?? today) >= today
    : saved.startDate === (row.startDate ?? null) &&
      saved.endDate === (row.endDate ?? null)) &&
  saved.generalPriceListId === (row.generalPriceListId ?? null) &&
  saved.promotionPriceListId === (row.promotionPriceListId ?? null);

/**
 * 점포 적용(기본 하나 + 기간 여럿)의 첫 오류 문구, 없으면 null. today 는 한국 날짜 'YYYY-MM-DD'(PL-38 ~ 43, D2).
 * 저장된 줄과 값이 같은 줄(기본은 오늘을 덮는 기본과 리스트 · 가격이 같을 때, 기간은 날짜까지 같을 때) · 종료일이 오늘 이전인 기간 줄은 선택지 검사(리스트 · 일반 가격 · 프로모션)를 건너뛴다 — 프로모션이
 * 저절로 끝나거나 리스트가 꺼져도 건드리지 않은 줄 때문에 저장이 막히지 않게. 날짜 앞뒤 · 기간 겹침은 늘 본다.
 */
export function scheduleError(
  base: ScheduleInput | null,
  periods: ScheduleInput[],
  choices: Choice[],
  today: string,
  saved: SavedSchedule[] = [],
): string | null {
  if (!base) return '기본 상품 리스트를 선택해 주세요.';
  for (const [i, row] of [base, ...periods].entries()) {
    if (i > 0 && (!row.startDate || !row.endDate))
      return '기간 상품 리스트는 시작일 · 종료일을 선택해 주세요.';
    if (i > 0 && row.endDate! < row.startDate!)
      return '종료일은 시작일 이후로 선택해 주세요.';
    if (
      (i > 0 && row.endDate! < today) ||
      saved.some((s) => sameAsSaved(row, i === 0, s, today))
    )
      continue;
    const choice = choices.find((c) => c.productListId === row.productListId);
    if (!choice) return '이 점포에서 선택할 수 없는 상품 리스트입니다.';
    if (choice.isStandard && row.generalPriceListId != null)
      return '표준 상품 리스트에는 일반 가격 리스트를 선택할 수 없습니다.';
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
        return '선택할 수 없는 프로모션 가격 리스트입니다.';
      if (
        i > 0 &&
        (promo.endDate < row.startDate! || promo.startDate > row.endDate!)
      )
        return '기간과 겹치지 않는 프로모션은 선택할 수 없습니다.';
    }
  }
  const sorted = [...periods].sort((a, b) =>
    a.startDate!.localeCompare(b.startDate!),
  );
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i].startDate! <= sorted[i - 1].endDate!)
      return '기간 상품 리스트끼리 기간이 겹칩니다.';
  return pastError(
    periods,
    saved.filter((s) => s.listRole === 'PERIOD'),
    today,
  );
}

export const PAST_MESSAGES = {
  ended: '종료된 기간은 변경하거나 삭제할 수 없습니다.',
  running:
    '진행 중인 기간은 시작일 · 상품 리스트 · 가격을 변경하거나 삭제할 수 없습니다.',
  runningEnd: '진행 중인 기간의 종료일은 오늘 이후로 선택해 주세요.',
  start:
    '지난 날짜에는 기간을 등록하거나 옮길 수 없습니다. 시작일은 오늘 이후로 선택해 주세요.',
} as const;

type PeriodValue = Pick<
  ScheduleInput,
  | 'productListId'
  | 'startDate'
  | 'endDate'
  | 'generalPriceListId'
  | 'promotionPriceListId'
>;
type SavedPeriod = Pick<
  SavedSchedule,
  | 'productListId'
  | 'startDate'
  | 'endDate'
  | 'generalPriceListId'
  | 'promotionPriceListId'
>;
/** 시작일 · 리스트 · 가격이 같은가 — 진행 중인 기간은 종료일만 바꿀 수 있다 */
const sameStart = (row: PeriodValue, s: SavedPeriod) =>
  row.productListId === s.productListId &&
  (row.startDate ?? null) === s.startDate &&
  (row.generalPriceListId ?? null) === s.generalPriceListId &&
  (row.promotionPriceListId ?? null) === s.promotionPriceListId;

/**
 * 지난 날짜는 바꾸지 않는다(2026-12-23 사용자 결정) — 이미 판 날의 기록이 실제와 달라지지 않게.
 * 종료된 기간(종료일 < 오늘)은 그대로 있어야 하고, 진행 중인 기간은 종료일만 오늘 이후로 바꿀 수 있으며,
 * 오늘 전에 시작하는 줄은 저장된 기간이어야 한다. 화면(apply-model pastErrors)과 같은 규칙이다.
 */
export function pastError(
  periods: PeriodValue[],
  saved: SavedPeriod[],
  today: string,
): string | null {
  for (const s of saved) {
    if (!s.startDate || !s.endDate || s.startDate >= today) continue;
    const kept = periods.filter((row) => sameStart(row, s));
    if (s.endDate < today) {
      if (!kept.some((row) => (row.endDate ?? null) === s.endDate))
        return PAST_MESSAGES.ended;
    } else if (!kept.length) return PAST_MESSAGES.running;
    else if (!kept.some((row) => row.endDate! >= today))
      return PAST_MESSAGES.runningEnd;
  }
  const fromSaved = (row: PeriodValue) =>
    saved.some(
      (s) =>
        sameStart(row, s) &&
        (s.endDate! >= today || (row.endDate ?? null) === s.endDate),
    );
  if (periods.some((row) => row.startDate! < today && !fromSaved(row)))
    return PAST_MESSAGES.start;
  return null;
}

type DatedSchedule = Pick<
  SavedSchedule,
  'listRole' | 'productListId' | 'startDate' | 'endDate'
> & { productListScheduleId: number };

/**
 * 가격 기준일에 이 상품 리스트가 걸려 있는가와 그 줄. 그 날을 품은 기간 줄이 그 날을 품은 기본 줄보다 먼저고, 겹치면 늦게 시작한
 * 줄이다(픽업의 base-info/store-schedule pickOnDate 와 같은 규칙 — 그쪽이 바뀌면 같이 바꾼다). 기본 줄이 없는 옛 데이터는 표준을
 * 기본으로 본다(isApplied 인데 schedule 은 null). 기준일을 빼면 오늘의 기본 리스트는 오늘, 그 밖은 이 리스트의 첫 줄의 시작일
 * (예정된 기본이면 그 시작일). 첫 줄이 시작일 없는 끝난 기본(익일부터 복사로 끝난 처음부터의 기본)이면 오늘이 되어 「적용 안 됨」
 * 으로 보인다 — 오늘 팔지 않는 리스트라서다(2026-12-28 사용자 결정). 이 점포에 적용된 리스트만 넘긴다.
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
  const coversDay = (s: T, day: string) =>
    (s.startDate ?? '') <= day && (s.endDate === null || day <= s.endDate);
  const bases = schedules.filter((s) => s.listRole === 'DEFAULT');
  const baseOn = (day: string) => bases.find((s) => coversDay(s, day));
  const isBaseOn = (day: string) => {
    const base = baseOn(day);
    return base ? isThis(base) : !bases.length && list.isStandard;
  };
  const sorted = [...schedules].sort(
    (a, b) =>
      (a.startDate ?? '').localeCompare(b.startDate ?? '') ||
      a.productListScheduleId - b.productListScheduleId,
  );
  const periods = sorted.filter((s) => s.listRole === 'PERIOD');
  const date =
    priceDate ??
    (isBaseOn(today) ? today : (sorted.find(isThis)?.startDate ?? today));
  const period = periods.findLast((s) => coversDay(s, date));
  const base = baseOn(date);
  const isApplied = period ? isThis(period) : isBaseOn(date);
  return {
    priceDate: date,
    isApplied,
    schedule: (isApplied && (period ?? base)) || null,
  };
}
