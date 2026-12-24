import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { PosAccountKind } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { OrdersService } from '../src/pickup/orders/orders.service';
import { PosJwtService } from '../src/pos/session/pos-jwt.service';
import { PosSessionService } from '../src/pos/session/pos-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays, kstToday } from '../src/staff-members/kst-date';
import { createBp, deleteBps } from './hq-bp';

const URL = '/pickup/pos/order-settings';
const KST = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+09:00$/;
const DEFAULTS = {
  autoCancelMinutes: 15,
  minPickupMinutes: 5,
  pickupNumberRange: { start: 900, end: 999 },
  nextPickupNumberRange: null,
  updatedAt: null,
};

// 매장 프로그램의 주문 설정을 실제 DB 로 확인한다. 동시 첫 저장, DB CHECK, 결제의 번호 발급은 목으로 증명되지 않는다.
describe('매장 프로그램 주문 설정 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let store: { storeId: number };
  let other: { storeId: number };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${randomInt(100_000, 899_999)}`,
        tradeName: 'POS 설정 BP',
        accountStatusCode: 'ACTIVE',
      },
    }));
  });

  beforeEach(async () => {
    const createStore = () =>
      prisma.store.create({
        data: {
          storeCode: `ST${randomInt(100_000, 899_999)}`,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name: 'POS 설정 점포',
          storeStatusCode: 'OPERATING',
        },
      });
    store = await createStore();
    other = await createStore();
  });

  afterEach(async () => {
    const where = { storeId: { in: [store.storeId, other.storeId] } };
    await prisma.pickupNumberCounter.deleteMany({ where });
    await prisma.pickupStoreSetting.deleteMany({ where });
    await prisma.posSession.deleteMany({ where });
    await prisma.store.deleteMany({ where });
  });

  afterAll(async () => {
    await deleteBps(prisma, [bpCodeId]);
    await app.close();
  });

  /** 점포번호 로그인이 아직 없어 접속을 직접 만든다. */
  async function tokenOf(accountKind: PosAccountKind, storeId = store.storeId) {
    let adminAccountId: number | null = null;
    if (accountKind === 'ERP') {
      // 접속 표의 CHECK 가 ERP 접속에 관리자를 요구한다. 플랫폼 마스터 행을 빌린다.
      ({ adminAccountId } = await prisma.adminAccount.findFirstOrThrow({
        where: { loginId: 'whaleadmin' },
        select: { adminAccountId: true },
      }));
    }
    const { sessionId } = await app
      .get(PosSessionService, { strict: false })
      .issue(prisma, {
        storeId,
        deviceUid: randomUUID(),
        accountKind,
        adminAccountId,
      });
    return app.get(PosJwtService, { strict: false }).signAsync({
      sub: storeId,
      type: 'store',
      sid: sessionId,
      typ: 'access',
    });
  }

  const get = (token: string) =>
    request(app.getHttpServer())
      .get(URL)
      .set('Authorization', `Bearer ${token}`);
  const patch = (token: string, body: object) =>
    request(app.getHttpServer())
      .patch(URL)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const rowOf = (storeId = store.storeId) =>
    prisma.pickupStoreSetting.findUnique({ where: { storeId } });

  it.each(['STORE', 'ERP'] as const)(
    '%s 접속 — 행이 없으면 기본값이고 행을 만들지 않는다',
    async (kind) => {
      const res = await get(await tokenOf(kind)).expect(200);

      expect(res.body).toEqual(DEFAULTS);
      await expect(rowOf()).resolves.toBeNull();
    },
  );

  it('보낸 칸만 바뀌고, 만든 행은 주문받기 OFF 다. 다른 점포는 그대로다', async () => {
    const token = await tokenOf('STORE');

    const res = await patch(token, { autoCancelMinutes: 20 }).expect(200);
    expect(res.body).toMatchObject({
      ...DEFAULTS,
      autoCancelMinutes: 20,
      updatedAt: expect.stringMatching(KST) as string,
    });
    await expect(rowOf()).resolves.toMatchObject({
      isAcceptingOrders: false,
      lastHeartbeatAt: null,
    });
    await expect(rowOf(other.storeId)).resolves.toBeNull();

    await patch(token, { minPickupMinutes: 10 }).expect(200);
    const after = await get(token).expect(200);
    expect(after.body).toMatchObject({
      autoCancelMinutes: 20,
      minPickupMinutes: 10,
    });
    expect((await get(await tokenOf('ERP', other.storeId))).body).toEqual(
      DEFAULTS,
    );
  });

  it('행이 없는 점포에 두 PC 가 함께 저장해도 둘 다 성공하고 서로의 칸을 되돌리지 않는다', async () => {
    const [a, b] = [await tokenOf('STORE'), await tokenOf('ERP')];
    for (let i = 0; i < 5; i++) {
      await prisma.pickupStoreSetting.deleteMany({
        where: { storeId: store.storeId },
      });

      const results = await Promise.all([
        patch(a, { autoCancelMinutes: 30 }),
        patch(b, { pickupNumberRange: { start: 100, end: 299 } }),
      ]);

      expect(results.map((r) => r.status)).toEqual([200, 200]);
      await expect(rowOf()).resolves.toMatchObject({
        autoCancelMinutes: 30,
        nextPickupNumberStart: 100,
        nextPickupNumberEnd: 299,
        nextPickupNumberDate: kstToday(),
      });
    }
  });

  /** 결제 때와 같이 설정을 읽어 그 시각의 번호를 발급한다. */
  async function numberAt(paidAt: Date) {
    const orders = app.get(OrdersService, { strict: false });
    const setting = await prisma.pickupStoreSetting.findUniqueOrThrow({
      where: { storeId: store.storeId },
    });
    const issued = await prisma.$transaction((tx) =>
      orders['issueNumbers'](tx, setting, paidAt),
    );
    return issued.pickupNumber;
  }

  it('오늘 번호가 나가기 전에 저장하면 그날 첫 결제부터 새 번호대다', async () => {
    const res = await patch(await tokenOf('STORE'), {
      pickupNumberRange: { start: 100, end: 299 },
    }).expect(200);

    expect(res.body).toMatchObject({
      pickupNumberRange: { start: 100, end: 299 },
      nextPickupNumberRange: null,
    });
    // 0시 뒤에 늦게 발급되는 어제 결제는 옛 번호대다.
    await expect(numberAt(addDays(new Date(), -1))).resolves.toBe(900);
    await expect(numberAt(new Date())).resolves.toBe(100);
  });

  it('결제 뒤에 저장하면 오늘은 옛 번호대, 내일은 새 번호대', async () => {
    const token = await tokenOf('STORE');
    await patch(token, { autoCancelMinutes: 20 }).expect(200);
    await expect(numberAt(new Date())).resolves.toBe(900);

    const res = await patch(token, {
      pickupNumberRange: { start: 100, end: 299 },
    }).expect(200);

    const tomorrow = addDays(kstToday(), 1);
    expect(res.body).toMatchObject({
      pickupNumberRange: { start: 900, end: 999 },
      nextPickupNumberRange: {
        start: 100,
        end: 299,
        startsOn: tomorrow.toISOString().slice(0, 10),
      },
    });
    await expect(numberAt(new Date())).resolves.toBe(901);
    await expect(numberAt(addDays(new Date(), 1))).resolves.toBe(100);
  });

  it.each([
    ['빈 본문', {}],
    ['배열 본문', []],
    ['분 null', { autoCancelMinutes: null }],
    ['정수가 아닌 분', { minPickupMinutes: 7.5 }],
    ['번호대 null', { pickupNumberRange: null }],
    ['시작만', { pickupNumberRange: { start: 100 } }],
    ['끝만', { pickupNumberRange: { end: 999 } }],
    ['100개 미만', { pickupNumberRange: { start: 1, end: 99 } }],
    ['모르는 칸', { autoCancelMinutes: 20, isAcceptingOrders: true }],
  ])('400 — %s', async (_, body) => {
    await patch(await tokenOf('STORE'), body).expect(400);
    await expect(rowOf()).resolves.toBeNull();
  });

  it('본문이 아예 없어도 400 이다', async () => {
    await request(app.getHttpServer())
      .patch(URL)
      .set('Authorization', `Bearer ${await tokenOf('STORE')}`)
      .expect(400);
  });

  it('토큰이 없으면 401, 관리자 · 직원 토큰은 403', async () => {
    await request(app.getHttpServer()).get(URL).expect(401);
    await request(app.getHttpServer()).patch(URL).send({}).expect(401);
    const jwt = app.get(JwtService, { strict: false });
    const { adminAccountId, loginId } =
      await prisma.adminAccount.findFirstOrThrow({
        where: { loginId: 'whaleadmin' },
      });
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
        email: `pos-settings-${randomUUID()}@test.invalid`,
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
      for (const token of [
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
      ]) {
        await get(token).expect(403);
        await patch(token, { autoCancelMinutes: 20 }).expect(403);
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
