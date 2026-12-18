/** 판매하는 부가서비스 — 공통코드 SERVICE 가운데 가격을 따로 둘 수 있는 값(정책서 1장 · PL-32). 순서는 가격 표의 열 순서다. */
export const SALES_SERVICE_LABELS = {
  POS: 'POS',
  KIOSK: 'KIOSK',
  TABLE_ORDER: '테이블오더',
  PICK_UP_ORDER: '픽업오더',
  QR_ORDER: 'QR오더',
} as const;
export type SalesService = keyof typeof SALES_SERVICE_LABELS;
export const SALES_SERVICES = Object.keys(
  SALES_SERVICE_LABELS,
) as SalesService[];

/** 변경 이력의 가격 종류 */
export const PRICE_KIND_LABELS = {
  STANDARD: '표준가격',
  GENERAL: '일반 가격 리스트',
  PROMOTION: '프로모션 가격 리스트',
} as const;
export type PriceKind = keyof typeof PRICE_KIND_LABELS;
export const PRICE_KINDS = Object.keys(PRICE_KIND_LABELS) as PriceKind[];

/** 저장된 상품 한 줄 */
export interface PriceLine {
  basePriceAmount: number | null;
  services: Map<SalesService, number>;
}
/** 화면이 보낸 상품 한 줄 — null 은 빈 칸이다 */
export interface PriceInput {
  productId: number;
  basePriceAmount: number | null;
  /** 값이 있는 부가서비스 칸 전부. 보내지 않으면 부가서비스 칸은 그대로 둔다 */
  servicePrices?: { serviceCode: SalesService; priceAmount: number }[];
}
/** 써야 할 가격 줄 — 부가서비스 칸은 cells 로 따로 쓴다 */
export type PriceLineInput = Pick<PriceInput, 'productId' | 'basePriceAmount'>;

/** 바뀐 칸 하나 — 변경 이력 한 행이 된다. serviceCode 가 null 이면 적용 가격 */
export interface PriceCell {
  productId: number;
  serviceCode: SalesService | null;
  beforeAmount: number | null;
  afterAmount: number | null;
}

/** 저장된 값과 견줘 바뀐 칸과, 바뀐 칸이 있는 줄만 고른다. 0(무료)과 빈 칸은 다른 값이다(PL-33). */
export function planPriceChanges(
  before: Map<number, PriceLine>,
  items: PriceInput[],
): { lines: PriceLineInput[]; cells: PriceCell[] } {
  const lines: PriceLineInput[] = [];
  const cells: PriceCell[] = [];
  for (const { productId, basePriceAmount, servicePrices } of items) {
    const old = before.get(productId);
    const had = old?.services ?? new Map<SalesService, number>();
    const wanted = servicePrices
      ? new Map(servicePrices.map((s) => [s.serviceCode, s.priceAmount]))
      : had;
    const changed = [
      {
        serviceCode: null,
        beforeAmount: old?.basePriceAmount ?? null,
        afterAmount: basePriceAmount,
      },
      ...[...new Set([...had.keys(), ...wanted.keys()])].map((serviceCode) => ({
        serviceCode,
        beforeAmount: had.get(serviceCode) ?? null,
        afterAmount: wanted.get(serviceCode) ?? null,
      })),
    ].filter((c) => c.beforeAmount !== c.afterAmount);
    if (!changed.length) continue;
    lines.push({ productId, basePriceAmount });
    cells.push(...changed.map((c) => ({ productId, ...c })));
  }
  return { lines, cells };
}
