import type {
  PickupClaimType,
  PickupOrder,
  PickupOrderActor,
  Prisma,
} from '@prisma/client';
import type { RefundsService } from '../refunds/refunds.service';
import { nextUpdatedAt } from '../store-orders/store-order-rules';

/**
 * 접수대기 주문을 취소로 넘긴다 — 클레임 · 환불 · 이력 · 이벤트를 함께 남긴다. 주문 행을 잠그고 상태를 확인한 트랜잭션에서 부른다.
 * 점포 거부 · 취소는 중복 방지 키와 함께 처리하므로 StoreOrdersService 에 따로 있다.
 */
export async function cancelWaitingOrder(
  tx: Prisma.TransactionClient,
  refunds: RefundsService,
  order: PickupOrder,
  by: {
    toStatus: 'CUSTOMER_CANCELED' | 'STORE_CANCELED';
    actor: PickupOrderActor;
    claimType: PickupClaimType;
    reason: string;
  },
): Promise<PickupOrder> {
  const { pickupOrderId, storeId } = order;
  const { toStatus, actor, claimType, reason } = by;
  const now = new Date();
  const { pickupClaimId } = await tx.pickupClaim.create({
    data: { pickupOrderId, claimType, actor, reason, createdAt: now },
  });
  await refunds.request(tx, order, pickupClaimId, now);
  await tx.pickupOrderStatusHistory.create({
    data: {
      pickupOrderId,
      fromStatus: order.status,
      toStatus,
      actor,
      reason,
      changedAt: now,
    },
  });
  await tx.pickupOrderEvent.create({
    data: {
      pickupOrderId,
      storeId,
      kind: 'ORDER_UPDATED',
      status: toStatus,
      createdAt: now,
    },
  });
  return tx.pickupOrder.update({
    where: { pickupOrderId },
    data: {
      status: toStatus,
      canceledAt: now,
      cancelActor: actor,
      cancelReason: reason,
      updatedAt: nextUpdatedAt(order.updatedAt, now),
    },
  });
}
