import type { PickupStoreSetting, Prisma } from '@prisma/client';

/**
 * 점포의 설정 행(pickup_store_settings)을 잠그고 읽는다. 행이 없으면 만든다. 주문 설정 저장 · 연결 신호 · 종료가 이 행에서
 * 차례를 지킨다 — 잠금 순서는 설정 행 → PC 행(pos_devices) → 접속 행(pos_sessions)이다.
 */
export async function lockStoreSetting(
  tx: Prisma.TransactionClient,
  storeId: number,
): Promise<PickupStoreSetting> {
  // 잠글 행을 먼저 만든다. 두 PC 가 함께 처음 저장해도 ON CONFLICT DO NOTHING 이라 뒤 요청은 앞 커밋을 기다린다.
  await tx.pickupStoreSetting.createMany({
    data: { storeId },
    skipDuplicates: true,
  });
  await tx.$queryRaw`SELECT 1 FROM pickup_store_settings WHERE store_id = ${storeId} FOR UPDATE`;
  return tx.pickupStoreSetting.findUniqueOrThrow({ where: { storeId } });
}
