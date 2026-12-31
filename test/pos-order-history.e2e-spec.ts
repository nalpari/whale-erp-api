import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import type { PickupRefundStatus, Prisma } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { InicisClient } from '../src/pickup/payments/inicis.client';
import { PosJwtService } from '../src/pos/session/pos-jwt.service';
import { PosSessionService } from '../src/pos/session/pos-session.service';
import type { ActiveStoreOrderListDto } from '../src/pickup/store-orders/dto/store-order.response.dto';
import type { PosOrderDetailDto } from '../src/pos/orders/dto/order-detail.response.dto';
import { toKstIso } from '../src/pos/to-kst-iso';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  addDays,
  addMonths,
  kstDayStart,
  kstToday,
} from '../src/staff-members/kst-date';
import { createBp, deleteBps, freeStoreCode } from './hq-bp';

const URL = '/pickup/pos/orders';

// 주문내역은 실제 DB 로 확인한다 — 한국 날짜 경계, 다른 점포, 스냅숏 안의 건수 · 합계.
describe('매장 프로그램 주문내역 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let storeId: number;
  let otherStoreId: number;
  let adminAccountId: number;
  let token: string;
  let seq = 0;
  const n = randomInt(100_000, 999_999);
  const merchantId = String(n);
  const MINUTE = 60_000;
  const ago = (ms: number) => new Date(Date.now() - ms);
  const day = (date: Date) => date.toISOString().slice(0, 10);
  /** 오늘 · 한 달 전은 부를 때 계산한다 — 파일을 읽은 뒤 자정이 지나도 맞게. */
  const period = () => {
    const today = kstToday();
    const monthAgo = addMonths(today, -1);
    return {
      today,
      monthAgo,
      range: { from: day(monthAgo), to: day(today) },
    };
  };

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(InicisClient)
      .useValue(null)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '주문내역 BP',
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
    storeId = await store('주문내역 1호점');
    otherStoreId = await store('주문내역 2호점');
    ({ adminAccountId } = await prisma.adminAccount.findFirstOrThrow({
      where: { loginId: 'whaleadmin' },
      select: { adminAccountId: true },
    }));
    await prisma.posTossMerchant.create({
      data: {
        tossMerchantId: merchantId,
        storeId,
        businessNumber: '1234567890',
        linkedBy: adminAccountId,
      },
    });
    token = await tokenOf('store');
  }, 30_000);

  async function tokenOf(type: 'store' | 'toss') {
    const { sessionId } = await app
      .get(PosSessionService, { strict: false })
      .issue(prisma, {
        storeId,
        deviceUid: randomUUID(),
        accountKind: 'ERP',
        adminAccountId,
        tossMerchantId: type === 'toss' ? merchantId : null,
      });
    return app
      .get(PosJwtService, { strict: false })
      .signAsync({ sub: storeId, type, sid: sessionId, typ: 'access' });
  }

  afterEach(async () => {
    if (!bpCodeId) return;
    const order = { bpCodeId };
    await prisma.pickupRefund.deleteMany({ where: { order } });
    await prisma.pickupPayment.deleteMany({ where: { order } });
    await prisma.pickupClaim.deleteMany({ where: { order } });
    await prisma.pickupOrderItemOption.deleteMany({
      where: { orderItem: { order } },
    });
    await prisma.pickupOrderItem.deleteMany({ where: { order } });
    await prisma.pickupOrder.deleteMany({ where: order });
  });

  afterAll(async () => {
    if (bpCodeId) {
      const stores = { storeId: { in: [storeId, otherStoreId] } };
      await prisma.posSession.deleteMany({ where: stores });
      await prisma.posTossMerchant.deleteMany({ where: stores });
      await prisma.store.deleteMany({ where: stores });
      await deleteBps(prisma, [bpCodeId]);
    }
    await app.close();
  });

  /** 아메리카노 2잔(잔마다 샷 추가 500원 × 2) 주문. */
  const createOrder = (
    status: Prisma.PickupOrderUncheckedCreateInput['status'],
    data: Partial<Prisma.PickupOrderUncheckedCreateInput> = {},
    method: 'CARD' | 'KAKAO_PAY' = 'CARD',
    hasFailedAttempt = false,
  ) => {
    const paidAt = (data.paidAt as Date | undefined) ?? ago(5 * MINUTE);
    const paid = status !== 'PAYMENT_PENDING' && status !== 'PAYMENT_FAILED';
    const canceled =
      status === 'STORE_CANCELED' || status === 'CUSTOMER_CANCELED';
    seq += 1;
    return prisma.pickupOrder.create({
      data: {
        bpCodeId,
        storeId,
        // 결제 대기는 고객마다 하나라(고유 인덱스), 다른 스위트와 겹치지 않는 번호를 쓴다
        customerId: n,
        status,
        pickupMinutes: 10,
        customerName: '박민준',
        customerPhone: '01012345678',
        storeName: '주문 때 점포명',
        bizRegistrationNumber: '1234567890',
        bizCeoName: '대표',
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
        ...(status === 'PICKED_UP' && { pickedUpAt: paidAt }),
        ...(canceled && {
          canceledAt: paidAt,
          cancelActor: status === 'STORE_CANCELED' ? 'STORE' : 'CUSTOMER',
          cancelReason: '사유',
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
            create: [
              // 승인보다 먼저 실패한 시도 — 상세는 승인된 결제 값만 준다
              ...(hasFailedAttempt
                ? [
                    {
                      storeId,
                      method,
                      status: 'FAILED' as const,
                      pgOrderId: `PF${n}-${seq}`,
                      amount: 10000,
                      authTid: `FAUTH${n}-${seq}`,
                      tid: `FTID${n}-${seq}`,
                      approvalNumber: '99999999',
                      failureCode: 'DECLINED',
                      failureMessage: '카드 승인 거절',
                    },
                  ]
                : []),
              {
                storeId: data.storeId ?? storeId,
                method,
                status: 'APPROVED',
                pgOrderId: `PH${n}-${seq}`,
                amount: 10000,
                authTid: `HAUTH${n}-${seq}`,
                tid: `HTID${n}-${seq}`,
                approvalNumber: '30001234',
                cardName: '신한',
                cardNumber: '123456******7890',
                installmentMonths: 0,
                acquirerName: '신한카드',
                authenticatedAt: paidAt,
                approvedAt: paidAt,
              },
            ],
          },
        }),
        ...data,
      },
      include: { payments: { where: { status: 'APPROVED' } } },
    });
  };

  const refund = async (
    order: Awaited<ReturnType<typeof createOrder>>,
    status: PickupRefundStatus,
  ) => {
    const { pickupClaimId } = await prisma.pickupClaim.create({
      data: {
        pickupOrderId: order.pickupOrderId,
        claimType: 'STORE_CANCEL',
        actor: 'STORE',
        reason: '사유',
      },
    });
    await prisma.pickupRefund.create({
      data: {
        pickupOrderId: order.pickupOrderId,
        pickupClaimId,
        pickupPaymentId: order.payments[0].pickupPaymentId,
        storeId,
        amount: 10000,
        status,
        completedAt: status === 'COMPLETED' ? new Date() : null,
        nextAttemptAt: null,
        ...(status === 'FAILED' && {
          firstFailedAt: new Date(),
          failureCode: 'UNKNOWN',
          failureMessage: '응답 없음',
        }),
      },
    });
  };

  const get = (path: string, query: object = {}, auth = token) =>
    request(app.getHttpServer())
      .get(path)
      .query(query)
      .set('Authorization', `Bearer ${auth}`);
  const list = async (query: object = {}) =>
    (await get(URL, { ...period().range, ...query }).expect(200)).body as {
      items: { orderId: number; status: string }[];
      total: number;
      counts: Record<string, number>;
      summary: { amount: number; excludedCancelCount: number };
    };
  const ids = (body: { items: { orderId: number }[] }) =>
    body.items.map((i) => i.orderId);

  it('결제된 이 점포 주문만, 최신순으로 주고 건수 · 합계를 센다', async () => {
    const older = await createOrder('PICKED_UP', { paidAt: ago(20 * MINUTE) });
    const canceled = await createOrder('STORE_CANCELED', {
      paidAt: ago(10 * MINUTE),
    });
    const refunded = await createOrder('CUSTOMER_CANCELED', {
      paidAt: ago(9 * MINUTE),
    });
    await refund(canceled, 'FAILED');
    await refund(refunded, 'COMPLETED');
    await createOrder('PAYMENT_PENDING');
    await createOrder('PAYMENT_FAILED');
    await createOrder('PREPARING', { storeId: otherStoreId });

    const body = await list();

    expect(body.items.map((i) => [i.orderId, i.status])).toEqual([
      [refunded.pickupOrderId, 'REFUNDED'],
      [canceled.pickupOrderId, 'STORE_CANCELED'],
      [older.pickupOrderId, 'PICKED_UP'],
    ]);
    expect(body.counts).toEqual({
      ALL: 3,
      WAITING_ACCEPTANCE: 0,
      PREPARING: 0,
      READY: 0,
      PICKED_UP: 1,
      CANCELED: 2,
    });
    expect(body.summary).toEqual({ amount: 10000, excludedCancelCount: 2 });
    const tab = await list({ tab: 'CANCELED' });
    expect(tab).toMatchObject({
      total: 2,
      summary: { amount: 20000, excludedCancelCount: 0 },
    });
  });

  it('쪽을 넘기고, 마지막을 지나면 빈 목록이다', async () => {
    const orders: number[] = [];
    const paidAt = ago(5 * MINUTE);
    // 결제 시각이 같으면 주문 ID 큰 것이 먼저다
    for (let i = 0; i < 21; i++)
      orders.unshift(
        (await createOrder('PREPARING', { paidAt })).pickupOrderId,
      );

    const first = await list({ pageSize: 20 });
    expect(ids(first)).toEqual(orders.slice(0, 20));
    expect(ids(await list({ pageSize: 20, page: 2 }))).toEqual(
      orders.slice(20),
    );
    await expect(list({ pageSize: 20, page: 3 })).resolves.toMatchObject({
      items: [],
      total: 21,
    });
  });

  it('날짜는 한국 0시에서 갈리고, 검색은 기간을 무시한다', async () => {
    const { today } = period();
    const midnight = kstDayStart(today).getTime();
    const before = await createOrder('PICKED_UP', {
      paidAt: new Date(midnight - 1),
    });
    const after = await createOrder('PREPARING', {
      paidAt: new Date(midnight),
      customerPhone: '01099998888',
    });
    await createOrder('PREPARING', {
      storeId: otherStoreId,
      customerPhone: '01099998888',
    });
    const yesterday = day(addDays(today, -1));

    expect(ids(await list({ from: day(today) }))).toEqual([
      after.pickupOrderId,
    ]);
    expect(ids(await list({ from: yesterday, to: yesterday }))).toEqual([
      before.pickupOrderId,
    ]);
    const onlyYesterday = { from: yesterday, to: yesterday };
    for (const q of ['8888', after.orderNumber!, `#${after.pickupNumber}`])
      expect(ids(await list({ ...onlyYesterday, q }))).toEqual([
        after.pickupOrderId,
      ]);
    // 다른 점포의 주문은 주문번호로도 나오지 않는다
    const other = await createOrder('READY', { storeId: otherStoreId });
    await expect(list({ q: other.orderNumber })).resolves.toMatchObject({
      items: [],
      total: 0,
    });
    for (const q of ['박민준', '99999999999999999999'])
      await expect(list({ q })).resolves.toMatchObject({ items: [], total: 0 });
  });

  it('검색해도 탭을 지킨다', async () => {
    const preparing = await createOrder('PREPARING', {
      paidAt: ago(2 * MINUTE),
    });
    const ready = await createOrder('READY');

    const body = await list({ q: '5678', tab: 'READY' });

    expect(ids(body)).toEqual([ready.pickupOrderId]);
    expect(body).toMatchObject({
      total: 1,
      counts: { ALL: 2, PREPARING: 1, READY: 1 },
    });
    expect(ids(await list({ q: '5678' }))).toEqual([
      preparing.pickupOrderId,
      ready.pickupOrderId,
    ]);
  });

  it('미접수 자동 취소는 매장취소 · AUTO 이고 취소 탭에 든다', async () => {
    const order = await createOrder('STORE_CANCELED', {
      cancelActor: 'SYSTEM',
    });

    const canceled = await list({ tab: 'CANCELED' });
    const res = await get(`${URL}/${order.pickupOrderId}`).expect(200);

    expect(canceled.items).toMatchObject([
      { orderId: order.pickupOrderId, status: 'STORE_CANCELED' },
    ]);
    expect(res.body).toMatchObject({
      status: 'STORE_CANCELED',
      cancellation: { canceledBy: 'AUTO' },
    });
  });

  it('범위 밖 · 잘못된 값은 400 이다', async () => {
    const { today, monthAgo, range } = period();
    for (const query of [
      { from: day(addDays(monthAgo, -1)), to: range.to },
      { from: range.from, to: day(addDays(today, 1)) },
      { from: range.to, to: range.from },
      { from: '2026-02-30', to: range.to },
      { to: range.to },
      { ...range, pageSize: 30 },
      { ...range, page: 0 },
      { ...range, tab: 'REFUNDED' },
    ])
      await get(URL, query).expect(400);
  });

  it('상세는 처리할 주문과 같은 값에 상세 칸을 더한다', async () => {
    await createOrder('PICKED_UP', { paidAt: ago(60 * MINUTE) });
    await createOrder('STORE_CANCELED', { paidAt: ago(50 * MINUTE) });
    await createOrder('PICKED_UP', { storeId: otherStoreId });
    await createOrder('PICKED_UP', { customerId: n + 1 });
    const { pickupOrderId: id, payments } = await createOrder(
      'PREPARING',
      {},
      'CARD',
      true,
    );
    await createOrder('PREPARING', { paidAt: ago(MINUTE) });

    const detail = (await get(`${URL}/${id}`).expect(200))
      .body as PosOrderDetailDto;
    const active = (
      (await get('/pickup/pos/active-orders').expect(200))
        .body as ActiveStoreOrderListDto
    ).items.find((o) => o.orderId === id)!;

    // 이전 결제 1건 + 이번 주문. 취소 · 다른 점포 · 다른 고객 · 나중 주문은 세지 않는다.
    expect(detail.customer.orderCount).toBe(2);
    expect(detail).toMatchObject(active);
    expect(detail.items[0]).toMatchObject({
      unitPriceAmount: 5000,
      optionsAmount: 1000,
      options: [{ optionSetName: '샷', addedAmount: 1000, priceAmount: 500 }],
    });
    expect(detail.payment).toEqual({
      method: 'CARD',
      approvalNumber: '30001234',
      approvedAt: toKstIso(payments[0].approvedAt!),
      tid: payments[0].tid,
      card: {
        cardName: '신한',
        maskedNumber: '123456******7890',
        installmentMonths: 0,
        acquirerName: '신한카드',
      },
    });
    expect(detail.receiptStore).toEqual({
      storeName: '주문 때 점포명',
      storePhone: null,
      storeAddress: null,
      bizRegistrationNumber: '1234567890',
      bizCeoName: '대표',
    });
    const everything = JSON.stringify([detail, await list()]);
    expect(everything).not.toMatch(/박민준|01012345678/);
  });

  it('카드가 아니면 card 는 null, 환불 실패는 매장취소, 취소 주문은 자신도 세지 않는다', async () => {
    const order = await createOrder('STORE_CANCELED', {}, 'KAKAO_PAY');
    await refund(order, 'FAILED');

    const res = await get(`${URL}/${order.pickupOrderId}`).expect(200);

    expect(res.body).toMatchObject({
      status: 'STORE_CANCELED',
      customer: { orderCount: 0 },
      payment: { method: 'KAKAO_PAY', card: null },
    });
  });

  it('없는 · 다른 점포 · 결제 안 된 · 한 달 지난 · 잘못된 번호는 같은 404', async () => {
    const monthStart = kstDayStart(period().monthAgo).getTime();
    const edge = await createOrder('PICKED_UP', {
      paidAt: new Date(monthStart),
    });
    const old = await createOrder('PICKED_UP', {
      paidAt: new Date(monthStart - 1),
    });
    const other = await createOrder('PREPARING', { storeId: otherStoreId });
    const pending = await createOrder('PAYMENT_PENDING');

    await get(`${URL}/${edge.pickupOrderId}`).expect(200);
    for (const id of [
      old.pickupOrderId,
      other.pickupOrderId,
      pending.pickupOrderId,
      2147483647,
      '2147483648',
      'abc',
    ]) {
      const res = await get(`${URL}/${id}`).expect(404);
      expect(res.body).toMatchObject({ code: 'ORDER_NOT_FOUND' });
    }
  });

  it('매장 프로그램 토큰이 아니면 403, 토큰이 없으면 401', async () => {
    const toss = await tokenOf('toss');
    await get(URL, period().range, toss).expect(403);
    await get(`${URL}/1`, {}, toss).expect(403);
    await request(app.getHttpServer())
      .get(URL)
      .query(period().range)
      .expect(401);
  });
});
