// 고객 앱이 받는 주문 생성 응답 (S-PYCHCK · S-OCAPPR). 시각은 ISO 8601(UTC, 밀리초).
import type { LineIssue } from '../order-rules';

/** 장바구니 전체가 걸린 까닭 — 줄마다 걸린 것은 lines 에 있다. */
export type OrderIssue =
  | 'STORE_NOT_ACCEPTING'
  | 'PICKUP_MINUTES_UNAVAILABLE'
  | 'CART_FULL'
  | 'ZERO_AMOUNT'
  /** 결제할 수 있는 가장 적은 금액(1,000원)보다 적다 */
  | 'BELOW_MINIMUM_AMOUNT'
  /** 결제할 수 있는 가장 큰 금액(999,999,999원 — 이니시스 9자리)보다 크다 */
  | 'ABOVE_MAXIMUM_AMOUNT';

export class OrderCheckLineDto {
  productId: number;
  /** 비었으면 그대로 주문할 수 있는 줄 */
  issues: LineIssue[];
  /** 지금 가격으로 셈한 줄 금액(원). 셈할 수 없으면 null */
  lineAmount: number | null;
}

export class OrderCheckDto {
  isOrderable: boolean;
  issues: OrderIssue[];
  /** 점포의 지금 도착 최소 시간(분) — 앱은 여섯 칸 중 이 값 이상만 보인다 */
  minPickupMinutes: number;
  /** 지금 가격으로 셈한 결제 금액(원). 셈할 수 없는 줄이 있으면 null */
  paymentAmount: number | null;
  /** 보낸 순서 그대로. 앱에 보이지 않는 점포면 비어 있다 */
  lines: OrderCheckLineDto[];
}

export class CreatedOrderDto {
  orderId: number;
  paymentAmount: number;
}

export class PaidOrderDto {
  orderId: number;
  orderNumber: string;
  pickupNumber: number;
  /** 도착 예정 시각 = 결제 시각 + 선택한 분 */
  arrivalAt: string;
}

export class CanceledOrderDto {
  orderId: number;
  canceledAt: string;
}

/** 409 ORDER_CHECK_FAILED — 주문을 만들 때 다시 확인한 결과가 걸렸다 */
export class OrderCheckFailedResponseDto {
  statusCode: number;
  error: string;
  /** ORDER_CHECK_FAILED */
  code: string;
  message: string;
  /** 결제 전 확인과 같은 모양 */
  check: OrderCheckDto;
}
