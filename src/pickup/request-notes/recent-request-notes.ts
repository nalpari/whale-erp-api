import type { Prisma } from '@prisma/client';

/** 회원마다 두는 최근 요청사항 수 (S-PRNOTE). */
export const MAX_RECENT_REQUEST_NOTES = 5;

/**
 * 결제가 승인된 주문의 요청사항을 최근 요청사항 맨 위에 넣는다 (S-PRNOTE). 같은 글이 있으면 그 줄을 맨 위로 올리고, 5개를 넘는
 * 옛 줄은 삭제한다. 승인과 같은 트랜잭션에서 부른다.
 *
 * 회원 행이 없으면 아무것도 하지 않는다 — 외래키 오류로 승인 저장이 실패해 망취소되면 안 된다.
 */
export async function rememberRequestNote(
  tx: Prisma.TransactionClient,
  customerId: number,
  note: string,
  usedAt: Date,
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO pickup_recent_request_notes (customer_id, note, used_at)
    SELECT customer_id, ${note}, ${usedAt} FROM customers WHERE customer_id = ${customerId}
    ON CONFLICT (customer_id, note) DO UPDATE SET used_at = EXCLUDED.used_at`;
  await tx.$executeRaw`
    DELETE FROM pickup_recent_request_notes
    WHERE customer_id = ${customerId}
      AND pickup_recent_request_note_id NOT IN (
        SELECT pickup_recent_request_note_id FROM pickup_recent_request_notes
        WHERE customer_id = ${customerId}
        ORDER BY used_at DESC, pickup_recent_request_note_id DESC
        LIMIT ${MAX_RECENT_REQUEST_NOTES}
      )`;
}
