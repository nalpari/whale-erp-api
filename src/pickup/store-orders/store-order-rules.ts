import type { PickupOrderStatus } from '@prisma/client';

/** 매장 프로그램이 주문에 보내는 요청 (S-SYCHNG). */
export type StoreAction =
  | 'ACCEPT'
  | 'READY'
  | 'PICKUP'
  | 'UNDO_PICKUP'
  | 'REJECT'
  | 'CANCEL'
  | 'REMAKE';

export type StoreOrderRejectionCode =
  | 'CUSTOMER_ALREADY_CANCELED'
  | 'ORDER_ALREADY_CANCELED'
  | 'ORDER_ALREADY_PROCESSED'
  | 'PICKUP_UNDO_EXPIRED'
  | 'CLAIM_DEADLINE_PASSED';

/** 완료 취소를 받는 시간. 매장 프로그램은 5초만 버튼을 보이고 나머지는 전송 지연 여유다 (ORD-02). */
const PICKUP_UNDO_MS = 10_000;
/** 픽업완료 뒤 점포 취소 · 재제조를 받는 시간 (ORD-04 · ORD-05). */
const CLAIM_WINDOW_MS = 30 * 60_000;

/** 요청마다 받는 상태와 바뀐 뒤 상태. 재제조는 상태를 바꾸지 않는다. */
export const STORE_ACTIONS: Record<
  StoreAction,
  { from: PickupOrderStatus[]; to: PickupOrderStatus | null }
> = {
  ACCEPT: { from: ['WAITING_ACCEPTANCE'], to: 'PREPARING' },
  READY: { from: ['PREPARING'], to: 'READY' },
  PICKUP: { from: ['READY'], to: 'PICKED_UP' },
  UNDO_PICKUP: { from: ['PICKED_UP'], to: 'READY' },
  REJECT: { from: ['WAITING_ACCEPTANCE'], to: 'STORE_CANCELED' },
  CANCEL: { from: ['PREPARING', 'READY', 'PICKED_UP'], to: 'STORE_CANCELED' },
  REMAKE: { from: ['READY', 'PICKED_UP'], to: null },
};

type JudgedOrder = { status: PickupOrderStatus; pickedUpAt: Date | null };

/** 픽업완료 주문의 점포 취소 · 재제조 마감. 픽업완료가 아니면 null. */
export function claimDeadlineOf(order: JudgedOrder): Date | null {
  return order.status === 'PICKED_UP' && order.pickedUpAt
    ? new Date(order.pickedUpAt.getTime() + CLAIM_WINDOW_MS)
    : null;
}

/** 받을 수 있으면 null, 아니면 거절 코드. 여럿에 걸리면 위에서부터 첫 번째다 (초안 StoreOrderRejectionCode). */
export function judgeStoreAction(
  action: StoreAction,
  order: JudgedOrder,
  now: Date,
): StoreOrderRejectionCode | null {
  if (order.status === 'CUSTOMER_CANCELED') return 'CUSTOMER_ALREADY_CANCELED';
  if (order.status === 'STORE_CANCELED') return 'ORDER_ALREADY_CANCELED';
  if (!STORE_ACTIONS[action].from.includes(order.status))
    return 'ORDER_ALREADY_PROCESSED';

  const deadline = claimDeadlineOf(order);
  if (!deadline || !order.pickedUpAt) return null;
  if (action === 'UNDO_PICKUP')
    return now.getTime() > order.pickedUpAt.getTime() + PICKUP_UNDO_MS
      ? 'PICKUP_UNDO_EXPIRED'
      : null;
  return now > deadline ? 'CLAIM_DEADLINE_PASSED' : null;
}

/** 주문의 마지막 변경 시각 — 받는 쪽이 오래된 변경을 버리는 기준이라 늘 앞 값보다 늦어야 한다 (ORD-13). */
export function nextUpdatedAt(previous: Date, now: Date): Date {
  return new Date(Math.max(now.getTime(), previous.getTime() + 1));
}

/** 매장 프로그램에 주는 가린 이름 — 박민준 → 박*준 (ORD-20). */
export function maskCustomerName(name: string): string {
  const letters = Array.from(name);
  if (letters.length === 1) return '*';
  if (letters.length === 2) return `${letters[0]}*`;
  return `${letters[0]}${'*'.repeat(letters.length - 2)}${letters.at(-1)}`;
}
