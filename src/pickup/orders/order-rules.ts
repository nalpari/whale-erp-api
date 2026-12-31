import type { PickupStoreSetting } from '@prisma/client';
import type {
  CatalogOption,
  CatalogProduct,
} from '../catalog/store-catalog.service';

/** 매장 프로그램의 마지막 연결 신호가 이보다 오래되면 주문 · 결제를 막는다 (ORD-07). */
const HEARTBEAT_MS = 30_000;
/** 앱이 보여 주는 예상 픽업시간(분) — 0 은 「지금」 (ORD-17). */
const PICKUP_MINUTES: readonly number[] = [0, 5, 10, 15, 20, 30];
/** 장바구니 최대 줄 수 · 한 줄 최대 수량 — 모든 점포에 같다 (S-MDCART). */
export const MAX_CART_LINES = 20;
export const MAX_LINE_QUANTITY = 20;

export type OrderLine = {
  productId: number;
  quantity: number;
  options: { productOptionId: number; quantity: number }[];
  /** 앱이 보인 줄 금액 — 지금 가격과 다르면 주문을 만들지 않는다 */
  shownLineAmount: number;
};

/** 장바구니 한 줄이 걸린 까닭 (S-PYCHCK 예외). */
export type LineIssue =
  | 'PRODUCT_REMOVED'
  | 'PRODUCT_UNAVAILABLE'
  | 'SOLD_OUT'
  | 'OPTION_UNAVAILABLE'
  | 'OPTION_INVALID'
  | 'PRICE_CHANGED';

/** 주문에 그대로 복사할 값 (ORD-20). */
export type PricedLine = {
  productId: number;
  productName: string;
  unitPriceAmount: number;
  /** 메뉴 1개에 더하는 옵션 금액 */
  optionsAmount: number;
  quantity: number;
  lineAmount: number;
  isTaxFree: boolean;
  options: {
    productOptionId: number;
    optionSetName: string;
    optionName: string;
    extraPriceAmount: number;
    quantity: number;
    /** 메뉴 1개에 실제로 더한 금액 */
    addedAmount: number;
  }[];
};

/** 옵션 하나가 메뉴 1개에 더하는 금액 (MNU-05). 기본 수량이 있으면 넘긴 개수만큼, 없으면 한 번이다. */
function addedAmountOf(option: CatalogOption, quantity: number): number {
  const times =
    option.defaultQuantity === null
      ? 1
      : Math.max(0, quantity - option.defaultQuantity);
  return option.extraPriceAmount * times;
}

/** 장바구니 한 줄을 지금 메뉴 값으로 다시 본다. 금액을 셈할 수 없는 줄은 priced 가 null 이다. */
export function checkLine(
  line: Omit<OrderLine, 'shownLineAmount'> & { shownLineAmount?: number },
  product: CatalogProduct | undefined,
): { issues: LineIssue[]; priced: PricedLine | null } {
  if (!product) return { issues: ['PRODUCT_REMOVED'], priced: null };
  if (!product.isVisible)
    return { issues: ['PRODUCT_UNAVAILABLE'], priced: null };

  const picked = line.options.flatMap(({ productOptionId, quantity }) => {
    for (const set of product.optionSets) {
      const option = set.options.find(
        (o) => o.productOptionId === productOptionId,
      );
      if (option) return [{ set, option, quantity }];
    }
    return [];
  });
  const isSoldOut =
    product.isSoldOut || picked.some(({ option }) => option.isSoldOut);
  const isMissing = picked.length < line.options.length;
  const isInvalid =
    new Set(line.options.map((o) => o.productOptionId)).size <
      line.options.length ||
    picked.some(
      ({ option, quantity }) =>
        quantity < 1 || quantity > (option.maxQuantity ?? 1),
    ) ||
    product.optionSets.some((set) => {
      const count = picked.filter((p) => p.set === set).length;
      return (set.isRequired && count === 0) || (!set.isMultiple && count > 1);
    });

  const issues: LineIssue[] = [
    ...(isSoldOut ? (['SOLD_OUT'] as const) : []),
    ...(isMissing ? (['OPTION_UNAVAILABLE'] as const) : []),
    ...(isInvalid ? (['OPTION_INVALID'] as const) : []),
  ];
  if (isMissing || isInvalid) return { issues, priced: null };

  const options = picked.map(({ set, option, quantity }) => ({
    productOptionId: option.productOptionId,
    optionSetName: set.name,
    optionName: option.name,
    extraPriceAmount: option.extraPriceAmount,
    quantity,
    addedAmount: addedAmountOf(option, quantity),
  }));
  const optionsAmount = options.reduce((sum, o) => sum + o.addedAmount, 0);
  const lineAmount = (product.priceAmount + optionsAmount) * line.quantity;
  // 보인 금액을 주지 않으면(장바구니 보기) 가격 바뀜은 보지 않는다
  if (line.shownLineAmount !== undefined && lineAmount !== line.shownLineAmount)
    issues.push('PRICE_CHANGED');
  return {
    issues,
    priced: {
      productId: product.productId,
      productName: product.name,
      unitPriceAmount: product.priceAmount,
      optionsAmount,
      quantity: line.quantity,
      lineAmount,
      isTaxFree: product.isTaxFree,
      options,
    },
  };
}

/** 주문 금액 — 부가세는 과세 메뉴 합계 ÷ 11 에서 원 미만을 버린다 (S-OCAPPR). 1차에는 할인이 없다. */
export function amountsOf(
  lines: Pick<PricedLine, 'lineAmount' | 'isTaxFree'>[],
) {
  const sum = (isTaxFree: boolean) =>
    lines
      .filter((line) => line.isTaxFree === isTaxFree)
      .reduce((total, line) => total + line.lineAmount, 0);
  const taxed = sum(false);
  const taxFreeAmount = sum(true);
  const vatAmount = Math.floor(taxed / 11);
  return {
    itemsAmount: taxed + taxFreeAmount,
    paymentAmount: taxed + taxFreeAmount,
    taxableAmount: taxed - vatAmount,
    vatAmount,
    taxFreeAmount,
  };
}

/**
 * 점포의 도착 최소 시간(ORD-17). 설정 행이 없으면 0(「지금」)으로 본다 — 설정이 없으면 어차피 주문을 받지 않는 점포다.
 * 결제 전 확인과 점포 정보가 함께 쓴다.
 */
export function minPickupMinutesOf(
  setting: Pick<PickupStoreSetting, 'minPickupMinutes'> | null,
): number {
  return setting?.minPickupMinutes ?? 0;
}

/** 예상 픽업시간 — 앱의 여섯 칸 중 하나이고 점포의 도착 최소 시간 이상이다 (ORD-17). */
export function isPickupMinutesAllowed(
  minutes: number,
  minPickupMinutes: number,
): boolean {
  return PICKUP_MINUTES.includes(minutes) && minutes >= minPickupMinutes;
}

/** 점포가 지금 새 주문을 받는지 — 주문받기 ON 이고 연결 신호가 30초 안이다 (ORD-07). */
export function isTakingOrders(
  setting: Pick<
    PickupStoreSetting,
    'isAcceptingOrders' | 'lastHeartbeatAt'
  > | null,
  now: Date,
): boolean {
  return (
    !!setting?.isAcceptingOrders &&
    !!setting.lastHeartbeatAt &&
    now.getTime() - setting.lastHeartbeatAt.getTime() <= HEARTBEAT_MS
  );
}

/** 주문번호 = YYMMDD + 점포코드에서 ST 를 뗀 6자리 + 순번 4자리 (ORD-15). */
export function orderNumberOf(
  businessDate: Date,
  storeCode: string,
  sequence: number,
): string {
  const yymmdd = businessDate.toISOString().slice(2, 10).replaceAll('-', '');
  return `${yymmdd}${storeCode.slice(2)}${String(sequence).padStart(4, '0')}`;
}

/** 그 영업일에 쓰는 픽업번호 번호대 [시작, 끝] (ORD-16). */
export function pickupNumberRangeOf(
  setting: Pick<
    PickupStoreSetting,
    | 'pickupNumberStart'
    | 'pickupNumberEnd'
    | 'nextPickupNumberStart'
    | 'nextPickupNumberEnd'
    | 'nextPickupNumberDate'
  >,
  businessDate: Date,
): [number, number] {
  return setting.nextPickupNumberDate &&
    setting.nextPickupNumberDate <= businessDate
    ? [setting.nextPickupNumberStart!, setting.nextPickupNumberEnd!]
    : [setting.pickupNumberStart, setting.pickupNumberEnd];
}

/** 주문의 마지막 변경 시각 — 받는 쪽이 오래된 변경을 버리는 기준이라 늘 앞 값보다 늦어야 한다 (ORD-13). */
export function nextUpdatedAt(previous: Date, now: Date): Date {
  return new Date(Math.max(now.getTime(), previous.getTime() + 1));
}
