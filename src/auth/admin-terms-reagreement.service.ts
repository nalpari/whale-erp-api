import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { lockType } from '../terms-versions/terms-version-management.service';
import { ACCOUNT_UNAVAILABLE_MESSAGE } from './access-messages';
import {
  ADMIN_TERMS_COLUMNS,
  ADMIN_TERMS_TYPES,
  currentAdminTerms,
  outdatedAdminTerms,
} from './admin-terms';
import type { AdminTermsReagreementDto } from './dto/admin-terms-reagreement.dto';

export const ADMIN_TERMS_CHANGED =
  '그사이 약관이 바뀌었습니다. 바뀐 약관을 확인하고 다시 동의해 주세요.';
export const ADMIN_TERMS_ALREADY_AGREED = '이미 지금 약관에 동의했습니다.';
export const ADMIN_TERMS_AGREEMENT_REQUIRED =
  '첫 로그인 약관 동의를 먼저 해 주세요.';

const conflict = (code: string, message: string) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code,
    message,
  });

/**
 * 관리자 약관 재동의(목업 docs/mockup/system/terms.html Q6). 로그인 정보(`login-info`)의 `reagreementTerms` 가 비어 있지 않으면
 * 관리자 웹이 동의 팝업을 띄우고 이 경로로 보낸다 — 재동의 버전이 시행됐거나, 미사용이던 계정이 간주 동의에서 빠졌다가 다시 쓰게 된
 * 경우. 보인 버전 id 들이 다시 동의할 약관과 정확히 같아야 한다(다르면 409 TERMS_CHANGED — 그사이 또 바뀌었다). 다시 동의할 것이
 * 없으면 409 TERMS_ALREADY_AGREED(다시 보낸 요청 — 화면은 팝업을 내린다). 동의한 적이 없는 계정은 409 TERMS_AGREEMENT_REQUIRED —
 * 재동의가 아니라 첫 로그인 동의(강제 비밀번호 변경)가 받는다. 유형 잠금 · 계정 행을 잠가 전환 배치 · 다른 재동의 요청과 차례로 쓴다
 * (회원가입 · 첫 로그인 동의도 같은 유형 잠금을 계정 행보다 먼저 잡는다). 강제 비밀번호 변경 중에도 열려 있다(미사용이던 계정은 임시 비밀번호로 돌아오기 쉽다).
 */
@Injectable()
export class AdminTermsReagreementService {
  constructor(private readonly prisma: PrismaService) {}

  async agree(
    adminAccountId: number,
    dto: AdminTermsReagreementDto,
    clientAddress: string | undefined,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // 전환 배치와 같은 유형 잠금을 같은 순서(유형 코드 순)로 먼저, 그다음 계정 행 — 배치가 그사이 적용 버전을 바꿔 방금 동의한
      // 사람에게 또 묻는 틈을 막고, 순서가 같아 서로 기다리다 멈추지 않는다.
      for (const type of [...ADMIN_TERMS_TYPES].sort())
        await lockType(tx, type);
      await tx.$queryRaw`SELECT 1 FROM admin_accounts WHERE admin_account_id = ${adminAccountId} FOR UPDATE`;
      const account = await tx.adminAccount.findUnique({
        where: { adminAccountId },
        select: {
          termsAgreedAt: true,
          termsOfUseVersionId: true,
          privacyVersionId: true,
          isDeleted: true,
          accountStatusCode: true,
        },
      });
      if (
        !account ||
        account.isDeleted ||
        account.accountStatusCode !== 'ACTIVE'
      )
        throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
      if (account.termsAgreedAt === null)
        throw conflict(
          'TERMS_AGREEMENT_REQUIRED',
          ADMIN_TERMS_AGREEMENT_REQUIRED,
        );

      const due = outdatedAdminTerms(account, await currentAdminTerms(tx));
      if (due.length === 0)
        throw conflict('TERMS_ALREADY_AGREED', ADMIN_TERMS_ALREADY_AGREED);
      const shown = [...new Set(dto.termsVersionIds)].sort((a, b) => a - b);
      const wanted = due.map((t) => t.termsVersionId).sort((a, b) => a - b);
      if (shown.join(',') !== wanted.join(','))
        throw conflict('TERMS_CHANGED', ADMIN_TERMS_CHANGED);

      const now = new Date();
      // 약관 최근 동의 일시(BP 마스터 조회의 「약관 동의 일시」)도 옮긴다 — 본인이 직접 동의한 마지막 시각이다. 간주 동의(전환 배치)는
      // 이 칸을 두고 이력 · 유형별 칸에만 남긴다(사용자 결정, 2026-12-07).
      const data: Prisma.AdminAccountUpdateInput = { termsAgreedAt: now };
      for (const t of due) {
        const columns = ADMIN_TERMS_COLUMNS[t.termsTypeCode];
        data[columns.version] = t.termsVersionId;
        data[columns.agreedAt] = now;
      }
      await tx.adminAccount.update({ where: { adminAccountId }, data });
      await tx.termsAgreementLog.createMany({
        data: due.map((t) => ({
          adminAccountId,
          termsVersionId: t.termsVersionId,
          isAgreed: true,
          agreedAt: now,
          channel: 'REAGREEMENT' as const,
          clientAddress: clientAddress ?? null,
        })),
      });
    });
  }
}
