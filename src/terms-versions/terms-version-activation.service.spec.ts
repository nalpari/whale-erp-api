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

describe('TermsVersionActivationService.run — 시행일 0시에 적용 버전을 바꾼다', () => {
  it('켤 버전이 없으면 아무것도 바꾸지 않는다(다시 돌아도 같다)', async () => {
    const { service, tx } = setup([
      row(1, 'TERMS_SERVICE', '2026-10-01', true),
    ]);
    await expect(service.run(tx as never)).resolves.toBe(0);
    expect(tx.termsVersion.update).not.toHaveBeenCalled();
    expect(tx.termsVersion.updateMany).not.toHaveBeenCalled();
  });

  it('시행일이 온 버전을 켜고 같은 유형의 다른 사용 중 버전을 끈다 — 유형마다 잠근 뒤', async () => {
    const { service, tx } = setup([
      row(1, 'TERMS_SERVICE', '2026-10-01', true),
      row(2, 'TERMS_SERVICE', '2026-12-15', false, true),
    ]);
    await service.run(tx as never);
    expect(sqlOf((tx.$executeRaw.mock.calls as Call[])[0])).toContain(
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
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('간주 동의 · 관리자 약관 — 한 문장으로 동의 버전 칸 · 동의 일시를 옮기고, 옮긴 계정에만 「약관변경」 이력을 남긴다', async () => {
    const { service, tx } = setup([
      row(1, 'PRIVACY_COLLECT', '2026-10-01', true),
      row(2, 'PRIVACY_COLLECT', '2026-12-15', false),
    ]);
    await expect(service.run(tx as never)).resolves.toBe(1 + 3);
    const calls = (tx.$executeRaw.mock.calls as Call[]).slice(1);
    expect(calls).toHaveLength(1);
    const sql = sqlOf(calls[0]);
    expect(sql).toContain('WITH moved AS');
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
    expect(valuesOf(calls[0])).toEqual([2, 1, 2]);
  });

  it('간주 동의 · 직원 약관 — 이전 버전의 마지막 이력이 동의인 계정만(거부한 마케팅은 그대로)', async () => {
    const { service, tx } = setup([
      row(5, 'MARKETING', '2026-10-01', true),
      row(6, 'MARKETING', '2026-12-10', false),
    ]);
    await service.run(tx as never);
    const sqls = (tx.$executeRaw.mock.calls as Call[]).slice(1).map(sqlOf);
    expect(sqls).toHaveLength(1);
    expect(sqls[0]).toContain('INSERT INTO "account_terms_agreement_logs"');
    expect(sqls[0]).toContain('DISTINCT ON');
    expect(sqls[0]).toContain('l."is_agreed"');
    expect(sqls[0]).toContain('NOT EXISTS');
    expect(valuesOf((tx.$executeRaw.mock.calls as Call[])[1])).toEqual([
      6, 5, 6,
    ]);
  });

  it('위치정보와 처음 켜는 유형(이전 버전 없음)은 간주 동의가 없다', async () => {
    const { service, tx } = setup([
      row(7, 'LOCATION', '2026-10-01', true),
      row(8, 'LOCATION', '2026-12-15', false),
      row(9, 'STAFF_PRIVACY', '2026-12-01', false),
    ]);
    await expect(service.run(tx as never)).resolves.toBe(2);
    expect(tx.termsVersion.update).toHaveBeenCalledTimes(2);
    // 잠금 둘만
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it('유형 코드 순서로 잠근다 — 관리자 재동의도 같은 순서로 잡아 서로 기다리다 멈추지 않는다', async () => {
    const { service, tx } = setup([
      row(1, 'TERMS_SERVICE', '2026-10-01', true, true),
      row(2, 'TERMS_SERVICE', '2026-12-15', false, true),
      row(3, 'PRIVACY_COLLECT', '2026-10-01', true, true),
      row(4, 'PRIVACY_COLLECT', '2026-12-15', false, true),
    ]);
    await service.run(tx as never);
    expect((tx.$executeRaw.mock.calls as Call[]).map((c) => c[1])).toEqual([
      'terms_versions:PRIVACY_COLLECT',
      'terms_versions:TERMS_SERVICE',
    ]);
  });
});
