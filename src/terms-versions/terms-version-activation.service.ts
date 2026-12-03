import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { kstToday } from '../staff-members/kst-date';
import { lockType } from './terms-version-management.service';
import { agreementSourceOf, dueVersion } from './terms-version-rules';

/** 관리자 계정이 동의한 버전 · 동의 일시 칸 쌍(DB 이름) — 가입 · 비밀번호 변경이 늘 함께 쓴다. SQL 에 넣으므로 이 표의 값만 쓴다 */
const ADMIN_COLUMNS_SQL: Record<string, { version: string; agreedAt: string }> =
  {
    TERMS_SERVICE: {
      version: 'terms_of_use_version_id',
      agreedAt: 'terms_of_use_agreed_at',
    },
    PRIVACY_COLLECT: {
      version: 'privacy_version_id',
      agreedAt: 'privacy_agreed_at',
    },
  };

/**
 * 약관 시행일 0시 배치(목업 docs/mockup/system/terms.html Q1 · Q2). 유형마다:
 * 1. 시행일이 온 꺼진 버전 가운데 마지막 것을 켜고, 같은 유형의 다른 사용 중 버전을 끈다(dueVersion). 며칠 못 돌았어도 따라잡고,
 *    다시 돌아도 바뀌는 것이 없다.
 * 2. 재동의가 아닌 버전이면 간주 동의 — 이전 적용 버전에 동의해 있던 계정을 새 버전에 동의한 것으로 본다(경로 「약관변경」,
 *    접속 IP 없음). 간주 동의는 공지를 볼 수 있었던 계정에만 — 관리자는 사용(ACTIVE) 계정만 넣고, 미사용 · 탈퇴 · 삭제는 뺀다.
 *    미사용 계정은 다시 사용으로 바뀌어 로그인할 때 재동의받는다(login-info 의 reagreementTerms · POST /auth/admin/me/terms-reagreements).
 *    - 관리자(BP 회원가입 약관 둘): 동의 버전 칸이 이전 버전인 계정. 칸 쌍(버전 · 동의 일시)을 옮기고 옮긴 계정에만 이력을 남긴다.
 *    - 직원(직원 앱 약관 셋): 이전 버전의 마지막 이력이 동의인 계정. 마케팅을 거부한 계정은 거부한 채로 둔다.
 *    - 위치정보: location_consents 가 버전 글자를 들고 있고, 글자가 바뀌면 앱이 다시 묻는다(needsLocationReconsent) — 간주
 *      동의가 없다.
 * 재동의 버전은 켜기만 한다 — 관리자는 다음 login-info 의 reagreementTerms 로 다시 묻는다. 직원 앱의 재동의 흐름은 아직 없다.
 */
@Injectable()
export class TermsVersionActivationService {
  private readonly logger = new Logger(TermsVersionActivationService.name);

  /** 바꾼 건수(켠 버전 + 남긴 간주 동의) */
  async run(tx: Prisma.TransactionClient): Promise<number> {
    const today = kstToday();
    const rows = await tx.termsVersion.findMany({
      where: { isDeleted: false },
      select: {
        termsVersionId: true,
        termsTypeCode: true,
        effectiveDate: true,
        isActive: true,
        isReagreementRequired: true,
      },
    });
    let changed = 0;
    // 유형 코드 순서로 잠근다 — 관리자 재동의(AdminTermsReagreementService)도 같은 순서라 서로 기다리다 멈추지 않는다
    for (const type of [...new Set(rows.map((r) => r.termsTypeCode))].sort()) {
      const own = rows.filter((r) => r.termsTypeCode === type);
      if (!dueVersion(own, today)) continue;
      // 이용약관 관리의 수정 · 삭제와 차례로 — 잠근 뒤 다시 읽어 판단한다
      await lockType(tx, type);
      const fresh = await tx.termsVersion.findMany({
        where: { termsTypeCode: type, isDeleted: false },
        select: {
          termsVersionId: true,
          termsTypeCode: true,
          effectiveDate: true,
          isActive: true,
          isReagreementRequired: true,
        },
      });
      const due = dueVersion(fresh, today);
      if (!due) continue;
      await tx.termsVersion.updateMany({
        where: {
          termsTypeCode: type,
          isActive: true,
          termsVersionId: { not: due.next },
        },
        data: { isActive: false },
      });
      await tx.termsVersion.update({
        where: { termsVersionId: due.next },
        data: { isActive: true },
      });
      changed += 1;
      const next = fresh.find((r) => r.termsVersionId === due.next)!;
      if (next.isReagreementRequired || due.previous === null) continue;
      const deemed = await this.deemAgreed(tx, type, due.next, due.previous);
      this.logger.log(
        `약관 ${type} 버전 ${due.previous} → ${due.next} 적용, 간주 동의 ${deemed}건`,
      );
      changed += deemed;
    }
    return changed;
  }

  private async deemAgreed(
    tx: Prisma.TransactionClient,
    type: string,
    next: number,
    previous: number,
  ): Promise<number> {
    switch (agreementSourceOf(type)) {
      case 'ADMIN': {
        const { version, agreedAt } = ADMIN_COLUMNS_SQL[type];
        const col = Prisma.raw(`"${version}"`);
        const at = Prisma.raw(`"${agreedAt}"`);
        // 칸 이동과 이력을 한 문장으로 — 두 문장이면 스냅샷이 달라, 자정에 최초 로그인 동의가 겹칠 때 칸만 옮기고 이력은 빠질 수 있다.
        // updated_at 은 건드리지 않는다 — 계정 정보를 고친 것이 아니다.
        return tx.$executeRaw(Prisma.sql`
          WITH moved AS (
            UPDATE "admin_accounts" a SET ${col} = ${next}, ${at} = now()
             WHERE a.${col} = ${previous}
               AND NOT a."is_deleted" AND a."account_status_code" = 'ACTIVE'
            RETURNING a."admin_account_id")
          INSERT INTO "terms_agreement_logs" ("admin_account_id", "terms_version_id", "is_agreed", "channel")
          SELECT "admin_account_id", ${next}, true, 'TERMS_CHANGED' FROM moved`);
      }
      case 'STAFF':
        return tx.$executeRaw(Prisma.sql`
          INSERT INTO "account_terms_agreement_logs" ("account_id", "terms_version_id", "is_agreed", "channel")
          SELECT l."account_id", ${next}, true, 'TERMS_CHANGED'
            FROM (SELECT DISTINCT ON ("account_id") "account_id", "is_agreed"
                    FROM "account_terms_agreement_logs"
                   WHERE "terms_version_id" = ${previous}
                   ORDER BY "account_id", "agreed_at" DESC, "account_terms_agreement_log_id" DESC) l
            JOIN "accounts" a ON a."account_id" = l."account_id"
           WHERE l."is_agreed" AND a."status" <> 'WITHDRAWN'
             AND NOT EXISTS (SELECT 1 FROM "account_terms_agreement_logs" x
                              WHERE x."account_id" = l."account_id" AND x."terms_version_id" = ${next})`);
      default:
        return 0;
    }
  }
}
