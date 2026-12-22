import { randomInt, randomUUID } from 'node:crypto';
import { HttpException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { AutoCancelService } from '../src/pickup/orders/auto-cancel.service';
import { OrdersService } from '../src/pickup/orders/orders.service';
import { StoreAcceptanceService } from '../src/pickup/store-acceptance/store-acceptance.service';
import { StoreOrdersService } from '../src/pickup/store-orders/store-orders.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps, freeStoreCode } from './hq-bp';

// 자동 취소 · 접수 · 신호가 겹치는 경우는 실제 잠금으로만 증명된다. PGlite 는 연결이 하나뿐이라 진짜 PostgreSQL 로 돌린다.
describe('주문받기와 미접수 자동 취소 (e2e, DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let acceptance: StoreAcceptanceService;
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
    acceptance = app.get(StoreAcceptanceService);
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
    await prisma.pickupStoreDevice.deleteMany({ where: { storeId } });
    await prisma.pickupStoreSetting.deleteMany({ where: { storeId } });
  });

  afterAll(async () => {
    if (storeId) {
      await prisma.store.deleteMany({ where: { storeId } });
      await deleteBps(prisma, [bpCodeId]);
    }
    await app?.close();
  });

  const pc = () => ({ deviceUid: randomUUID(), runUid: randomUUID() });
  /** 사람이 켜고 끈다. 마지막에 신호를 보낸 PC 에서 누른 것으로 한다. */
  const toggle = async (isOn: boolean) => {
    const last = await prisma.pickupStoreDevice.findFirst({
      where: { storeId },
      orderBy: { lastHeartbeatAt: 'desc' },
    });
    return acceptance.setAccepting(
      storeId,
      last ? { deviceUid: last.deviceUid, runUid: last.lastRunUid } : pc(),
      isOn,
    );
  };
  const turnOn = () => toggle(true);
  const turnOff = () => toggle(false);
  const settingOf = () =>
    prisma.pickupStoreSetting.findUniqueOrThrow({ where: { storeId } });
  /** 마지막 신호를 ms 전으로 돌린다. */
  const silent = async (ms: number, deviceUid?: string) => {
    const lastHeartbeatAt = new Date(Date.now() - ms);
    await prisma.pickupStoreDevice.updateMany({
      where: { storeId, ...(deviceUid && { deviceUid }) },
      data: { lastHeartbeatAt },
    });
    if (!deviceUid)
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: { lastHeartbeatAt },
      });
  };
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

  describe('주문받기와 연결 신호 (S-SYACPT)', () => {
    it('처음 켠 점포는 OFF 로 시작하고, 사람이 켜면 ON 이다', async () => {
      const device = pc();
      expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
        isAcceptingOrders: false,
        autoOffReason: null,
      });
      expect(await turnOn()).toMatchObject({
        isAcceptingOrders: true,
      });
      expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
        isAcceptingOrders: true,
      });
      expect((await settingOf()).lastHeartbeatAt!.getTime()).toBeGreaterThan(
        Date.now() - 5 * SECOND,
      );
    });

    it('한 대뿐인 점포에서 다시 켜면(새 실행 ID) 1분 안이라도 OFF 다', async () => {
      const device = pc();
      await acceptance.heartbeat(storeId, device);
      await turnOn();
      expect(
        await acceptance.heartbeat(storeId, {
          ...device,
          runUid: randomUUID(),
        }),
      ).toMatchObject({ isAcceptingOrders: false, autoOffReason: null });
    });

    it('다른 PC 가 켜져 있으면 한 대를 켜거나 다시 켜도 그대로다', async () => {
      const [a, b] = [pc(), pc()];
      await acceptance.heartbeat(storeId, a);
      await turnOn();
      for (const device of [b, { ...b, runUid: randomUUID() }])
        expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
          isAcceptingOrders: true,
        });
    });

    it('다른 PC 의 신호가 1분 넘게 끊겼으면 켜져 있는 것으로 보지 않는다', async () => {
      const [a, b] = [pc(), pc()];
      await acceptance.heartbeat(storeId, a);
      await turnOn();
      await silent(MINUTE + SECOND, a.deviceUid);
      expect(await acceptance.heartbeat(storeId, b)).toMatchObject({
        isAcceptingOrders: false,
      });
    });

    it('모든 PC 가 1분 넘게 끊기면 끄고, 같은 실행이 돌아오면 다시 켠다', async () => {
      const device = pc();
      await acceptance.heartbeat(storeId, device);
      await turnOn();
      await silent(MINUTE - 5 * SECOND);
      await acceptance.turnOffDisconnected();
      expect((await settingOf()).isAcceptingOrders).toBe(true);

      await silent(MINUTE + SECOND);
      await acceptance.turnOffDisconnected();
      expect(await settingOf()).toMatchObject({
        isAcceptingOrders: false,
        autoOffReason: 'DISCONNECTED',
      });
      expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
        isAcceptingOrders: true,
        autoOffReason: null,
      });
    });

    it('끊긴 뒤 처음 돌아온 신호가 새 실행이면 OFF 로 두고, 뒤의 신호로 바꾸지 않는다', async () => {
      const [a, b] = [pc(), pc()];
      await acceptance.heartbeat(storeId, a);
      await acceptance.heartbeat(storeId, b);
      await turnOn();
      await silent(MINUTE + SECOND);
      await acceptance.turnOffDisconnected();
      const restarted = { ...a, runUid: randomUUID() };
      for (const device of [restarted, b])
        expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
          isAcceptingOrders: false,
          autoOffReason: null,
        });
    });

    it('꺼 둔 점포는 끊겼다 돌아와도 OFF 다', async () => {
      const device = pc();
      await acceptance.heartbeat(storeId, device);
      await silent(MINUTE + SECOND);
      await acceptance.turnOffDisconnected();
      expect(await settingOf()).toMatchObject({ autoOffReason: null });
      expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
        isAcceptingOrders: false,
      });
    });

    it('종료를 알리면 바로 끄고, 다른 PC 가 있으면 그대로 둔다', async () => {
      const [a, b] = [pc(), pc()];
      await acceptance.heartbeat(storeId, a);
      await acceptance.heartbeat(storeId, b);
      await turnOn();
      expect(await acceptance.close(storeId, a)).toMatchObject({
        isAcceptingOrders: true,
      });
      expect(await acceptance.close(storeId, b)).toMatchObject({
        isAcceptingOrders: false,
        autoOffReason: null,
      });
    });

    it('한 대가 종료하면 점포의 마지막 신호는 남은 PC 의 것이다', async () => {
      const [a, b] = [pc(), pc()];
      await acceptance.heartbeat(storeId, b);
      await turnOn();
      await silent(40 * SECOND, b.deviceUid);
      await acceptance.heartbeat(storeId, a);
      expect(await acceptance.close(storeId, a)).toMatchObject({
        isAcceptingOrders: true,
      });
      // 남은 PC 의 신호가 30초를 넘었으므로 주문 · 결제가 막혀야 한다
      expect((await settingOf()).lastHeartbeatAt!.getTime()).toBeLessThan(
        Date.now() - 30 * SECOND,
      );
    });

    it('대문자로 온 ID 도 같은 PC · 같은 실행으로 본다', async () => {
      const device = pc();
      const upper = {
        deviceUid: device.deviceUid.toUpperCase(),
        runUid: device.runUid.toUpperCase(),
      };
      await acceptance.heartbeat(storeId, upper);
      await acceptance.setAccepting(storeId, upper, true);
      expect(await acceptance.heartbeat(storeId, upper)).toMatchObject({
        isAcceptingOrders: true,
      });
      expect(await acceptance.close(storeId, upper)).toMatchObject({
        isAcceptingOrders: false,
      });
    });

    it('첫 신호보다 먼저 켜도 다음 신호에 꺼지지 않는다', async () => {
      const device = pc();
      await acceptance.setAccepting(storeId, device, true);
      expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
        isAcceptingOrders: true,
      });
    });

    it('끊겨서 꺼진 점포에서 로그아웃하면, 다른 PC 의 신호가 와도 켜지지 않는다', async () => {
      const [a, b] = [pc(), pc()];
      await acceptance.heartbeat(storeId, a);
      await acceptance.heartbeat(storeId, b);
      await turnOn();
      await silent(MINUTE + SECOND);
      await acceptance.turnOffDisconnected();
      expect(await acceptance.close(storeId, a)).toMatchObject({
        isAcceptingOrders: false,
        autoOffReason: null,
      });
      for (const device of [a, b])
        expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
          isAcceptingOrders: false,
        });
    });

    it('종료를 알린 PC 의 늦은 신호는 그 PC 를 되살리지 않는다', async () => {
      const [a, b] = [pc(), pc()];
      await acceptance.heartbeat(storeId, a);
      await acceptance.heartbeat(storeId, b);
      await turnOn();
      await acceptance.close(storeId, a);
      await acceptance.heartbeat(storeId, a);
      expect(await acceptance.close(storeId, b)).toMatchObject({
        isAcceptingOrders: false,
      });
      // 다시 로그인하면(새 실행) 켜진 PC 로 본다
      await acceptance.heartbeat(storeId, { ...a, runUid: randomUUID() });
      expect(
        await prisma.pickupStoreDevice.findFirstOrThrow({
          where: { storeId, deviceUid: a.deviceUid },
        }),
      ).toMatchObject({ closedAt: null });
    });

    it('종료를 알린 PC 의 늦은 켜기 요청은 점포를 켜지 않는다', async () => {
      const device = pc();
      await acceptance.heartbeat(storeId, device);
      await acceptance.close(storeId, device);
      expect(
        await acceptance.setAccepting(storeId, device, true),
      ).toMatchObject({ isAcceptingOrders: false });
      expect(
        await prisma.pickupStoreDevice.findFirstOrThrow({ where: { storeId } }),
      ).toMatchObject({ closedAt: expect.any(Date) as Date });
    });

    it('새로 로그인한 뒤 늦게 온 앞 실행의 신호 · 켜기는 무시한다', async () => {
      const before = pc();
      await acceptance.heartbeat(storeId, before);
      await acceptance.close(storeId, before);
      const now = { ...before, runUid: randomUUID() };
      await acceptance.heartbeat(storeId, now);
      // 꺼 둔 점포를 켜지 않는다
      expect(
        await acceptance.setAccepting(storeId, before, true),
      ).toMatchObject({ isAcceptingOrders: false });
      await acceptance.setAccepting(storeId, now, true);
      // 영업 중인 점포를 끄지 않는다
      for (const device of [before, now])
        expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
          isAcceptingOrders: true,
        });
    });

    it('연달아 다시 로그인해도 늦게 온 옛 실행의 신호가 지금 실행을 밀어내지 않는다', async () => {
      const first = pc();
      await acceptance.heartbeat(storeId, first);
      await acceptance.close(storeId, first);
      const second = { ...first, runUid: randomUUID() };
      await acceptance.heartbeat(storeId, second);
      const now = { ...first, runUid: randomUUID() };
      await acceptance.heartbeat(storeId, now);
      await acceptance.setAccepting(storeId, now, true);
      for (const device of [first, second, now])
        expect(await acceptance.heartbeat(storeId, device)).toMatchObject({
          isAcceptingOrders: true,
        });
    });

    it('첫 신호보다 먼저 온 종료 알림 뒤의 늦은 신호는 그 PC 를 되살리지 않는다', async () => {
      const [a, b] = [pc(), pc()];
      await acceptance.heartbeat(storeId, b);
      await turnOn();
      const known = { ...b, runUid: randomUUID() };
      await acceptance.close(storeId, a);
      await acceptance.close(storeId, known); // 이미 PC 가 있는데 모르는 실행
      for (const device of [a, known]) {
        await acceptance.heartbeat(storeId, device);
        await acceptance.setAccepting(storeId, device, true);
      }
      expect(await settingOf()).toMatchObject({ isAcceptingOrders: true });
      expect(await acceptance.close(storeId, b)).toMatchObject({
        isAcceptingOrders: false,
      });
    });

    it('끝난 실행은 최근 20개까지만 기억한다', async () => {
      const device = pc();
      const runs = Array.from({ length: 25 }, () => randomUUID());
      for (const runUid of runs)
        await acceptance.heartbeat(storeId, { ...device, runUid });
      const { endedRunUids } = await prisma.pickupStoreDevice.findFirstOrThrow({
        where: { storeId },
      });
      expect(endedRunUids).toEqual(runs.slice(4, 24));
    });

    it('끊김 검사 · 신호 · 켜기가 겹쳐도 신호가 오는 점포는 켜져 있다', async () => {
      const device = pc();
      await acceptance.heartbeat(storeId, device);
      for (let i = 0; i < 10; i++) {
        await silent(MINUTE + SECOND);
        await Promise.all([
          acceptance.turnOffDisconnected(),
          acceptance.heartbeat(storeId, device),
          acceptance.setAccepting(storeId, device, true),
        ]);
        expect(await settingOf()).toMatchObject({
          isAcceptingOrders: true,
          autoOffReason: null,
        });
      }
    });

    it('이미 다시 로그인한 PC 의 늦은 종료 알림은 무시한다', async () => {
      const old = pc();
      await acceptance.heartbeat(storeId, old);
      const now = { ...old, runUid: randomUUID() };
      await acceptance.heartbeat(storeId, now);
      await turnOn();
      expect(await acceptance.close(storeId, old)).toMatchObject({
        isAcceptingOrders: true,
      });
    });
  });

  describe('미접수 자동 취소 (S-AUCNCL)', () => {
    beforeEach(async () => {
      await acceptance.heartbeat(storeId, pc());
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
      await acceptance.heartbeat(storeId, pc());
      await turnOn();
    });

    it('2건이 이어지면 끄고, 신호가 와도 켜지 않으며, 사람이 켜면 0부터 센다', async () => {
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
      });
      const [device] = await prisma.pickupStoreDevice.findMany({
        where: { storeId },
      });
      expect(
        await acceptance.heartbeat(storeId, {
          deviceUid: device.deviceUid,
          runUid: device.lastRunUid,
        }),
      ).toMatchObject({
        isAcceptingOrders: false,
        autoOffReason: 'UNACCEPTED_STREAK',
      });
      await turnOn();
      expect(await settingOf()).toMatchObject({
        isAcceptingOrders: true,
        autoOffReason: null,
        unacceptedStreak: 0,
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
      await accept(await newOrder(MINUTE));
      expect((await settingOf()).unacceptedStreak).toBe(0);
      await expire();
      expect(await settingOf()).toMatchObject({
        isAcceptingOrders: true,
        unacceptedStreak: 1,
      });
    });

    it('연결이 끊긴 동안 2건이 취소되면, 신호가 돌아와도 사람이 켤 때까지 OFF 다', async () => {
      const [{ deviceUid, lastRunUid }] =
        await prisma.pickupStoreDevice.findMany({ where: { storeId } });
      await silent(MINUTE + SECOND);
      await acceptance.turnOffDisconnected();
      await expire();
      expect((await settingOf()).autoOffReason).toBe('DISCONNECTED');
      await expire();
      expect(
        await acceptance.heartbeat(storeId, { deviceUid, runUid: lastRunUid }),
      ).toMatchObject({
        isAcceptingOrders: false,
        autoOffReason: 'UNACCEPTED_STREAK',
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
