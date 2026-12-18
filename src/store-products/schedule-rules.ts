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

/** 점포 적용(기본 하나 + 기간 여럿)의 첫 오류 문구, 없으면 null. today 는 한국 날짜 'YYYY-MM-DD'(PL-38 ~ 43, D2). */
export function scheduleError(
  base: ScheduleInput | null,
  periods: ScheduleInput[],
  choices: Choice[],
  today: string,
): string | null {
  if (!base) return '기본 상품 리스트를 골라 주세요.';
  for (const [i, row] of [base, ...periods].entries()) {
    const choice = choices.find((c) => c.productListId === row.productListId);
    if (!choice) return '이 점포에서 고를 수 없는 상품 리스트입니다.';
    if (choice.isStandard && row.generalPriceListId != null)
      return '표준 상품 리스트에는 일반 가격 리스트를 고를 수 없습니다.';
    if (
      row.generalPriceListId != null &&
      !choice.general.includes(row.generalPriceListId)
    )
      return '그 상품 리스트의 일반 가격 리스트가 아닙니다.';
    if (i > 0 && (!row.startDate || !row.endDate))
      return '기간 상품 리스트는 시작일 · 종료일을 골라 주세요.';
    if (i > 0 && row.endDate! < row.startDate!)
      return '종료일은 시작일 이후로 골라 주세요.';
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
