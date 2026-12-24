/** 점포에 보이지 않는 이유 — GET /enums/StoreProductHiddenReason 의 한글 */
export const HIDDEN_REASON_LABELS = {
  PRODUCT_INACTIVE: '상품 비활성',
  LIST_INACTIVE: '상품 리스트 비활성',
  NOT_TARGET_STORE: '대상 점포 아님',
  UNCATEGORIZED: '카테고리 미배정',
  CATEGORY_OFF_AT_STORE: '점포 분류 미사용',
} as const;
export type HiddenReason = keyof typeof HIDDEN_REASON_LABELS;
export const HIDDEN_REASONS = Object.keys(
  HIDDEN_REASON_LABELS,
) as HiddenReason[];

export type VisibilityInput = {
  isProductActive: boolean;
  list: { isStandard: boolean; isActive: boolean; isDeleted: boolean } | null;
  /** 표준: isAllStores || 점포 매핑, 리스트: 점포-리스트 매핑 && 리스트에 담김 */
  isTargetStore: boolean;
  /** 리스트 단위 「카테고리 사용」, 표준은 늘 true */
  isCategoryUsed: boolean;
  /** 본사(분류 · 상위 · 카테고리 리스트 활성) · 점포(분류 · 상위 사용) 모두 통과한 분류 수 */
  liveCategoryCount: number;
  /** 본사 기준으로만 통과한 분류 수 */
  hqLiveCategoryCount: number;
  /** 판매 중지 채널 코드 */
  offServices: string[];
  /** 판정할 채널 수 */
  serviceCount: number;
};

export type Visibility = {
  state: 'VISIBLE' | 'PARTIAL' | 'HIDDEN';
  reasons: HiddenReason[];
  offServices: string[];
};

export function visibilityOf(v: VisibilityInput): Visibility {
  const reasons: HiddenReason[] = [];
  if (!v.isProductActive) reasons.push('PRODUCT_INACTIVE');
  if (!v.list || !v.list.isActive || v.list.isDeleted)
    reasons.push('LIST_INACTIVE');
  if (!v.isTargetStore) reasons.push('NOT_TARGET_STORE');
  if (v.isCategoryUsed) {
    if (v.hqLiveCategoryCount === 0) reasons.push('UNCATEGORIZED');
    else if (v.liveCategoryCount === 0) reasons.push('CATEGORY_OFF_AT_STORE');
  }
  if (reasons.length)
    return { state: 'HIDDEN', reasons, offServices: v.offServices };
  if (v.offServices.length >= v.serviceCount)
    return { state: 'HIDDEN', reasons, offServices: v.offServices };
  return {
    state: v.offServices.length ? 'PARTIAL' : 'VISIBLE',
    reasons,
    offServices: v.offServices,
  };
}

/** 가격 순위 — 비면 다음 순위, 0 은 무료(PL-33 · 34). 끝났거나 시작 전인 리스트는 부르는 쪽이 빼고 넘긴다 */
export function priceOf(
  candidates: (number | null | undefined)[],
  standard: number,
): number {
  return candidates.find((p) => p != null) ?? standard;
}
