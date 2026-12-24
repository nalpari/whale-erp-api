// 매장 프로그램이 보는 주문 — 12월 11일 매장 주문 API 초안(git 기록)의 StoreOrder. 시각은 모두 한국 시각 +09:00 · 밀리초(/pickup/pos 규칙).
import { ApiProperty } from '@nestjs/swagger';
import {
  $Enums,
  type PickupPaymentMethod,
  type PickupRemakeFaultType,
} from '@prisma/client';

/** 매장 프로그램에 주는 상태 — 결제 대기 · 결제 실패 주문은 주지 않는다 (ORD-01). */
export const STORE_ORDER_STATUSES = [
  'WAITING_ACCEPTANCE',
  'PREPARING',
  'READY',
  'PICKED_UP',
  'STORE_CANCELED',
  'CUSTOMER_CANCELED',
  'REFUNDED',
] as const;
export type StoreOrderStatus = (typeof STORE_ORDER_STATUSES)[number];

export class StoreOrderCustomerDto {
  /** 가린 이름 (예: 박*준) */
  maskedName: string;
  /** 휴대전화 끝 4자리 */
  phoneLast4: string;
}

export class StoreOrderItemOptionDto {
  optionName: string;
  /** 옵션 수량 */
  quantity: number;
  /** 옵션 1개의 추가 가격(원) */
  priceAmount: number;
}

export class StoreOrderItemDto {
  /** 메뉴 줄 ID — 재제조할 메뉴를 가리킬 때 쓴다 */
  orderItemId: number;
  menuName: string;
  quantity: number;
  /** 옵션 가격을 더한 1개 가격(원) */
  unitPriceAmount: number;
  /** 줄 금액 = unitPriceAmount × quantity(원) */
  lineAmount: number;
  /** 면세 메뉴인지 */
  isTaxFree: boolean;
  options: StoreOrderItemOptionDto[];
}

export class StoreOrderAmountsDto {
  /** 주문금액(메뉴 줄 합계) */
  orderAmount: number;
  /** 할인 금액. 1차에는 늘 0 */
  discountAmount: number;
  /** 결제금액 */
  paymentAmount: number;
  /** 과세 금액(공급가액) */
  supplyAmount: number;
  /** 부가세 */
  vatAmount: number;
  /** 면세 금액 */
  taxFreeAmount: number;
}

export class StoreOrderPaymentDto {
  @ApiProperty({
    enum: $Enums.PickupPaymentMethod,
    enumName: 'PickupPaymentMethod',
  })
  method: PickupPaymentMethod;
}

export class StoreOrderCancellationDto {
  canceledAt: string;
  /** STORE 매장 · AUTO 미접수 자동 취소 · CUSTOMER 고객 */
  canceledBy: 'STORE' | 'AUTO' | 'CUSTOMER';
  reason: string;
}

export class StoreOrderRemakeItemDto {
  orderItemId: number;
  quantity: number;
}

export class StoreOrderRemakeDto {
  remakeId: number;
  createdAt: string;
  reason: string;
  @ApiProperty({
    enum: $Enums.PickupRemakeFaultType,
    enumName: 'RemakeFaultType',
  })
  faultType: PickupRemakeFaultType;
  items: StoreOrderRemakeItemDto[];
}

export class StoreOrderDto {
  orderId: number;
  /** 주문번호 16자리 */
  orderNumber: string;
  pickupNumber: number;
  @ApiProperty({ enum: STORE_ORDER_STATUSES, enumName: 'StoreOrderStatus' })
  status: StoreOrderStatus;
  paidAt: string;
  /** 도착 예정 시각 = 결제 시각 + 고객이 선택한 분 */
  arrivalAt: string;
  /** 접수대기일 때만 — 미접수 자동 취소 예정 시각 */
  autoCancelAt: string | null;
  acceptedAt: string | null;
  readyAt: string | null;
  /** 픽업 시각. 완료 취소하면 지워진다 */
  pickedUpAt: string | null;
  /** 픽업완료일 때만 — 점포 취소 · 재제조를 받는 마지막 시각 */
  claimDeadlineAt: string | null;
  /** 마지막 변경 시각. 이 값이 더 오래된 변경은 버린다 */
  updatedAt: string;
  requestNote: string | null;
  customer: StoreOrderCustomerDto;
  items: StoreOrderItemDto[];
  amounts: StoreOrderAmountsDto;
  payment: StoreOrderPaymentDto;
  /** 환불 완료 시각 — 상태가 REFUNDED 일 때만 */
  refundedAt: string | null;
  /** 취소된 주문만 */
  cancellation: StoreOrderCancellationDto | null;
  /** 재제조 기록. 오래된순 */
  remakes: StoreOrderRemakeDto[];
}

/** 상태 변경 거절 · 오류 본문 — 매장 프로그램은 `code` 로 가르고, 409 면 `order`(지금 주문)로 화면을 맞춘다. */
export class StoreOrderErrorResponseDto {
  statusCode: number;
  message: string;
  error: string;
  /**
   * 409: ORDER_ALREADY_PROCESSED · ORDER_ALREADY_CANCELED · CUSTOMER_ALREADY_CANCELED · PICKUP_UNDO_EXPIRED · CLAIM_DEADLINE_PASSED ·
   * IDEMPOTENCY_KEY_IN_USE, 404: ORDER_NOT_FOUND, 400: INVALID_REMAKE_ITEMS · IDEMPOTENCY_KEY_REQUIRED, 422: IDEMPOTENCY_KEY_MISMATCH
   */
  code: string;
  /** 거절(409) 때 지금 주문. 키 처리 중(IDEMPOTENCY_KEY_IN_USE)에는 없다 */
  order?: StoreOrderDto;
}

/** SSE `data:` 한 줄 — `id:` 는 eventId, `event:` 는 `order` 다 (S-SYEVNT). */
export class StoreOrderEventDto {
  /** 겹치지 않는 이벤트 ID — 매장 프로그램이 중복을 거른다 */
  @ApiProperty({ format: 'uuid' })
  eventId: string;
  /** ORDER_CREATED 새 주문(결제 승인) · ORDER_UPDATED 주문 변경(상태 변경 · 취소 · 환불 완료 · 재제조) */
  kind: 'ORDER_CREATED' | 'ORDER_UPDATED';
  orderId: number;
  /** 보낼 때의 주문 상태 — 환불이 끝났으면 REFUNDED */
  @ApiProperty({ enum: STORE_ORDER_STATUSES, enumName: 'StoreOrderStatus' })
  status: StoreOrderStatus;
  /** 이벤트를 만든 시각 */
  occurredAt: string;
  order: StoreOrderDto;
}

export class ActiveStoreOrderListDto {
  items: StoreOrderDto[];
  total: number;
  /** 응답을 만든 서버 시각 */
  serverTime: string;
}
