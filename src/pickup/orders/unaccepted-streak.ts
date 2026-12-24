import type { Prisma } from '@prisma/client';

/** 미접수 자동 취소가 이만큼 이어지면 주문받기를 끈다 (ORD-06). */
export const MAX_UNACCEPTED_STREAK = 2;

// 두 함수 모두 SQL 로 바로 고친다 — Prisma 의 update 는 @updatedAt 인 pickup_store_settings.updated_at 을 바꾸는데, 그 칸은
// 매장 프로그램이 「주문 설정을 마지막으로 고친 시각」으로 쓴다(2026-12-24 노영주). 주문받기를 다시 켤 때 횟수 · 이유를 비우는
// 것은 매장 프로그램 쪽이 한다.

/** 점포가 주문을 접수했다 — 미접수 횟수를 0 부터 다시 센다. */
export async function resetUnacceptedStreak(
  tx: Prisma.TransactionClient,
  storeId: number,
): Promise<void> {
  // 횟수로 거르지 않는다 — `unaccepted_streak <> 0` 을 걸면 커밋된 값이 0 인 행은 잠금을 기다리지 않고 건너뛰어, 커밋 중인
  // 자동 취소가 올린 1 이 접수 뒤에도 남는다. 조건 없이 고쳐야 그 자동 취소를 기다렸다가 0 으로 만든다
  await tx.$executeRaw`UPDATE pickup_store_settings SET unaccepted_streak = 0 WHERE store_id = ${storeId}`;
}

/**
 * 미접수로 자동 취소됐다 — 이어진 횟수가 2건이 되면 주문받기를 끄고 이유를 남긴다. 사람이 이미 꺼 두었으면 횟수만 센다.
 */
export async function countUnaccepted(
  tx: Prisma.TransactionClient,
  storeId: number,
): Promise<void> {
  const [row] = await tx.$queryRaw<{ streak: number }[]>`
    UPDATE pickup_store_settings SET unaccepted_streak = unaccepted_streak + 1
    WHERE store_id = ${storeId}
    RETURNING unaccepted_streak AS streak`;
  if (!row || row.streak < MAX_UNACCEPTED_STREAK) return;
  await tx.$executeRaw`
    UPDATE pickup_store_settings SET is_accepting_orders = false, auto_off_reason = 'UNACCEPTED_STREAK'
    WHERE store_id = ${storeId} AND is_accepting_orders`;
}
