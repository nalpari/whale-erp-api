import { NotFoundException } from '@nestjs/common';
import { TermsAgreementHistoryService } from './terms-agreement-history.service';

const hq = (name: string) => ({
  stores: [{ businessProfile: { bizTradeName: name } }],
});

function setup(termsTypeCode: string | null, version = 'v1.0') {
  const prisma = {
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    termsVersion: {
      findFirst: jest
        .fn()
        .mockResolvedValue(termsTypeCode ? { termsTypeCode, version } : null),
    },
    termsAgreementLog: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    accountTermsAgreementLog: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    locationConsent: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    store: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const codes = {
    forPlatform: jest.fn().mockResolvedValue({
      ROLE_TYPE: [{ value: 'BM', label: 'BP 마스터' }],
    }),
  };
  const service = new TermsAgreementHistoryService(
    prisma as never,
    codes as never,
  );
  return { service, prisma };
}

const query = (over: Record<string, unknown> = {}) => ({
  page: 2,
  pageSize: 20,
  ...over,
});

describe('TermsAgreementHistoryService — 버전별 동의 이력', () => {
  it('없거나 지운 버전은 404', async () => {
    const { service, prisma } = setup(null);
    await expect(service.list(9, query())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.termsVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termsVersionId: 9, isDeleted: false },
      }),
    );
  });

  it('BP 회원가입 약관은 관리자 동의 이력 — 동의한 줄만, 늦은 것부터, 권한 이름 · BP 상호명과 함께', async () => {
    const { service, prisma } = setup('TERMS_SERVICE');
    prisma.termsAgreementLog.findMany.mockResolvedValue([
      {
        agreementId: 31,
        agreedAt: new Date('2026-11-30T02:00:00Z'),
        channel: 'SIGNUP',
        clientAddress: '1.2.3.4',
        adminAccount: {
          loginId: 'kimbp',
          name: '김비피',
          roleTypeCode: 'BM',
          bpCode: { bpCodeId: 3, ...hq('웨일커피') },
        },
      },
    ]);
    prisma.termsAgreementLog.count.mockResolvedValue(21);
    const result = await service.list(
      1,
      query({ keyword: 'kim', channel: 'SIGNUP' }),
    );
    const where = {
      termsVersionId: 1,
      isAgreed: true,
      channel: 'SIGNUP',
      adminAccount: {
        OR: [
          { loginId: { contains: 'kim', mode: 'insensitive' } },
          { name: { contains: 'kim', mode: 'insensitive' } },
        ],
      },
    };
    expect(prisma.termsAgreementLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ agreedAt: 'desc' }, { agreementId: 'desc' }],
        skip: 20,
        take: 20,
      }),
    );
    expect(prisma.termsAgreementLog.count).toHaveBeenCalledWith({ where });
    expect(result).toEqual({
      total: 21,
      items: [
        {
          agreementId: 31,
          loginId: 'kimbp',
          name: '김비피',
          roleName: 'BP 마스터',
          workplaceNames: [],
          bpNames: ['웨일커피'],
          agreedAt: '2026-11-30T02:00:00.000Z',
          channel: 'SIGNUP',
          clientAddress: '1.2.3.4',
        },
      ],
    });
  });

  it('직원 앱 약관은 직원 동의 이력 — 근무지와 그 BP 를 겹치지 않게', async () => {
    const { service, prisma } = setup('STAFF_PRIVACY');
    prisma.accountTermsAgreementLog.findMany.mockResolvedValue([
      {
        accountTermsAgreementLogId: 5,
        agreedAt: new Date('2026-11-29T00:00:00Z'),
        channel: 'TERMS_CHANGED',
        clientAddress: null,
        account: {
          email: 'a@b.kr',
          realName: '이직원',
          staffMembers: [{ storeId: 10 }, { storeId: 11 }, { storeId: 10 }],
        },
      },
    ]);
    prisma.accountTermsAgreementLog.count.mockResolvedValue(1);
    prisma.store.findMany.mockResolvedValue([
      {
        storeId: 10,
        name: '강남점',
        bpCode: { bpCodeId: 3, ...hq('웨일커피') },
      },
      {
        storeId: 11,
        name: '역삼점',
        bpCode: { bpCodeId: 3, ...hq('웨일커피') },
      },
    ]);
    const result = await service.list(4, query({ page: 1 }));
    expect(prisma.accountTermsAgreementLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termsVersionId: 4, isAgreed: true },
        skip: 0,
      }),
    );
    expect(result.items[0]).toEqual({
      agreementId: 5,
      loginId: 'a@b.kr',
      name: '이직원',
      roleName: null,
      workplaceNames: ['강남점', '역삼점'],
      bpNames: ['웨일커피'],
      agreedAt: '2026-11-29T00:00:00.000Z',
      channel: 'TERMS_CHANGED',
      clientAddress: null,
    });
  });

  it('위치정보는 위치정보 동의에서 버전 글자로 찾고, 동의 경로가 없어 경로 조건을 주면 비어 있다', async () => {
    const { service, prisma } = setup('LOCATION', 'v1.1');
    await expect(
      service.list(7, query({ channel: 'SIGNUP' })),
    ).resolves.toEqual({ items: [], total: 0 });
    expect(prisma.locationConsent.findMany).not.toHaveBeenCalled();

    prisma.locationConsent.findMany.mockResolvedValue([
      {
        locationConsentId: 2,
        agreedAt: new Date('2026-11-01T00:00:00Z'),
        account: { email: 'c@d.kr', realName: '박직원', staffMembers: [] },
      },
    ]);
    prisma.locationConsent.count.mockResolvedValue(1);
    const result = await service.list(7, query({ page: 1 }));
    expect(prisma.locationConsent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { consentVersion: 'v1.1' } }),
    );
    expect(result.items[0]).toMatchObject({
      agreementId: 2,
      loginId: 'c@d.kr',
      channel: null,
      clientAddress: null,
    });
  });

  it('동의 이력이 정해지지 않은 유형은 빈 목록', async () => {
    const { service } = setup('NEW_TYPE');
    await expect(service.list(8, query())).resolves.toEqual({
      items: [],
      total: 0,
    });
  });
});
