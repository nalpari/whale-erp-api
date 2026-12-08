import {
  ConflictException,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { kstToday } from '../staff-members/kst-date';
import {
  HQ_SHARING_TERMS_CHANGED,
  MyConsentService,
} from './my-consent.service';
import { HQ_SHARING_CONSENT_VERSION } from '../admin-scope/hq-sharing';

const AGREED_AT = new Date('2026-10-01T00:00:00Z');

const activeRow = (patch: Record<string, unknown> = {}) => ({
  locationConsentId: 5,
  consentVersion: 'v1.0',
  pausedAt: null,
  ...patch,
});

const agreedLog = (
  termsTypeCode: string,
  termsVersionId: number,
  isAgreed = true,
) => ({ termsVersionId, isAgreed, termsVersion: { termsTypeCode } });

describe('MyConsentService', () => {
  let tx: {
    $queryRaw: jest.Mock;
    account: { findUniqueOrThrow: jest.Mock; update: jest.Mock };
    locationConsent: {
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    termsVersion: { findFirst: jest.Mock; findMany: jest.Mock };
    codeItem: { findMany: jest.Mock };
    locationConsentHistory: { create: jest.Mock };
    accountTermsAgreementLog: { createMany: jest.Mock; findMany: jest.Mock };
  };
  /** 동의 이력 줄(ATT-26) — [동의 ID, 처리 구분, 시각] 차례로 */
  const histories = () =>
    (
      tx.locationConsentHistory.create.mock.calls as [
        {
          data: {
            locationConsentId: number;
            action: string;
            occurredAt: Date;
          };
        },
      ][]
    ).map(([{ data }]) => [
      data.locationConsentId,
      data.action,
      data.occurredAt,
    ]);

  const build = async (account: Record<string, unknown> = {}) => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      account: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          status: 'JOINED',
          isHqSharingConsented: false,
          termsAgreedAt: null,
          ...account,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      locationConsent: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ locationConsentId: 9 }),
        update: jest.fn().mockResolvedValue({}),
      },
      termsVersion: {
        findFirst: jest.fn().mockResolvedValue({ version: 'v1.0' }),
        // 시행 중인 직원 앱 약관 셋(ACC-23)
        findMany: jest.fn().mockResolvedValue([
          {
            termsTypeCode: 'STAFF_TERMS_SERVICE',
            termsVersionId: 3,
            version: 'v1.0',
          },
          {
            termsTypeCode: 'STAFF_PRIVACY',
            termsVersionId: 4,
            version: 'v1.1',
          },
          { termsTypeCode: 'MARKETING', termsVersionId: 5, version: 'v1.0' },
        ]),
      },
      locationConsentHistory: { create: jest.fn().mockResolvedValue({}) },
      // 플랫폼 공통코드 TERMS_TYPE 에서 쓰는 약관 유형
      codeItem: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            ['STAFF_TERMS_SERVICE', 'STAFF_PRIVACY', 'MARKETING'].map(
              (itemCode) => ({ itemCode }),
            ),
          ),
      },
      accountTermsAgreementLog: {
        createMany: jest.fn(),
        // 마지막 동의 이력 — 시행 중인 셋에 모두 동의해 있다(최근 것부터)
        findMany: jest
          .fn()
          .mockResolvedValue([
            agreedLog('STAFF_TERMS_SERVICE', 3),
            agreedLog('STAFF_PRIVACY', 4),
            agreedLog('MARKETING', 5),
          ]),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        MyConsentService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    return moduleRef.get(MyConsentService);
  };

  describe('위치정보 동의 (ATT-23 · ATT-26)', () => {
    it('철회하지 않은 동의가 없으면 지금 시행 중인 LOCATION 약관 버전으로 새 동의를 만든다', async () => {
      const service = await build();
      await service.agreeLocation(12, 'v1.0');
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.termsVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            termsTypeCode: 'LOCATION',
            isActive: true,
            isDeleted: false,
            // 시행일이 아직 오지 않은 다음 버전에 동의가 남지 않게
            effectiveDate: { lte: kstToday() },
          }) as unknown,
          orderBy: [{ effectiveDate: 'desc' }, { termsVersionId: 'desc' }],
        }),
      );
      const { data } = (
        tx.locationConsent.create.mock.calls[0] as [
          { data: Record<string, unknown> },
        ]
      )[0];
      expect(data).toEqual({
        accountId: 12,
        consentVersion: 'v1.0',
        agreedAt: expect.any(Date) as unknown,
        pausedAt: null,
      });
      expect(tx.locationConsent.update).not.toHaveBeenCalled();
      // 동의 이력 — 새 동의에 동의 한 줄, 동의 시각과 같다(ATT-26)
      expect(histories()).toEqual([[9, 'AGREE', data.agreedAt]]);
    });

    it('동의한 버전이 지금 시행 중인 것과 다르면 앞 행을 닫고 새 버전 행을 만든다 — 일시 중지는 그대로 (ATT-23)', async () => {
      const service = await build();
      const pausedAt = new Date('2026-10-10T00:00:00Z');
      tx.locationConsent.findFirst.mockResolvedValue(
        activeRow({ consentVersion: 'v0.9', pausedAt }),
      );
      await service.agreeLocation(12, 'v1.0');
      const closed = (
        tx.locationConsent.update.mock.calls[0] as [
          { where: unknown; data: { withdrawnAt: Date } },
        ]
      )[0];
      expect(closed.where).toEqual({ locationConsentId: 5 });
      const { data } = (
        tx.locationConsent.create.mock.calls[0] as [
          { data: Record<string, unknown> },
        ]
      )[0];
      expect(data).toEqual({
        accountId: 12,
        consentVersion: 'v1.0',
        agreedAt: closed.data.withdrawnAt,
        pausedAt,
      });
      // 부분 고유 인덱스(철회 안 한 동의는 계정에 하나) — 닫은 뒤에 만든다
      expect(
        tx.locationConsent.update.mock.invocationCallOrder[0],
      ).toBeLessThan(tx.locationConsent.create.mock.invocationCallOrder[0]);
      // 동의 이력 — 앞 동의에 철회, 새 동의에 동의 한 줄씩(같은 시각)
      expect(histories()).toEqual([
        [5, 'WITHDRAW', closed.data.withdrawnAt],
        [9, 'AGREE', closed.data.withdrawnAt],
      ]);
    });

    it('이미 지금 버전에 동의 중이면 409 이고 새 행을 만들지 않는다 — 철회 안 한 동의는 계정에 하나', async () => {
      const service = await build();
      tx.locationConsent.findFirst.mockResolvedValue(activeRow());
      await expect(service.agreeLocation(12, 'v1.0')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(tx.locationConsent.create).not.toHaveBeenCalled();
      expect(tx.locationConsentHistory.create).not.toHaveBeenCalled();
    });

    it('화면이 보여 준 약관 버전이 시행 중인 것과 같으면 받는다 (WHALEERP-628)', async () => {
      const service = await build();
      await service.agreeLocation(12, 'v1.0');
      expect(tx.locationConsent.create).toHaveBeenCalledTimes(1);
    });

    it('화면이 보여 준 약관 버전이 그사이 바뀌었으면 409 이고 동의를 남기지 않는다 (WHALEERP-628)', async () => {
      const service = await build();
      tx.termsVersion.findFirst.mockResolvedValue({ version: 'v1.1' });
      await expect(service.agreeLocation(12, 'v1.0')).rejects.toThrow(
        new ConflictException(
          '그사이 위치정보 약관이 바뀌었습니다. 바뀐 약관을 확인하고 다시 동의해 주세요.',
        ),
      );
      expect(tx.locationConsent.create).not.toHaveBeenCalled();
      expect(tx.locationConsent.update).not.toHaveBeenCalled();
      expect(tx.locationConsentHistory.create).not.toHaveBeenCalled();
    });

    it('화면에 보인 약관이 없었는데(null) 그사이 시행된 약관이 있으면 409 — 고지 없이 동의를 남기지 않는다', async () => {
      const service = await build();
      await expect(service.agreeLocation(12, null)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(tx.locationConsent.create).not.toHaveBeenCalled();
    });

    it('시행 중인 약관이 없으면 화면이 버전을 보냈어도 500 이 먼저다 — 운영 장애를 「약관 바뀜」으로 가리지 않는다', async () => {
      const service = await build();
      tx.termsVersion.findFirst.mockResolvedValue(null);
      await expect(service.agreeLocation(12, 'v1.0')).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });

    it('시행 중인 위치정보 약관이 없으면 500 과 안내 문구 — 버전 없는 동의를 남기지 않는다', async () => {
      const service = await build();
      tx.termsVersion.findFirst.mockResolvedValue(null);
      await expect(service.agreeLocation(12, null)).rejects.toThrow(
        new InternalServerErrorException(
          '지금은 위치정보 동의를 받을 수 없습니다. 관리자에게 문의해 주세요.',
        ),
      );
      expect(tx.locationConsent.create).not.toHaveBeenCalled();
    });

    it('잠시 멈춤은 동의 중일 때만 — 일시 중지 시각을 채운다', async () => {
      const service = await build();
      tx.locationConsent.findFirst.mockResolvedValue(activeRow());
      await service.pauseLocation(12);
      expect(tx.locationConsent.update).toHaveBeenCalledWith({
        where: { locationConsentId: 5 },
        data: { pausedAt: expect.any(Date) as unknown },
      });
      expect(histories()).toEqual([[5, 'PAUSE', expect.any(Date)]]);
    });

    it('이미 멈췄으면 잠시 멈춤은 409', async () => {
      const service = await build();
      tx.locationConsent.findFirst.mockResolvedValue(
        activeRow({ pausedAt: AGREED_AT }),
      );
      await expect(service.pauseLocation(12)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('다시 켜기는 멈춘 동안만 — 새로 동의하지 않고 일시 중지 시각만 지운다', async () => {
      const service = await build();
      tx.locationConsent.findFirst.mockResolvedValue(
        activeRow({ pausedAt: AGREED_AT }),
      );
      await service.resumeLocation(12);
      expect(tx.locationConsent.update).toHaveBeenCalledWith({
        where: { locationConsentId: 5 },
        data: { pausedAt: null },
      });
      expect(tx.locationConsent.create).not.toHaveBeenCalled();
      expect(histories()).toEqual([[5, 'RESUME', expect.any(Date)]]);
    });

    it('멈추지 않았으면 다시 켜기는 409', async () => {
      const service = await build();
      tx.locationConsent.findFirst.mockResolvedValue(activeRow());
      await expect(service.resumeLocation(12)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it.each([
      ['동의 중', null],
      ['멈춘 동안', AGREED_AT],
    ])('철회는 %s 에도 된다 — 철회 시각을 채운다', async (_, pausedAt) => {
      const service = await build();
      tx.locationConsent.findFirst.mockResolvedValue(activeRow({ pausedAt }));
      await service.withdrawLocation(12);
      expect(tx.locationConsent.update).toHaveBeenCalledWith({
        where: { locationConsentId: 5 },
        data: { withdrawnAt: expect.any(Date) as unknown },
      });
      expect(histories()).toEqual([[5, 'WITHDRAW', expect.any(Date)]]);
    });

    it.each(['pauseLocation', 'resumeLocation', 'withdrawLocation'] as const)(
      '동의가 없으면 %s 는 409',
      async (method) => {
        const service = await build();
        await expect(service[method](12)).rejects.toBeInstanceOf(
          ConflictException,
        );
        expect(tx.locationConsent.update).not.toHaveBeenCalled();
        expect(tx.locationConsentHistory.create).not.toHaveBeenCalled();
      },
    );

    it('철회하지 않은 행 하나만 찾는다 — 그 계정의 것으로', async () => {
      const service = await build();
      tx.locationConsent.findFirst.mockResolvedValue(activeRow());
      await service.withdrawLocation(12);
      expect(tx.locationConsent.findFirst).toHaveBeenCalledWith({
        where: { accountId: 12, withdrawnAt: null },
        select: {
          locationConsentId: true,
          consentVersion: true,
          pausedAt: true,
        },
      });
    });
  });

  describe('본사 제공 동의 (ATT-30, 계정에 하나)', () => {
    it('다시 동의하면 api 의 문구 버전 · 지금 시각으로 덮고 철회 시각을 지운다 (A안)', async () => {
      const service = await build();
      await service.agreeHqSharing(12, HQ_SHARING_CONSENT_VERSION);
      expect(tx.account.update).toHaveBeenCalledWith({
        where: { accountId: 12 },
        data: {
          isHqSharingConsented: true,
          hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
          hqSharingAgreedAt: expect.any(Date) as unknown,
          hqSharingWithdrawnAt: null,
        },
      });
    });

    it('화면이 보여 준 문구 버전이 지금 것과 다르면 409 와 새로 고치라는 사유 — 동의를 남기지 않는다(ATT-30 v252)', async () => {
      const service = await build();
      await expect(service.agreeHqSharing(12, 'v0.9')).rejects.toThrow(
        new ConflictException(HQ_SHARING_TERMS_CHANGED),
      );
      expect(tx.account.update).not.toHaveBeenCalled();
    });

    it('이미 지금 버전에 동의했어도 보인 문구 버전이 다르면 버전 409 가 먼저다 — 위치정보 동의와 같은 순서', async () => {
      const service = await build({
        isHqSharingConsented: true,
        hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
      });
      await expect(service.agreeHqSharing(12, 'v0.9')).rejects.toThrow(
        HQ_SHARING_TERMS_CHANGED,
      );
    });

    it('이미 동의 중이면 다시 동의는 409', async () => {
      const service = await build({
        isHqSharingConsented: true,
        hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
      });
      await expect(
        service.agreeHqSharing(12, HQ_SHARING_CONSENT_VERSION),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.account.update).not.toHaveBeenCalled();
    });

    it('더는 받아 주지 않는 문구 버전에 동의했으면 지금 버전으로 다시 동의한다 — 항목 · 목적이 넓어진 뒤(ATT-30)', async () => {
      const service = await build({
        isHqSharingConsented: true,
        hqSharingConsentVersion: 'v0.9',
      });
      await service.agreeHqSharing(12, HQ_SHARING_CONSENT_VERSION);
      expect(tx.account.update).toHaveBeenCalledWith({
        where: { accountId: 12 },
        data: expect.objectContaining({
          hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
        }) as unknown,
      });
    });

    it('철회는 false 와 철회 시각만 — 동의한 버전과 시각은 남긴다(CHECK 가 요구한다)', async () => {
      const service = await build({ isHqSharingConsented: true });
      await service.withdrawHqSharing(12);
      expect(tx.account.update).toHaveBeenCalledWith({
        where: { accountId: 12 },
        data: {
          isHqSharingConsented: false,
          hqSharingWithdrawnAt: expect.any(Date) as unknown,
        },
      });
    });

    it('동의 중이 아니면 철회는 409', async () => {
      const service = await build();
      await expect(service.withdrawHqSharing(12)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('약관 동의 (ACC-23, 약관 동의를 받기 전에 가입한 직원)', () => {
    const shown = {
      termsServiceVersion: 'v1.0',
      privacyVersion: 'v1.1',
      marketingVersion: 'v1.0',
    };

    it('보인 버전 셋이 시행 중인 것과 같으면 이력 세 줄(경로 FIRST_LOGIN · 접속 IP)과 계정의 동의 일시를 남긴다', async () => {
      const service = await build();
      await service.agreeTerms(12, shown, false, '203.0.113.7');
      expect(tx.$queryRaw).toHaveBeenCalled();
      const [{ data }] = tx.accountTermsAgreementLog.createMany.mock
        .calls[0] as [{ data: { agreedAt: Date }[] }];
      const agreedAt = data[0].agreedAt;
      expect(data).toEqual(
        [3, 4, 5].map((termsVersionId) => ({
          accountId: 12,
          termsVersionId,
          isAgreed: termsVersionId !== 5,
          agreedAt,
          channel: 'FIRST_LOGIN',
          clientAddress: '203.0.113.7',
        })),
      );
      expect(tx.account.update).toHaveBeenCalledWith({
        where: { accountId: 12 },
        data: { termsAgreedAt: agreedAt },
      });
    });

    it('마케팅 정보 수신에 동의하면 그 줄도 동의', async () => {
      const service = await build();
      await service.agreeTerms(12, shown, true, undefined);
      const [{ data }] = tx.accountTermsAgreementLog.createMany.mock
        .calls[0] as [
        { data: { isAgreed: boolean; clientAddress: string | null }[] },
      ];
      expect(data.map((r) => [r.isAgreed, r.clientAddress])).toEqual([
        [true, null],
        [true, null],
        [true, null],
      ]);
    });

    it.each([
      ['서비스 이용약관', { termsServiceVersion: 'v0.9' }],
      ['개인정보 수집·이용', { privacyVersion: 'v1.0' }],
      ['마케팅 정보 수신', { marketingVersion: 'v2.0' }],
    ])(
      '보인 %s 버전이 시행 중인 것과 다르면 409 TERMS_CHANGED — 남기지 않는다',
      async (_label, patch) => {
        const service = await build();
        const e = (await service
          .agreeTerms(12, { ...shown, ...patch }, false, undefined)
          .catch((error: unknown) => error)) as ConflictException;
        expect(e).toBeInstanceOf(ConflictException);
        expect((e.getResponse() as { code?: string }).code).toBe(
          'TERMS_CHANGED',
        );
        expect(tx.accountTermsAgreementLog.createMany).not.toHaveBeenCalled();
        expect(tx.account.update).not.toHaveBeenCalled();
      },
    );

    it('시행 중인 마케팅 약관이 없으면 보인 마케팅 버전은 null 이어야 하고, 필수 두 줄만 남긴다', async () => {
      const service = await build();
      tx.termsVersion.findMany.mockResolvedValue([
        {
          termsTypeCode: 'STAFF_TERMS_SERVICE',
          termsVersionId: 3,
          version: 'v1.0',
        },
        { termsTypeCode: 'STAFF_PRIVACY', termsVersionId: 4, version: 'v1.1' },
      ]);
      await expect(
        service.agreeTerms(12, shown, false, undefined),
      ).rejects.toBeInstanceOf(ConflictException);
      await service.agreeTerms(
        12,
        { ...shown, marketingVersion: null },
        false,
        undefined,
      );
      const [{ data }] = tx.accountTermsAgreementLog.createMany.mock
        .calls[0] as [{ data: { termsVersionId: number }[] }];
      expect(data.map((r) => r.termsVersionId)).toEqual([3, 4]);
    });

    it('이미 동의했으면 보인 버전이 낡았어도 409 TERMS_ALREADY_AGREED 가 먼저 — 응답을 잃고 다시 보낸 사이 약관이 바뀐 경우(api #326 code-review)', async () => {
      const service = await build({ termsAgreedAt: AGREED_AT });
      const e = (await service
        .agreeTerms(12, { ...shown, privacyVersion: 'v0.9' }, false, undefined)
        .catch((error: unknown) => error)) as ConflictException;
      expect((e.getResponse() as { code?: string }).code).toBe(
        'TERMS_ALREADY_AGREED',
      );
    });

    it('이미 동의했으면 시행 중인 필수 약관이 없어도 409 TERMS_ALREADY_AGREED — 500 이 아니다(api #326 code-review)', async () => {
      const service = await build({ termsAgreedAt: AGREED_AT });
      tx.codeItem.findMany.mockResolvedValue([]);
      const e = (await service
        .agreeTerms(12, shown, false, undefined)
        .catch((error: unknown) => error)) as ConflictException;
      expect(e).toBeInstanceOf(ConflictException);
      expect((e.getResponse() as { code?: string }).code).toBe(
        'TERMS_ALREADY_AGREED',
      );
    });

    it('이미 동의했으면 409 TERMS_ALREADY_AGREED — 이력을 더 남기지 않는다(앱이 code 로 가려 팝업을 내린다)', async () => {
      const service = await build({ termsAgreedAt: AGREED_AT });
      const e = (await service
        .agreeTerms(12, shown, false, undefined)
        .catch((error: unknown) => error)) as ConflictException;
      expect(e).toBeInstanceOf(ConflictException);
      expect((e.getResponse() as { code?: string }).code).toBe(
        'TERMS_ALREADY_AGREED',
      );
      expect(tx.accountTermsAgreementLog.createMany).not.toHaveBeenCalled();
    });

    describe('다시 동의 (WHALEERP-818)', () => {
      it('동의한 버전이 시행 중인 것과 다른 약관만 경로 REAGREEMENT · 접속 IP 로 남기고 동의 일시를 옮긴다', async () => {
        const service = await build({ termsAgreedAt: AGREED_AT });
        tx.accountTermsAgreementLog.findMany.mockResolvedValue([
          agreedLog('STAFF_TERMS_SERVICE', 3),
          agreedLog('STAFF_PRIVACY', 2),
          agreedLog('MARKETING', 5),
        ]);
        await service.agreeTerms(12, shown, true, '203.0.113.7');
        expect(tx.accountTermsAgreementLog.findMany).toHaveBeenCalledWith({
          where: { accountId: 12 },
          orderBy: { accountTermsAgreementLogId: 'desc' },
          select: {
            termsVersionId: true,
            isAgreed: true,
            termsVersion: { select: { termsTypeCode: true } },
          },
        });
        const [{ data }] = tx.accountTermsAgreementLog.createMany.mock
          .calls[0] as [{ data: { agreedAt: Date }[] }];
        expect(data).toEqual([
          {
            accountId: 12,
            termsVersionId: 4,
            isAgreed: true,
            agreedAt: data[0].agreedAt,
            channel: 'REAGREEMENT',
            clientAddress: '203.0.113.7',
          },
        ]);
        expect(tx.account.update).toHaveBeenCalledWith({
          where: { accountId: 12 },
          data: { termsAgreedAt: data[0].agreedAt },
        });
      });

      it('팝업이 보인 약관 유형이 저장하는 순간의 다시 동의할 약관과 다르면 409 TERMS_CHANGED — 보지 않은 약관에 이력을 남기지 않는다(#350 리뷰)', async () => {
        const service = await build({ termsAgreedAt: AGREED_AT });
        // 팝업은 개인정보만 보였는데 그사이 마케팅도 다시 동의할 약관이 됐다
        tx.accountTermsAgreementLog.findMany.mockResolvedValue([
          agreedLog('STAFF_TERMS_SERVICE', 3),
          agreedLog('STAFF_PRIVACY', 2),
          agreedLog('MARKETING', 1),
        ]);
        const e = (await service
          .agreeTerms(12, shown, false, undefined, ['STAFF_PRIVACY'])
          .catch((error: unknown) => error)) as ConflictException;
        expect((e.getResponse() as { code?: string }).code).toBe(
          'TERMS_CHANGED',
        );
        expect(tx.accountTermsAgreementLog.createMany).not.toHaveBeenCalled();
        await service.agreeTerms(12, shown, false, undefined, [
          'MARKETING',
          'STAFF_PRIVACY',
        ]);
        expect(tx.accountTermsAgreementLog.createMany).toHaveBeenCalledTimes(1);
      });

      it('마케팅만 다시 받을 때 — 체크하지 않으면 동의 안 함 한 줄, 계정의 동의 일시는 그대로', async () => {
        const service = await build({ termsAgreedAt: AGREED_AT });
        tx.accountTermsAgreementLog.findMany.mockResolvedValue([
          agreedLog('STAFF_TERMS_SERVICE', 3),
          agreedLog('STAFF_PRIVACY', 4),
          agreedLog('MARKETING', 1),
        ]);
        await service.agreeTerms(12, shown, false, undefined);
        const [{ data }] = tx.accountTermsAgreementLog.createMany.mock
          .calls[0] as [
          { data: { termsVersionId: number; isAgreed: boolean }[] },
        ];
        expect(data.map((r) => [r.termsVersionId, r.isAgreed])).toEqual([
          [5, false],
        ]);
        expect(tx.account.update).not.toHaveBeenCalled();
      });

      it('다시 동의할 약관이 있는데 보인 버전이 시행 중인 것과 다르면 409 TERMS_CHANGED — 이력을 남기지 않는다', async () => {
        const service = await build({ termsAgreedAt: AGREED_AT });
        tx.accountTermsAgreementLog.findMany.mockResolvedValue([
          agreedLog('STAFF_TERMS_SERVICE', 3),
          agreedLog('STAFF_PRIVACY', 2),
        ]);
        const e = (await service
          .agreeTerms(
            12,
            { ...shown, privacyVersion: 'v1.0' },
            false,
            undefined,
          )
          .catch((error: unknown) => error)) as ConflictException;
        expect((e.getResponse() as { code?: string }).code).toBe(
          'TERMS_CHANGED',
        );
        expect(tx.accountTermsAgreementLog.createMany).not.toHaveBeenCalled();
      });
    });

    it('필수 약관 가운데 시행 중인 것이 없으면 500', async () => {
      const service = await build();
      tx.termsVersion.findMany.mockResolvedValue([]);
      await expect(
        service.agreeTerms(12, shown, false, undefined),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });

  it.each([
    'agreeLocation',
    'pauseLocation',
    'resumeLocation',
    'withdrawLocation',
    'agreeHqSharing',
    'withdrawHqSharing',
    'agreeTerms',
  ] as const)('탈퇴 계정은 %s 가 401', async (method) => {
    const service = await build({ status: 'WITHDRAWN' });
    // agreeLocation · agreeHqSharing 만 보인 약관 · 문구 버전을 받는다
    const run = () =>
      method === 'agreeLocation'
        ? service.agreeLocation(12, 'v1.0')
        : method === 'agreeHqSharing'
          ? service.agreeHqSharing(12, HQ_SHARING_CONSENT_VERSION)
          : method === 'agreeTerms'
            ? service.agreeTerms(
                12,
                {
                  termsServiceVersion: 'v1.0',
                  privacyVersion: 'v1.1',
                  marketingVersion: 'v1.0',
                },
                false,
                undefined,
              )
            : service[method](12);
    await expect(run()).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
