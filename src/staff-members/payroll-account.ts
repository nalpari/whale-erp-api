import type { Logger } from '@nestjs/common';
import { bankNameOf } from '../common/bank-name';
import {
  decryptPersonalData,
  staffTaxProfileAad,
} from '../common/personal-data-cipher';
import type { PrismaService } from '../prisma/prisma.service';
import type { StaffMemberPayrollAccountDto } from './dto/staff-member-summary.response.dto';

/** 급여 계좌 칸 묶음 — 직원 상세 근로계약 요약과 급여명세서 상세가 같이 싣는다 */
export type PayrollAccountFields = {
  payrollAccount: StaffMemberPayrollAccountDto | null;
  payrollAccountUnavailable: boolean;
};

/** 급여 계좌를 보이지 않을 때(볼 수 없는 관리자 · 신고 정보 없음) */
export const NO_PAYROLL_ACCOUNT: PayrollAccountFields = {
  payrollAccount: null,
  payrollAccountUnavailable: false,
};
/** 신고 정보는 있지만 풀 수 없을 때(키 없음 · 복호화 실패, WHALEERP-758) */
const PAYROLL_ACCOUNT_UNAVAILABLE: PayrollAccountFields = {
  payrollAccount: null,
  payrollAccountUnavailable: true,
};

/**
 * 신고 정보의 급여 계좌 — 은행 이름 · 계좌번호 전체(하이픈 없음, 가리지 않음, 2026-10-29 노영주). 신고 정보가 없으면 null.
 * 급여 지급 방식과 상관없이 준다. 키가 없거나 풀 수 없으면 계좌만 null · payrollAccountUnavailable true 로 둔다 — 근로계약 상세의
 * 신고 정보(UNAVAILABLE)와 같다(WHALEERP-758). 계좌번호는 로그 · 오류에 남기지 않는다.
 *
 * 볼 수 있는지(AdminScopeService.canManageStaffAccount)는 부르는 쪽이 먼저 가른다 — 볼 수 없으면 이 함수를 부르지 않아 신고 정보를
 * 읽지도 풀지도 않는다(재영 2026-10-29). 직원 상세 근로계약 요약(WHALEERP-183)이 쓰던 것을 급여명세서 상세(2026-11-30)와 함께 쓰려고 옮겼다.
 */
export async function readPayrollAccount(
  prisma: PrismaService,
  key: Buffer | null,
  staffMemberId: number,
  logger: Logger,
): Promise<PayrollAccountFields> {
  const profile = await prisma.staffTaxProfile.findUnique({
    where: { staffMemberId },
    select: { bankCode: true, payrollAccountNumberEncrypted: true },
  });
  if (!profile) return NO_PAYROLL_ACCOUNT;
  if (!key) {
    logger.error(
      `PERSONAL_DATA_ENCRYPTION_KEY 가 비어 신고 정보를 풀 수 없습니다 — staffMemberId=${staffMemberId}`,
    );
    return PAYROLL_ACCOUNT_UNAVAILABLE;
  }
  let accountNumber: string;
  try {
    accountNumber = decryptPersonalData(
      key,
      profile.payrollAccountNumberEncrypted,
      staffTaxProfileAad('payroll_account_number_encrypted', staffMemberId),
    );
  } catch (err) {
    logger.error(
      `신고 정보를 풀 수 없습니다 — staffMemberId=${staffMemberId} 칸=payroll_account_number_encrypted: ${(err as Error).message}`,
      (err as Error).stack,
    );
    return PAYROLL_ACCOUNT_UNAVAILABLE;
  }
  return {
    payrollAccount: {
      bankName: await bankNameOf(prisma, profile.bankCode),
      accountNumber,
    },
    payrollAccountUnavailable: false,
  };
}
