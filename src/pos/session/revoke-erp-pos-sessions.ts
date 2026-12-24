import { PosSessionRevokeReason, Prisma } from '@prisma/client';

/**
 * 웨일ERP 계정들의 매장 프로그램 접속을 끝낸다. 비밀번호 변경 · 초기화와 회원 탈퇴 트랜잭션에서 부른다(미사용 · 삭제는 부르지 않고 재발급에서 끝난다).
 * 비밀번호 변경 · 초기화는 관리자 웹 접속(admin_sessions)은 유지하고 이것만 끝낸다. 탈퇴만 둘 다 끝낸다. 점포번호 계정 접속은 관리자 계정이 없어 걸리지 않는다.
 */
export async function revokeErpPosSessions(
  tx: Pick<Prisma.TransactionClient, 'posSession'>,
  adminAccountIds: number[],
  revokeReason: PosSessionRevokeReason,
  revokedAt: Date,
): Promise<void> {
  await tx.posSession.updateMany({
    where: { adminAccountId: { in: adminAccountIds }, revokedAt: null },
    data: { revokedAt, revokeReason },
  });
}
