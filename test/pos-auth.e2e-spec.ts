import { randomInt, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { hashPassword } from '../src/auth/password';
import type { PosSessionResponseDto } from '../src/pos/auth/dto/pos-session.response.dto';
import { PLATFORM_ADMIN_MAIL } from '../src/platform-admins/platform-admin-mail';
import { revokeErpPosSessions } from '../src/pos/session/revoke-erp-pos-sessions';
import { PosSessionService } from '../src/pos/session/pos-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countBlockedBy } from './blocked-by';
import { createBp, deleteBps } from './hq-bp';

const PASSWORD = 'Whale-admin-1';
const TEMP = 'Temp-pass-12';
const KST = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+09:00$/;
const HOUR = 3_600_000;

// 매장 프로그램(POS)의 웨일ERP 계정 로그인 · 재발급 · 로그아웃을 실제 DB 로 확인한다. 관리자 웹과 함께 세는 잠금,
// 로그아웃 뒤의 접근 토큰, store 토큰이 기존 경로를 열지 못하는 것은 목으로 증명되지 않는다.
describe('매장 프로그램 로그인 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let jwt: JwtService;
  let passwordHash: string;
  let bpCodeId: number;
  let roleGroupId: number;
  let store: { storeId: number; storeCode: string };
  let other: { storeId: number; storeCode: string };
  const adminIds: number[] = [];
  const extraBpIds: number[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // 초기화 메일은 보내지 않는다.
      .overrideProvider(PLATFORM_ADMIN_MAIL)
      .useValue({
        mail: { send: () => Promise.resolve({}) },
        webUrl: 'https://admin.e2e.test',
      })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService, { strict: false });
    passwordHash = await hashPassword(PASSWORD);

    const n = randomInt(100_000, 899_999);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        tradeName: 'POS 테스트 BP',
        accountStatusCode: 'ACTIVE',
      },
    }));
    const createStore = (code: number) =>
      prisma.store.create({
        data: {
          storeCode: `ST${code}`,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name: `POS 점포 ${code}`,
          storeStatusCode: 'OPERATING',
        },
      });
    store = await createStore(n);
    other = await createStore(n + 1);
    ({ roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    }));
  });

  afterAll(async () => {
    const byAdmin = { adminAccountId: { in: adminIds } };
    const extra = await prisma.store.findMany({
      where: { bpCodeId: { in: extraBpIds }, isHq: false },
      select: { storeId: true },
    });
    const byStore = {
      storeId: {
        in: [store.storeId, other.storeId, ...extra.map((s) => s.storeId)],
      },
    };
    await prisma.posSession.deleteMany({ where: byStore });
    await prisma.posDevice.deleteMany({ where: byStore });
    await prisma.pickupStoreSetting.deleteMany({ where: byStore });
    await prisma.adminLoginLog.deleteMany({ where: byAdmin });
    await prisma.adminSession.deleteMany({ where: byAdmin });
    await prisma.temporaryPassword.deleteMany({ where: byAdmin });
    await prisma.adminStoreMapping.deleteMany({ where: byAdmin });
    await prisma.adminChangeHistory.deleteMany({ where: byAdmin });
    await prisma.adminAccount.deleteMany({ where: byAdmin });
    await prisma.store.deleteMany({ where: byStore });
    await deleteBps(prisma, {
      where: { bpCodeId: { in: [bpCodeId, ...extraBpIds] } },
    });
    await app.close();
  });

  /** 매핑한 점포(`store`)만 관리하는 관리자. */
  async function createAdmin(over: Record<string, unknown> = {}) {
    const admin = await prisma.adminAccount.create({
      data: {
        loginId: `pos${randomInt(10_000_000, 99_999_999)}`,
        bpCodeId,
        name: '홍길동',
        passwordHash,
        roleTypeCode: 'BM',
        roleGroupId,
        joinPathCode: 'SIGNUP',
        isAllStores: false,
        accountStatusCode: 'ACTIVE',
        ...over,
      },
    });
    adminIds.push(admin.adminAccountId);
    await prisma.adminStoreMapping.create({
      data: {
        adminAccountId: admin.adminAccountId,
        storeId: store.storeId,
      },
    });
    return admin;
  }

  const erpLogin = (
    loginId: string,
    over: Record<string, unknown> = {},
    password = PASSWORD,
  ) =>
    request(app.getHttpServer())
      .post('/pickup/pos/auth/erp-login')
      .send({
        loginId,
        password,
        storeCode: store.storeCode,
        deviceUid: randomUUID(),
        deviceName: 'POS-PC',
        ...over,
      });
  const refresh = (refreshToken: string) =>
    request(app.getHttpServer())
      .post('/pickup/pos/auth/refresh')
      .send({ refreshToken });
  const logout = (token: string) =>
    request(app.getHttpServer())
      .post('/pickup/pos/auth/logout')
      .set('Authorization', `Bearer ${token}`);
  const session = async (loginId: string) =>
    (await erpLogin(loginId).expect(200)).body as PosSessionResponseDto;

  it('로그인 응답 — 시각은 +09:00, PC 행과 로그인 이력을 남기고 관리자 웹 세션은 만들지 않는다', async () => {
    const admin = await createAdmin();
    const deviceUid = randomUUID();

    const res = await erpLogin(admin.loginId, {
      deviceUid,
      storeCode: ` ${store.storeCode.toLowerCase()} `,
    }).expect(200);

    const body = res.body as PosSessionResponseDto;
    expect(body).toMatchObject({
      accountKind: 'ERP',
      store: { storeId: store.storeId, storeCode: store.storeCode },
      account: {
        adminAccountId: admin.adminAccountId,
        name: '홍길동',
        roleTypeCode: 'BM',
      },
      subscription: {
        endDate: null,
        lastUsableAt: null,
        renewalNoticeDays: null,
      },
    });
    expect(body.accessTokenExpiresAt).toMatch(KST);
    expect(body.refreshTokenExpiresAt).toMatch(KST);
    const access = Date.parse(body.accessTokenExpiresAt) - Date.now();
    expect(access).toBeGreaterThan(14 * 60_000);
    expect(access).toBeLessThanOrEqual(15 * 60_000);
    const { exp } = jwt.decode<{ exp: number }>(body.accessToken);
    expect(Date.parse(body.accessTokenExpiresAt)).toBe(exp * 1000);
    await expect(
      prisma.posDevice.findUniqueOrThrow({
        where: {
          storeId_deviceUid: { storeId: store.storeId, deviceUid },
        },
      }),
    ).resolves.toMatchObject({ deviceName: 'POS-PC' });
    const byAdmin = { adminAccountId: admin.adminAccountId };
    await expect(
      prisma.adminLoginLog.findMany({ where: byAdmin }),
    ).resolves.toEqual([
      expect.objectContaining({
        isSucceeded: true,
        clientAddress: expect.stringContaining('127.0.0.1') as unknown,
      }),
    ]);
    await expect(prisma.adminSession.count({ where: byAdmin })).resolves.toBe(
      0,
    );
  });

  it('재발급은 회전 없이 마지막 사용 + 1시간, 로그아웃하면 접근 · 재발급이 바로 401', async () => {
    const admin = await createAdmin();
    const first = await session(admin.loginId);

    const again = (await refresh(first.refreshToken!).expect(200))
      .body as PosSessionResponseDto;
    expect(again.refreshToken).toBeNull();
    const left = Date.parse(again.refreshTokenExpiresAt) - Date.now();
    expect(left).toBeGreaterThan(HOUR - 60_000);
    expect(left).toBeLessThanOrEqual(HOUR);
    await refresh(first.refreshToken!).expect(200);

    await logout(again.accessToken).expect(204);

    await logout(again.accessToken).expect(401);
    const ended = await refresh(first.refreshToken!).expect(401);
    expect(ended.body).toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('store 토큰은 @UserTypes 가 없는 경로도 관리자 · 직원 경로도 열지 못한다', async () => {
    const admin = await createAdmin();
    const { accessToken } = await session(admin.loginId);
    for (const path of [
      `/bp-codes/${bpCodeId}/stores`,
      `/bp-codes/${bpCodeId}/code-items`,
      '/stores',
      '/auth/account/me',
    ])
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(403);
  });

  it('관리자 키로 서명한 store 토큰과 관리자 토큰은 POS 경로를 열지 못한다', async () => {
    const admin = await createAdmin();
    await session(admin.loginId);
    const { posSessionId } = await prisma.posSession.findFirstOrThrow({
      where: { adminAccountId: admin.adminAccountId },
    });
    const forged = await jwt.signAsync({
      sub: store.storeId,
      type: 'store',
      typ: 'access',
      sid: posSessionId,
    });
    await logout(forged).expect(401);

    const web = await request(app.getHttpServer())
      .post('/auth/admin/login')
      .send({ loginId: admin.loginId, password: PASSWORD })
      .expect(200);
    await logout((web.body as { accessToken: string }).accessToken).expect(403);
  });

  it('관리하지 않는 점포 · 없는 점포는 403 STORE_NOT_MANAGED', async () => {
    const admin = await createAdmin();
    for (const storeCode of [other.storeCode, 'ST000000']) {
      const res = await erpLogin(admin.loginId, { storeCode }).expect(403);
      expect(res.body).toMatchObject({ code: 'STORE_NOT_MANAGED' });
    }
  });

  it('임시 비밀번호 · 강제 변경 대상은 403 PASSWORD_CHANGE_REQUIRED, 임시 비밀번호는 쓰지 않은 채다', async () => {
    const admin = await createAdmin();
    const temporary = await prisma.temporaryPassword.create({
      data: {
        adminAccountId: admin.adminAccountId,
        purpose: 'TEMPORARY',
        passwordHash: await hashPassword(TEMP),
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + HOUR),
      },
    });
    const byTemp = await erpLogin(admin.loginId, {}, TEMP).expect(403);
    expect(byTemp.body).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    await expect(
      prisma.temporaryPassword.findUniqueOrThrow({
        where: { temporaryPasswordId: temporary.temporaryPasswordId },
      }),
    ).resolves.toMatchObject({ usedAt: null, invalidatedAt: null });

    const flagged = await createAdmin({ isPasswordChangeRequired: true });
    const res = await erpLogin(flagged.loginId).expect(403);
    expect(res.body).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
  });

  it('잠금은 관리자 웹 로그인과 같은 횟수로 센다', async () => {
    const admin = await createAdmin();
    for (let i = 0; i < 3; i++)
      await request(app.getHttpServer())
        .post('/auth/admin/login')
        .send({ loginId: admin.loginId, password: 'wrong' })
        .expect(401);
    const fourth = await erpLogin(admin.loginId, {}, 'wrong').expect(401);
    expect(fourth.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });

    const fifth = await erpLogin(admin.loginId, {}, 'wrong').expect(429);
    expect(fifth.body).toMatchObject({ code: 'LOGIN_LOCKED' });
    expect((fifth.body as { lockExpiresAt: string }).lockExpiresAt).toMatch(
      KST,
    );
    await erpLogin(admin.loginId).expect(429);
    await request(app.getHttpServer())
      .post('/auth/admin/login')
      .send({ loginId: admin.loginId, password: PASSWORD })
      .expect(429);
  });

  it('미사용 계정은 403 ACCOUNT_UNAVAILABLE', async () => {
    const admin = await createAdmin({ accountStatusCode: 'INACTIVE' });
    const res = await erpLogin(admin.loginId).expect(403);
    expect(res.body).toMatchObject({ code: 'ACCOUNT_UNAVAILABLE' });
  });

  it('비밀번호 변경 대상이 되면 재발급이 접속을 끝내고, 다른 계정의 접속은 그대로다', async () => {
    const admin = await createAdmin();
    const reset = await session(admin.loginId);
    const untouched = await session((await createAdmin()).loginId);
    // 운영자의 비밀번호 초기화가 켜는 표시다.
    await prisma.adminAccount.update({
      where: { adminAccountId: admin.adminAccountId },
      data: { isPasswordChangeRequired: true },
    });

    await refresh(reset.refreshToken!).expect(401);
    await logout(reset.accessToken).expect(401);
    await expect(
      prisma.posSession.findFirstOrThrow({
        where: { adminAccountId: admin.adminAccountId },
      }),
    ).resolves.toMatchObject({ revokeReason: 'PASSWORD_CHANGED' });
    await refresh(untouched.refreshToken!).expect(200);
  });

  /** 관리자 웹 로그인의 접근 토큰. */
  const webToken = async (loginId: string, password = PASSWORD) =>
    (
      (
        await request(app.getHttpServer())
          .post('/auth/admin/login')
          .send({ loginId, password })
          .expect(200)
      ).body as { accessToken: string }
    ).accessToken;
  const webPost = (token: string, path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const webAlive = (token: string) =>
    request(app.getHttpServer())
      .get('/auth/admin/login-info')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  /** 점포번호 계정 접속 — 로그인 경로가 아직 없어 직접 만든다. */
  const storeSession = () =>
    app.get(PosSessionService, { strict: false }).issue(prisma, {
      storeId: store.storeId,
      deviceUid: randomUUID(),
      accountKind: 'STORE',
      adminAccountId: null,
    });
  const expectEnded = async (pos: PosSessionResponseDto) => {
    await logout(pos.accessToken).expect(401);
    await refresh(pos.refreshToken!).expect(401);
  };
  const NEW_PASSWORD = 'Whale-admin-2';
  const change = {
    newPassword: NEW_PASSWORD,
    newPasswordConfirm: NEW_PASSWORD,
  };

  it('본인 비밀번호 변경 — 그 계정의 ERP 접속만 바로 끊고 관리자 웹 · 다른 계정 · 점포번호 접속은 그대로다', async () => {
    const admin = await createAdmin();
    const mine = await session(admin.loginId);
    const others = await session((await createAdmin()).loginId);
    const byStore = await storeSession();
    const web = await webToken(admin.loginId);

    await webPost(web, '/auth/admin/me/password-change', {
      currentPassword: PASSWORD,
      ...change,
    }).expect(204);

    await expectEnded(mine);
    await expect(
      prisma.posSession.findFirstOrThrow({
        where: { adminAccountId: admin.adminAccountId },
      }),
    ).resolves.toMatchObject({ revokeReason: 'PASSWORD_CHANGED' });
    await webAlive(web);
    await refresh(others.refreshToken!).expect(200);
    await refresh(byStore.refreshToken).expect(200);
  });

  it('강제 비밀번호 변경 — ERP 접속을 바로 끊고 관리자 웹은 이어진다', async () => {
    const admin = await createAdmin();
    const mine = await session(admin.loginId);
    await prisma.temporaryPassword.create({
      data: {
        adminAccountId: admin.adminAccountId,
        purpose: 'TEMPORARY',
        passwordHash: await hashPassword(TEMP),
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + HOUR),
      },
    });
    const web = await webToken(admin.loginId, TEMP);

    await webPost(web, '/auth/admin/password-change', change).expect(204);

    await expectEnded(mine);
    await webAlive(web);
  });

  it('비밀번호 변경 트랜잭션이 되돌아가면 ERP 접속도 그대로다', async () => {
    const admin = await createAdmin();
    const mine = await session(admin.loginId);
    const web = await webToken(admin.loginId);
    // 접속을 끝낸 뒤에 쓰는 변경 이력을 실패시킨다.
    // 앞선 실행이 중간에 죽어 남긴 것을 먼저 지운다.
    await prisma.$executeRawUnsafe(
      'DROP FUNCTION IF EXISTS pos_auth_e2e_fail() CASCADE',
    );
    await prisma.$executeRawUnsafe(
      `CREATE FUNCTION pos_auth_e2e_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'pos_auth_e2e'; END $$`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER pos_auth_e2e_fail BEFORE INSERT ON admin_change_histories FOR EACH ROW WHEN (NEW.admin_account_id = ${admin.adminAccountId}) EXECUTE FUNCTION pos_auth_e2e_fail()`,
    );
    try {
      await webPost(web, '/auth/admin/me/password-change', {
        currentPassword: PASSWORD,
        ...change,
      }).expect(500);
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP FUNCTION pos_auth_e2e_fail() CASCADE',
      );
    }
    await refresh(mine.refreshToken!).expect(200);
  });

  it('운영자의 비밀번호 초기화 — ERP 접속을 바로 끊고 관리자 웹은 유지된다', async () => {
    const n = randomInt(100_000, 899_999);
    const { bpCodeId: resetBpId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        tradeName: 'POS 초기화 BP',
        accountStatusCode: 'ACTIVE',
      },
    });
    extraBpIds.push(resetBpId);
    const { storeCode } = await prisma.store.create({
      data: {
        storeCode: `ST${n}`,
        bpCodeId: resetBpId,
        storeTypeCode: 'DIRECT',
        name: 'POS 초기화 점포',
        storeStatusCode: 'OPERATING',
      },
    });
    const master = await createAdmin({
      bpCodeId: resetBpId,
      isAllStores: true,
      email: `pos${n}@whale.test`,
    });
    const platform = await prisma.bpCode.findFirstOrThrow({
      where: { bpCode: 'BP000000' },
    });
    const pm = await createAdmin({
      bpCodeId: platform.bpCodeId,
      roleTypeCode: 'PM',
      roleGroupId: (
        await prisma.roleGroup.findFirstOrThrow({
          where: { roleCode: 'PM000001' },
        })
      ).roleGroupId,
    });
    const mine = (await erpLogin(master.loginId, { storeCode }).expect(200))
      .body as PosSessionResponseDto;
    const others = await session((await createAdmin()).loginId);
    const web = await webToken(master.loginId);

    await webPost(
      await webToken(pm.loginId),
      `/bp-masters/${resetBpId}/password-reset`,
    ).expect(200);

    await expectEnded(mine);
    await webAlive(web);
    await refresh(others.refreshToken!).expect(200);
  });

  /** 다른 트랜잭션이 행을 잡은 동안 요청을 보내고, 요청이 그 잠금에서 기다리면 커밋한다. */
  const duringLock = async (
    work: (tx: Prisma.TransactionClient) => Promise<unknown>,
    send: () => request.Test,
  ) => {
    let response: Promise<request.Response> | undefined;
    const locked = prisma.$transaction(
      async (tx) => {
        const [{ pid }] = await tx.$queryRaw<
          { pid: number }[]
        >`SELECT pg_backend_pid() AS pid`;
        await work(tx);
        // then 을 불러야 요청이 나간다.
        response = send().then((res) => res);
        for (let i = 0; i < 100; i++) {
          if ((await countBlockedBy(prisma, pid)) > 0) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('요청이 잠금에서 기다리지 않았다');
      },
      { timeout: 15_000 },
    );
    try {
      await locked;
    } finally {
      // 실패하면 잠금은 롤백으로 풀린다. 보낸 요청이 다음 테스트로 넘어가지 않게 기다린다.
      await Promise.allSettled([response]);
    }
    return response!;
  };

  // PGlite 는 접속이 하나라 동시 요청을 재현하지 못한다.
  const realDbIt = process.env.E2E_REAL_POSTGRES === '1' ? it : it.skip;

  realDbIt(
    '로그인하는 사이 비밀번호 변경이 커밋되면 401 이고 접속을 만들지 않는다',
    async () => {
      const admin = await createAdmin();
      const passwordHash = await hashPassword(NEW_PASSWORD);
      const res = await duringLock(
        (tx) =>
          tx.adminAccount.update({
            where: { adminAccountId: admin.adminAccountId },
            data: { passwordHash },
          }),
        () => erpLogin(admin.loginId),
      );
      expect(res.status).toBe(401);
      await expect(
        prisma.posSession.count({
          where: { adminAccountId: admin.adminAccountId },
        }),
      ).resolves.toBe(0);
    },
  );

  realDbIt('접속 종료가 커밋되는 사이의 재발급은 401', async () => {
    const admin = await createAdmin();
    const mine = await session(admin.loginId);
    const res = await duringLock(
      (tx) =>
        revokeErpPosSessions(
          tx,
          [admin.adminAccountId],
          'PASSWORD_CHANGED',
          new Date(),
        ),
      () =>
        request(app.getHttpServer())
          .post('/pickup/pos/auth/refresh')
          .send({ refreshToken: mine.refreshToken }),
    );
    expect(res.status).toBe(401);
  });

  realDbIt(
    '로그인하는 사이 폐점이 커밋되면 403 이고 접속을 만들지 않는다',
    async () => {
      const admin = await createAdmin();
      const where = { storeId: store.storeId };
      const { storeStatusCode } = await prisma.store.findUniqueOrThrow({
        where,
      });
      try {
        const res = await duringLock(
          (tx) =>
            tx.store.update({ where, data: { storeStatusCode: 'CLOSED' } }),
          () => erpLogin(admin.loginId),
        );
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'STORE_NOT_MANAGED' });
      } finally {
        await prisma.store.update({ where, data: { storeStatusCode } });
      }
      await expect(
        prisma.posSession.count({
          where: { adminAccountId: admin.adminAccountId },
        }),
      ).resolves.toBe(0);
    },
  );

  realDbIt(
    '같은 새 PC 에서 두 계정이 이름 없이 동시에 처음 로그인해도 둘 다 성공한다',
    async () => {
      const first = await createAdmin();
      const second = await createAdmin();
      for (let i = 0; i < 20; i++) {
        const deviceUid = randomUUID();
        const results = await Promise.all(
          [first, second].map((admin) =>
            erpLogin(admin.loginId, { deviceUid, deviceName: undefined }).then(
              (res) => res.status,
            ),
          ),
        );
        expect(results).toEqual([200, 200]);
      }
    },
    30_000,
  );

  it('관리 점포에서 빠지거나 점포가 폐점하면 재발급이 접속을 끝낸다', async () => {
    const admin = await createAdmin();
    const first = await session(admin.loginId);
    await prisma.adminStoreMapping.updateMany({
      where: { adminAccountId: admin.adminAccountId },
      data: { isDeleted: true },
    });
    await refresh(first.refreshToken!).expect(401);
    await expect(
      prisma.posSession.findFirstOrThrow({
        where: { adminAccountId: admin.adminAccountId },
      }),
    ).resolves.toMatchObject({ revokeReason: 'STORE_NOT_MANAGED' });

    const all = await createAdmin({ isAllStores: true });
    const second = await session(all.loginId);
    await prisma.store.update({
      where: { storeId: store.storeId },
      data: { storeStatusCode: 'CLOSED', closedDate: new Date() },
    });
    await refresh(second.refreshToken!).expect(401);
    await expect(
      prisma.posSession.findFirstOrThrow({
        where: { adminAccountId: all.adminAccountId },
      }),
    ).resolves.toMatchObject({ revokeReason: 'STORE_CLOSED' });
    // 폐점 점포는 로그인에서도 관리할 수 없는 점포와 같은 403 이다.
    const closed = await erpLogin(all.loginId).expect(403);
    expect(closed.body).toMatchObject({ code: 'STORE_NOT_MANAGED' });
  });
});
