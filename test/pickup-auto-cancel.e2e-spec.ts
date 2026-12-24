import { randomInt, randomUUID } from 'node:crypto';
import { HttpException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { AutoCancelService } from '../src/pickup/orders/auto-cancel.service';
import { OrdersService } from '../src/pickup/orders/orders.service';
import { StoreOrdersService } from '../src/pickup/store-orders/store-orders.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps, freeStoreCode } from './hq-bp';

// 자동 취소와 접수 · 고객 취소가 겹치는 경우는 실제 잠금으로만 증명된다. PGlite 는 연결이 하나뿐이라 진짜 PostgreSQL 로 돌린다.
describe('미접수 자동 취소 (e2e, DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let autoCancel: AutoCancelService;
  let storeOrders: StoreOrdersService;
  let orders: OrdersService;
  let bpCodeId: number;
  let storeId: number;
  let seq = 0;
  const n = randomInt(100_000, 999_999);
  const SECOND = 1_000;
  const MINUTE = 60 * SECOND;

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    autoCancel = app.get(AutoCancelService);
    storeOrders = app.get(StoreOrdersService);
    orders = app.get(OrdersService);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${randomInt(100_000, 999_999)}`,
        accountStatusCode: 'ACTIVE',
      },
    }));
    ({ storeId } = await prisma.store.create({
      data: {
        storeCode: await freeStoreCode(prisma),
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name: '픽업 1호점',
        storeStatusCode: 'OPERATING',
      },
    }));
  }, 30_000);

  afterEach(async () => {
    const order = { bpCodeId };
    await prisma.pickupRefund.deleteMany({ where: { order } });
    await prisma.pickupPayment.deleteMany({ where: { order } });
    await prisma.pickupClaim.deleteMany({ where: { order } });
    await prisma.pickupOrderEvent.deleteMany({ where: { order } });
    await prisma.pickupOrderStatusHistory.deleteMany({ where: { order } });
    await prisma.pickupOrder.deleteMany({ where: order });
    if (!storeId) return;
    await prisma.pickupStoreRequest.deleteMany({ where: { storeId } });
    await prisma.pickupStoreSetting.deleteMany({ where: { storeId } });
  });

  afterAll(async () => {
    if (storeId) {
      await prisma.store.deleteMany({ where: { storeId } });
      await deleteBps(prisma, [bpCodeId]);
    }
    await app?.close();
  });

  /** 주문받기를 켠다 — 켜고 끄기는 매장 프로그램(POS) 쪽 일이라 표를 바로 고친다. 켤 때 횟수 · 이유를 비우는 것도 그쪽이 한다. */
  const turnOn = () =>
    prisma.pickupStoreSetting.upsert({
      where: { storeId },
      create: { storeId, isAcceptingOrders: true, lastHeartbeatAt: new Date() },
      update: {
        isAcceptingOrders: true,
        autoOffReason: null,
        unacceptedStreak: 0,
        lastHeartbeatAt: new Date(),
      },
    });
  const turnOff = () =>
    prisma.pickupStoreSetting.update({
      where: { storeId },
      data: { isAcceptingOrders: false },
    });
  const settingOf = () =>
    prisma.pickupStoreSetting.findUniqueOrThrow({ where: { storeId } });
  /** 자동 취소 예정 시각이 지난(기본) 접수대기 주문. */
  const newOrder = async (autoCancelIn = -1) => {
    const paidAt = new Date(Date.now() - 15 * MINUTE);
    seq += 1;
    const { pickupOrderId } = await prisma.pickupOrder.create({
      data: {
        bpCodeId,
        storeId,
        customerId: n,
        status: 'WAITING_ACCEPTANCE',
        pickupMinutes: 10,
        orderNumber: `${n}${String(seq).padStart(10, '0')}`,
        pickupNumber: 900,
        customerName: '박민준',
        customerPhone: '01012345678',
        storeName: '픽업 1호점',
        itemsAmount: 10000,
        paymentAmount: 10000,
        taxableAmount: 9091,
        vatAmount: 909,
        consentedAt: paidAt,
        paidAt,
        arrivalAt: paidAt,
        autoCancelAt: new Date(Date.now() + autoCancelIn),
        payments: {
          create: {
            storeId,
            method: 'CARD',
            status: 'APPROVED',
            pgOrderId: `PK${n}-${seq}`,
            amount: 10000,
            authTid: `AUTH${n}-${seq}`,
            tid: `TID${n}-${seq}`,
            authenticatedAt: paidAt,
            approvedAt: paidAt,
          },
        },
      },
    });
    return pickupOrderId;
  };
  const statusOf = async (pickupOrderId: number) =>
    (await prisma.pickupOrder.findUniqueOrThrow({ where: { pickupOrderId } }))
      .status;
  const accept = (id: number) =>
    storeOrders.act(storeId, id, randomUUID(), { action: 'ACCEPT' });

  describe('미접수 자동 취소 (S-AUCNCL)', () => {
    beforeEach(async () => {
      await turnOn();
    });

    it('예정 시각이 지난 접수대기만 매장취소(자동)로 바꾸고 환불을 남긴다', async () => {
      const expired = await newOrder();
      const waiting = await newOrder(MINUTE);
      const preparing = await newOrder();
      await accept(preparing);
      await autoCancel.cancelExpired();

      const order = await prisma.pickupOrder.findUniqueOrThrow({
        where: { pickupOrderId: expired },
        include: { claims: true, refund: true, events: true },
      });
      expect(order).toMatchObject({
        status: 'STORE_CANCELED',
        cancelActor: 'SYSTEM',
        cancelReason: '미접수',
        claims: [{ claimType: 'AUTO_CANCEL', actor: 'SYSTEM' }],
        refund: { status: 'REQUESTED', amount: 10000 },
        events: [{ kind: 'ORDER_UPDATED', status: 'STORE_CANCELED' }],
      });
      expect(await statusOf(waiting)).toBe('WAITING_ACCEPTANCE');
      expect(await statusOf(preparing)).toBe('PREPARING');
    });

    it('한 주문이 실패해도 나머지는 취소한다', async () => {
      const broken = await newOrder();
      await prisma.pickupPayment.deleteMany({
        where: { pickupOrderId: broken },
      });
      const fine = await newOrder();
      await autoCancel.cancelExpired();
      expect(await statusOf(broken)).toBe('WAITING_ACCEPTANCE');
      expect(await statusOf(fine)).toBe('STORE_CANCELED');
    });

    it('점포 접수가 끝나기를 기다렸다가, 접수됐으면 취소하지 않는다', async () => {
      const id = await newOrder();
      let canceling!: Promise<number>;
      await prisma.$transaction(async (tx) => {
        await tx.pickupOrder.update({
          where: { pickupOrderId: id },
          data: { status: 'PREPARING' },
        });
        // 접수가 아직 커밋되지 않았을 때 자동 취소가 돈다
        canceling = autoCancel.cancelExpired();
        const [{ holder }] = await tx.$queryRaw<{ holder: number }[]>`
          SELECT pg_backend_pid() AS holder`;
        let waiting = false;
        for (let i = 0; i < 100 && !waiting; i++) {
          await new Promise((r) => setTimeout(r, 20));
          [{ waiting }] = await prisma.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity a
              WHERE ${holder}::int = ANY(pg_blocking_pids(a.pid))) AS waiting`;
        }
        expect(waiting).toBe(true);
      });
      await canceling;
      expect(await statusOf(id)).toBe('PREPARING');
      expect((await settingOf()).unacceptedStreak).toBe(0);
    });

    it('서버 여러 대 · 접수 · 고객 취소와 겹쳐도 한 번만 처리된다', async () => {
      for (let i = 0; i < 8; i++) {
        await turnOn();
        const id = await newOrder();
        const results = await Promise.allSettled([
          autoCancel.cancelExpired(),
          autoCancel.cancelExpired(),
          accept(id),
          orders.cancel(n, id),
        ]);
        // 진 쪽은 409 로 거절될 뿐이다 — 교착이나 오류가 아니다
        for (const result of results)
          if (result.status === 'rejected')
            expect((result.reason as HttpException).getStatus()).toBe(409);
        const where = { pickupOrderId: id };
        const order = await prisma.pickupOrder.findUniqueOrThrow({ where });
        expect(await prisma.pickupRefund.count({ where })).toBe(
          order.status === 'PREPARING' ? 0 : 1,
        );
        expect(await prisma.pickupOrderStatusHistory.count({ where })).toBe(1);
        expect((await settingOf()).unacceptedStreak).toBe(
          order.cancelActor === 'SYSTEM' ? 1 : 0,
        );
      }
    });
  });

  describe('미접수 연속 자동 OFF (S-AUSTRK)', () => {
    const expire = async () => {
      await newOrder();
      await autoCancel.cancelExpired();
    };
    beforeEach(async () => {
      await turnOn();
    });

    it('2건이 이어지면 끄고 이유를 남기며, 설정의 updated_at 은 바꾸지 않는다', async () => {
      const { updatedAt } = await settingOf();
      await expire();
      expect(await settingOf()).toMatchObject({
        isAcceptingOrders: true,
        unacceptedStreak: 1,
      });
      await expire();
      expect(await settingOf()).toMatchObject({
        isAcceptingOrders: false,
        autoOffReason: 'UNACCEPTED_STREAK',
        unacceptedStreak: 2,
        // 매장 프로그램이 「주문 설정을 마지막으로 고친 시각」으로 쓴다
        updatedAt,
      });
    });

    it('사이에 접수하면 0부터 다시 세고, 거부 · 고객 취소는 세지도 지우지도 않는다', async () => {
      await expire();
      await storeOrders.act(storeId, await newOrder(MINUTE), randomUUID(), {
        action: 'REJECT',
        reason: '재료 소진',
      });
      await orders.cancel(n, await newOrder(MINUTE));
      expect((await settingOf()).unacceptedStreak).toBe(1);
      const before = (await settingOf()).updatedAt;
      await accept(await newOrder(MINUTE));
      // 접수로 0 이 돼도 설정의 updated_at 은 그대로다
      expect(await settingOf()).toMatchObject({
        unacceptedStreak: 0,
        updatedAt: before,
      });
      await expire();
      expect(await settingOf()).toMatchObject({
        isAcceptingOrders: true,
        unacceptedStreak: 1,
      });
    });

    it('사람이 꺼 두었으면 횟수만 세고 이유를 바꾸지 않는다', async () => {
      await turnOff();
      await expire();
      await expire();
      expect(await settingOf()).toMatchObject({
        isAcceptingOrders: false,
        autoOffReason: null,
        unacceptedStreak: 2,
      });
    });
  });
});
