import { TermsVersionActivationService } from './terms-version-activation.service';

const NOW = new Date('2026-12-14T15:00:30Z'); // KST 2026-12-15 00:00:30
const d = (s: string) => new Date(`${s}T00:00:00Z`);

const row = (
  termsVersionId: number,
  termsTypeCode: string,
  effectiveDate: string,
  isActive: boolean,
  isReagreementRequired = false,
) => ({
  termsVersionId,
  termsTypeCode,
  effectiveDate: d(effectiveDate),
  isActive,
  isReagreementRequired,
});

/** $executeRaw 의 SQL 글자와 값 — 태그 템플릿으로도, Prisma.sql 객체로도 불린다 */
type Call = unknown[];
const sqlOf = (call: Call) =>
  ((call[0] as { strings?: string[] }).strings ?? (call[0] as string[])).join(
    '?',
  );
const valuesOf = (call: Call) =>
  (call[0] as { values?: unknown[] }).values ?? call.slice(1);
/** 유형마다 거는 SAVEPOINT 를 뺀 $executeRaw 호출 — 잠금 · 간주 동의 */
const workCalls = (fn: jest.Mock) =>
  (fn.mock.calls as Call[]).filter((c) => !/SAVEPOINT/.test(sqlOf(c)));
const savepointSqls = (fn: jest.Mock) =>
  (fn.mock.calls as Call[]).map(sqlOf).filter((q) => /SAVEPOINT/.test(q));

function setup(rows: ReturnType<typeof row>[]) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(3),
    termsVersion: {
      findMany: jest.fn(({ where }: { where: { termsTypeCode?: string } }) =>
        Promise.resolve(
          rows.filter(
            (r) =>
              !where.termsTypeCode || r.termsTypeCode === where.termsTypeCode,
          ),
        ),
      ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  return { service: new TermsVersionActivationService(), tx };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

describe('TermsVersionActivationService.run — 시행일이 온 버전으로 적용 버전을 바꾼다', () => {
  it('켤 버전이 없으면 아무것도 바꾸지 않는다(다시 돌아도 같다)', async () => {
    const { service, tx } = setup([
      row(1, 'TERMS_SERVICE', '2026-10-01', true),
    ]);
    await expect(service.run(tx as never)).resolves.toEqual({
      changed: 0,
      applied: [],
      failed: [],
    });
    expect(tx.termsVersion.update).not.toHaveBeenCalled();
    expect(tx.termsVersion.updateMany).not.toHaveBeenCalled();
  });

  it('시행일이 온 버전을 켜고 같은 유형의 다른 사용 중 버전을 끈다 — 유형마다 잠근 뒤', async () => {
    const { service, tx } = setup([
      row(1, 'TERMS_SERVICE', '2026-10-01', true),
      row(2, 'TERMS_SERVICE', '2026-12-15', false, true),
    ]);
    const result = await service.run(tx as never);
    expect(sqlOf(workCalls(tx.$executeRaw)[0])).toContain(
      'pg_advisory_xact_lock',
    );
    expect(tx.termsVersion.updateMany).toHaveBeenCalledWith({
      where: {
        termsTypeCode: 'TERMS_SERVICE',
        isActive: true,
        termsVersionId: { not: 2 },
      },
      data: { isActive: false },
    });
    expect(tx.termsVersion.update).toHaveBeenCalledWith({
      where: { termsVersionId: 2 },
      data: { isActive: true },
    });
    // 재동의 버전은 간주 동의를 남기지 않는다 — 다음 로그인 때 다시 묻는다
    expect(workCalls(tx.$executeRaw)).toHaveLength(1);
    expect(result.applied).toEqual([
      {
        termsTypeCode: 'TERMS_SERVICE',
        previous: 1,
        next: 2,
        deemed: null,
        reason: 'REAGREEMENT',
      },
    ]);
  });

  // 배치가 밀려 v2(재동의) · v3(간주 동의) 시행일이 모두 지났다 — v3 만 켜되 v2 의 변경을 간주 동의로 덮지 않는다(2026-12-03 사용자)
  it('건너뛴 버전 가운데 재동의 버전이 있으면 마지막 버전이 재동의가 아니어도 간주 동의하지 않는다', async () => {
    const { service, tx } = setup([
      row(1, 'TERMS_SERVICE', '2026-10-01', true),
      row(2, 'TERMS_SERVICE', '2026-12-10', false, true),
      row(3, 'TERMS_SERVICE', '2026-12-15', false),
    ]);
    const result = await service.run(tx as never);
    expect(tx.termsVersion.update).toHaveBeenCalledWith({
      where: { termsVersionId: 3 },
      data: { isActive: true },
    });
    expect(workCalls(tx.$executeRaw)).toHaveLength(1); // 잠금만
    expect(result.applied[0]).toMatchObject({ next: 3, reason: 'REAGREEMENT' });
  });

  // 한 유형이 실패해도 다른 유형은 바뀐다 — 한 트랜잭션이면 실패한 유형 때문에 매시 모든 유형이 되돌려진다
  it('유형마다 SAVEPOINT 로 묶어, 실패한 유형만 되돌리고 다음 유형으로 넘어간다', async () => {
    const { service, tx } = setup([
      row(1, 'PRIVACY_COLLECT', '2026-10-01', true),
      row(2, 'PRIVACY_COLLECT', '2026-12-15', false),
      row(3, 'TERMS_SERVICE', '2026-10-01', true, true),
      row(4, 'TERMS_SERVICE', '2026-12-15', false, true),
    ]);
    const boom = new Error('간주 동의 실패');
    tx.$executeRaw.mockImplementation((q: unknown) =>
      /moved AS \(/.test(sqlOf([q]))
        ? Promise.reject(boom)
        : Promise.resolve(3),
    );
    const result = await service.run(tx as never);
    expect(savepointSqls(tx.$executeRaw)).toEqual([
      'SAVEPOINT terms_version_type',
      'ROLLBACK TO SAVEPOINT terms_version_type',
      'SAVEPOINT terms_version_type',
      'RELEASE SAVEPOINT terms_version_type',
    ]);
    expect(result.failed).toEqual([
      { termsTypeCode: 'PRIVACY_COLLECT', error: boom },
    ]);
    expect(result.applied.map((a) => a.termsTypeCode)).toEqual([
      'TERMS_SERVICE',
    ]);
    expect(result.changed).toBe(1);
  });

  it('간주 동의 · 관리자 약관 — 한 문장으로 동의 버전 칸 · 동의 일시를 옮기고, 옮긴 계정에만 「약관변경」 이력을 남긴다', async () => {
    const { service, tx } = setup([
      row(1, 'PRIVACY_COLLECT', '2026-10-01', true),
      row(2, 'PRIVACY_COLLECT', '2026-12-15', false),
    ]);
    const result = await service.run(tx as never);
    expect(result.changed).toBe(1 + 3);
    expect(result.applied).toEqual([
      {
        termsTypeCode: 'PRIVACY_COLLECT',
        previous: 1,
        next: 2,
        deemed: 3,
        reason: 'DEEMED',
      },
    ]);
    const calls = workCalls(tx.$executeRaw).slice(1);
    expect(calls).toHaveLength(1);
    const sql = sqlOf(calls[0]);
    expect(sql).toContain('moved AS (');
    expect(sql).toContain('UPDATE "admin_accounts"');
    expect(sql).toContain('"privacy_version_id"');
    expect(sql).toContain('"privacy_agreed_at" = now()');
    expect(sql).toContain('RETURNING');
    expect(sql).toContain('INSERT INTO "terms_agreement_logs"');
    expect(sql).toContain('FROM moved');
    expect(sql).toContain("'TERMS_CHANGED'");
    // 사용 계정만 — 미사용 · 탈퇴는 공지를 볼 수 없어 간주 동의하지 않고, 다시 쓸 때 로그인에서 재동의받는다
    expect(sql).toContain(`a."account_status_code" = 'ACTIVE'`);
    expect(sql).not.toContain('WITHDRAWN');
    expect(sql).toContain('NOT a."is_deleted"');
    // 잠금 조회(이전) → 옮기기(새 · 이전) → 이력(새)
    expect(valuesOf(calls[0])).toEqual([1, 2, 1, 2]);
  });

  // UPDATE 는 행을 스캔 순서로 잠근다 — 정각에 BP 마스터 탈퇴(본인 행 → 하위 관리자)와 겹치면 서로 기다리다 멈춘다(적대적 리뷰 2026-12-07).
  // id 순으로 먼저 잠그고(잠근 행의 새 값으로 조건을 다시 본다) 그 행만 옮긴다.
  it('간주 동의 · 관리자 약관 — 대상 행을 admin_account_id 순으로 FOR UPDATE 로 먼저 잠그고 그 행만 옮긴다', async () => {
    const { service, tx } = setup([
      row(1, 'PRIVACY_COLLECT', '2026-10-01', true),
      row(2, 'PRIVACY_COLLECT', '2026-12-10', false),
    ]);
    await service.run(tx as never);
    const sql = sqlOf(workCalls(tx.$executeRaw)[1]);
    const locked = sql.slice(0, sql.indexOf('UPDATE "admin_accounts"'));
    expect(locked).toMatch(
      /FROM "admin_accounts"[\s\S]*ORDER BY "admin_account_id"\s+FOR UPDATE/,
    );
    // 잠그는 조회에도 조건이 있어야 잠금을 기다린 뒤 새 값으로 다시 판정된다
    expect(locked).toContain(`"account_status_code" = 'ACTIVE'`);
    expect(sql).toMatch(/FROM locked/);
  });

  it('간주 동의 · 직원 약관 — 이전 버전의 마지막 이력이 동의인 계정만(거부한 마케팅은 그대로)', async () => {
    const { service, tx } = setup([
      row(5, 'MARKETING', '2026-10-01', true),
      row(6, 'MARKETING', '2026-12-10', false),
    ]);
    await service.run(tx as never);
    const sqls = workCalls(tx.$executeRaw).slice(1).map(sqlOf);
    expect(sqls).toHaveLength(1);
    expect(sqls[0]).toContain('INSERT INTO "account_terms_agreement_logs"');
    expect(sqls[0]).toContain('DISTINCT ON');
    expect(sqls[0]).toContain('l."is_agreed"');
    expect(sqls[0]).toContain('NOT EXISTS');
    expect(valuesOf(workCalls(tx.$executeRaw)[1])).toEqual([5, 6, 6]);
  });

  // 직원 회원 탈퇴는 계정 행을 FOR UPDATE 로 잡고 동의 이력을 지운다. 상태를 문장 시작 때 한 번만 보면, 정각에 겹친 탈퇴가 커밋된 뒤
  // 그 계정에 「약관변경」 한 줄을 다시 넣는다(탈퇴 즉시 파기가 깨짐, 적대적 리뷰 2026-12-07). 대상 계정 행을 잠가 탈퇴를 기다리고,
  // 잠근 뒤 상태를 다시 본다(READ COMMITTED 는 잠금을 기다린 행의 조건을 새 값으로 다시 판정한다).
  it('간주 동의 · 직원 약관 — 대상 계정 행을 FOR SHARE 로 잠그고 탈퇴가 아닌지 그 잠근 행에서 본다', async () => {
    const { service, tx } = setup([
      row(5, 'MARKETING', '2026-10-01', true),
      row(6, 'MARKETING', '2026-12-10', false),
    ]);
    await service.run(tx as never);
    const sql = sqlOf(workCalls(tx.$executeRaw)[1]);
    const locked = sql.slice(0, sql.indexOf('FOR SHARE OF a'));
    expect(sql).toContain('FOR SHARE OF a');
    // 잠그는 조회 안에 탈퇴 조건이 있어야 잠금을 기다린 뒤 다시 판정된다
    expect(locked).toContain(`a."status" <> 'WITHDRAWN'`);
    expect(locked).toContain('FROM "accounts" a');
    // 점포 폐점 퇴직 처리가 account_id 오름차순으로 FOR UPDATE 한다 — 같은 순서로 잠가야 정각에 겹쳐도 서로 기다리다 멈추지 않는다
    expect(sql).toMatch(/ORDER BY a\."account_id"\s+FOR SHARE OF a/);
  });

  it('위치정보와 처음 켜는 유형(이전 버전 없음)은 간주 동의가 없다', async () => {
    const { service, tx } = setup([
      row(7, 'LOCATION', '2026-10-01', true),
      row(8, 'LOCATION', '2026-12-15', false),
      row(9, 'STAFF_PRIVACY', '2026-12-01', false),
    ]);
    const result = await service.run(tx as never);
    expect(result.changed).toBe(2);
    expect(tx.termsVersion.update).toHaveBeenCalledTimes(2);
    // 잠금 둘만
    expect(workCalls(tx.$executeRaw)).toHaveLength(2);
    expect(result.applied.map((a) => [a.termsTypeCode, a.reason])).toEqual([
      ['LOCATION', 'LOCATION'],
      ['STAFF_PRIVACY', 'FIRST'],
    ]);
  });

  it('유형 코드 순서로 잠근다 — 관리자 재동의도 같은 순서로 잡아 서로 기다리다 멈추지 않는다', async () => {
    const { service, tx } = setup([
      row(1, 'TERMS_SERVICE', '2026-10-01', true, true),
      row(2, 'TERMS_SERVICE', '2026-12-15', false, true),
      row(3, 'PRIVACY_COLLECT', '2026-10-01', true, true),
      row(4, 'PRIVACY_COLLECT', '2026-12-15', false, true),
    ]);
    await service.run(tx as never);
    expect(workCalls(tx.$executeRaw).map((c) => c[1])).toEqual([
      'terms_versions:PRIVACY_COLLECT',
      'terms_versions:TERMS_SERVICE',
    ]);
  });
});

describe('TermsVersionActivationService.report — 커밋 뒤 결과 로그', () => {
  it('적용 · 간주 동의는 log, 실패한 유형은 error 로 남긴다', () => {
    const service = new TermsVersionActivationService();
    const logger = (service as unknown as { logger: Record<string, jest.Mock> })
      .logger;
    logger.log = jest.fn();
    logger.error = jest.fn();
    const boom = new Error('boom');
    service.report({
      changed: 4,
      applied: [
        {
          termsTypeCode: 'PRIVACY_COLLECT',
          previous: 1,
          next: 2,
          deemed: 3,
          reason: 'DEEMED',
        },
        {
          termsTypeCode: 'TERMS_SERVICE',
          previous: 3,
          next: 4,
          deemed: null,
          reason: 'REAGREEMENT',
        },
      ],
      failed: [{ termsTypeCode: 'MARKETING', error: boom }],
    });
    expect((logger.log.mock.calls as string[][]).map((c) => c[0])).toEqual([
      '약관 PRIVACY_COLLECT 버전 1 → 2 적용, 간주 동의 3건',
      '약관 TERMS_SERVICE 버전 3 → 4 적용, 재동의 — 간주 동의 없음',
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      '약관 MARKETING 전환 실패 — 이 유형만 되돌리고 다음 정각에 다시 한다',
      boom.stack,
    );
  });
});
