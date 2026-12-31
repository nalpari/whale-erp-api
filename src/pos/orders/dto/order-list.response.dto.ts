import { ApiProperty } from '@nestjs/swagger';
import {
  STORE_ORDER_STATUSES,
  type StoreOrderStatus,
} from '../../../pickup/store-orders/dto/store-order.response.dto';
import type { PosOrderTab } from './order-list.query.dto';

export class PosOrderListItemDto {
  orderId: number;
  /** 주문번호 16자리 */
  orderNumber: string;
  pickupNumber: number;
  /** 환불이 끝난 취소 주문은 REFUNDED */
  @ApiProperty({ enum: STORE_ORDER_STATUSES, enumName: 'StoreOrderStatus' })
  status: StoreOrderStatus;
  /** 가린 이름 (예: 박*준) */
  maskedCustomerName: string;
  menuNames: string[];
  paymentAmount: number;
  /** 결제 시각(한국 시각 +09:00) */
  paidAt: string;
}

/** 기간 · 검색 기준 탭별 건수. CANCELED 는 매장취소 · 고객취소 · 환불 */
export class PosOrderCountsDto implements Record<PosOrderTab, number> {
  ALL: number;
  WAITING_ACCEPTANCE: number;
  PREPARING: number;
  READY: number;
  PICKED_UP: number;
  CANCELED: number;
}

export class PosOrderSummaryDto {
  /** 이 탭의 결제금액 합. CANCELED 탭만 취소 · 환불 금액이고, 그 밖은 취소 · 환불을 뺀다(원) */
  amount: number;
  /** 합계에서 뺀 취소 · 환불 건수. ALL 탭만, 그 밖은 0 */
  excludedCancelCount: number;
}

export class PosOrderListResponseDto {
  items: PosOrderListItemDto[];
  /** 이 탭의 건수 */
  total: number;
  counts: PosOrderCountsDto;
  summary: PosOrderSummaryDto;
}
