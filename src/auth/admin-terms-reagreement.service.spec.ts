import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AdminTermsReagreementService } from './admin-terms-reagreement.service';

const NOW = new Date('2026-12-15T01:00:00Z');

const ACTIVE_TERMS = [
  {
    termsVersionId: 11,
    termsTypeCode: 'TERMS_SERVICE',
    version: 'v1.1',
    title: '이용약관',
  },
  {
    termsVersionId: 20,
    termsTypeCode: 'PRIVACY_COLLECT',
    version: 'v1.0',
    title: '개인정보',
  },
];

function setup(account: Record<string, unknown> | null) {
  const order: string[] = [];
  const tx = {
    $executeRaw: jest.fn((strings: string[], ...values: unknown[]) => {
      order.push(`advisory ${String(values[0])}`);
      return Promise.resolve(1);
    }),
    $queryRaw: jest.fn(() => {
      order.push('row');
      return Promise.resolve([]);
    }),
    adminAccount: {
      findUnique: jest.fn().mockResolvedValue(account),
      update: jest.fn().mockResolvedValue({}),
    },
    termsVersion: { findMany: jest.fn().mockResolvedValue(ACTIVE_TERMS) },
    termsAgreementLog: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return {
    service: new AdminTermsReagreementService(prisma as never),
    tx,
    order,
  };
}

const outdated = {
  termsAgreedAt: new Date('2026-10-01T00:00:00Z'),
  termsOfUseVersionId: 10,
  privacyVersionId: 20,
  isDeleted: false,
  accountStatusCode: 'ACTIVE',
};

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

describe('AdminTermsReagreementService.agree — 로그인 뒤 바뀐 약관 재동의', () => {
  it('계정 행을 잠그고, 바뀐 약관의 동의 버전 · 일시와 약관 최근 동의 일시를 옮기고 「재동의」 이력을 남긴다', async () => {
    const { service, tx, order } = setup(outdated);
    await service.agree(7, { termsVersionIds: [11] }, '1.2.3.4');
    // 전환 배치와 같은 유형 잠금을 같은 순서(유형 코드 순)로 먼저 — 배치가 그사이 버전을 바꿔 방금 동의한 것을 또 묻지 않게
    expect(order).toEqual([
      'advisory terms_versions:PRIVACY_COLLECT',
      'advisory terms_versions:TERMS_SERVICE',
      'row',
    ]);
    expect(tx.adminAccount.update).toHaveBeenCalledWith({
      where: { adminAccountId: 7 },
      // 약관 최근 동의 일시(BP 마스터 조회의 「약관 동의 일시」)도 — 본인이 직접 동의한 마지막 시각(사용자 결정, 2026-12-07)
      data: {
        termsOfUseVersionId: 11,
        termsOfUseAgreedAt: NOW,
        termsAgreedAt: NOW,
      },
    });
    expect(tx.termsAgreementLog.createMany).toHaveBeenCalledWith({
      data: [
        {
          adminAccountId: 7,
          termsVersionId: 11,
          isAgreed: true,
          agreedAt: NOW,
          channel: 'REAGREEMENT',
          clientAddress: '1.2.3.4',
        },
      ],
    });
  });

  it('둘 다 바뀌었으면 두 칸 쌍과 두 줄', async () => {
    const { service, tx } = setup({ ...outdated, privacyVersionId: 19 });
    await service.agree(7, { termsVersionIds: [20, 11] }, undefined);
    expect(tx.adminAccount.update).toHaveBeenCalledWith({
      where: { adminAccountId: 7 },
      data: {
        termsOfUseVersionId: 11,
        termsOfUseAgreedAt: NOW,
        privacyVersionId: 20,
        privacyAgreedAt: NOW,
        termsAgreedAt: NOW,
      },
    });
    const [[{ data: rows }]] = tx.termsAgreementLog.createMany.mock.calls as [
      [{ data: { termsVersionId: number; clientAddress: string | null }[] }],
    ];
    expect(rows.map((r) => r.termsVersionId)).toEqual([11, 20]);
    expect(rows[0].clientAddress).toBeNull();
  });

  it('다시 동의할 것이 없으면 409 TERMS_ALREADY_AGREED — 다시 보낸 요청', async () => {
    const { service, tx } = setup({ ...outdated, termsOfUseVersionId: 11 });
    const err = await service
      .agree(7, { termsVersionIds: [11] }, undefined)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({
      code: 'TERMS_ALREADY_AGREED',
    });
    expect(tx.adminAccount.update).not.toHaveBeenCalled();
  });

  it('보인 약관이 다시 동의할 약관과 다르면 409 TERMS_CHANGED — 그사이 또 바뀌었다', async () => {
    const { service, tx } = setup(outdated);
    const err = await service
      .agree(7, { termsVersionIds: [10] }, undefined)
      .catch((e: unknown) => e);
    expect((err as ConflictException).getResponse()).toMatchObject({
      code: 'TERMS_CHANGED',
      message:
        '그사이 약관이 바뀌었습니다. 바뀐 약관을 확인하고 다시 동의해 주세요.',
    });
    // 하나만 보이고 둘이 필요한 경우도 같다
    const both = setup({ ...outdated, privacyVersionId: 19 });
    await expect(
      both.service.agree(7, { termsVersionIds: [11] }, undefined),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.adminAccount.update).not.toHaveBeenCalled();
  });

  it('동의한 적이 없는 계정은 409 TERMS_AGREEMENT_REQUIRED — 「이미 동의함」으로 감추지 않는다(첫 로그인 동의가 받는다)', async () => {
    const { service, tx } = setup({
      ...outdated,
      termsAgreedAt: null,
      termsOfUseVersionId: null,
      privacyVersionId: null,
    });
    const err = await service
      .agree(7, { termsVersionIds: [11] }, undefined)
      .catch((e: unknown) => e);
    expect((err as ConflictException).getResponse()).toMatchObject({
      code: 'TERMS_AGREEMENT_REQUIRED',
      message: '첫 로그인 약관 동의를 먼저 해 주세요.',
    });
    expect(tx.adminAccount.update).not.toHaveBeenCalled();
  });

  it('삭제 · 사용할 수 없는 계정은 403', async () => {
    await expect(
      setup({ ...outdated, isDeleted: true }).service.agree(
        7,
        { termsVersionIds: [11] },
        undefined,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      setup({ ...outdated, accountStatusCode: 'INACTIVE' }).service.agree(
        7,
        { termsVersionIds: [11] },
        undefined,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      setup(null).service.agree(7, { termsVersionIds: [11] }, undefined),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
