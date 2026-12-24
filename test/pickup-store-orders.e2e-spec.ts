import { randomInt, randomUUID } from 'node:crypto';
import { HttpException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import type { Prisma } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { InicisClient } from '../src/pickup/payments/inicis.client';
import {
  StoreOrdersService,
  type StoreCommand,
} from '../src/pickup/store-orders/store-orders.service';
import { PosJwtService } from '../src/pos/session/pos-jwt.service';
import { PosSessionService } from '../src/pos/session/pos-session.service';
import { toKstIso } from '../src/pos/to-kst-iso';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps, freeStoreCode } from './hq-bp';

// 매장 요청의 잠금 · 중복 방지 키 · 조건부 변경은 실제 DB 에서만 증명된다 (S-SYCHNG, ORD-11 · ORD-12).
// PGlite 는 연결이 하나뿐이라 동시 요청 검사가 뜻이 없다 — 진짜 PostgreSQL 로 돌린다.
describe('매장 주문 처리 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let service: StoreOrdersService;
  let bpCodeId: number;
  let storeId: number;
  let otherStoreId: number;
  let seq = 0;
  const n = randomInt(100_000, 999_999);
  const MINUTE = 60_000;
  const ago = (ms: number) => new Date(Date.now() - ms);

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      // 취소 · 거부가 환불을 남긴다 — INICIS_* 가 있는 PC 에서 앱의 크론이 실제 이니시스를 부르지 않게 한다
      .overrideProvider(InicisClient)
      .useValue(null)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    service = app.get(StoreOrdersService);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '픽업 BP',
      },
    }));
    const store = async (name: string) =>
      (
        await prisma.store.create({
          data: {
            storeCode: await freeStoreCode(prisma),
            bpCodeId,
            storeTypeCode: 'DIRECT',
            name,
            storeStatusCode: 'OPERATING',
          },
        })
      ).storeId;
    storeId = await store('픽업 1호점');
    otherStoreId = await store('픽업 2호점');
  }, 30_000);

  const clearOrders = async () => {
    const order = { bpCodeId };
    await prisma.pickupRefund.deleteMany({ where: { order } });
    await prisma.pickupPayment.deleteMany({ where: { order } });
    await prisma.pickupClaimItem.deleteMany({ where: { claim: { order } } });
    await prisma.pickupClaim.deleteMany({ where: { order } });
    await prisma.pickupOrderEvent.deleteMany({ where: { order } });
    await prisma.pickupOrderStatusHistory.deleteMany({ where: { order } });
    await prisma.pickupOrderItemOption.deleteMany({
      where: { orderItem: { order } },
    });
    await prisma.pickupOrderItem.deleteMany({ where: { order } });
    await prisma.pickupOrder.deleteMany({ where: order });
    await prisma.pickupStoreRequest.deleteMany({
      where: { storeId: { in: [storeId, otherStoreId] } },
    });
  };

  afterEach(clearOrders);

  afterAll(async () => {
    if (bpCodeId) {
      await prisma.posSession.deleteMany({
        where: { storeId: { in: [storeId, otherStoreId] } },
      });
      await prisma.store.deleteMany({
        where: { storeId: { in: [storeId, otherStoreId] } },
      });
      await deleteBps(prisma, [bpCodeId]);
    }
    await app.close();
  });

  /** 아메리카노 2잔(잔마다 샷 추가 500원 × 2) 주문. */
  const createOrder = (
    status: Prisma.PickupOrderUncheckedCreateInput['status'],
    data: Partial<Prisma.PickupOrderUncheckedCreateInput> = {},
  ) => {
    const paidAt = (data.paidAt as Date | undefined) ?? ago(5 * MINUTE);
    const paid = status !== 'PAYMENT_PENDING' && status !== 'PAYMENT_FAILED';
    seq += 1;
    return prisma.pickupOrder.create({
      data: {
        bpCodeId,
        storeId,
        customerId: 1,
        status,
        pickupMinutes: 10,
        customerName: '박민준',
        customerPhone: '01012345678',
        storeName: '픽업 1호점',
        itemsAmount: 10000,
        paymentAmount: 10000,
        taxableAmount: 9091,
        vatAmount: 909,
        consentedAt: paidAt,
        createdAt: paidAt,
        updatedAt: paidAt,
        ...(paid && {
          paidAt,
          arrivalAt: new Date(paidAt.getTime() + 10 * MINUTE),
          orderNumber: `${n}${String(seq).padStart(10, '0')}`,
          pickupNumber: 900 + seq,
          autoCancelAt: new Date(paidAt.getTime() + 15 * MINUTE),
        }),
        items: {
          create: {
            productId: 1,
            productName: '아메리카노',
            unitPriceAmount: 4000,
            optionsAmount: 1000,
            quantity: 2,
            lineAmount: 10000,
            options: {
              create: {
                productOptionId: 1,
                optionSetName: '샷',
                optionName: '샷 추가',
                extraPriceAmount: 500,
                quantity: 2,
                addedAmount: 1000,
              },
            },
          },
        },
        ...(paid && {
          payments: {
            create: {
              storeId: data.storeId ?? storeId,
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
        }),
        ...data,
      },
      include: { items: true },
    });
  };

  const act = (
    orderId: number,
    command: StoreCommand,
    key: string = randomUUID(),
  ) => service.act(storeId, orderId, key, command);
  const failure = async (promise: Promise<unknown>) => {
    const error: unknown = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    if (!(error instanceof HttpException)) throw error;
    return {
      status: error.getStatus(),
      body: error.getResponse() as Record<string, any>,
    };
  };

  it('접수 → 제조완료 → 픽업완료 → 완료 취소로 바뀌고 이력 · 이벤트를 남긴다', async () => {
    const { pickupOrderId: id } = await createOrder('WAITING_ACCEPTANCE');

    const acceptKey = randomUUID();
    const accepted = await act(id, { action: 'ACCEPT' }, acceptKey);
    expect(accepted).toMatchObject({
      orderId: id,
      status: 'PREPARING',
      autoCancelAt: null,
      customer: { maskedName: '박*준', phoneLast4: '5678' },
      items: [
        {
          menuName: '아메리카노',
          quantity: 2,
          unitPriceAmount: 5000,
          lineAmount: 10000,
          options: [{ optionName: '샷 추가', quantity: 2, priceAmount: 500 }],
        },
      ],
    });
    expect(JSON.stringify(accepted)).not.toContain('01012345678');
    expect(accepted.acceptedAt).not.toBeNull();

    const ready = await act(id, { action: 'READY' });
    expect(ready.readyAt).not.toBeNull();
    const pickedUp = await act(id, { action: 'PICKUP' });
    expect(pickedUp.status).toBe('PICKED_UP');
    expect(
      Date.parse(pickedUp.claimDeadlineAt!) - Date.parse(pickedUp.pickedUpAt!),
    ).toBe(30 * MINUTE);
    const undone = await act(id, { action: 'UNDO_PICKUP' });
    expect(undone).toMatchObject({
      status: 'READY',
      pickedUpAt: null,
      claimDeadlineAt: null,
    });

    const times = [accepted, ready, pickedUp, undone].map((o) => o.updatedAt);
    expect(new Set(times).size).toBe(4);
    expect([...times].sort()).toEqual(times);

    const histories = await prisma.pickupOrderStatusHistory.findMany({
      where: { pickupOrderId: id },
      orderBy: { pickupOrderStatusHistoryId: 'asc' },
    });
    expect(histories.map((h) => [h.fromStatus, h.toStatus, h.actor])).toEqual([
      ['WAITING_ACCEPTANCE', 'PREPARING', 'STORE'],
      ['PREPARING', 'READY', 'STORE'],
      ['READY', 'PICKED_UP', 'STORE'],
      ['PICKED_UP', 'READY', 'STORE'],
    ]);
    expect(histories[0].idempotencyKey).toBe(acceptKey);
    const events = await prisma.pickupOrderEvent.findMany({
      where: { pickupOrderId: id },
      orderBy: { pickupOrderEventId: 'asc' },
    });
    expect(events.map((e) => e.status)).toEqual([
      'PREPARING',
      'READY',
      'PICKED_UP',
      'READY',
    ]);
    expect(events.every((e) => e.kind === 'ORDER_UPDATED')).toBe(true);
  });

  it.each([
    ['WAITING_ACCEPTANCE', 'REJECT', 'STORE_REJECT'],
    ['PREPARING', 'CANCEL', 'STORE_CANCEL'],
  ] as const)(
    '%s 주문을 %s 하면 매장취소와 클레임을 남긴다',
    async (status, action, claimType) => {
      const { pickupOrderId: id } = await createOrder(status);
      const reason = '재료가 소진되었습니다';
      const order = await act(id, { action, reason });
      expect(order).toMatchObject({
        status: 'STORE_CANCELED',
        cancellation: { canceledBy: 'STORE', reason },
      });
      expect(
        await prisma.pickupClaim.findMany({ where: { pickupOrderId: id } }),
      ).toMatchObject([{ claimType, actor: 'STORE', reason }]);
    },
  );

  it('픽업완료 뒤 30분이 지나면 취소를 거절하고 지금 주문을 준다', async () => {
    const { pickupOrderId: id } = await createOrder('PICKED_UP', {
      pickedUpAt: ago(31 * MINUTE),
    });
    const { status, body } = await failure(
      act(id, { action: 'CANCEL', reason: '매장 과실' }),
    );
    expect(status).toBe(409);
    expect(body).toMatchObject({
      statusCode: 409,
      error: 'Conflict',
      code: 'CLAIM_DEADLINE_PASSED',
      order: { orderId: id, status: 'PICKED_UP' },
    });
    expect(
      await prisma.pickupClaim.count({ where: { pickupOrderId: id } }),
    ).toBe(0);
  });

  it('픽업완료 뒤 30분 안이면 취소 · 재제조를 받는다', async () => {
    const created = await createOrder('PICKED_UP', {
      pickedUpAt: ago(29 * MINUTE),
    });
    const id = created.pickupOrderId;
    const remade = await act(id, {
      action: 'REMAKE',
      reason: '메뉴가 섞였습니다',
      faultType: 'STORE_FAULT',
      items: [{ orderItemId: created.items[0].pickupOrderItemId, quantity: 2 }],
    });
    expect(remade).toMatchObject({ status: 'PICKED_UP' });
    expect(remade.remakes).toHaveLength(1);
    expect(
      (await act(id, { action: 'CANCEL', reason: '매장 과실' })).status,
    ).toBe('STORE_CANCELED');
  });

  it('픽업완료 뒤 10초가 지나면 완료 취소를 거절한다', async () => {
    const { pickupOrderId: id } = await createOrder('PICKED_UP', {
      pickedUpAt: ago(11_000),
    });
    expect(await failure(act(id, { action: 'UNDO_PICKUP' }))).toMatchObject({
      status: 409,
      body: { code: 'PICKUP_UNDO_EXPIRED', order: { status: 'PICKED_UP' } },
    });
  });

  it('재제조는 상태를 그대로 두고 기록만 더한다', async () => {
    const created = await createOrder('READY');
    const items = [
      { orderItemId: created.items[0].pickupOrderItemId, quantity: 1 },
    ];
    const order = await act(created.pickupOrderId, {
      action: 'REMAKE',
      reason: '메뉴를 잘못 만들었습니다',
      faultType: 'STORE_FAULT',
      items,
    });
    expect(order.status).toBe('READY');
    expect(order.remakes).toMatchObject([{ faultType: 'STORE_FAULT', items }]);
    expect(Date.parse(order.updatedAt)).toBeGreaterThan(
      created.updatedAt.getTime(),
    );
    const where = { pickupOrderId: created.pickupOrderId };
    expect(await prisma.pickupOrderEvent.findMany({ where })).toMatchObject([
      { kind: 'ORDER_UPDATED', status: 'READY' },
    ]);
    expect(await prisma.pickupOrderStatusHistory.count({ where })).toBe(0);
  });

  it('서버 시계가 앞 변경보다 뒤에 있어도 updatedAt 은 늦어진다 (ORD-13)', async () => {
    const updatedAt = new Date(Date.now() + MINUTE);
    const { pickupOrderId: id } = await createOrder('PREPARING', { updatedAt });
    expect((await act(id, { action: 'READY' })).updatedAt).toBe(
      toKstIso(new Date(updatedAt.getTime() + 1)),
    );
  });

  it('재제조 대상이 잘못되면 400 이고 아무것도 남기지 않는다', async () => {
    const created = await createOrder('READY');
    const orderItemId = created.items[0].pickupOrderItemId;
    for (const items of [
      [],
      [{ orderItemId, quantity: 3 }],
      [{ orderItemId, quantity: 0 }],
      [{ orderItemId: 2147483647, quantity: 1 }],
      [
        { orderItemId, quantity: 1 },
        { orderItemId, quantity: 1 },
      ],
    ]) {
      const { status } = await failure(
        act(created.pickupOrderId, {
          action: 'REMAKE',
          reason: '다시',
          faultType: 'STORE_FAULT',
          items,
        }),
      );
      expect(status).toBe(400);
    }
    expect(
      await prisma.pickupClaim.count({
        where: { pickupOrderId: created.pickupOrderId },
      }),
    ).toBe(0);
  });

  it('다른 점포 · 없는 · 결제 대기 주문은 똑같이 404 다', async () => {
    const other = await createOrder('WAITING_ACCEPTANCE', {
      storeId: otherStoreId,
    });
    const pending = await createOrder('PAYMENT_PENDING');
    for (const id of [other.pickupOrderId, pending.pickupOrderId, 2147483647])
      expect(await failure(act(id, { action: 'ACCEPT' }))).toMatchObject({
        status: 404,
        body: { code: 'ORDER_NOT_FOUND' },
      });
  });

  describe('중복 방지 키 (ORD-11)', () => {
    it('같은 키로 다시 오면 그 사이 주문이 바뀌었어도 처음 결과를 준다', async () => {
      const { pickupOrderId: id } = await createOrder('WAITING_ACCEPTANCE');
      const key = randomUUID();
      const first = await act(id, { action: 'ACCEPT' }, key);
      await act(id, { action: 'READY' });
      expect(await act(id, { action: 'ACCEPT' }, key.toUpperCase())).toEqual(
        first,
      );
      expect(
        await prisma.pickupOrderStatusHistory.count({
          where: { pickupOrderId: id },
        }),
      ).toBe(2);
    });

    it('거절도 처음 결과 그대로 준다', async () => {
      const { pickupOrderId: id } = await createOrder('PREPARING');
      const key = randomUUID();
      const first = await failure(act(id, { action: 'ACCEPT' }, key));
      expect(first.body.code).toBe('ORDER_ALREADY_PROCESSED');
      await act(id, { action: 'READY' });
      expect(await failure(act(id, { action: 'ACCEPT' }, key))).toEqual(first);
    });

    it('같은 키에 다른 요청 · 다른 사유 · 다른 주문이 오면 422 다', async () => {
      const a = await createOrder('WAITING_ACCEPTANCE');
      const b = await createOrder('WAITING_ACCEPTANCE');
      const key = randomUUID();
      const reason = '영업이 종료되었습니다';
      await act(a.pickupOrderId, { action: 'REJECT', reason }, key);
      // 한꺼번에 보내면 처리 중(409)이 될 수 있어 하나씩 보낸다
      const others: [number, StoreCommand][] = [
        [a.pickupOrderId, { action: 'ACCEPT' }],
        [a.pickupOrderId, { action: 'REJECT', reason: '다름' }],
        [b.pickupOrderId, { action: 'REJECT', reason }],
      ];
      for (const [orderId, command] of others)
        expect(await failure(act(orderId, command, key))).toMatchObject({
          status: 422,
          body: { code: 'IDEMPOTENCY_KEY_MISMATCH' },
        });
    });

    it.each(['CANCEL', 'REMAKE'] as const)(
      '저장에 실패한 %s 는 주문도 키도 남기지 않아 같은 키로 다시 처리한다',
      async (action) => {
        const created = await createOrder('READY');
        const id = created.pickupOrderId;
        const key = randomUUID();
        const command = (reason: string): StoreCommand =>
          action === 'CANCEL'
            ? { action, reason }
            : {
                action,
                reason,
                faultType: 'STORE_FAULT',
                items: [
                  {
                    orderItemId: created.items[0].pickupOrderItemId,
                    quantity: 1,
                  },
                ],
              };
        // 빈 사유는 요청 검사에서 걸러지지만, 빠져나와도 클레임 없이 성공하면 안 된다
        await expect(act(id, command(''), key)).rejects.toThrow(
          'pickup_claims_reason_check',
        );
        expect(
          await prisma.pickupOrder.findUnique({ where: { pickupOrderId: id } }),
        ).toMatchObject({ status: 'READY', updatedAt: created.updatedAt });
        expect(
          await prisma.pickupStoreRequest.count({ where: { storeId } }),
        ).toBe(0);

        await act(id, command('매장 과실'), key);
        expect(
          await prisma.pickupClaim.count({ where: { pickupOrderId: id } }),
        ).toBe(1);
      },
    );

    it('점포가 다르면 같은 키도 따로 처리한다', async () => {
      const mine = await createOrder('WAITING_ACCEPTANCE');
      const other = await createOrder('WAITING_ACCEPTANCE', {
        storeId: otherStoreId,
      });
      const key = randomUUID();
      await act(mine.pickupOrderId, { action: 'ACCEPT' }, key);
      expect(
        await service.act(otherStoreId, other.pickupOrderId, key, {
          action: 'ACCEPT',
        }),
      ).toMatchObject({ orderId: other.pickupOrderId, status: 'PREPARING' });
    });

    it('앞 요청이 처리 중이면 409 IDEMPOTENCY_KEY_IN_USE 이고, 끝난 뒤 같은 키는 처음 결과를 준다', async () => {
      const { pickupOrderId: id } = await createOrder('WAITING_ACCEPTANCE');
      const key = randomUUID();
      let first!: Promise<{ status: string }>;
      await prisma.$transaction(async (tx) => {
        // 주문 행을 쥐고 있어 첫 요청이 키를 잡은 채 기다린다
        await tx.$queryRaw`SELECT 1 FROM pickup_orders WHERE pickup_order_id = ${id} FOR UPDATE`;
        first = act(id, { action: 'ACCEPT' }, key);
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
        const { status, body } = await failure(
          act(id, { action: 'ACCEPT' }, key),
        );
        expect(status).toBe(409);
        expect(body.code).toBe('IDEMPOTENCY_KEY_IN_USE');
        expect(body).not.toHaveProperty('order');
      });
      expect((await first).status).toBe('PREPARING');
      expect(await act(id, { action: 'ACCEPT' }, key)).toEqual(await first);
    });
  });

  it('PC 여러 대가 동시에 접수하면 하나만 되고 나머지는 이미 처리됨이다 (ORD-12)', async () => {
    const { pickupOrderId: id } = await createOrder('WAITING_ACCEPTANCE');
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        act(id, { action: 'ACCEPT' }).then(
          () => 'OK',
          (e: HttpException) => (e.getResponse() as { code: string }).code,
        ),
      ),
    );
    expect(results.filter((r) => r === 'OK')).toHaveLength(1);
    expect(results.filter((r) => r === 'ORDER_ALREADY_PROCESSED')).toHaveLength(
      5,
    );
    expect(
      await prisma.pickupOrderEvent.count({ where: { pickupOrderId: id } }),
    ).toBe(1);
  });

  it('처리할 주문은 남은 주문 전체와 오늘 결제한 픽업완료를 오래된순으로 준다', async () => {
    const now = new Date();
    const midnight = new Date(
      Math.floor((now.getTime() + 9 * 60 * MINUTE) / (1440 * MINUTE)) *
        1440 *
        MINUTE -
        9 * 60 * MINUTE,
    );
    const old = new Date(midnight.getTime() - 1);
    const left = await createOrder('READY', { paidAt: old });
    const today = await createOrder('PICKED_UP', {
      paidAt: midnight,
      pickedUpAt: now,
    });
    const waiting = await createOrder('WAITING_ACCEPTANCE', { paidAt: now });
    await createOrder('PICKED_UP', { paidAt: old, pickedUpAt: now });
    await createOrder('PAYMENT_PENDING');
    await createOrder('WAITING_ACCEPTANCE', { storeId: otherStoreId });
    const canceled = await createOrder('PREPARING');
    await act(canceled.pickupOrderId, { action: 'CANCEL', reason: '사정' });

    const list = await service.listActive(storeId);
    expect(list.items.map((o) => o.orderId)).toEqual([
      left.pickupOrderId,
      today.pickupOrderId,
      waiting.pickupOrderId,
    ]);
    expect(list.total).toBe(3);
    expect(list.items[2].autoCancelAt).not.toBeNull();
  });

  describe('매장 프로그램 경로 (HTTP)', () => {
    /** 점포번호 로그인 접속을 직접 만든다(POS 주문 설정 e2e 와 같다). */
    const tokenOf = async (store = storeId) => {
      const { sessionId } = await app
        .get(PosSessionService, { strict: false })
        .issue(prisma, {
          storeId: store,
          deviceUid: randomUUID(),
          accountKind: 'STORE',
          adminAccountId: null,
        });
      return app.get(PosJwtService, { strict: false }).signAsync({
        sub: store,
        type: 'store',
        sid: sessionId,
        typ: 'access',
      });
    };
    /** 상태 변경 경로를 부르고 상태 코드를 확인한다. key 가 null 이면 Idempotency-Key 를 빼고 보낸다. */
    const post = async (
      status: number,
      path: string,
      body: object = {},
      key: string | null = randomUUID(),
      token?: string,
    ) => {
      const req = request(app.getHttpServer())
        .post(`/pickup/pos/orders/${path}`)
        .set('Authorization', `Bearer ${token ?? (await tokenOf())}`);
      return (key ? req.set('Idempotency-Key', key) : req)
        .send(body)
        .expect(status);
    };
    const KST = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+09:00$/;

    it('처리할 주문을 한국 시각으로 주고, 토큰 없이는 401 이다', async () => {
      const { pickupOrderId } = await createOrder('WAITING_ACCEPTANCE');
      await request(app.getHttpServer())
        .get('/pickup/pos/active-orders')
        .expect(401);
      const res = await request(app.getHttpServer())
        .get('/pickup/pos/active-orders')
        .set('Authorization', `Bearer ${await tokenOf()}`)
        .expect(200);
      const body = res.body as {
        items: { orderId: number; paidAt: string; updatedAt: string }[];
        serverTime: string;
      };
      expect(body.items.map((o) => o.orderId)).toEqual([pickupOrderId]);
      expect(body.items[0].paidAt).toMatch(KST);
      expect(body.items[0].updatedAt).toMatch(KST);
      expect(body.serverTime).toMatch(KST);
    });

    it('접수 · 거부 · 재제조를 경로로 처리하고, 같은 키는 처음 결과를 준다', async () => {
      const { pickupOrderId: a } = await createOrder('WAITING_ACCEPTANCE');
      const key = randomUUID();
      const first = await post(200, `${a}/accept`, {}, key);
      expect(first.body).toMatchObject({ orderId: a, status: 'PREPARING' });
      expect((await post(200, `${a}/accept`, {}, key)).body).toEqual(
        first.body,
      );
      await post(200, `${a}/ready`);

      const { pickupOrderId: r } = await createOrder('WAITING_ACCEPTANCE');
      expect(
        (await post(200, `${r}/reject`, { reason: '  재료 소진  ' })).body,
      ).toMatchObject({
        status: 'STORE_CANCELED',
        cancellation: { reason: '재료 소진' },
      });

      const order = await prisma.pickupOrder.findUniqueOrThrow({
        where: { pickupOrderId: a },
        include: { items: true },
      });
      const remade = await post(201, `${a}/remakes`, {
        reason: '음료 쏟음',
        faultType: 'STORE_FAULT',
        items: [{ orderItemId: order.items[0].pickupOrderItemId, quantity: 1 }],
      });
      expect((remade.body as { remakes: unknown[] }).remakes).toHaveLength(1);
    });

    it('키가 없거나 UUID 가 아니면 400, 사유가 틀리면 400, 남의 점포 주문 · 숫자가 아닌 번호는 404 다', async () => {
      const { pickupOrderId: id } = await createOrder('WAITING_ACCEPTANCE');
      expect((await post(400, `${id}/accept`, {}, null)).body).toMatchObject({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
      });
      await post(400, `${id}/accept`, {}, 'not-a-uuid');
      for (const reason of [
        '',
        '   ',
        '가'.repeat(51),
        '줄\n바꿈',
        '탭\t문자',
        '줄\u2028구분',
        // 이체 선택자가 붙은 이모지는 DB 에서 두 글자다 — 44 + 6 × 2 = 56자
        '가'.repeat(44) + '❤️'.repeat(6),
      ])
        await post(400, `${id}/reject`, { reason });
      await post(400, `${id}/reject`, {});
      await post(
        404,
        `${id}/accept`,
        {},
        randomUUID(),
        await tokenOf(otherStoreId),
      );
      await post(404, 'abc/accept');
      expect(
        (
          await prisma.pickupOrder.findUniqueOrThrow({
            where: { pickupOrderId: id },
          })
        ).status,
      ).toBe('WAITING_ACCEPTANCE');
    });

    it('이모지가 섞여도 코드 포인트로 50자면 받는다', async () => {
      const { pickupOrderId: id } = await createOrder('WAITING_ACCEPTANCE');
      const reason = '가'.repeat(48) + '❤️';
      expect((await post(200, `${id}/reject`, { reason })).body).toMatchObject({
        cancellation: { reason },
      });
    });

    it('거절은 409 와 지금 주문을, 같은 키로 다른 요청은 422 를 준다', async () => {
      const { pickupOrderId: id } = await createOrder('WAITING_ACCEPTANCE');
      const key = randomUUID();
      await post(200, `${id}/accept`, {}, key);
      const rejected = await post(409, `${id}/accept`);
      expect(rejected.body).toMatchObject({
        statusCode: 409,
        code: 'ORDER_ALREADY_PROCESSED',
        order: { orderId: id, status: 'PREPARING' },
      });
      expect(
        (rejected.body as { order: { updatedAt: string } }).order.updatedAt,
      ).toMatch(KST);
      expect((await post(422, `${id}/ready`, {}, key)).body).toMatchObject({
        code: 'IDEMPOTENCY_KEY_MISMATCH',
      });
    });

    it('재제조 요청이 틀리면 400 이다', async () => {
      const { pickupOrderId: id } = await createOrder('READY');
      const base = { reason: '음료 쏟음', faultType: 'STORE_FAULT' };
      await post(400, `${id}/remakes`, { ...base, items: [] });
      await post(400, `${id}/remakes`, {
        ...base,
        faultType: 'X',
        items: [{ orderItemId: 1, quantity: 1 }],
      });
      await post(400, `${id}/remakes`, {
        ...base,
        items: [[{ orderItemId: 1, quantity: 1 }]],
      });
      await post(400, `${id}/remakes`, {
        ...base,
        items: [
          { orderItemId: 1, quantity: 1 },
          { orderItemId: 1, quantity: 2 },
        ],
      });
    });
  });
});
