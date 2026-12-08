import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { kstToday } from '../staff-members/kst-date';
import { lockType } from './terms-version-management.service';
import {
  ADMIN_TERMS_COLUMNS,
  agreementSourceOf,
  dueVersion,
  isAdminTermsType,
} from './terms-version-rules';

/**
 * 켠 버전 하나의 결과. reason — DEEMED 간주 동의 · REAGREEMENT 재동의(켠 것이나 건너뛴 것) · LOCATION 위치정보(앱이 버전 글자로 다시
 * 묻는다) · FIRST 이전 적용 버전 없음 · NO_SOURCE 동의 이력이 있는 곳을 모르는 유형(등록이 막지만 손으로 넣은 행).
 */
export type TermsActivation = {
  termsTypeCode: string;
  previous: number | null;
  next: number;
  deemed: number | null;
  reason: 'DEEMED' | 'REAGREEMENT' | 'LOCATION' | 'FIRST' | 'NO_SOURCE';
};

export type TermsActivationResult = {
  /** 바꾼 건수(켠 버전 + 남긴 간주 동의) — 배치 잠금 로그의 processed */
  changed: number;
  applied: TermsActivation[];
  failed: { termsTypeCode: string; error: unknown }[];
};

/**
 * 약관 전환 배치(매시 정각, 시행일 0시 실행이 목적 — 목업 docs/mockup/system/terms.html Q1 · Q2). 유형마다:
 * 1. 시행일이 온 꺼진 버전 가운데 마지막 것을 켜고, 같은 유형의 다른 사용 중 버전을 끈다(dueVersion). 며칠 못 돌았어도 따라잡고,
 *    다시 돌아도 바뀌는 것이 없다.
 * 2. 재동의가 아닌 버전이면 간주 동의 — 이전 적용 버전에 동의해 있던 계정을 새 버전에 동의한 것으로 본다(경로 「약관변경」,
 *    접속 IP 없음). 따라잡느라 건너뛴 버전 가운데 하나라도 재동의면 재동의로 본다(2026-12-03 사용자). 간주 동의는 공지를 볼 수
 *    있었던 계정에만 — 관리자는 사용(ACTIVE) 계정만 넣고, 미사용 · 탈퇴 · 삭제는 뺀다. 미사용 계정은 다시 사용으로 바뀌어 로그인할 때
 *    재동의받는다(login-info 의 reagreementTerms · POST /auth/admin/me/terms-reagreements).
 *    - 관리자(BP 회원가입 약관 둘): 동의 버전 칸이 이전 버전인 계정. 칸 쌍(버전 · 동의 일시)을 옮기고 옮긴 계정에만 이력을 남긴다.
 *    - 직원(직원 앱 약관 셋): 이전 버전의 마지막 이력이 동의인 계정(탈퇴 제외). 마케팅을 거부한 계정은 거부한 채로 둔다.
 *    - 위치정보: location_consents 가 버전 글자를 들고 있고, 글자가 바뀌면 앱이 다시 묻는다(needsLocationReconsent) — 간주
 *      동의가 없다.
 * 재동의 버전은 켜기만 한다 — 관리자는 다음 login-info 의 reagreementTerms 로 다시 묻는다. 직원 앱의 재동의 흐름은 아직 없다.
 *
 * 배치 잠금(BatchLockService)이 트랜잭션 하나를 쥐고 있어 유형마다 SAVEPOINT 로 묶는다 — 한 유형이 실패하면 그 유형만 되돌리고
 * 다음 유형으로 넘어가, 한 유형 때문에 매시 모든 유형이 막히지 않는다. 결과 로그는 커밋 뒤에 스케줄러가 report 로 남긴다.
 */
@Injectable()
export class TermsVersionActivationService {
  private readonly logger = new Logger(TermsVersionActivationService.name);

  async run(tx: Prisma.TransactionClient): Promise<TermsActivationResult> {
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
    const result: TermsActivationResult = {
      changed: 0,
      applied: [],
      failed: [],
    };
    // 유형 코드 순서로 잠근다 — 관리자 재동의(AdminTermsReagreementService)도 같은 순서라 서로 기다리다 멈추지 않는다
    for (const type of [...new Set(rows.map((r) => r.termsTypeCode))].sort()) {
      const own = rows.filter((r) => r.termsTypeCode === type);
      if (!dueVersion(own, today)) continue;
      await tx.$executeRaw`SAVEPOINT terms_version_type`;
      try {
        const applied = await this.activate(tx, type, today);
        await tx.$executeRaw`RELEASE SAVEPOINT terms_version_type`;
        if (!applied) continue;
        result.applied.push(applied);
        result.changed += 1 + (applied.deemed ?? 0);
      } catch (error) {
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT terms_version_type`;
        result.failed.push({ termsTypeCode: type, error });
      }
    }
    return result;
  }

  /** 커밋된 뒤의 결과 로그 — 트랜잭션 안에서 남기면 되돌려진 전환도 성공으로 남는다 */
  report(result: TermsActivationResult): void {
    for (const a of result.applied) {
      const head = `약관 ${a.termsTypeCode} 버전 ${a.previous ?? '없음'} → ${a.next} 적용`;
      const tail = {
        DEEMED: `간주 동의 ${a.deemed}건`,
        REAGREEMENT: '재동의 — 간주 동의 없음',
        LOCATION: '위치정보 — 앱이 다시 묻는다',
        FIRST: '이전 적용 버전 없음',
        NO_SOURCE: '동의 이력이 있는 곳을 모르는 유형 — 간주 동의 없음',
      }[a.reason];
      if (a.reason === 'NO_SOURCE') this.logger.warn(`${head}, ${tail}`);
      else this.logger.log(`${head}, ${tail}`);
    }
    for (const f of result.failed)
      this.logger.error(
        `약관 ${f.termsTypeCode} 전환 실패 — 이 유형만 되돌리고 다음 정각에 다시 한다`,
        f.error instanceof Error ? f.error.stack : String(f.error),
      );
  }

  private async activate(
    tx: Prisma.TransactionClient,
    type: string,
    today: Date,
  ): Promise<TermsActivation | null> {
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
    if (!due) return null;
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
    const base = {
      termsTypeCode: type,
      previous: due.previous,
      next: due.next,
    };
    const source = agreementSourceOf(type);
    if (due.previous === null)
      return { ...base, deemed: null, reason: 'FIRST' };
    if (due.reagreement)
      return { ...base, deemed: null, reason: 'REAGREEMENT' };
    if (source === 'LOCATION')
      return { ...base, deemed: null, reason: 'LOCATION' };
    if (source === null) return { ...base, deemed: null, reason: 'NO_SOURCE' };
    const deemed = await this.deemAgreed(tx, type, due.next, due.previous);
    return { ...base, deemed, reason: 'DEEMED' };
  }

  /** 간주 동의 — activate 가 출처를 이미 골랐다(관리자 · 직원만 온다) */
  private async deemAgreed(
    tx: Prisma.TransactionClient,
    type: string,
    next: number,
    previous: number,
  ): Promise<number> {
    if (isAdminTermsType(type)) {
      const { versionSql, agreedAtSql } = ADMIN_TERMS_COLUMNS[type];
      const col = Prisma.raw(`"${versionSql}"`);
      const at = Prisma.raw(`"${agreedAtSql}"`);
      // 칸 이동과 이력을 한 문장으로 — 두 문장이면 스냅샷이 달라, 자정에 최초 로그인 동의가 겹칠 때 칸만 옮기고 이력은 빠질 수 있다.
      // updated_at 은 건드리지 않는다 — 계정 정보를 고친 것이 아니다(그래서 로그인 정보 버전도 움직이지 않는다). 약관 최근 동의 일시
      // (terms_agreed_at)도 그대로 둔다 — 본인이 직접 동의한 시각만 담는다(사용자 결정, 2026-12-07).
      // 대상 행을 id 순으로 먼저 잠근다 — UPDATE 는 스캔 순서로 잠가, 정각에 BP 마스터 탈퇴(본인 행 → 하위 관리자)와 겹치면 서로
      // 기다리다 멈출 수 있다(적대적 리뷰 2026-12-07). 잠금을 기다린 행은 새 값으로 조건을 다시 본다. 순서는 이 문장 안에서만
      // 지켜진다 — 한 실행에서 여러 유형을 켜면 앞 유형의 잠금이 커밋까지 남아 교착이 날 수 있고, 그때 run 은 그 유형만 되돌리고
      // 다음 정각에 다시 한다(받아들인 것).
      return tx.$executeRaw(Prisma.sql`
        WITH locked AS (
          SELECT "admin_account_id" FROM "admin_accounts"
           WHERE ${col} = ${previous}
             AND NOT "is_deleted" AND "account_status_code" = 'ACTIVE'
           ORDER BY "admin_account_id"
             FOR UPDATE),
        moved AS (
          UPDATE "admin_accounts" a SET ${col} = ${next}, ${at} = now()
            FROM locked
           WHERE a."admin_account_id" = locked."admin_account_id"
             AND a.${col} = ${previous}
             AND NOT a."is_deleted" AND a."account_status_code" = 'ACTIVE'
          RETURNING a."admin_account_id")
        INSERT INTO "terms_agreement_logs" ("admin_account_id", "terms_version_id", "is_agreed", "channel")
        SELECT "admin_account_id", ${next}, true, 'TERMS_CHANGED' FROM moved`);
    }
    // 대상 계정 행을 FOR SHARE 로 잠가, 정각에 겹친 직원 회원 탈퇴(계정 행 FOR UPDATE → 동의 이력 파기)가 끝나기를 기다리고 잠근 행의
    // 새 상태로 탈퇴를 다시 거른다 — 상태를 문장 시작 때 한 번만 보면 탈퇴로 지운 계정에 「약관변경」 한 줄이 다시 남는다(적대적 리뷰
    // 2026-12-07). DISTINCT ON 은 잠금과 함께 쓸 수 없어 마지막 이력은 IN 의 하위 조회로 뺐다. 잠금은 account_id 순 — 점포 폐점 퇴직
    // 처리(RetirementService)가 같은 순서로 FOR UPDATE 해, 이 유형 하나만 켜는 실행에서는 서로 기다리다 멈추지 않는다. 여러 유형을
    // 함께 켜면 앞 유형의 잠금이 커밋까지 남아 교착할 수 있다 — 배치는 그 유형만 되돌리고 다음 정각에 다시 하고, 점포 폐점은 교착을
    // 다시 시도한다(받아들인 것, 적대적 리뷰 2026-12-07).
    return tx.$executeRaw(Prisma.sql`
      WITH targets AS (
        SELECT a."account_id"
          FROM "accounts" a
         WHERE a."status" <> 'WITHDRAWN'
           AND a."account_id" IN (
             SELECT l."account_id"
               FROM (SELECT DISTINCT ON ("account_id") "account_id", "is_agreed"
                       FROM "account_terms_agreement_logs"
                      WHERE "terms_version_id" = ${previous}
                      ORDER BY "account_id", "agreed_at" DESC, "account_terms_agreement_log_id" DESC) l
              WHERE l."is_agreed")
         ORDER BY a."account_id"
           FOR SHARE OF a)
      INSERT INTO "account_terms_agreement_logs" ("account_id", "terms_version_id", "is_agreed", "channel")
      SELECT t."account_id", ${next}, true, 'TERMS_CHANGED'
        FROM targets t
       WHERE NOT EXISTS (SELECT 1 FROM "account_terms_agreement_logs" x
                          WHERE x."account_id" = t."account_id" AND x."terms_version_id" = ${next})`);
  }
}
