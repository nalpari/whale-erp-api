import { Prisma } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { hashPassword } from '../src/auth/password';
import { isTakingOrders } from '../src/pickup/orders/order-rules';
import type { PosSessionResponseDto } from '../src/pos/auth/dto/pos-session.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { countUnaccepted } from '../src/pickup/orders/unaccepted-streak';
import { countBlockedBy } from './blocked-by';
import { createBp, deleteBps } from './hq-bp';

const PASSWORD = 'Pos-e2e-password1!';
const KST = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+09:00$/;
const HEARTBEAT = '/pickup/pos/heartbeats';
const ACCEPTING = '/pickup/pos/accepting-orders';
const CLOSE = '/pickup/pos/devices/current/close';

// 매장 프로그램의 연결 신호 · 주문받기 · 종료를 실제 DB 로 확인한다. 행 잠금과 동시 첫 신호는 목으로 증명되지 않는다.
describe('매장 프로그램 연결 신호 · 주문받기 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let roleGroupId: number;
  let passwordHash: string;
  let loginId: string;
  let adminAccountId: number;
  let store: { storeId: number; storeCode: string };
  let other: { storeId: number; storeCode: string };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    passwordHash = await hashPassword(PASSWORD);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${randomInt(100_000, 899_999)}`,
        tradeName: 'POS 신호 BP',
        accountStatusCode: 'ACTIVE',
      },
    }));
    ({ roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    }));
  });

  beforeEach(async () => {
    const createStore = () =>
      prisma.store.create({
        data: {
          storeCode: `ST${randomInt(100_000, 899_999)}`,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name: 'POS 신호 점포',
          storeStatusCode: 'OPERATING',
        },
      });
    store = await createStore();
    other = await createStore();
    loginId = `pos${randomInt(10_000_000, 99_999_999)}`;
    ({ adminAccountId } = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId,
        name: '홍길동',
        passwordHash,
        roleTypeCode: 'BM',
        roleGroupId,
        joinPathCode: 'SIGNUP',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));
  });

  afterEach(async () => {
    const where = { storeId: { in: [store.storeId, other.storeId] } };
    await prisma.posSession.deleteMany({ where });
    await prisma.posDevice.deleteMany({ where });
    await prisma.pickupStoreSetting.deleteMany({ where });
    await prisma.adminLoginLog.deleteMany({ where: { adminAccountId } });
    await prisma.adminAccount.deleteMany({ where: { adminAccountId } });
    await prisma.store.deleteMany({ where });
  });

  afterAll(async () => {
    await deleteBps(prisma, [bpCodeId]);
    await app.close();
  });

  /** PC 한 대의 로그인 — 실행 ID 는 매장 프로그램처럼 로그인마다 새로 만든다. */
  async function pc(deviceUid: string = randomUUID(), at = store) {
    const res = await request(app.getHttpServer())
      .post('/pickup/pos/auth/erp-login')
      .send({
        loginId,
        password: PASSWORD,
        storeCode: at.storeCode,
        deviceUid,
      })
      .expect(200);
    const token = (res.body as PosSessionResponseDto).accessToken;
    const runUid = randomUUID();
    const auth = { Authorization: `Bearer ${token}` };
    const server = () => request(app.getHttpServer());
    return {
      deviceUid,
      runUid,
      beat: (run: string = runUid) =>
        server().post(HEARTBEAT).set(auth).send({ runUid: run }),
      accept: (isAcceptingOrders: boolean, run: string = runUid) =>
        server()
          .put(ACCEPTING)
          .set(auth)
          .send({ runUid: run, isAcceptingOrders }),
      close: (run: string = runUid) =>
        server().post(CLOSE).set(auth).send({ runUid: run }),
      logout: () => server().post('/pickup/pos/auth/logout').set(auth),
    };
  }

  /** 그 PC 의 접속을 만든 순서대로. */
  const sessionsOf = (deviceUid: string) =>
    prisma.posSession.findMany({
      where: { storeId: store.storeId, deviceUid },
      orderBy: { posSessionId: 'asc' },
    });
  const closedAtOf = async (deviceUid: string) =>
    (await deviceOf(deviceUid)).closedAt;

  const settingOf = (storeId = store.storeId) =>
    prisma.pickupStoreSetting.findUnique({ where: { storeId } });
  const deviceOf = (deviceUid: string) =>
    prisma.posDevice.findUniqueOrThrow({
      where: {
        storeId_deviceUid: { storeId: store.storeId, deviceUid },
      },
    });
  const isAccepting = async () => (await settingOf())!.isAcceptingOrders;
  /** 모든 PC 의 신호를 1분 넘게 지난 것으로 만든다. */
  const disconnect = () =>
    prisma.posDevice.updateMany({
      where: { storeId: store.storeId },
      data: { lastHeartbeatAt: new Date(Date.now() - 61_000) },
    });

  it('PC 두 대 — 켜져 있는 다른 PC 가 있으면 그대로, 마지막 PC 가 종료하면 OFF', async () => {
    const a = await pc();
    const first = await a.beat().expect(200);
    expect(first.body).toEqual({
      isAcceptingOrders: false,
      autoOffReason: null,
      serverTime: expect.stringMatching(KST) as string,
    });
    await a.accept(true).expect(200);

    const b = await pc();
    await expect(b.beat()).resolves.toMatchObject({
      body: { isAcceptingOrders: true },
    });
    const beatOfA = (await deviceOf(a.deviceUid)).lastHeartbeatAt;

    await b.close().expect(204);
    await expect(settingOf()).resolves.toMatchObject({
      isAcceptingOrders: true,
      // 종료한 B 가 아니라 남은 A 의 신호 시각이다.
      lastHeartbeatAt: beatOfA,
    });

    await a.close().expect(204);
    const after = await settingOf();
    expect(after).toMatchObject({
      isAcceptingOrders: false,
      lastHeartbeatAt: null,
    });
    // 결제 전 확인이 막힌다 — 켜기를 되살려도 신호 시각이 없어 받지 않는다.
    expect(
      isTakingOrders({ ...after!, isAcceptingOrders: true }, new Date()),
    ).toBe(false);
  });

  it('모든 PC 가 끊긴 뒤 같은 실행이 돌아오면 저장값 그대로, 다른 실행이면 OFF', async () => {
    const a = await pc();
    await a.accept(true).expect(200);
    await disconnect();

    await expect(a.beat()).resolves.toMatchObject({
      body: { isAcceptingOrders: true },
    });

    await disconnect();
    await expect(a.beat(randomUUID())).resolves.toMatchObject({
      body: { isAcceptingOrders: false },
    });
  });

  const ended = {
    status: 409,
    body: {
      code: 'RUN_ENDED',
      message: '이미 종료한 실행입니다. 새 실행 ID로 다시 보내 주세요.',
    },
  };

  it('끝난 실행의 신호 · 켜기는 409, 옛 실행의 늦은 종료는 204 이고 아무것도 바꾸지 않는다', async () => {
    const a = await pc();
    await a.accept(true).expect(200);
    const next = randomUUID();
    await a.accept(true, next).expect(200);
    const device = await deviceOf(a.deviceUid);
    const setting = await settingOf();

    await expect(a.beat(a.runUid)).resolves.toMatchObject(ended);
    await expect(a.accept(false, a.runUid)).resolves.toMatchObject(ended);
    await a.close(a.runUid).expect(204);
    await expect(deviceOf(a.deviceUid)).resolves.toEqual(device);
    await expect(settingOf()).resolves.toEqual(setting);

    await a.close(next.toUpperCase()).expect(204);
    await expect(a.accept(true, next)).resolves.toMatchObject(ended);
  });

  it('로그아웃하면 OFF 다', async () => {
    const a = await pc();
    await a.accept(true).expect(200);

    await a.logout().expect(204);

    await expect(settingOf()).resolves.toMatchObject({
      isAcceptingOrders: false,
      lastHeartbeatAt: null,
    });
    await expect(deviceOf(a.deviceUid)).resolves.toMatchObject({
      closedAt: expect.any(Date) as Date,
    });
    await a.beat().expect(401);
  });

  it('같은 PC 의 새 로그인은 새 실행이고, 앞 접속의 늦은 로그아웃 · 신호가 건드리지 않는다', async () => {
    const before = await pc();
    await before.accept(true).expect(200);
    const after = await pc(before.deviceUid);
    await expect(deviceOf(before.deviceUid)).resolves.toMatchObject({
      lastRunUid: null,
      endedRunUids: [before.runUid],
    });
    await expect(before.beat()).resolves.toMatchObject(ended);
    await expect(deviceOf(before.deviceUid)).resolves.toMatchObject({
      lastRunUid: null,
    });
    await after.accept(true).expect(200);

    await before.logout().expect(204);

    await expect(deviceOf(before.deviceUid)).resolves.toMatchObject({
      closedAt: null,
    });
    await expect(isAccepting()).resolves.toBe(true);
  });

  it('강제 종료 뒤 재로그인해 첫 신호 전에 종료하면 앞 실행의 ON 과 신호 시각이 지워진다', async () => {
    const crashed = await pc();
    await crashed.accept(true).expect(200);
    const again = await pc(crashed.deviceUid);

    await again.close().expect(204);

    await expect(settingOf()).resolves.toMatchObject({
      isAcceptingOrders: false,
      lastHeartbeatAt: null,
    });
    // 뒤바뀌어 늦게 온 그 실행의 신호 · 켜기는 409 다.
    await expect(again.accept(true)).resolves.toMatchObject(ended);
    await expect(closedAtOf(crashed.deviceUid)).resolves.not.toBeNull();
  });

  it('재로그인해 첫 신호 전인 PC 는 다른 PC 가 종료할 때 켜진 PC 로 세지 않는다', async () => {
    const a = await pc();
    await a.accept(true).expect(200);
    const b = await pc();
    await b.beat().expect(200);
    const again = await pc(a.deviceUid);

    await b.close().expect(204);

    await expect(settingOf()).resolves.toMatchObject({
      isAcceptingOrders: false,
      lastHeartbeatAt: null,
    });
    await expect(again.beat()).resolves.toMatchObject({
      status: 200,
      body: { isAcceptingOrders: false },
    });
  });

  it('다른 PC 의 나중 접속은 이 PC 의 로그아웃을 막지 않는다', async () => {
    const a = await pc();
    await pc();

    await a.logout().expect(204);

    await expect(closedAtOf(a.deviceUid)).resolves.not.toBeNull();
  });

  it('다른 점포의 나중 접속은 이 점포 PC 의 로그아웃을 막지 않는다', async () => {
    const a = await pc();
    await pc(a.deviceUid, other);

    await a.logout().expect(204);

    await expect(closedAtOf(a.deviceUid)).resolves.not.toBeNull();
  });

  it.each([
    ['종료', { revokedAt: new Date(), revokeReason: 'LOGOUT' as const }],
    ['만료', { expiresAt: new Date(Date.now() - 1_000) }],
  ])('나중 접속이 %s된 뒤 앞 접속이 로그아웃하면 닫는다', async (_, ended) => {
    const before = await pc();
    await pc(before.deviceUid);
    const [, later] = await sessionsOf(before.deviceUid);
    await prisma.posSession.update({
      where: { posSessionId: later.posSessionId },
      data: ended,
    });

    await before.logout().expect(204);

    await expect(closedAtOf(before.deviceUid)).resolves.not.toBeNull();
  });

  it('앞 접속이 살아 있어도 최신 접속의 로그아웃은 닫는다', async () => {
    const before = await pc();
    const after = await pc(before.deviceUid);

    await after.logout().expect(204);

    await expect(closedAtOf(before.deviceUid)).resolves.not.toBeNull();
  });

  it('409 뒤 새 실행 ID 로 보내면 켜져 있는 다른 PC 가 있을 때는 그대로, 없으면 OFF 다', async () => {
    const [a, b] = [await pc(), await pc()];
    await a.accept(true).expect(200);
    await b.beat().expect(200);
    await a.close().expect(204);
    await expect(a.beat()).resolves.toMatchObject(ended);

    await expect(a.beat(randomUUID())).resolves.toMatchObject({
      status: 200,
      body: { isAcceptingOrders: true },
    });

    await disconnect();
    await expect(a.beat(randomUUID())).resolves.toMatchObject({
      status: 200,
      body: { isAcceptingOrders: false },
    });
  });

  it('켠 뒤 같은 PC 의 다른 로그인이 커밋되면 409 를 받고 새 실행 ID 로 회복한다', async () => {
    const running = await pc();
    await running.accept(true).expect(200);
    await pc(running.deviceUid);

    await expect(running.beat()).resolves.toMatchObject(ended);

    const next = randomUUID();
    await running.beat(next).expect(200);
    await expect(running.accept(true, next)).resolves.toMatchObject({
      status: 200,
      body: { isAcceptingOrders: true },
    });
  });

  it('본 적 없는 옛 실행의 첫 신호가 늦게 오면 지금 실행은 409 를 받고 새 실행 ID 로 회복한다', async () => {
    const a = await pc();
    await a.accept(true).expect(200);
    await a.beat(randomUUID()).expect(200);

    await expect(a.beat()).resolves.toMatchObject(ended);

    await expect(a.accept(true, randomUUID())).resolves.toMatchObject({
      status: 200,
      body: { isAcceptingOrders: true },
    });
  });

  // PGlite 는 접속이 하나라 잠금 대기를 만들지 못한다.
  const realDbIt = process.env.E2E_REAL_POSTGRES === '1' ? it : it.skip;

  /** 설정 행을 잠근 채 요청을 보내고, 요청이 그 잠금을 기다리는 동안 `meanwhile` 을 실행한 뒤 커밋한다. */
  async function whileSettingLocked(
    send: () => request.Test,
    meanwhile: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ) {
    let response!: Promise<request.Response>;
    const locked = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pickup_store_settings WHERE store_id = ${store.storeId} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<
        { pid: number }[]
      >`SELECT pg_backend_pid() AS pid`;
      // then 을 불러야 요청이 나간다.
      response = send().then((res) => res);
      // 3초 — 트랜잭션 제한(5초)보다 먼저 까닭을 알린다.
      for (let i = 0; i < 60; i++) {
        if ((await countBlockedBy(prisma, pid)) > 0) return meanwhile(tx);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('요청이 잠금에서 기다리지 않았다');
    });
    try {
      await locked;
    } finally {
      // 실패하면 잠금은 롤백으로 풀린다. 보낸 요청이 다음 테스트로 넘어가지 않게 기다린다.
      await Promise.allSettled([response]);
    }
    return response;
  }

  realDbIt('신호 시각은 설정 행 잠금을 얻은 뒤에 정한다', async () => {
    const a = await pc();
    await a.beat().expect(200);
    let releasedAt!: Date;

    const res = await whileSettingLocked(
      () => a.beat(),
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        releasedAt = new Date();
      },
    );

    expect(res.status).toBe(200);
    const { lastHeartbeatAt } = (await settingOf())!;
    expect(lastHeartbeatAt!.getTime()).toBeGreaterThanOrEqual(
      releasedAt.getTime(),
    );
  });

  realDbIt('잠금을 기다리는 사이 끝난 접속의 신호는 401 이다', async () => {
    const a = await pc();
    await a.beat().expect(200);
    const before = await deviceOf(a.deviceUid);

    const res = await whileSettingLocked(
      () => a.beat(),
      () =>
        prisma.posSession.updateMany({
          where: { storeId: store.storeId },
          data: { revokedAt: new Date(), revokeReason: 'LOGOUT' },
        }),
    );

    expect(res).toMatchObject({
      status: 401,
      body: { code: 'SESSION_EXPIRED' },
    });
    await expect(deviceOf(a.deviceUid)).resolves.toEqual(before);
  });

  /** 미접수 자동 취소 `times` 건 — 자동 취소가 쓰는 함수 그대로다. */
  const autoCancel = async (
    times: number,
    client?: Prisma.TransactionClient,
  ) => {
    for (let i = 0; i < times; i++)
      await (client
        ? countUnaccepted(client, store.storeId)
        : prisma.$transaction((tx) => countUnaccepted(tx, store.storeId)));
  };

  it('미접수로 자동 OFF 된 이유는 재시작해도 남아 답하고, 켜면 이유와 횟수를 비운다', async () => {
    const a = await pc();
    await a.accept(true).expect(200);
    await autoCancel(2);

    const off = {
      status: 200,
      body: { isAcceptingOrders: false, autoOffReason: 'UNACCEPTED_STREAK' },
    };
    await expect(a.beat()).resolves.toMatchObject(off);
    await expect(a.beat(randomUUID())).resolves.toMatchObject(off);
    const savedAt = (await settingOf())!.updatedAt;

    const run = randomUUID();
    await expect(a.accept(true, run)).resolves.toMatchObject({
      status: 200,
      body: { isAcceptingOrders: true, autoOffReason: null },
    });
    await expect(settingOf()).resolves.toMatchObject({
      unacceptedStreak: 0,
      autoOffReason: null,
      updatedAt: savedAt,
    });

    await autoCancel(1);
    await expect(a.beat(run)).resolves.toMatchObject({
      body: { isAcceptingOrders: true, autoOffReason: null },
    });
  });

  it('자동 OFF 뒤 끄면 이유만 비우고 횟수는 그대로다', async () => {
    const a = await pc();
    await a.accept(true).expect(200);
    await autoCancel(2);
    const savedAt = (await settingOf())!.updatedAt;

    await expect(a.accept(false)).resolves.toMatchObject({
      status: 200,
      body: { isAcceptingOrders: false, autoOffReason: null },
    });
    await expect(settingOf()).resolves.toMatchObject({
      unacceptedStreak: 2,
      autoOffReason: null,
      updatedAt: savedAt,
    });
  });

  realDbIt('자동 취소의 OFF 를 기다린 켜기도 200 이고 ON 이다', async () => {
    const a = await pc();
    await a.accept(true).expect(200);

    const res = await whileSettingLocked(
      () => a.accept(true),
      (tx) => autoCancel(2, tx),
    );

    expect(res).toMatchObject({
      status: 200,
      body: { isAcceptingOrders: true, autoOffReason: null },
    });
    await expect(settingOf()).resolves.toMatchObject({ unacceptedStreak: 0 });
  });

  it('로그인을 거듭해도 끝난 실행은 최근 20개다', async () => {
    const a = await pc();
    await prisma.posDevice.updateMany({
      where: { storeId: store.storeId },
      data: {
        lastRunUid: a.runUid,
        endedRunUids: Array.from({ length: 20 }, () => randomUUID()),
      },
    });
    const { endedRunUids } = await deviceOf(a.deviceUid);

    await pc(a.deviceUid);

    await expect(deviceOf(a.deviceUid)).resolves.toMatchObject({
      endedRunUids: [...endedRunUids.slice(1), a.runUid],
    });
  });

  it('신호 · 켜기 · 종료는 주문 설정의 수정 시각을 바꾸지 않는다', async () => {
    const savedAt = new Date('2026-01-01T00:00:00.000Z');
    await prisma.pickupStoreSetting.create({
      data: { storeId: store.storeId, updatedAt: savedAt },
    });
    const a = await pc();

    await a.beat().expect(200);
    await a.accept(true).expect(200);
    await a.close().expect(204);

    await expect(settingOf()).resolves.toMatchObject({ updatedAt: savedAt });
  });

  it('두 PC 의 동시 첫 신호는 차례로 판정한다', async () => {
    for (let i = 0; i < 5; i++) {
      await prisma.posDevice.deleteMany({ where: { storeId: store.storeId } });
      await prisma.pickupStoreSetting.deleteMany({
        where: { storeId: store.storeId },
      });
      const [a, b] = [await pc(), await pc()];

      const results = await Promise.all([a.accept(true), b.beat()]);

      expect(results.map((r) => r.status)).toEqual([200, 200]);
      // 켜기가 먼저면 B 는 켜진 A 를 보고 두고, B 가 먼저면 켜기가 나중이다 — 어느 쪽이든 ON 이다.
      await expect(isAccepting()).resolves.toBe(true);
    }
  });

  it('다른 점포의 토큰은 그 점포만 바꾼다', async () => {
    const a = await pc();
    await a.accept(true).expect(200);
    const b = await pc(randomUUID(), other);

    await b.accept(false).expect(200);
    await b.close().expect(204);

    await expect(isAccepting()).resolves.toBe(true);
    await expect(settingOf(other.storeId)).resolves.toMatchObject({
      isAcceptingOrders: false,
    });
  });

  it('400 — 실행 ID · 주문받기 값의 문구', async () => {
    const a = await pc();
    for (const res of [
      await a.beat('x'),
      await a.close('x'),
      await a.accept(true, 'x'),
    ]) {
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        message: ['실행 ID 형식이 올바르지 않습니다.'],
      });
    }
    for (const value of ['true', 1, null, undefined]) {
      const res = await a.accept(value as unknown as boolean);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        message: ['주문받기 값은 true 또는 false 로 보내 주세요.'],
      });
    }
    await expect(settingOf()).resolves.toBeNull();
  });

  it('토큰이 없으면 401, 관리자 · 직원 토큰은 403', async () => {
    const jwt = app.get(JwtService, { strict: false });
    const admin = await prisma.adminSession.create({
      data: {
        adminAccountId,
        refreshTokenHash: randomUUID(),
        accessTokenHash: randomUUID(),
        refreshLastUsedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const account = await prisma.account.create({
      data: {
        email: `pos-acceptance-${randomUUID()}@test.invalid`,
        passwordHash: '!',
        realName: '직원',
        birthDate: new Date('1990-01-01'),
        phone: '01012345678',
        status: 'JOINED',
      },
    });
    const authSession = await prisma.authSession.create({
      data: {
        accountId: account.accountId,
        deviceIdentifier: 'e2e',
        refreshTokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    try {
      const tokens = [
        await jwt.signAsync({
          sub: adminAccountId,
          type: 'admin',
          typ: 'access',
          sid: admin.sessionId,
          loginId,
        }),
        await jwt.signAsync({
          sub: account.accountId,
          type: 'account',
          typ: 'access',
          sid: authSession.authSessionId,
          email: account.email,
        }),
      ];
      for (const [method, url] of [
        ['post', HEARTBEAT],
        ['put', ACCEPTING],
        ['post', CLOSE],
      ] as const) {
        await request(app.getHttpServer())[method](url).expect(401);
        for (const token of tokens)
          await request(app.getHttpServer())
            [method](url)
            .set('Authorization', `Bearer ${token}`)
            .expect(403);
      }
    } finally {
      await prisma.adminSession.delete({
        where: { sessionId: admin.sessionId },
      });
      await prisma.authSession.delete({
        where: { authSessionId: authSession.authSessionId },
      });
      await prisma.account.delete({
        where: { accountId: account.accountId },
      });
    }
  });
});
