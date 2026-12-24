import type { Prisma } from '@prisma/client';
import type {
  StoreOrderDto,
  StoreOrderStatus,
} from './dto/store-order.response.dto';
import { claimDeadlineOf, maskCustomerName } from './store-order-rules';

export const STORE_ORDER_INCLUDE = {
  items: {
    orderBy: { pickupOrderItemId: 'asc' },
    include: { options: { orderBy: { pickupOrderItemOptionId: 'asc' } } },
  },
  claims: {
    where: { claimType: 'REMAKE' },
    orderBy: { pickupClaimId: 'asc' },
    include: { items: { orderBy: { pickupClaimItemId: 'asc' } } },
  },
  payments: { where: { status: 'APPROVED' } },
  refund: true,
} satisfies Prisma.PickupOrderInclude;

export type StoreOrderRow = Prisma.PickupOrderGetPayload<{
  include: typeof STORE_ORDER_INCLUDE;
}>;

const CANCELED_BY = {
  STORE: 'STORE',
  SYSTEM: 'AUTO',
  CUSTOMER: 'CUSTOMER',
} as const;

const iso = (at: Date | null) => at?.toISOString() ?? null;

/** 결제가 끝난 주문만 넣는다 — 번호 · 결제 시각은 그때 함께 생긴다(CHECK pickup_orders_paid_check). */
export function toStoreOrder(order: StoreOrderRow): StoreOrderDto {
  return {
    orderId: order.pickupOrderId,
    orderNumber: order.orderNumber!,
    pickupNumber: order.pickupNumber!,
    // 환불이 끝난 취소 주문은 「환불」로 준다 (ORD-01)
    status:
      order.refund?.status === 'COMPLETED'
        ? 'REFUNDED'
        : (order.status as StoreOrderStatus),
    paidAt: order.paidAt!.toISOString(),
    arrivalAt: order.arrivalAt!.toISOString(),
    autoCancelAt:
      order.status === 'WAITING_ACCEPTANCE' ? iso(order.autoCancelAt) : null,
    acceptedAt: iso(order.acceptedAt),
    readyAt: iso(order.readyAt),
    pickedUpAt: iso(order.pickedUpAt),
    claimDeadlineAt: iso(claimDeadlineOf(order)),
    updatedAt: order.updatedAt.toISOString(),
    requestNote: order.requestNote,
    customer: {
      maskedName: maskCustomerName(order.customerName),
      phoneLast4: order.customerPhone.slice(-4),
    },
    items: order.items.map((item) => ({
      orderItemId: item.pickupOrderItemId,
      menuName: item.productName,
      quantity: item.quantity,
      unitPriceAmount: item.unitPriceAmount + item.optionsAmount,
      lineAmount: item.lineAmount,
      isTaxFree: item.isTaxFree,
      options: item.options.map((option) => ({
        optionName: option.optionName,
        quantity: option.quantity,
        priceAmount: option.extraPriceAmount,
      })),
    })),
    amounts: {
      orderAmount: order.itemsAmount,
      discountAmount: order.discountAmount,
      paymentAmount: order.paymentAmount,
      supplyAmount: order.taxableAmount,
      vatAmount: order.vatAmount,
      taxFreeAmount: order.taxFreeAmount,
    },
    payment: { method: order.payments[0].method },
    refundedAt: iso(order.refund?.completedAt ?? null),
    cancellation: order.canceledAt
      ? {
          canceledAt: order.canceledAt.toISOString(),
          canceledBy: CANCELED_BY[order.cancelActor!],
          reason: order.cancelReason!,
        }
      : null,
    remakes: order.claims.map((claim) => ({
      remakeId: claim.pickupClaimId,
      createdAt: claim.createdAt.toISOString(),
      reason: claim.reason,
      faultType: claim.faultType!,
      items: claim.items.map((item) => ({
        orderItemId: item.pickupOrderItemId,
        quantity: item.quantity,
      })),
    })),
  };
}
