import type { PickupStoreSetting } from '@prisma/client';

/**
 * 화면의 영업중과 「켜져 있는 매장 PC」는 연결 신호 1분 기준이다. 결제를 막는 isTakingOrders(30초)와 따로 둔다 (ORD-07).
 */
export const OPEN_HEARTBEAT_MS = 60_000;

/** 고객 화면의 영업중 / 준비중 — 주문받기 ON 이고 연결 신호가 1분 안이다 (ORD-07 · SMN-06). */
export function isOpenForBusiness(
  setting: Pick<
    PickupStoreSetting,
    'isAcceptingOrders' | 'lastHeartbeatAt'
  > | null,
  now: Date,
): boolean {
  return (
    !!setting?.isAcceptingOrders &&
    !!setting.lastHeartbeatAt &&
    now.getTime() - setting.lastHeartbeatAt.getTime() <= OPEN_HEARTBEAT_MS
  );
}
