// 응답 본문(supertest 의 any)을 깊이 들여다보는 검사라 any 를 그대로 읽는다.
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminSessionService } from '../src/admin-session/admin-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays, kstToday } from '../src/staff-members/kst-date';
import { TermsVersionActivationService } from '../src/terms-versions/terms-version-activation.service';
import { createBp, deleteBps } from './hq-bp';

// 이용약관 관리(/terms-versions)와 약관 전환 배치를 실제 DB 로 확인한다. 마이그레이션이 넣은 메뉴로 경로 권한을 찾는지,
// 간주 동의 SQL 이 맞는 계정에만 이력을 남기는지는 단위 테스트가 목으로 가정만 하므로 여기서만 증명된다.
describe('이용약관 관리 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const n = randomInt(100_000, 990_000);
  const adminIds: number[] = [];
  const accountIds: number[] = [];
  /** 테스트가 만든 약관 버전 — 끝나면 이력과 함께 지우고, 껐던 버전을 다시 켠다 */
  const createdVersionIds: number[] = [];
  const restore: { termsVersionId: number; column?: string }[] = [];

  let customerBpId: number | undefined;
  let pmId: number;
  let baId: number;
  let agreerId: number;
  let withdrawnId: number;
  let inactiveId: number;
  let privacyCollectV1: number;
  let agreedAccountId: number;
  let declinedAccountId: number;
  let termsServiceV1: number;
  let staffPrivacyV1: number;

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.listen(0);
    prisma = app.get(PrismaService);

    const active = (termsTypeCode: string) =>
      prisma.termsVersion.findFirstOrThrow({
        where: { termsTypeCode, isActive: true, isDeleted: false },
        orderBy: [{ effectiveDate: 'desc' }, { termsVersionId: 'desc' }],
      });
    termsServiceV1 = (await active('TERMS_SERVICE')).termsVersionId;
    staffPrivacyV1 = (await active('STAFF_PRIVACY')).termsVersionId;
    privacyCollectV1 = (await active('PRIVACY_COLLECT')).termsVersionId;

    const { bpCodeId: platformBpId } = await prisma.bpCode.findFirstOrThrow({
      where: { bpCode: 'BP000000' },
    });
    // 마이그레이션이 PM000001 에 이용약관 관리 조회 · 등록 · 수정 · 삭제를 준다
    const { roleGroupId: pmGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'PM000001' },
    });
    ({ bpCodeId: customerBpId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '약관 관리 테스트 BP',
      },
    }));
    const { roleGroupId: bmGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });

    const admin = async (
      prefix: string,
      roleTypeCode: string,
      roleGroupId: number,
      over: Record<string, unknown> = {},
    ) => {
      const { adminAccountId } = await prisma.adminAccount.create({
        data: {
          loginId: `${prefix}${n}`,
          name: `시험${prefix}`,
          bpCodeId: platformBpId,
          passwordHash: '!',
          roleTypeCode,
          roleGroupId,
          joinPathCode: 'PLATFORM_REGISTERED',
          isAllStores: true,
          accountStatusCode: 'ACTIVE',
          ...over,
        },
      });
      adminIds.push(adminAccountId);
      return adminAccountId;
    };
    pmId = await admin('tvpm', 'PM', pmGroupId);
    baId = await admin('tvbm', 'BM', bmGroupId, { bpCodeId: customerBpId });
    agreerId = await admin('tvag', 'BM', bmGroupId, {
      bpCodeId: customerBpId,
      termsOfUseVersionId: termsServiceV1,
    });
    withdrawnId = await admin('tvwd', 'BM', bmGroupId, {
      bpCodeId: customerBpId,
      termsOfUseVersionId: termsServiceV1,
      accountStatusCode: 'WITHDRAWN',
    });
    // 미사용 계정 — 간주 동의에서 빠지고, 다시 사용으로 바뀌면 로그인 정보가 재동의를 묻는다
    inactiveId = await admin('tvin', 'BM', bmGroupId, {
      bpCodeId: customerBpId,
      termsOfUseVersionId: termsServiceV1,
      privacyVersionId: privacyCollectV1,
      termsAgreedAt: new Date('2026-10-02T00:00:00Z'),
      accountStatusCode: 'INACTIVE',
    });

    const account = async (tag: string, agreedLast: boolean) => {
      const { accountId } = await prisma.account.create({
        data: {
          email: `tv-${tag}-${n}@test.invalid`,
          passwordHash: '!',
          realName: `약관${tag}`,
          birthDate: new Date('1998-03-04'),
          phone: `010${String(n).padStart(8, '0')}`.slice(0, 11),
          status: 'JOINED',
        },
      });
      accountIds.push(accountId);
      await prisma.accountTermsAgreementLog.create({
        data: {
          accountId,
          termsVersionId: staffPrivacyV1,
          isAgreed: true,
          channel: 'SIGNUP',
          agreedAt: new Date('2026-10-02T00:00:00Z'),
        },
      });
      if (!agreedLast)
        await prisma.accountTermsAgreementLog.create({
          data: {
            accountId,
            termsVersionId: staffPrivacyV1,
            isAgreed: false,
            channel: 'REAGREEMENT',
            agreedAt: new Date('2026-10-03T00:00:00Z'),
          },
        });
      return accountId;
    };
    agreedAccountId = await account('ok', true);
    declinedAccountId = await account('no', false);
  });

  afterAll(async () => {
    try {
      if (!prisma) return;
      if (createdVersionIds.length) {
        // 배치가 옮긴 동의 버전 칸을 되돌린다 — 이 테스트 밖의 계정도 옮겨졌을 수 있다
        for (const r of restore)
          if (r.column)
            await prisma.$executeRawUnsafe(
              `UPDATE "admin_accounts" SET "${r.column}" = $1 WHERE "${r.column}" = ANY($2::int[])`,
              r.termsVersionId,
              createdVersionIds,
            );
        await prisma.termsAgreementLog.deleteMany({
          where: { termsVersionId: { in: createdVersionIds } },
        });
        await prisma.accountTermsAgreementLog.deleteMany({
          where: { termsVersionId: { in: createdVersionIds } },
        });
        await prisma.termsVersion.deleteMany({
          where: { termsVersionId: { in: createdVersionIds } },
        });
        await prisma.termsVersion.updateMany({
          where: {
            termsVersionId: { in: restore.map((r) => r.termsVersionId) },
          },
          data: { isActive: true },
        });
      }
      if (accountIds.length) {
        await prisma.accountTermsAgreementLog.deleteMany({
          where: { accountId: { in: accountIds } },
        });
        await prisma.account.deleteMany({
          where: { accountId: { in: accountIds } },
        });
      }
      if (adminIds.length) {
        await prisma.termsAgreementLog.deleteMany({
          where: { adminAccountId: { in: adminIds } },
        });
        await prisma.adminSession.deleteMany({
          where: { adminAccountId: { in: adminIds } },
        });
        await prisma.adminAccount.deleteMany({
          where: { adminAccountId: { in: adminIds } },
        });
      }
      if (customerBpId !== undefined)
        await deleteBps(prisma, { where: { bpCodeId: customerBpId } });
    } finally {
      // 정리가 실패해도 앱을 닫는다 — 닫지 않으면 jest 가 끝나지 않는다.
      await app?.close();
    }
  });

  // 관리자 토큰은 살아 있는 관리자 세션(admin_sessions)이 있어야 가드를 통과한다.
  const tokenOf = async (sub: number) =>
    (
      await app.get(AdminSessionService).issue({ adminAccountId: sub }, (sid) =>
        app.get(JwtService).signAsync({
          sub,
          type: 'admin',
          loginId: `admin${sub}`,
          typ: 'access',
          sid,
        }),
      )
    ).accessToken;
  const call = async (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    sub: number,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await tokenOf(sub)}`);

  /** 본문을 보내는 요청 — call 은 async 라 돌려준 요청이 곧바로 보내진다 */
  const send = async (
    method: 'post' | 'put',
    path: string,
    sub: number,
    body: object,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await tokenOf(sub)}`)
      .send(body);

  const ymd = (date: Date) => date.toISOString().slice(0, 10);

  it('플랫폼 마스터는 약관 유형 열셋(웨일ERP 6 · 픽업오더 7)을 보고, BP 계정은 403', async () => {
    expect((await call('get', '/terms-versions/types', baId)).status).toBe(403);
    const res = await call('get', '/terms-versions/types', pmId);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(13);
    expect(
      res.body.items.find((t: any) => t.termsTypeCode === 'TERMS_SERVICE'),
    ).toMatchObject({ activeVersion: { termsVersionId: termsServiceV1 } });
  });

  it('시행 예정 버전을 등록 · 수정 · 삭제한다 — 같은 번호는 409, 오늘 시행은 400', async () => {
    const version = `v99.${n % 10000}`;
    const effectiveDate = ymd(addDays(kstToday(), 400));
    const body = {
      termsTypeCode: 'TERMS_SERVICE',
      version,
      title: '시험 약관',
      effectiveDate,
      content: '## 제1조',
      isReagreementRequired: false,
    };
    const created = await send('post', '/terms-versions', pmId, body);
    expect(created.status).toBe(201);
    const id: number = created.body.termsVersionId;
    createdVersionIds.push(id);

    expect((await send('post', '/terms-versions', pmId, body)).status).toBe(
      409,
    );
    const today = await send('post', '/terms-versions', pmId, {
      ...body,
      version: `v100.${n % 10000}`,
      effectiveDate: ymd(kstToday()),
    });
    expect(today.status).toBe(400);
    expect(today.body.message).toBe('시행일은 내일 이후로 선택해 주세요.');

    const list = await call(
      'get',
      '/terms-versions?termsTypeCode=TERMS_SERVICE',
      pmId,
    );
    expect(
      list.body.items.find((v: any) => v.termsVersionId === id),
    ).toMatchObject({
      state: 'SCHEDULED',
      createdByName: '시험tvpm',
      updatedAt: null,
    });

    const put = await send('put', `/terms-versions/${id}`, pmId, {
      title: '고친 약관',
      effectiveDate,
      content: '## 바뀜',
      isReagreementRequired: true,
    });
    expect(put.status).toBe(204);
    const detail = await call('get', `/terms-versions/${id}`, pmId);
    expect(detail.body).toMatchObject({
      title: '고친 약관',
      content: '## 바뀜',
      isReagreementRequired: true,
      updatedByName: '시험tvpm',
    });

    // 적용 중 버전은 고치지 못한다
    expect(
      (await call('delete', `/terms-versions/${termsServiceV1}`, pmId)).status,
    ).toBe(409);
    expect((await call('delete', `/terms-versions/${id}`, pmId)).status).toBe(
      204,
    );
    expect((await call('get', `/terms-versions/${id}`, pmId)).status).toBe(404);
  });

  // 같은 유형에 동시에 쓰면 유형 advisory lock 이 차례를 세운다 — 잠금이 빠지면 같은 번호는 고유 인덱스 위반(500)으로, 번호가 다르고
  // 시행일이 같은 둘은 DB 제약이 없어 둘 다 들어간다. 동시 연결이 필요해 PGlite(E2E_SINGLE_BACKEND=1)에서는 건너뛴다.
  (process.env.E2E_SINGLE_BACKEND ? it.skip : it)(
    '같은 유형에 동시에 등록하면 하나만 들어간다 — 같은 번호는 409, 같은 시행일은 400',
    async () => {
      const effectiveDate = ymd(addDays(kstToday(), 500));
      const body = (version: string) => ({
        termsTypeCode: 'TERMS_SERVICE',
        version,
        title: '동시 등록',
        effectiveDate,
        content: '## 제1조',
        isReagreementRequired: false,
      });
      const remember = (res: request.Response) => {
        if (res.status === 201) createdVersionIds.push(res.body.termsVersionId);
        return res.status;
      };
      const same = await Promise.all([
        send('post', '/terms-versions', pmId, body(`v101.${n % 10000}`)),
        send('post', '/terms-versions', pmId, body(`v101.${n % 10000}`)),
      ]);
      expect(same.map(remember).sort()).toEqual([201, 409]);
      const sameDate = await Promise.all([
        send('post', '/terms-versions', pmId, body(`v102.${n % 10000}`)),
        send('post', '/terms-versions', pmId, body(`v103.${n % 10000}`)),
      ]);
      expect(sameDate.map(remember).sort()).toEqual([201, 400]);
      // 다음 시험이 이 날짜에 막히지 않게 지운다(번호는 지워도 다시 쓰지 않는다)
      for (const id of createdVersionIds.slice(-2))
        await call('delete', `/terms-versions/${id}`, pmId);
    },
  );

  it('전환 배치 — 시행일이 온 버전을 켜고, 이전 버전에 동의해 있던 계정만 간주 동의한다(다시 돌면 그대로)', async () => {
    const today = kstToday();
    const add = async (
      termsTypeCode: string,
      previous: number,
      column?: string,
    ) => {
      const { termsVersionId } = await prisma.termsVersion.create({
        data: {
          termsTypeCode,
          version: `v97.${n % 10000}`,
          title: '배치 시험',
          content: '본문',
          effectiveDate: today,
        },
      });
      createdVersionIds.push(termsVersionId);
      restore.push({ termsVersionId: previous, column });
      return termsVersionId;
    };
    const termsServiceV2 = await add(
      'TERMS_SERVICE',
      termsServiceV1,
      'terms_of_use_version_id',
    );
    const staffPrivacyV2 = await add('STAFF_PRIVACY', staffPrivacyV1);

    const run = async () => {
      const result = await prisma.$transaction((tx) =>
        app.get(TermsVersionActivationService).run(tx),
      );
      expect(result.failed).toEqual([]);
      return result.changed;
    };
    expect(await run()).toBeGreaterThanOrEqual(2);

    const flags = await prisma.termsVersion.findMany({
      where: {
        termsVersionId: {
          in: [termsServiceV1, termsServiceV2, staffPrivacyV1, staffPrivacyV2],
        },
      },
      select: { termsVersionId: true, isActive: true },
    });
    expect(
      Object.fromEntries(flags.map((f) => [f.termsVersionId, f.isActive])),
    ).toEqual({
      [termsServiceV1]: false,
      [termsServiceV2]: true,
      [staffPrivacyV1]: false,
      [staffPrivacyV2]: true,
    });

    const adminLogs = await prisma.termsAgreementLog.findMany({
      where: {
        termsVersionId: termsServiceV2,
        adminAccountId: { in: adminIds },
      },
    });
    expect(
      adminLogs.map((l) => [l.adminAccountId, l.channel, l.isAgreed]),
    ).toEqual([[agreerId, 'TERMS_CHANGED', true]]);
    const columns = await prisma.adminAccount.findMany({
      where: { adminAccountId: { in: [agreerId, withdrawnId, inactiveId] } },
      select: {
        adminAccountId: true,
        termsOfUseVersionId: true,
        termsOfUseAgreedAt: true,
      },
      orderBy: { adminAccountId: 'asc' },
    });
    // 동의 버전 칸과 동의 일시가 함께 옮겨진다 — 일시는 배치 시각(방금). 탈퇴 · 미사용 계정은 그대로
    expect(columns).toEqual([
      {
        adminAccountId: agreerId,
        termsOfUseVersionId: termsServiceV2,
        termsOfUseAgreedAt: expect.any(Date),
      },
      {
        adminAccountId: withdrawnId,
        termsOfUseVersionId: termsServiceV1,
        termsOfUseAgreedAt: null,
      },
      {
        adminAccountId: inactiveId,
        termsOfUseVersionId: termsServiceV1,
        termsOfUseAgreedAt: null,
      },
    ]);

    // 미사용 계정을 다시 사용으로 — 로그인 정보가 바뀐 이용약관만 다시 묻고, 동의하면 비워진다
    await prisma.adminAccount.update({
      where: { adminAccountId: inactiveId },
      data: { accountStatusCode: 'ACTIVE' },
    });
    const info = await call('get', '/auth/admin/login-info', inactiveId);
    expect(info.status).toBe(200);
    expect(info.body.account.reagreementTerms).toEqual([
      {
        termsVersionId: termsServiceV2,
        termsTypeCode: 'TERMS_SERVICE',
        version: `v97.${n % 10000}`,
        title: '배치 시험',
      },
    ]);
    const stale = await send(
      'post',
      '/auth/admin/me/terms-reagreements',
      inactiveId,
      { termsVersionIds: [termsServiceV1] },
    );
    expect([stale.status, stale.body.code]).toEqual([409, 'TERMS_CHANGED']);
    const agreed = await send(
      'post',
      '/auth/admin/me/terms-reagreements',
      inactiveId,
      { termsVersionIds: [termsServiceV2] },
    );
    expect(agreed.status).toBe(204);
    expect(
      (await call('get', '/auth/admin/login-info', inactiveId)).body.account
        .reagreementTerms,
    ).toEqual([]);
    const again = await send(
      'post',
      '/auth/admin/me/terms-reagreements',
      inactiveId,
      { termsVersionIds: [termsServiceV2] },
    );
    expect([again.status, again.body.code]).toEqual([
      409,
      'TERMS_ALREADY_AGREED',
    ]);
    const reagreed = await prisma.termsAgreementLog.findMany({
      where: { adminAccountId: inactiveId },
      select: { termsVersionId: true, channel: true },
    });
    expect(reagreed).toEqual([
      { termsVersionId: termsServiceV2, channel: 'REAGREEMENT' },
    ]);
    expect(Date.now() - columns[0].termsOfUseAgreedAt!.getTime()).toBeLessThan(
      60_000,
    );

    const staffLogs = await prisma.accountTermsAgreementLog.findMany({
      where: { termsVersionId: staffPrivacyV2, accountId: { in: accountIds } },
    });
    expect(staffLogs.map((l) => [l.accountId, l.channel])).toEqual([
      [agreedAccountId, 'TERMS_CHANGED'],
    ]);
    expect(declinedAccountId).not.toBe(agreedAccountId);

    // 공개 약관 API 가 새 버전을 준다
    const pub = await request(app.getHttpServer()).get(
      '/public-terms-versions',
    );
    expect(
      pub.body.items.find((t: any) => t.termsTypeCode === 'TERMS_SERVICE')
        ?.version,
    ).toBe(`v97.${n % 10000}`);
    // 픽업오더 고객 앱의 약관은 웨일ERP 약관 화면에 나오지 않는다
    expect(
      pub.body.items.filter((t: { termsTypeCode: string }) =>
        t.termsTypeCode.startsWith('PICKUP_'),
      ),
    ).toEqual([]);
    const pickup = await request(app.getHttpServer()).get(
      '/public-terms-versions/PICKUP_SERVICE',
    );
    expect(pickup.status).toBe(404);

    // 동의 이력 팝업
    const history = await call(
      'get',
      `/terms-versions/${staffPrivacyV2}/agreements?keyword=tv-ok-${n}`,
      pmId,
    );
    expect(history.body).toMatchObject({
      total: 1,
      items: [{ loginId: `tv-ok-${n}@test.invalid`, channel: 'TERMS_CHANGED' }],
    });

    // 다시 돌면 이 두 유형에는 바뀌는 것이 없다
    await run();
    expect(
      await prisma.accountTermsAgreementLog.count({
        where: {
          termsVersionId: staffPrivacyV2,
          accountId: { in: accountIds },
        },
      }),
    ).toBe(1);
  });
});
