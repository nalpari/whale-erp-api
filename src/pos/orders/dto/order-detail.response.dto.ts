import { OmitType } from '@nestjs/swagger';
import {
  StoreOrderCustomerDto,
  StoreOrderDto,
  StoreOrderItemDto,
  StoreOrderItemOptionDto,
  StoreOrderPaymentDto,
} from '../../../pickup/store-orders/dto/store-order.response.dto';

// 처리할 주문 · SSE 와 같은 공용 주문 모양(StoreOrderDto)에 상세에만 필요한 칸을 더한다 (2026-12-31 결정).

export class PosOrderCustomerDto extends StoreOrderCustomerDto {
  /** 이 점포의 누적 주문 수 — 이 주문 결제 시각까지, 취소 · 환불 제외 (HST-08). 이 주문이 취소면 자신도 세지 않아 0 일 수 있다 */
  orderCount: number;
}

export class PosOrderItemOptionDto extends StoreOrderItemOptionDto {
  optionSetName: string;
  /** 이 옵션이 메뉴 1개에 실제로 더한 금액(원). priceAmount × quantity 가 아니다 (MNU-05) */
  addedAmount: number;
}

export class PosOrderItemDto extends OmitType(StoreOrderItemDto, [
  'options',
] as const) {
  /** 메뉴 1개의 옵션 금액 합(원). unitPriceAmount 에 이미 들어 있다 */
  optionsAmount: number;
  options: PosOrderItemOptionDto[];
}

export class PosOrderCardDto {
  cardName: string | null;
  /** 이니시스가 가린 카드번호 */
  maskedNumber: string | null;
  /** 0 은 일시불, null 은 모름 */
  installmentMonths: number | null;
  acquirerName: string | null;
}

export class PosOrderPaymentDto extends StoreOrderPaymentDto {
  /** 카드가 아니거나 대사로 확정한 결제면 null 일 수 있다 */
  approvalNumber: string | null;
  /** 승인 시각(한국 시각 +09:00). 대사로 확정한 결제는 인증 시각 */
  approvedAt: string | null;
  tid: string | null;
  /** method 가 CARD 일 때만. 대사로 확정한 결제는 안의 칸이 모두 null */
  card: PosOrderCardDto | null;
}

/** 영수증의 점포 정보 — 주문 시점 값 */
export class PosOrderReceiptStoreDto {
  storeName: string;
  storePhone: string | null;
  storeAddress: string | null;
  bizRegistrationNumber: string | null;
  bizCeoName: string | null;
}

export class PosOrderDetailDto extends OmitType(StoreOrderDto, [
  'customer',
  'items',
  'payment',
] as const) {
  customer: PosOrderCustomerDto;
  items: PosOrderItemDto[];
  payment: PosOrderPaymentDto;
  receiptStore: PosOrderReceiptStoreDto;
}
