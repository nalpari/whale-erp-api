import type { Prisma } from '@prisma/client';
import { kstToday } from '../staff-members/kst-date';
import {
  ADMIN_TERMS_COLUMNS,
  ADMIN_TERMS_TYPES,
  type AdminTermsType,
  isAdminTermsType,
} from '../terms-versions/terms-version-rules';

// 유형 · 칸 대응표는 전환 배치와 같은 것을 쓴다(terms-version-rules 한 곳)
export { ADMIN_TERMS_COLUMNS, ADMIN_TERMS_TYPES, type AdminTermsType };

export type AdminTermsVersion = {
  termsVersionId: number;
  termsTypeCode: AdminTermsType;
  version: string;
  title: string;
};

/**
 * 지금 적용 중인 관리자 필수 약관 — 공개 약관 API · 회원가입과 같은 규칙(사용 중, 시행일 ≤ 오늘 KST, 시행일 늦은 것 · id 큰 것).
 * 적용 중 버전이 없는 유형은 Map 에 없다.
 */
export async function currentAdminTerms(db: {
  termsVersion: Pick<Prisma.TransactionClient['termsVersion'], 'findMany'>;
}): Promise<Map<AdminTermsType, AdminTermsVersion>> {
  const rows = await db.termsVersion.findMany({
    where: {
      termsTypeCode: { in: [...ADMIN_TERMS_TYPES] },
      isActive: true,
      isDeleted: false,
      effectiveDate: { lte: kstToday() },
    },
    orderBy: [{ effectiveDate: 'desc' }, { termsVersionId: 'desc' }],
    select: {
      termsVersionId: true,
      termsTypeCode: true,
      version: true,
      title: true,
    },
  });
  const current = new Map<AdminTermsType, AdminTermsVersion>();
  for (const row of rows) {
    const type = row.termsTypeCode;
    if (isAdminTermsType(type) && !current.has(type))
      current.set(type, { ...row, termsTypeCode: type });
  }
  return current;
}

/**
 * 다시 동의할 약관 — 동의한 적이 있는 계정의 동의 버전 칸이 적용 중 버전과 다른 유형(약관 순서대로). 재동의 버전이 시행됐거나, 미사용
 * 이던 계정이 간주 동의에서 빠진 경우다. 동의한 적이 없는 계정(`terms_agreed_at` 이 빔)은 첫 로그인 동의(강제 비밀번호 변경)가 받으니
 * 여기서는 빈 목록이다. 적용 중 버전이 없는 유형은 묻지 않는다.
 */
export function outdatedAdminTerms(
  account: {
    termsAgreedAt: Date | null;
    termsOfUseVersionId: number | null;
    privacyVersionId: number | null;
  },
  current: Map<AdminTermsType, AdminTermsVersion>,
): AdminTermsVersion[] {
  if (account.termsAgreedAt === null) return [];
  return ADMIN_TERMS_TYPES.flatMap((type) => {
    const now = current.get(type);
    const agreed = account[ADMIN_TERMS_COLUMNS[type].version];
    return now && agreed !== now.termsVersionId ? [now] : [];
  });
}
