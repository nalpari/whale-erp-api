import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { BATCH_JOB } from '../../batch/batch-job-names';
import { BatchLockService } from '../../batch/batch-lock.service';
import { addMonths, kstDayStart, kstToday } from '../../staff-members/kst-date';
import { CODE_WINDOW_MS } from './customer-password-reset.service';

const LOGIN_HISTORY_MONTHS = 3;

/**
 * 보존 기간이 지난 고객 기록을 삭제한다 — 로그인 기록 3개월, 끝난 접속, 하루 지난 인증번호 · 아이디 찾기 횟수.
 * 탈퇴한 회원의 행은 거래와 로그인 기록이 모두 없어지면 삭제한다(MBR-37). 삭제한 수를 돌려준다.
 */
export async function purgeCustomerRecords(
  tx: Prisma.TransactionClient,
  now: Date = new Date(),
): Promise<number> {
  const dayAgo = new Date(now.getTime() - CODE_WINDOW_MS);
  const histories = await tx.customerLoginHistory.deleteMany({
    where: {
      attemptedAt: {
        lt: kstDayStart(addMonths(kstToday(now), -LOGIN_HISTORY_MONTHS)),
      },
    },
  });
  // 인증번호 → 접속 순서로 잠근다. 비밀번호 변경 · 탈퇴와 같아야 교착이 없다.
  const codes = await tx.customerPasswordResetCode.deleteMany({
    where: { issuedAt: { lt: dayAgo } },
  });
  const sessions = await tx.customerSession.deleteMany({
    where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: dayAgo } }] },
  });
  const finds = await tx.customerEmailFindAttempt.deleteMany({
    where: { updatedAt: { lt: dayAgo } },
  });
  const customers = await tx.$executeRaw`
    DELETE FROM customers c
    WHERE c.status = 'WITHDRAWN'
      AND NOT EXISTS (SELECT 1 FROM pickup_orders o WHERE o.customer_id = c.customer_id)
      AND NOT EXISTS (SELECT 1 FROM customer_login_histories h WHERE h.customer_id = c.customer_id)`;
  return (
    histories.count + sessions.count + codes.count + finds.count + customers
  );
}

@Injectable()
export class CustomerPurgeScheduler {
  constructor(private readonly lock: BatchLockService) {}

  @Cron('0 50 3 * * *', {
    name: BATCH_JOB.PICKUP_CUSTOMER_PURGE,
    timeZone: 'Asia/Seoul',
  })
  async purge(): Promise<void> {
    await this.lock.runExclusive(BATCH_JOB.PICKUP_CUSTOMER_PURGE, (tx) =>
      purgeCustomerRecords(tx),
    );
  }
}
