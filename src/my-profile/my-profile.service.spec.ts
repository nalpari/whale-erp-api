import { UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { MyProfileService } from './my-profile.service';
import { HQ_SHARING_CONSENT_VERSION } from '../admin-scope/hq-sharing';

/** 첫 호출의 첫 인자 — Prisma 호출 하나를 본다 */
type Call = { where: unknown; select: Record<string, unknown> };
const firstArg = (mock: jest.Mock) => (mock.mock.calls[0] as [Call])[0];
const d = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const AGREED_AT = new Date('2026-10-01T01:00:00Z');

const accountRow = (patch: Record<string, unknown> = {}) => ({
  accountId: 12,
  email: 'hong@example.com',
  realName: '홍길동',
  birthDate: d('1998-03-04'),
  phone: '01012345678',
  zipCode: '06236',
  address: '서울 강남구 테헤란로 1',
  addressDetail: '3층',
  status: 'JOINED',
  isHqSharingConsented: true,
  hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
  hqSharingAgreedAt: AGREED_AT,
  hqSharingWithdrawnAt: null,
  termsAgreedAt: AGREED_AT,
  locationConsents: [],
  createdAt: new Date('2026-09-01T00:00:00Z'),
  accountChangeHistories: [],
  ...patch,
});

describe('MyProfileService', () => {
  let findUnique: jest.Mock;
  let termsFindFirst: jest.Mock;
  let termsFindMany: jest.Mock;
  let logsFindMany: jest.Mock;

  const build = async () => {
    findUnique = jest.fn().mockResolvedValue(accountRow());
    termsFindFirst = jest.fn().mockResolvedValue({ version: 'v1.0' });
    // 시행 중인 직원 앱 약관 셋과 계정의 동의 이력(최근 것부터) — 모두 지금 버전에 동의해 있다
    termsFindMany = jest.fn().mockResolvedValue([
      {
        termsTypeCode: 'STAFF_TERMS_SERVICE',
        termsVersionId: 3,
        version: 'v1.0',
      },
      { termsTypeCode: 'STAFF_PRIVACY', termsVersionId: 4, version: 'v1.0' },
      { termsTypeCode: 'MARKETING', termsVersionId: 5, version: 'v1.0' },
    ]);
    logsFindMany = jest.fn().mockResolvedValue(
      [
        ['STAFF_TERMS_SERVICE', 3],
        ['STAFF_PRIVACY', 4],
        ['MARKETING', 5],
      ].map(([termsTypeCode, termsVersionId]) => ({
        termsVersionId,
        isAgreed: true,
        termsVersion: { termsTypeCode },
      })),
    );
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        MyProfileService,
        {
          provide: PrismaService,
          useValue: {
            account: { findUnique },
            termsVersion: {
              findFirst: termsFindFirst,
              findMany: termsFindMany,
            },
            codeItem: {
              findMany: jest
                .fn()
                .mockResolvedValue(
                  ['STAFF_TERMS_SERVICE', 'STAFF_PRIVACY', 'MARKETING'].map(
                    (itemCode) => ({ itemCode }),
                  ),
                ),
            },
            accountTermsAgreementLog: { findMany: logsFindMany },
          },
        },
      ],
    }).compile();
    return moduleRef.get(MyProfileService);
  };

  it('토큰의 계정 하나만 읽고, 소속 · 신고 정보는 읽지 않는다(따로 부른다)', async () => {
    const service = await build();
    await service.get(12);
    const arg = firstArg(findUnique);
    expect(arg.where).toEqual({ accountId: 12 });
    expect(arg.select).not.toHaveProperty('staffMembers');
  });

  it('계정 칸 · 본사 제공 동의(계정에 하나) · 위치정보 동의를 한 응답으로', async () => {
    const service = await build();
    expect(await service.get(12)).toEqual({
      accountId: 12,
      email: 'hong@example.com',
      realName: '홍길동',
      birthDate: '1998-03-04',
      phone: '01012345678',
      zipCode: '06236',
      address: '서울 강남구 테헤란로 1',
      addressDetail: '3층',
      status: 'JOINED',
      hqSharingConsent: {
        isConsented: true,
        consentVersion: HQ_SHARING_CONSENT_VERSION,
        agreedAt: AGREED_AT,
        withdrawnAt: null,
        needsReconsent: false,
      },
      locationConsent: {
        state: 'NOT_AGREED',
        consentVersion: null,
        agreedAt: null,
        pausedAt: null,
        withdrawnAt: null,
        needsReconsent: false,
      },
      needsTermsAgreement: false,
      reagreementTermsTypeCodes: [],
      passwordChangedAt: new Date('2026-09-01T00:00:00Z'),
    });
  });

  it('동의한 버전이 시행 중인 것과 다른 약관 유형을 다시 동의할 약관으로 싣는다 (WHALEERP-818)', async () => {
    const service = await build();
    termsFindMany.mockResolvedValue([
      {
        termsTypeCode: 'STAFF_TERMS_SERVICE',
        termsVersionId: 3,
        version: 'v1.0',
      },
      { termsTypeCode: 'STAFF_PRIVACY', termsVersionId: 14, version: 'v1.1' },
      { termsTypeCode: 'MARKETING', termsVersionId: 15, version: 'v1.1' },
    ]);
    const me = await service.get(12);
    expect(me.reagreementTermsTypeCodes).toEqual([
      'STAFF_PRIVACY',
      'MARKETING',
    ]);
    expect(me.needsTermsAgreement).toBe(false);
  });

  it('동의한 적이 없는 계정은 다시 동의할 약관이 없다 — 첫 동의가 받는다', async () => {
    const service = await build();
    findUnique.mockResolvedValue(accountRow({ termsAgreedAt: null }));
    termsFindMany.mockResolvedValue([]);
    expect((await service.get(12)).reagreementTermsTypeCodes).toEqual([]);
    expect(logsFindMany).not.toHaveBeenCalled();
  });

  it('시행 중인 필수 약관이 없으면 다시 동의할 약관도 없다 — 받을 수 없는 동의를 묻지 않는다', async () => {
    const service = await build();
    termsFindMany.mockResolvedValue([]);
    expect((await service.get(12)).reagreementTermsTypeCodes).toEqual([]);
  });

  it('약관 동의 일시가 비었으면 약관 동의가 필요하다 — 약관 동의를 받기 전에 가입한 직원(ACC-23, WHALEERP-774)', async () => {
    const service = await build();
    findUnique.mockResolvedValue(accountRow({ termsAgreedAt: null }));
    expect((await service.get(12)).needsTermsAgreement).toBe(true);
    expect(firstArg(findUnique).select.termsAgreedAt).toBe(true);
  });

  it('비밀번호를 바꾼 적이 있으면 마지막 변경 시각, 없으면 가입 시각 (WHALEERP-194 권유 문구)', async () => {
    const service = await build();
    const changedAt = new Date('2026-10-05T00:00:00Z');
    findUnique.mockResolvedValue(
      accountRow({ accountChangeHistories: [{ changedAt }] }),
    );
    expect((await service.get(12)).passwordChangedAt).toEqual(changedAt);
    expect(firstArg(findUnique).select.accountChangeHistories).toEqual({
      where: { field: 'PASSWORD' },
      orderBy: [{ changedAt: 'desc' }, { accountChangeHistoryId: 'desc' }],
      take: 1,
      select: { changedAt: true },
    });
  });

  it('본사 제공 동의를 철회했으면 그대로 — false 와 철회 일시', async () => {
    const service = await build();
    const withdrawnAt = new Date('2026-10-15T00:00:00Z');
    findUnique.mockResolvedValue(
      accountRow({
        isHqSharingConsented: false,
        hqSharingWithdrawnAt: withdrawnAt,
      }),
    );
    expect((await service.get(12)).hqSharingConsent).toEqual({
      isConsented: false,
      consentVersion: HQ_SHARING_CONSENT_VERSION,
      agreedAt: AGREED_AT,
      withdrawnAt,
      needsReconsent: false,
    });
  });

  it('더는 받아 주지 않는 문구 버전에 동의했으면 다시 묻는다 — 항목 · 목적이 넓어진 뒤(ATT-30)', async () => {
    const service = await build();
    findUnique.mockResolvedValue(
      accountRow({ hqSharingConsentVersion: 'v0.9' }),
    );
    expect((await service.get(12)).hqSharingConsent).toMatchObject({
      isConsented: true,
      consentVersion: 'v0.9',
      needsReconsent: true,
    });
  });

  it('위치정보 동의는 기록에서 판정 (ATT-23 · ATT-26)', async () => {
    const service = await build();
    const pausedAt = new Date('2026-10-10T00:00:00Z');
    findUnique.mockResolvedValue(
      accountRow({
        locationConsents: [
          {
            locationConsentId: 1,
            consentVersion: 'v1.0',
            agreedAt: AGREED_AT,
            pausedAt,
            withdrawnAt: null,
          },
        ],
      }),
    );
    expect((await service.get(12)).locationConsent).toEqual({
      state: 'PAUSED',
      consentVersion: 'v1.0',
      agreedAt: AGREED_AT,
      pausedAt,
      withdrawnAt: null,
      needsReconsent: false,
    });
  });

  it('동의한 약관 버전이 지금 시행 중인 것과 다르면 다시 동의 필요 (ATT-23)', async () => {
    const service = await build();
    findUnique.mockResolvedValue(
      accountRow({
        locationConsents: [
          {
            locationConsentId: 1,
            consentVersion: 'v1.0',
            agreedAt: AGREED_AT,
            pausedAt: null,
            withdrawnAt: null,
          },
        ],
      }),
    );
    termsFindFirst.mockResolvedValue({ version: 'v1.1' });
    expect((await service.get(12)).locationConsent).toMatchObject({
      state: 'AGREED',
      consentVersion: 'v1.0',
      needsReconsent: true,
    });
  });

  it('탈퇴했거나 없는 계정은 401 — /auth/account/me 와 같다', async () => {
    const service = await build();
    findUnique.mockResolvedValue(accountRow({ status: 'WITHDRAWN' }));
    await expect(service.get(12)).rejects.toThrow(UnauthorizedException);
    findUnique.mockResolvedValue(null);
    await expect(service.get(12)).rejects.toThrow(UnauthorizedException);
    // 칸이 비었는데 상태가 아직 JOINED 로 읽힌 경우도 500 이 아니라 401
    findUnique.mockResolvedValue(accountRow({ email: null }));
    await expect(service.get(12)).rejects.toThrow(UnauthorizedException);
  });
});
