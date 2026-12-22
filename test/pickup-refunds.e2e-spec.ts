import { randomInt, randomUUID } from 'node:crypto';
import { HttpException, INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { OrdersService } from '../src/pickup/orders/orders.service';
import { InicisClient } from '../src/pickup/payments/inicis.client';
import { RefundsService } from '../src/pickup/refunds/refunds.service';
import { StoreOrdersService } from '../src/pickup/store-orders/store-orders.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps, freeStoreCode } from './hq-bp';

type Reply = Record<string, unknown> | Error;

// 이니시스는 가짜 응답으로 바꾸고, 주문 · 결제 · 환불은 진짜 DB 에 쓴다. 실제 이니시스와의 통신은 여기서 증명되지 않는다.
describe('픽업 취소와 환불 (e2e, DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orders: OrdersService;
  let storeOrders: StoreOrdersService;
  let refunds: RefundsService;
  let scoped: PrismaService;
  let bpCodeId: number;
  let storeId: number;
  let seq = 0;
  const n = randomInt(100_000, 999_999);
  const customerId = n;
  const MINUTE = 60_000;

  let replies: Record<
    string,
    Reply | ((body: Record<string, string>) => Promise<Reply>)
  >;
  let calls: string[];
  /** 보낸 본문 — calls 와 같은 순서다. */
  let bodies: Record<string, string>[];
  const fakeFetch = async (url: string, init: RequestInit) => {
    const action = url.split('/').at(-1) ?? '';
    calls.push(action);
    bodies.push(Object.fromEntries(new URLSearchParams(init.body as string)));
    const reply = replies[action];
    const value: Reply | undefined =
      typeof reply === 'function' ? await reply(bodies.at(-1)!) : reply;
    if (!value) throw new Error(`예상하지 않은 호출: ${action}`);
    if (value instanceof Error) throw value;
    return new Response(JSON.stringify(value));
  };
  const canceled = {
    resultCode: '00',
    cancelDate: '20261217',
    cancelTime: '102031',
  };
  const inquiry = (status: string) => ({ resultCode: '00', status });

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      // 앱의 환불 크론이 테스트보다 먼저 가져가거나 실제 이니시스를 부르지 않게 한다
      .overrideProvider(InicisClient)
      .useValue(null)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    orders = app.get(OrdersService);
    storeOrders = app.get(StoreOrdersService);
    // 함께 도는 다른 스위트가 남긴 환불을 가져가지 않게 이 스위트의 주문만 보게 한다
    scoped = prisma.$extends({
      query: {
        pickupRefund: {
          findMany: ({ args, query }) =>
            query({
              ...args,
              where: { AND: [args.where ?? {}, { order: { bpCodeId } }] },
            }),
        },
      },
    }) as unknown as PrismaService;
    refunds = new RefundsService(
      scoped,
      new InicisClient(
        {
          mid: 'M',
          hashKey: 'H',
          apiKey: 'A',
          clientIp: 'I',
          staging: true,
          canInquireByOid: false,
        },
        fakeFetch,
      ),
    );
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

  beforeEach(() => {
    calls = [];
    bodies = [];
    replies = { refund: canceled };
  });

  afterEach(async () => {
    const order = { bpCodeId };
    await prisma.pickupRefund.deleteMany({ where: { order } });
    await prisma.pickupPayment.deleteMany({ where: { order } });
    await prisma.pickupClaim.deleteMany({ where: { order } });
    await prisma.pickupOrderEvent.deleteMany({ where: { order } });
    await prisma.pickupOrderStatusHistory.deleteMany({ where: { order } });
    await prisma.pickupOrderItem.deleteMany({ where: { order } });
    await prisma.pickupOrder.deleteMany({ where: order });
    if (storeId)
      await prisma.pickupStoreRequest.deleteMany({ where: { storeId } });
  });

  afterAll(async () => {
    if (storeId) {
      await prisma.store.deleteMany({ where: { storeId } });
      await deleteBps(prisma, [bpCodeId]);
    }
    await app?.close();
  });

  /** 10,000원을 결제한 주문. */
  const newOrder = async (
    status: 'WAITING_ACCEPTANCE' | 'PREPARING' = 'WAITING_ACCEPTANCE',
    isPaid = true,
  ) => {
    const paidAt = new Date(Date.now() - MINUTE);
    seq += 1;
    const { pickupOrderId } = await prisma.pickupOrder.create({
      data: {
        bpCodeId,
        storeId,
        customerId,
        status,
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
        autoCancelAt: new Date(Date.now() + 15 * MINUTE),
        updatedAt: paidAt,
      },
    });
    if (isPaid)
      await prisma.pickupPayment.create({
        data: {
          pickupOrderId,
          storeId,
          method: 'KAKAO_PAY',
          status: 'APPROVED',
          pgOrderId: `PK${n}-${seq}`,
          amount: 10000,
          authTid: `AUTH${n}-${seq}`,
          tid: `TID${n}-${seq}`,
          authenticatedAt: paidAt,
          approvedAt: paidAt,
        },
      });
    return pickupOrderId;
  };
  const refundOf = (pickupOrderId: number) =>
    prisma.pickupRefund.findUniqueOrThrow({ where: { pickupOrderId } });
  const tidOf = async (pickupOrderId: number) =>
    (await prisma.pickupPayment.findFirstOrThrow({ where: { pickupOrderId } }))
      .tid;
  const orderOf = (pickupOrderId: number) =>
    prisma.pickupOrder.findUniqueOrThrow({ where: { pickupOrderId } });
  /** 다음 시도 시각이 된 것으로 하고 돌린다. */
  const runDue = async () => {
    await prisma.pickupRefund.updateMany({
      where: { order: { bpCodeId }, status: 'REQUESTED' },
      data: { nextAttemptAt: new Date(Date.now() - 1) },
    });
    return refunds.processDue();
  };
  const failure = async (promise: Promise<unknown>) => {
    const error: unknown = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    if (!(error instanceof HttpException))
      throw new Error(`거절이 아니다: ${String(error)}`);
    return {
      status: error.getStatus(),
      body: error.getResponse() as Record<string, unknown>,
    };
  };

  describe('고객 취소 (S-ODCNCL)', () => {
    it('접수대기 주문을 고객취소로 바꾸고 전액 환불을 남긴다', async () => {
      const id = await newOrder();
      const result = await orders.cancel(customerId, id);
      const order = await orderOf(id);
      expect(result).toEqual({
        orderId: id,
        canceledAt: order.canceledAt!.toISOString(),
      });
      expect(order).toMatchObject({
        status: 'CUSTOMER_CANCELED',
        cancelActor: 'CUSTOMER',
        cancelReason: '고객 요청',
      });
      const [claim] = await prisma.pickupClaim.findMany({
        where: { pickupOrderId: id },
      });
      expect(claim).toMatchObject({
        claimType: 'CUSTOMER_CANCEL',
        actor: 'CUSTOMER',
        reason: '고객 요청',
      });
      expect(await refundOf(id)).toMatchObject({
        status: 'REQUESTED',
        pickupClaimId: claim.pickupClaimId,
        storeId,
        amount: 10000,
        attemptCount: 0,
      });
      expect(
        await prisma.pickupOrderStatusHistory.findMany({
          where: { pickupOrderId: id },
        }),
      ).toMatchObject([
        {
          fromStatus: 'WAITING_ACCEPTANCE',
          toStatus: 'CUSTOMER_CANCELED',
          actor: 'CUSTOMER',
        },
      ]);
      expect(
        await prisma.pickupOrderEvent.findMany({
          where: { pickupOrderId: id },
        }),
      ).toMatchObject([{ kind: 'ORDER_UPDATED', status: 'CUSTOMER_CANCELED' }]);
    });

    it('응답을 놓쳐 다시 보내도 같은 결과이고 환불은 하나다', async () => {
      const id = await newOrder();
      const results = await Promise.all(
        Array.from({ length: 4 }, () => orders.cancel(customerId, id)),
      );
      expect(new Set(results.map((r) => r.canceledAt)).size).toBe(1);
      expect(
        await prisma.pickupClaim.count({ where: { pickupOrderId: id } }),
      ).toBe(1);
    });

    it('점포가 먼저 접수했으면 거절하고 지금 상태를 준다', async () => {
      const id = await newOrder('PREPARING');
      expect(await failure(orders.cancel(customerId, id))).toMatchObject({
        status: 409,
        body: {
          code: 'STORE_ALREADY_ACCEPTED',
          message: '매장이 이미 접수해 취소할 수 없습니다.',
          status: 'PREPARING',
        },
      });
      expect((await orderOf(id)).status).toBe('PREPARING');
    });

    it('점포가 먼저 거부했으면 이미 취소됨을 준다', async () => {
      const id = await newOrder();
      await storeOrders.act(storeId, id, randomUUID(), {
        action: 'REJECT',
        reason: '재료 소진',
      });
      expect(await failure(orders.cancel(customerId, id))).toMatchObject({
        status: 409,
        body: { code: 'ORDER_ALREADY_CANCELED', status: 'STORE_CANCELED' },
      });
    });

    it('남의 주문 · 결제 대기 주문은 404 다', async () => {
      const id = await newOrder();
      const pending = await prisma.pickupOrder.create({
        data: {
          bpCodeId,
          storeId,
          customerId,
          pickupMinutes: 10,
          customerName: '박민준',
          customerPhone: '01012345678',
          storeName: '픽업 1호점',
          itemsAmount: 10000,
          paymentAmount: 10000,
          taxableAmount: 9091,
          vatAmount: 909,
          consentedAt: new Date(),
        },
      });
      for (const [who, orderId] of [
        [customerId + 1, id],
        [customerId, pending.pickupOrderId],
      ])
        expect((await failure(orders.cancel(who, orderId))).status).toBe(404);
      expect((await orderOf(id)).status).toBe('WAITING_ACCEPTANCE');
    });

    it('점포 접수가 끝나기를 기다렸다가, 접수됐으면 취소하지 않는다', async () => {
      const id = await newOrder();
      let canceling!: Promise<{ status: number }>;
      await prisma.$transaction(async (tx) => {
        await tx.pickupOrder.update({
          where: { pickupOrderId: id },
          data: { status: 'PREPARING' },
        });
        // 접수가 아직 커밋되지 않았을 때 고객이 취소를 누른다
        canceling = failure(orders.cancel(customerId, id));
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
      expect(await canceling).toMatchObject({
        status: 409,
        body: { code: 'STORE_ALREADY_ACCEPTED' },
      });
      expect((await orderOf(id)).status).toBe('PREPARING');
      expect(
        await prisma.pickupRefund.count({ where: { pickupOrderId: id } }),
      ).toBe(0);
    });

    it('점포 접수와 겹치면 하나만 이기고, 이긴 쪽에만 환불이 있다', async () => {
      for (let i = 0; i < 8; i++) {
        const id = await newOrder();
        await Promise.allSettled([
          orders.cancel(customerId, id),
          storeOrders.act(storeId, id, randomUUID(), { action: 'ACCEPT' }),
        ]);
        const { status } = await orderOf(id);
        expect(['CUSTOMER_CANCELED', 'PREPARING']).toContain(status);
        expect(
          await prisma.pickupRefund.count({ where: { pickupOrderId: id } }),
        ).toBe(status === 'CUSTOMER_CANCELED' ? 1 : 0);
      }
    });
  });

  describe('점포 거부 · 취소', () => {
    it.each([
      ['REJECT', 'WAITING_ACCEPTANCE'],
      ['CANCEL', 'PREPARING'],
    ] as const)('%s 하면 환불을 남긴다', async (action, status) => {
      const id = await newOrder(status);
      await storeOrders.act(storeId, id, randomUUID(), {
        action,
        reason: '재료 소진',
      });
      expect(await refundOf(id)).toMatchObject({
        status: 'REQUESTED',
        amount: 10000,
      });
    });

    it('승인된 결제를 찾지 못하면 취소도 하지 않는다', async () => {
      const id = await newOrder('PREPARING', false);
      await expect(
        storeOrders.act(storeId, id, randomUUID(), {
          action: 'CANCEL',
          reason: '재료 소진',
        }),
      ).rejects.toThrow();
      expect((await orderOf(id)).status).toBe('PREPARING');
    });
  });

  describe('환불 처리 (S-RFREQS · S-RFRTRY)', () => {
    let id: number;
    beforeEach(async () => {
      id = await newOrder('PREPARING');
      await storeOrders.act(storeId, id, randomUUID(), {
        action: 'CANCEL',
        reason: '재료 소진',
      });
    });

    it('이니시스에 취소를 보내고, 매장에는 「환불」로 알린다', async () => {
      const before = await orderOf(id);
      expect(await refunds.processDue()).toBe(1);
      expect(calls).toEqual(['refund']);
      expect(bodies[0]).toMatchObject({
        tid: await tidOf(id),
        msg: '재료 소진',
      });
      const refundedAt = new Date('2026-12-17T01:20:31.000Z');
      expect(await refundOf(id)).toMatchObject({
        status: 'COMPLETED',
        completedAt: refundedAt,
        nextAttemptAt: null,
        attemptCount: 1,
      });
      const after = await orderOf(id);
      expect(after.status).toBe('STORE_CANCELED');
      expect(after.updatedAt.getTime()).toBeGreaterThan(
        before.updatedAt.getTime(),
      );
      expect(
        await prisma.pickupOrderEvent.count({ where: { pickupOrderId: id } }),
      ).toBe(2);
      // 매장 프로그램이 보는 주문은 거절 응답에서도 같은 모양이다
      const { body } = await failure(
        storeOrders.act(storeId, id, randomUUID(), { action: 'READY' }),
      );
      expect(body).toMatchObject({
        code: 'ORDER_ALREADY_CANCELED',
        order: {
          status: 'REFUNDED',
          refundedAt: refundedAt.toISOString(),
          payment: { method: 'KAKAO_PAY' },
          cancellation: { canceledBy: 'STORE', reason: '재료 소진' },
        },
      });
      expect(await refunds.processDue()).toBe(0);
    });

    it('거절되면 까닭을 남기고 1분 뒤 다시 한다', async () => {
      replies.refund = {
        resultCode: '01',
        resultMsg: '취소한도초과',
        detailResultCode: '500627',
      };
      const before = Date.now();
      expect(await refunds.processDue()).toBe(0);
      const refund = await refundOf(id);
      expect(refund).toMatchObject({
        status: 'REQUESTED',
        failureCode: '500627',
        failureMessage: '취소한도초과',
      });
      const wait = refund.nextAttemptAt!.getTime() - before;
      expect(wait).toBeGreaterThanOrEqual(MINUTE);
      expect(wait).toBeLessThan(2 * MINUTE);
      // 아직 때가 아니면 보내지 않는다
      calls = [];
      expect(await refunds.processDue()).toBe(0);
      expect(calls).toEqual([]);
    });

    it('응답을 잃은 취소는 다시 보내지 않고 조회로 끝낸다', async () => {
      replies.refund = new Error('timeout');
      await refunds.processDue();
      calls = [];
      replies.extra = inquiry('1');
      expect(await runDue()).toBe(1);
      expect(calls).toEqual(['extra']);
      expect((await refundOf(id)).status).toBe('COMPLETED');
    });

    it('조회해도 아직 승인이면 다시 취소한다', async () => {
      replies.refund = new Error('timeout');
      await refunds.processDue();
      calls = [];
      bodies = [];
      replies = { extra: inquiry('0'), refund: canceled };
      expect(await runDue()).toBe(1);
      expect(calls).toEqual(['extra', 'refund']);
      const tid = await tidOf(id);
      expect(bodies[0].originalTid).toBe(tid);
      expect(bodies[1].tid).toBe(tid);
    });

    it('이니시스는 취소됐는데 저장하지 못했으면 다음에 조회로 맞춘다', async () => {
      jest
        .spyOn(scoped, '$transaction')
        .mockRejectedValueOnce(new Error('DB 끊김'));
      expect(await refunds.processDue()).toBe(0);
      jest.restoreAllMocks();
      calls = [];
      replies = { extra: inquiry('1') };
      expect(await runDue()).toBe(1);
      expect(calls).toEqual(['extra']);
    });

    it('취소는 됐는데 저장만 못 했으면 24시간이 지나도 끝내 실패로 만들지 않는다', async () => {
      await prisma.pickupRefund.update({
        where: { pickupOrderId: id },
        data: {
          attemptCount: 27,
          firstFailedAt: new Date(Date.now() - 25 * 60 * MINUTE),
          failureCode: 'UNKNOWN',
          failureMessage: '-',
        },
      });
      replies = { extra: inquiry('0'), refund: canceled };
      jest
        .spyOn(scoped, '$transaction')
        .mockRejectedValueOnce(new Error('DB 끊김'));
      expect(await runDue()).toBe(0);
      jest.restoreAllMocks();
      expect((await refundOf(id)).status).toBe('REQUESTED');
      replies = { extra: inquiry('1') };
      expect(await runDue()).toBe(1);
    });

    it('조회에 거래가 없으면 취소를 보내지 않고, 환불됐는지 모르는 것으로 남긴다', async () => {
      replies.refund = new Error('timeout');
      await refunds.processDue();
      calls = [];
      replies = { extra: inquiry('9') };
      expect(await runDue()).toBe(0);
      expect(calls).toEqual(['extra']);
      expect(await refundOf(id)).toMatchObject({
        failureCode: 'UNKNOWN',
        failureMessage: '이니시스 거래조회에 거래가 없다',
      });
    });

    it('오래 멈췄다 깨어난 시도는 이어받은 시도를 덮어쓰지 않는다', async () => {
      const taken = new Date(Date.now() + 5 * MINUTE);
      replies.refund = async () => {
        // 5분이 지나 다른 서버가 이어받았다
        await prisma.pickupRefund.update({
          where: { pickupOrderId: id },
          data: { attemptCount: 2, nextAttemptAt: taken },
        });
        return new Error('timeout');
      };
      expect(await refunds.processDue()).toBe(0);
      expect(await refundOf(id)).toMatchObject({
        attemptCount: 2,
        nextAttemptAt: taken,
        failureCode: null,
      });
    });

    it('이니시스를 부르는 동안에는 다른 차례가 잡지 않는다', async () => {
      replies.refund = async () => {
        expect(await refunds.processDue()).toBe(0);
        return canceled;
      };
      expect(await refunds.processDue()).toBe(1);
      expect(calls).toEqual(['refund']);
    });

    it('한 건이 오래 걸려도 다른 환불은 먼저 끝난다', async () => {
      const other = await newOrder('PREPARING');
      await storeOrders.act(storeId, other, randomUUID(), {
        action: 'CANCEL',
        reason: '재료 소진',
      });
      let release!: () => void;
      const slow = new Promise<void>((r) => (release = r));
      const slowTid = await tidOf(id);
      replies.refund = async ({ tid }) => {
        if (tid === slowTid) await slow;
        return canceled;
      };
      const running = refunds.processDue();
      for (let i = 0; i < 100; i++) {
        if ((await refundOf(other)).status === 'COMPLETED') break;
        await new Promise((r) => setTimeout(r, 20));
      }
      expect((await refundOf(other)).status).toBe('COMPLETED');
      expect((await refundOf(id)).status).toBe('REQUESTED');
      release();
      expect(await running).toBe(2);
    });

    // 결과를 모르는데 사람이 돈을 보내면 두 번 환불된다 — 코드와 로그가 둘을 갈라야 한다
    it.each([
      [
        '응답을 못 받았으면',
        new Error('timeout'),
        'UNKNOWN',
        '가맹점관리자에서 먼저 확인한다',
      ],
      [
        '거절됐으면',
        {
          resultCode: '01',
          resultMsg: '취소 불가',
          detailResultCode: '500627',
        },
        '500627',
        '사람이 처리해야 한다',
      ],
    ] as [string, Reply, string, string][])(
      '처음 실패한 때부터 24시간이 지나면 끝내 실패로 멈춘다 — %s 그렇게 남긴다',
      async (_, reply, failureCode, message) => {
        const log = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
        await prisma.pickupRefund.update({
          where: { pickupOrderId: id },
          data: {
            attemptCount: 27,
            firstFailedAt: new Date(Date.now() - 24 * 60 * MINUTE),
            failureCode: '앞 실패',
            failureMessage: '-',
          },
        });
        replies = { extra: inquiry('0'), refund: reply };
        expect(await runDue()).toBe(0);
        expect(await refundOf(id)).toMatchObject({
          status: 'FAILED',
          nextAttemptAt: null,
          failureCode,
        });
        const [text] = log.mock.calls[0] as [string];
        log.mockRestore();
        expect(text).toContain(message);
        expect(text).not.toContain('박민준');
        calls = [];
        expect(await refunds.processDue()).toBe(0);
        expect(calls).toEqual([]);
      },
    );

    it('서버 여러 대가 함께 돌아도 취소는 한 번만 보낸다', async () => {
      const done = await Promise.all(
        Array.from({ length: 4 }, () => refunds.processDue()),
      );
      expect(done.reduce((a, b) => a + b)).toBe(1);
      expect(calls).toEqual(['refund']);
    });

    it('이니시스 설정이 없으면 환불을 남겨 두기만 한다', async () => {
      expect(await new RefundsService(prisma, null).processDue()).toBe(0);
      expect(await refundOf(id)).toMatchObject({
        status: 'REQUESTED',
        attemptCount: 0,
      });
    });
  });
});
