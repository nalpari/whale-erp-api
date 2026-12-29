import { randomInt } from 'node:crypto';
import { HttpException, INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { CustomerProfileService } from '../src/pickup/customers/customer-profile.service';
import { CustomerSessionService } from '../src/pickup/customers/customer-session.service';
import { OrdersService } from '../src/pickup/orders/orders.service';
import { InicisClient } from '../src/pickup/payments/inicis.client';
import type { PaymentWindowDto } from '../src/pickup/payments/dto/payment.dto';
import type { RecentRequestNoteListDto } from '../src/pickup/request-notes/dto/recent-request-note.dto';
import { PaymentsService } from '../src/pickup/payments/payments.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps, freeStoreCode } from './hq-bp';

type Reply = Record<string, unknown> | Error;

// 이니시스는 가짜 응답으로 바꾸고, 결제 기록과 주문은 진짜 DB 에 쓴다. 실제 이니시스와의 통신은 여기서 증명되지 않는다.
describe('픽업 결제 (e2e, DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orders: OrdersService;
  let service: PaymentsService;
  let bpCodeId: number;
  let storeId: number;
  /** 승인 직전에 회원이 이용중인지 보므로 실제 회원이다 */
  let customerId = 0;
  const members: number[] = [];
  const n = randomInt(100_000, 999_999);
  const newMember = async (i: number) => {
    const { customerId: id } = await prisma.customer.create({
      data: {
        email: `pay${n}-${i}@whale.test`,
        passwordHash: '!',
        name: '박민준',
        phone: '01012345678',
      },
    });
    members.push(id);
    return id;
  };
  const MINUTE = 60_000;

  /** 가짜 이니시스 — 주소 끝(payAppl 등)마다 줄 응답. 함수면 보낸 주문번호(P_OID)로 부른다. */
  let replies: Record<
    string,
    Reply | ((oid: string) => Promise<Reply> | Reply)
  >;
  let calls: string[];
  const fakeFetch = async (url: string, init: RequestInit) => {
    const action = /(\w+)(\.ini)?$/.exec(url)?.[1] ?? '';
    calls.push(action);
    const sent = new URLSearchParams(init.body as string);
    const oid = (sent.get('P_AUTH_TID') ?? '').replace('INIMX_AUTH', '');
    const reply = replies[action];
    const value: Reply | undefined =
      typeof reply === 'function' ? await reply(oid) : reply;
    if (!value) throw new Error(`예상하지 않은 호출: ${action}`);
    if (value instanceof Error) throw value;
    return new Response(
      JSON.stringify({ P_AMT: sent.get('P_AMT'), P_OID: oid, ...value }),
    );
  };
  const approved = (oid: string) => ({
    P_STATUS: '00',
    P_APPL_TID: `INIMX_CARD${oid}`,
    P_APPL_DT: '20261217',
    P_APPL_TM: '102030',
    P_APPL_NO: '12345678',
    P_FN_NM: '신한카드',
    P_CARD_QUOTA: '03',
  });

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      // INICIS_* 가 있는 PC 에서 앱의 대사 크론이 실제 이니시스를 부르지 않게 한다
      .overrideProvider(InicisClient)
      .useValue(null)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    orders = app.get(OrdersService);
    service = new PaymentsService(
      prisma,
      orders,
      new InicisClient(
        {
          mid: 'M',
          hashKey: 'H',
          apiKey: 'A',
          clientIp: 'I',
          staging: true,
          canInquireByOid: true,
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
    await prisma.pickupStoreSetting.create({ data: { storeId } });
    customerId = await newMember(0);
  }, 30_000);

  beforeEach(() => {
    calls = [];
    replies = {
      payAppl: approved,
      payNetCancel: { P_STATUS: '00' },
      refund: { resultCode: '00' },
    };
    // 점포 · 품절 확인은 pickup-orders.e2e-spec.ts 가 본다
    jest.spyOn(orders, 'assertPayable').mockResolvedValue();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    const order = { bpCodeId };
    // 고객 취소가 만든 환불 · 클레임이 결제 행을 가리킨다
    await prisma.pickupRefund.deleteMany({ where: { order } });
    await prisma.pickupClaim.deleteMany({ where: { order } });
    await prisma.pickupPayment.deleteMany({ where: { order } });
    await prisma.pickupOrderEvent.deleteMany({ where: { order } });
    await prisma.pickupOrderStatusHistory.deleteMany({ where: { order } });
    await prisma.pickupOrderItem.deleteMany({ where: { order } });
    await prisma.pickupOrder.deleteMany({ where: order });
    await prisma.pickupNumberCounter.deleteMany({ where: { storeId } });
    await prisma.pickupRecentRequestNote.deleteMany({
      where: { customerId: { in: members } },
    });
  });

  afterAll(async () => {
    if (storeId) {
      await prisma.pickupStoreSetting.deleteMany({ where: { storeId } });
      await prisma.store.deleteMany({ where: { storeId } });
      await deleteBps(prisma, [bpCodeId]);
    }
    if (members.length)
      await prisma.customer.deleteMany({
        where: { customerId: { in: members } },
      });
    await app?.close();
  });

  const newOrder = async (owner = customerId, requestNote?: string) => {
    const line = {
      productId: 1,
      unitPriceAmount: 5000,
      quantity: 1,
      lineAmount: 5000,
    };
    const { pickupOrderId } = await prisma.pickupOrder.create({
      data: {
        bpCodeId,
        storeId,
        customerId: owner,
        pickupMinutes: 10,
        requestNote,
        customerName: '박민준',
        customerPhone: '01012345678',
        storeName: '픽업 1호점',
        itemsAmount: 10000,
        paymentAmount: 10000,
        taxableAmount: 9091,
        vatAmount: 909,
        consentedAt: new Date(),
        items: {
          create: [
            { ...line, productName: '아메리카노' },
            { ...line, productName: '라떼' },
          ],
        },
      },
    });
    return pickupOrderId;
  };
  const start = (orderId: number, method: 'CARD' | 'KAKAO_PAY' = 'CARD') =>
    service.start(customerId, orderId, method, 'https://example.test/next');
  const authOf = (oid: string, data: Record<string, string> = {}) => ({
    P_STATUS: '00',
    P_OID: oid,
    P_AMT: '10000',
    P_AUTH_TID: `INIMX_AUTH${oid}`,
    P_IDCNAME: 'stg',
    ...data,
  });
  const pay = async (orderId: number, data?: Record<string, string>) =>
    service.handleAuthResult(authOf((await start(orderId)).P_OID, data));
  const orderStatus = async (pickupOrderId: number) =>
    (await prisma.pickupOrder.findUniqueOrThrow({ where: { pickupOrderId } }))
      .status;
  const paymentsOf = (pickupOrderId: number) =>
    prisma.pickupPayment.findMany({
      where: { pickupOrderId },
      orderBy: { pickupPaymentId: 'asc' },
    });
  /** 결과를 모르는 결제의 마지막 변경을 6분 전으로 돌린다 — 대사는 5분 넘은 것만 본다. */
  const age = () =>
    prisma.pickupPayment.updateMany({
      where: {
        order: { bpCodeId },
        status: { in: ['APPROVING', 'NET_CANCELING'] },
      },
      data: { updatedAt: new Date(Date.now() - 6 * MINUTE) },
    });
  const settleLater = async () => {
    await age();
    return service.settleUnconfirmed();
  };
  const statusOfHttp = (promise: Promise<unknown>) =>
    promise.then(
      () => 200,
      (e: HttpException) => e.getStatus(),
    );

  it('승인되면 주문을 접수대기로 넘기고 영수증에 쓸 값을 남긴다', async () => {
    const orderId = await newOrder();
    const fields = await start(orderId);
    expect(fields).toMatchObject({
      P_AMT: '10000',
      P_GOODS: '아메리카노 외 1건',
      P_UNAME: '박민준',
      P_RESERVED: '{"noeasypay":"Y"}',
    });
    expect(fields.P_OID.length).toBeLessThanOrEqual(40);

    const outcome = await service.handleAuthResult(authOf(fields.P_OID));
    expect(outcome).toMatchObject({
      status: 'PAID',
      order: { orderId, pickupNumber: 900 },
    });
    expect(calls).toEqual(['payAppl']);
    const [payment] = await paymentsOf(orderId);
    expect(payment).toMatchObject({
      status: 'APPROVED',
      storeId,
      method: 'CARD',
      tid: `INIMX_CARD${fields.P_OID}`,
      approvalNumber: '12345678',
      cardName: '신한카드',
      installmentMonths: 3,
      approvedAt: new Date('2026-12-17T01:20:30.000Z'),
    });
    const order = await prisma.pickupOrder.findUniqueOrThrow({
      where: { pickupOrderId: orderId },
    });
    expect(order.status).toBe('WAITING_ACCEPTANCE');
    // 결제 시각은 이니시스 승인 시각이 아니라 인증 결과가 온 시각이다 (ORD-14)
    expect(order.paidAt).toEqual(payment.authenticatedAt);
    expect(await service.findOutcome(customerId, orderId)).toEqual(outcome);
  });

  it('간편결제를 고르면 결제창에서 간편결제를 감추지 않는다', async () => {
    const fields = await start(await newOrder(), 'KAKAO_PAY');
    expect(fields).not.toHaveProperty('P_RESERVED');
  });

  it('고객이 결제창을 닫으면 실패로 남고 같은 주문으로 다시 결제할 수 있다', async () => {
    const orderId = await newOrder();
    expect(
      await pay(orderId, {
        P_STATUS: '01',
        P_RMESG: '사용자가 결제를 취소하였습니다.',
      }),
    ).toEqual({
      status: 'FAILED',
      code: '01',
      message: '사용자가 결제를 취소하였습니다.',
    });
    expect(calls).toEqual([]);
    expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
    expect((await pay(orderId)).status).toBe('PAID');
    expect((await paymentsOf(orderId)).map((p) => p.status)).toEqual([
      'FAILED',
      'APPROVED',
    ]);
  });

  it.each([
    ['금액이 다르면', { P_AMT: '100' }, 'AMOUNT_MISMATCH'],
    ['센터 이름이 이상하면', { P_IDCNAME: 'evil/' }, 'INVALID_AUTH_RESULT'],
    ['인증 거래번호가 없으면', { P_AUTH_TID: '' }, 'INVALID_AUTH_RESULT'],
  ])('%s 승인을 요청하지 않는다', async (_, data, code) => {
    const orderId = await newOrder();
    expect(await pay(orderId, data)).toMatchObject({ status: 'FAILED', code });
    expect(calls).toEqual([]);
    expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
  });

  it('승인 직전 확인에 걸리면 그 까닭을 남기고 승인을 요청하지 않는다', async () => {
    jest
      .spyOn(orders, 'assertPayable')
      .mockRejectedValue(
        new HttpException(
          { code: 'SOLD_OUT', message: '품절된 메뉴가 있습니다.' },
          409,
        ),
      );
    expect(await pay(await newOrder())).toEqual({
      status: 'FAILED',
      code: 'SOLD_OUT',
      message: '품절된 메뉴가 있습니다.',
    });
    expect(calls).toEqual([]);
  });

  it('이니시스가 거절하면 사유를 그대로 남기고 망취소하지 않는다', async () => {
    replies.payAppl = { P_STATUS: '8037', P_RMESG: '한도초과' };
    const orderId = await newOrder();
    expect(await pay(orderId)).toEqual({
      status: 'FAILED',
      code: '8037',
      message: '한도초과',
    });
    expect(calls).toEqual(['payAppl']);
    expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
  });

  it('승인 응답을 못 받으면 바로 망취소한다', async () => {
    replies.payAppl = new Error('timeout');
    const orderId = await newOrder();
    expect(await pay(orderId)).toMatchObject({
      status: 'FAILED',
      message: '결제를 처리하지 못해 결제를 취소했습니다.',
    });
    expect(calls).toEqual(['payAppl', 'payNetCancel']);
    expect((await paymentsOf(orderId))[0].status).toBe('NET_CANCELED');
    expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
  });

  it('승인을 기다리는 사이 주문이 버려졌으면 망취소한다', async () => {
    const orderId = await newOrder();
    replies.payAppl = async (oid) => {
      await orders.abandon(customerId, orderId);
      return approved(oid);
    };
    expect((await pay(orderId)).status).toBe('FAILED');
    expect(calls).toEqual(['payAppl', 'payNetCancel']);
    expect(await orderStatus(orderId)).toBe('PAYMENT_FAILED');
  });

  it('커밋된 뒤 응답만 잃었으면 망취소하지 않는다', async () => {
    const orderId = await newOrder();
    const { P_OID } = await start(orderId);
    const run = prisma.$transaction.bind(prisma) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    jest
      .spyOn(prisma, '$transaction')
      .mockImplementationOnce(run) // 승인 요청 선점
      .mockImplementationOnce(async (...args: unknown[]) => {
        await run(...args);
        throw new Error('연결 끊김');
      });
    expect((await service.handleAuthResult(authOf(P_OID))).status).toBe('PAID');
    expect(calls).toEqual(['payAppl']);
  });

  it('커밋이 늦게 끝나도 되돌리지 않는다', async () => {
    const orderId = await newOrder();
    const { P_OID } = await start(orderId);
    const run = prisma.$transaction.bind(prisma) as (
      work: (tx: unknown) => Promise<unknown>,
    ) => Promise<unknown>;
    let committed: Promise<unknown> | undefined;
    jest
      .spyOn(prisma, '$transaction')
      .mockImplementationOnce(run) // 승인 요청 선점
      .mockImplementationOnce(
        async (work: (tx: unknown) => Promise<unknown>) => {
          // 변경은 했지만 아직 커밋하지 않은 때에 연결이 끊긴다
          await new Promise<void>((changed) => {
            committed = run(async (tx) => {
              const result = await work(tx);
              changed();
              await new Promise((r) => setTimeout(r, 300));
              return result;
            });
          });
          throw new Error('연결 끊김');
        },
      );
    expect((await service.handleAuthResult(authOf(P_OID))).status).toBe('PAID');
    await committed;
    expect(calls).toEqual(['payAppl']);
  });

  it('다른 결제에 쓴 인증 거래번호로는 아무것도 요청하지 않는다', async () => {
    const paid = await newOrder();
    const { P_OID } = await start(paid);
    await service.handleAuthResult(authOf(P_OID));
    calls = [];
    const another = await newOrder();
    expect(
      await pay(another, { P_AUTH_TID: `INIMX_AUTH${P_OID}` }),
    ).toMatchObject({ status: 'FAILED', code: 'INVALID_AUTH_RESULT' });
    expect(calls).toEqual([]);
    expect((await paymentsOf(paid))[0].status).toBe('APPROVED');
  });

  it('결제된 주문은 나중에 연 결제창을 닫아도 결제 완료로 보인다', async () => {
    const orderId = await newOrder();
    const [first, second] = [await start(orderId), await start(orderId)];
    await service.handleAuthResult(authOf(first.P_OID));
    expect((await service.findOutcome(customerId, orderId)).status).toBe(
      'PAID',
    );
    await service.handleAuthResult(authOf(second.P_OID, { P_STATUS: '01' }));
    expect((await service.findOutcome(customerId, orderId)).status).toBe(
      'PAID',
    );
  });

  describe('승인을 기다리는 동안 대사가 돌 때', () => {
    const inquired = (status: string) => ({
      resultCode: '00',
      status,
      tid: 'INIMX_FOUND',
      price: '10000',
    });

    it('결제창에 오래 머문 결제도 승인 중이면 건드리지 않는다', async () => {
      const orderId = await newOrder();
      const { P_OID } = await start(orderId);
      await prisma.pickupPayment.updateMany({
        where: { pgOrderId: P_OID },
        data: { updatedAt: new Date(Date.now() - 20 * MINUTE) },
      });
      replies.payAppl = async (oid) => {
        expect(await service.settleUnconfirmed()).toBe(0);
        return approved(oid);
      };
      expect((await service.handleAuthResult(authOf(P_OID))).status).toBe(
        'PAID',
      );
      expect(calls).toEqual(['payAppl']);
    });

    // 승인 응답이 5분 넘게 걸리는 일은 시간 제한 때문에 없지만, 생겨도 돈이 남거나 사라지면 안 된다
    it('대사가 먼저 실패로 닫았으면 늦게 온 승인을 망취소한다', async () => {
      const orderId = await newOrder();
      replies.extra = { ...inquired('9'), tid: null };
      replies.payAppl = async (oid) => {
        await settleLater();
        return approved(oid);
      };
      expect((await pay(orderId)).status).toBe('FAILED');
      expect(calls).toEqual(['payAppl', 'extra', 'payNetCancel']);
      expect((await paymentsOf(orderId))[0].status).toBe('NET_CANCELED');
      expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
    });

    it('대사가 먼저 승인으로 남겼으면 그 결과를 준다', async () => {
      const orderId = await newOrder();
      replies.payAppl = async (oid) => {
        replies.extra = { ...inquired('0'), tid: `INIMX_CARD${oid}` };
        await settleLater();
        return approved(oid);
      };
      expect((await pay(orderId)).status).toBe('PAID');
      expect(calls).toEqual(['payAppl', 'extra']);
      expect((await paymentsOf(orderId))[0].status).toBe('APPROVED');
    });

    it('대사가 조회하는 사이 망취소가 시작됐으면 승인으로 남기지 않는다', async () => {
      const orderId = await newOrder();
      let finish!: () => void;
      const asked = new Promise<void>((r) => (finish = r));
      let canceling!: () => void;
      const canceled = new Promise<void>((r) => (canceling = r));
      let settling: Promise<number> | undefined;
      replies.payAppl = async () => {
        settling = settleLater();
        await asked;
        return new Error('timeout');
      };
      // 이니시스는 대사에게 「승인」이라고 답했지만, 그 답이 오기 전에 망취소가 나갔다
      replies.extra = async () => {
        finish();
        await canceled;
        return inquired('0');
      };
      replies.payNetCancel = async () => {
        canceling();
        await settling;
        return { P_STATUS: '00' };
      };
      expect((await pay(orderId)).status).toBe('FAILED');
      expect(calls).toEqual(['payAppl', 'extra', 'payNetCancel']);
      expect((await paymentsOf(orderId))[0].status).toBe('NET_CANCELED');
      expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
    });

    it('대사가 조회하는 사이 승인으로 저장됐으면 환불하지 않는다', async () => {
      const orderId = await newOrder();
      const { P_OID } = await start(orderId);
      let finish!: () => void;
      const asked = new Promise<void>((r) => (finish = r));
      let settling: Promise<number> | undefined;
      replies.payAppl = async (oid) => {
        settling = settleLater();
        await asked;
        return approved(oid);
      };
      let saved!: () => void;
      const done = new Promise<void>((r) => (saved = r));
      replies.extra = async () => {
        finish();
        await done;
        return { ...inquired('0'), tid: `INIMX_CARD${P_OID}` };
      };
      const outcome = await service.handleAuthResult(authOf(P_OID));
      saved();
      await settling;
      expect(outcome.status).toBe('PAID');
      expect(calls).toEqual(['payAppl', 'extra']);
      expect((await paymentsOf(orderId))[0].status).toBe('APPROVED');
    });
  });

  it('같은 인증 결과가 동시에 여러 번 와도 한 번만 승인한다', async () => {
    const orderId = await newOrder();
    const { P_OID } = await start(orderId);
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () => service.handleAuthResult(authOf(P_OID))),
    );
    expect(calls).toEqual(['payAppl']);
    expect(outcomes.map((o) => o.status)).toContain('PAID');
    expect(outcomes.map((o) => o.status)).not.toContain('FAILED');
    expect((await service.handleAuthResult(authOf(P_OID))).status).toBe('PAID');
  });

  it('결제창 두 개를 함께 마쳐도 하나만 승인을 요청한다', async () => {
    const orderId = await newOrder();
    const windows = [await start(orderId), await start(orderId)];
    const outcomes = await Promise.all(
      windows.map(({ P_OID }) => service.handleAuthResult(authOf(P_OID))),
    );
    expect(outcomes.map((o) => o.status).sort()).toEqual(['FAILED', 'PAID']);
    expect(calls).toEqual(['payAppl']);
    expect((await paymentsOf(orderId)).map((p) => p.status).sort()).toEqual([
      'APPROVED',
      'FAILED',
    ]);
  });

  it('승인 직후 DB 가 잠깐 끊겨도 망취소를 보낸다', async () => {
    const orderId = await newOrder();
    jest
      .spyOn(orders, 'completePayment')
      .mockRejectedValueOnce(new Error('DB 끊김'));
    jest
      .spyOn(
        service as unknown as { beginCancel: () => Promise<boolean> },
        'beginCancel',
      )
      .mockRejectedValueOnce(new Error('DB 끊김'));
    expect((await pay(orderId)).status).toBe('FAILED');
    expect(calls).toEqual(['payAppl', 'payNetCancel']);
    expect((await paymentsOf(orderId))[0]).toMatchObject({
      status: 'NET_CANCELED',
      tid: expect.stringContaining('INIMX_CARD') as string,
    });
  });

  describe('결과를 모르는 결제의 대사 (S-OCRECN)', () => {
    let orderId: number;
    const inquiry = (status: string) => ({
      resultCode: '00',
      status,
      tid: status === '9' ? null : 'INIMX_FOUND',
      price: '10000',
    });
    beforeEach(async () => {
      replies.payAppl = new Error('timeout');
      replies.payNetCancel = new Error('timeout');
      orderId = await newOrder();
      expect((await pay(orderId)).status).toBe('CONFIRMING');
      calls = [];
    });

    /** 승인을 요청한 뒤 서버가 꺼진 상태 — 취소는 보내지 않았다. */
    const crashed = () =>
      prisma.pickupPayment.updateMany({
        where: { pickupOrderId: orderId },
        data: { status: 'APPROVING' },
      });

    it('취소를 보낸 결제는 승인돼 있어도 주문으로 되살리지 않고 다시 취소한다', async () => {
      replies.extra = inquiry('0');
      expect(await settleLater()).toBe(1);
      expect(calls).toEqual(['extra', 'refund']);
      expect((await paymentsOf(orderId))[0].status).toBe('NET_CANCELED');
      expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
    });

    it('취소 응답을 놓쳐도 다음 대사가 취소로 끝낸다', async () => {
      await crashed();
      jest
        .spyOn(orders, 'assertPayable')
        .mockRejectedValueOnce(
          new HttpException({ code: 'STORE_NOT_ACCEPTING' }, 409),
        );
      replies.extra = inquiry('0');
      replies.refund = new Error('timeout');
      expect(await settleLater()).toBe(0);
      expect((await paymentsOf(orderId))[0].status).toBe('NET_CANCELING');
      // 점포가 다시 주문을 받아도 취소는 취소다
      replies.refund = { resultCode: '00' };
      expect(await settleLater()).toBe(1);
      expect((await paymentsOf(orderId))[0].status).toBe('NET_CANCELED');
      expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
    });

    it('결과를 모르는 동안에는 다시 결제하지 못한다', async () => {
      expect(await statusOfHttp(start(orderId))).toBe(409);
    });

    it('방금 승인을 요청한 결제는 건드리지 않는다', async () => {
      expect(await service.settleUnconfirmed()).toBe(0);
      expect(calls).toEqual([]);
    });

    it('승인돼 있고 주문이 결제 대기면 마저 처리한다', async () => {
      await crashed();
      replies.extra = inquiry('0');
      expect(await settleLater()).toBe(1);
      expect(await orderStatus(orderId)).toBe('WAITING_ACCEPTANCE');
      expect((await paymentsOf(orderId))[0]).toMatchObject({
        status: 'APPROVED',
        tid: 'INIMX_FOUND',
      });
    });

    it('승인돼 있는데 주문이 버려졌으면 돌려준다', async () => {
      await crashed();
      replies.extra = inquiry('0');
      await orders.abandon(customerId, orderId);
      expect(await settleLater()).toBe(1);
      expect(calls).toEqual(['extra', 'refund']);
      expect((await paymentsOf(orderId))[0].status).toBe('NET_CANCELED');
    });

    it('승인된 금액이 주문과 다르면 결제로 치지 않고 돌려준다', async () => {
      await crashed();
      replies.extra = { ...inquiry('0'), price: '100' };
      expect(await settleLater()).toBe(1);
      expect(calls).toEqual(['extra', 'refund']);
      expect((await paymentsOf(orderId))[0].status).toBe('NET_CANCELED');
      expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
    });

    it('조회 응답에 금액이 없으면 정하지 않고 다음으로 넘긴다', async () => {
      await crashed();
      replies.extra = { ...inquiry('0'), price: null };
      expect(await settleLater()).toBe(0);
      expect(calls).toEqual(['extra']);
      expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
    });

    it('나중에 연 결제창을 닫아도 실패가 아니라 확인 중으로 보인다', async () => {
      await prisma.pickupPayment.create({
        data: {
          pickupOrderId: orderId,
          storeId,
          method: 'CARD',
          status: 'FAILED',
          failureCode: '01',
          failureMessage: '사용자가 결제를 취소하였습니다.',
          pgOrderId: `PK${randomInt(1_000_000)}`,
          amount: 10000,
        },
      });
      expect(await service.findOutcome(customerId, orderId)).toEqual({
        status: 'CONFIRMING',
      });
    });

    it('다른 결제로 주문이 끝났으면 이 결제는 돌려준다', async () => {
      // 다른 결제가 있으면 승인을 요청하지 않으므로, 실패로 닫힌 결제가 늦게 되살아난 경우를 직접 만든다
      const [{ pickupPaymentId }] = await paymentsOf(orderId);
      const where = { pickupPaymentId };
      await prisma.pickupPayment.update({
        where,
        data: { status: 'FAILED', failureCode: '9', failureMessage: '-' },
      });
      replies.payAppl = approved;
      expect((await pay(orderId)).status).toBe('PAID');
      await prisma.pickupPayment.update({
        where,
        data: {
          status: 'APPROVING',
          failureCode: null,
          failureMessage: null,
        },
      });
      calls = [];
      replies.extra = inquiry('0');
      expect(await settleLater()).toBe(1);
      expect(calls).toEqual(['extra', 'refund']);
      expect((await paymentsOf(orderId)).map((p) => p.status)).toEqual([
        'NET_CANCELED',
        'APPROVED',
      ]);
    });

    it('먼저 열어 둔 결제창으로도 결제하지 못한다', async () => {
      const { pgOrderId } = await prisma.pickupPayment.create({
        data: {
          pickupOrderId: orderId,
          storeId,
          method: 'CARD',
          pgOrderId: `PK${randomInt(1_000_000)}`,
          amount: 10000,
        },
      });
      expect(await service.handleAuthResult(authOf(pgOrderId))).toMatchObject({
        status: 'FAILED',
        code: 'ANOTHER_PAYMENT',
      });
      expect(calls).toEqual([]);
    });

    it('도착 예정 시각이 지난 뒤 확인됐으면 매장에 보내지 않고 돌려준다', async () => {
      await crashed();
      await prisma.pickupPayment.updateMany({
        where: { pickupOrderId: orderId },
        data: { authenticatedAt: new Date(Date.now() - 10 * MINUTE) },
      });
      replies.extra = inquiry('0');
      expect(await settleLater()).toBe(1);
      expect(calls).toEqual(['extra', 'refund']);
      expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
    });

    it('그 사이 점포가 주문받기를 껐으면 돌려준다', async () => {
      await crashed();
      jest
        .spyOn(orders, 'assertPayable')
        .mockRejectedValue(
          new HttpException({ code: 'STORE_NOT_ACCEPTING' }, 409),
        );
      replies.extra = inquiry('0');
      expect(await settleLater()).toBe(1);
      expect(calls).toEqual(['extra', 'refund']);
    });

    it.each([
      ['승인 기록이 없으면 실패', '9', 'FAILED'],
      ['이미 취소돼 있으면 망취소', '1', 'NET_CANCELED'],
    ])('%s 로 남기고 다시 결제할 수 있다', async (_, status, expected) => {
      replies.extra = inquiry(status);
      expect(await settleLater()).toBe(1);
      expect((await paymentsOf(orderId))[0].status).toBe(expected);
      expect(await orderStatus(orderId)).toBe('PAYMENT_PENDING');
      expect(await statusOfHttp(start(orderId))).toBe(200);
    });

    it('조회에 실패하면 횟수를 세고 다음 대사에서 다시 본다', async () => {
      replies.extra = new Error('timeout');
      expect(await settleLater()).toBe(0);
      expect((await paymentsOf(orderId))[0]).toMatchObject({
        status: 'NET_CANCELING',
        inquiryFailureCount: 1,
      });
      replies.extra = inquiry('0');
      expect(await settleLater()).toBe(1);
    });

    it('서버 여러 대가 함께 돌아도 한 번만 처리한다', async () => {
      await crashed();
      replies.extra = inquiry('0');
      await age();
      const settled = await Promise.all(
        Array.from({ length: 4 }, () => service.settleUnconfirmed()),
      );
      expect(settled.reduce((a, b) => a + b)).toBe(1);
      expect(calls).toEqual(['extra']);
    });
  });

  it('남의 주문은 결제할 수 없고, 이니시스 설정이 없으면 503 이다', async () => {
    const orderId = await newOrder();
    const next = 'https://example.test/next';
    expect(
      await statusOfHttp(service.start(customerId + 1, orderId, 'CARD', next)),
    ).toBe(404);
    expect(
      await statusOfHttp(service.findOutcome(customerId + 1, orderId)),
    ).toBe(404);
    const unset = new PaymentsService(prisma, orders, null);
    expect(
      await statusOfHttp(unset.start(customerId, orderId, 'CARD', next)),
    ).toBe(503);
  });
  describe('승인 직전 회원 확인', () => {
    // 승인 직전 확인(assertPayable)은 beforeEach 가 mock 한다 — 그 확인을 지난 뒤 탈퇴가 커밋된 경우다. mock 이 없으면 탈퇴가
    // 버린 주문을 그 확인이 먼저 ORDER_ABANDONED 로 막는다.
    it('승인 직전 확인 뒤 탈퇴했으면 승인을 요청하지 않는다', async () => {
      const leaving = await newMember(1);
      const orderId = await newOrder(leaving);
      const { P_OID } = await service.start(
        leaving,
        orderId,
        'CARD',
        'https://example.test/next',
      );
      const { customerSessionId } = await app
        .get(CustomerSessionService, { strict: false })
        .issue(prisma, { customerId: leaving, isRemembered: false });
      await app
        .get(CustomerProfileService, { strict: false })
        .withdraw(leaving, customerSessionId, {
          reasons: ['APP_INCONVENIENT'],
        });

      expect(await service.handleAuthResult(authOf(P_OID))).toEqual({
        status: 'FAILED',
        code: 'CUSTOMER_INACTIVE',
        message: '탈퇴했거나 이용할 수 없는 회원입니다.',
      });
      expect(calls).toEqual([]);
      expect(await orderStatus(orderId)).toBe('PAYMENT_FAILED');
    });

    it('승인 요청 전에 버려진 주문이면 승인을 요청하지 않는다', async () => {
      const orderId = await newOrder();
      const { P_OID } = await start(orderId);
      // 승인 직전 확인(assertPayable)을 지난 뒤 다른 기기에서 버렸다
      jest
        .spyOn(orders, 'assertPayable')
        .mockImplementation(() => orders.abandon(customerId, orderId));
      expect(await service.handleAuthResult(authOf(P_OID))).toMatchObject({
        status: 'FAILED',
        code: 'ORDER_ABANDONED',
      });
      expect(calls).toEqual([]);
    });
  });

  describe('경로 (HTTP)', () => {
    const http = () => supertest(app.getHttpServer() as App);
    const RETURN = '/pickup/payments/inicis/return';
    let token = '';
    beforeAll(async () => {
      const { customerSessionId } = await app
        .get(CustomerSessionService, { strict: false })
        .issue(prisma, { customerId, isRemembered: false });
      token = await app.get(JwtService, { strict: false }).signAsync({
        sub: customerId,
        type: 'customer',
        typ: 'access',
        sid: customerSessionId,
      });
    });
    beforeEach(() => {
      process.env.API_PUBLIC_URL = 'https://api.example.test/';
      // 앱의 결제 서비스는 이니시스 설정이 없다 — 가짜 이니시스를 쓰는 서비스로 넘긴다
      const real = app.get(PaymentsService);
      jest
        .spyOn(real, 'start')
        .mockImplementation((...args) => service.start(...args));
      jest
        .spyOn(real, 'handleAuthResult')
        .mockImplementation((...args) => service.handleAuthResult(...args));
      jest
        .spyOn(real, 'findOutcome')
        .mockImplementation((...args) => service.findOutcome(...args));
    });
    afterAll(() => {
      delete process.env.API_PUBLIC_URL;
    });
    const open = (
      orderId: number | string,
      body: object = { method: 'CARD' },
    ) =>
      http()
        .post(`/pickup/me/orders/${orderId}/payments`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    /** 결제창을 열고 P_OID 를 준다 */
    const oidOf = async (orderId: number) =>
      ((await open(orderId).expect(201)).body as PaymentWindowDto).fields.P_OID;
    const outcome = (orderId: number) =>
      http()
        .get(`/pickup/me/orders/${orderId}/payment`)
        .set('Authorization', `Bearer ${token}`);

    it('고객 토큰이 없으면 결제창 · 결과는 401 이다', async () => {
      const orderId = await newOrder();
      await http()
        .post(`/pickup/me/orders/${orderId}/payments`)
        .send({ method: 'CARD' })
        .expect(401);
      await http().get(`/pickup/me/orders/${orderId}/payment`).expect(401);
    });

    it('결제창 칸을 주고, 이니시스가 돌아오면 승인해 결과로 준다', async () => {
      const orderId = await newOrder();
      const { fields } = (
        await open(orderId, { method: 'KAKAO_PAY' }).expect(201)
      ).body as PaymentWindowDto;
      expect(fields).toMatchObject({
        P_AMT: '10000',
        P_NEXT_URL: `https://api.example.test${RETURN}`,
      });
      // 카드만 고른 게 아니면 간편결제를 감추지 않는다
      expect(fields.P_RESERVED).toBeUndefined();
      expect((await outcome(orderId).expect(200)).body).toEqual({
        status: 'CONFIRMING',
      });

      // 고객 브라우저가 form 으로 보낸다 — 토큰이 없고, 모르는 칸이 와도 받는다
      const page = await http()
        .post(RETURN)
        .type('form')
        .send({ ...authOf(fields.P_OID), P_NOTI: '', P_MID: 'M' })
        .expect(200);
      expect(page.headers['content-type']).toMatch(/^text\/html/);
      expect(page.text).toContain('결제 결과를 확인했습니다');
      expect(calls).toEqual(['payAppl']);

      expect((await outcome(orderId).expect(200)).body).toMatchObject({
        status: 'PAID',
        order: { orderId, pickupNumber: 900 },
      });
      // 새로고침 · 중복 전송은 승인을 다시 요청하지 않는다
      await http()
        .post(RETURN)
        .type('form')
        .send(authOf(fields.P_OID))
        .expect(200);
      expect(calls).toEqual(['payAppl']);
    });

    it('결제창에서 실패하거나 닫았으면 그 결과를 실패로 준다', async () => {
      const orderId = await newOrder();
      const oid = await oidOf(orderId);
      await http()
        .post(RETURN)
        .type('form')
        .send({
          P_STATUS: '01',
          P_RMESG: '고객이 결제를 취소했습니다',
          P_OID: oid,
        })
        .expect(200);
      expect(calls).toEqual([]);
      expect((await outcome(orderId).expect(200)).body).toEqual({
        status: 'FAILED',
        code: '01',
        message: '고객이 결제를 취소했습니다',
      });
    });

    it('같은 칸을 두 번 보내 값이 배열이면 없는 값으로 본다', async () => {
      const orderId = await newOrder();
      const oid = await oidOf(orderId);
      await http()
        .post(RETURN)
        .type('form')
        .send(
          `P_STATUS=00&P_OID=${oid}&P_AMT=10000&P_AMT=1&P_AUTH_TID=INIMX_AUTH${oid}&P_IDCNAME=stg`,
        )
        .expect(200);
      expect(calls).toEqual([]);
      expect((await outcome(orderId).expect(200)).body).toMatchObject({
        status: 'FAILED',
        code: 'AMOUNT_MISMATCH',
      });
    });

    describe('최근 요청사항', () => {
      const list = async () =>
        (
          (
            await http()
              .get('/pickup/me/request-notes')
              .set('Authorization', `Bearer ${token}`)
              .expect(200)
          ).body as RecentRequestNoteListDto
        ).items.map(({ note }) => note);
      const payWith = async (note: string) =>
        pay(await newOrder(customerId, note));
      /** 다른 회원의 주문을 결제한다 */
      const payAs = async (owner: number, note: string) => {
        const orderId = await newOrder(owner, note);
        const { P_OID } = await service.start(
          owner,
          orderId,
          'CARD',
          'https://example.test/next',
        );
        return service.handleAuthResult(authOf(P_OID));
      };

      it('결제가 승인된 주문의 요청사항을 최근 것이 위로 5개까지 준다', async () => {
        expect(await list()).toEqual([]);
        for (const note of ['얼음 적게', '덜 달게', '샷 연하게'])
          await payWith(note);
        expect(await list()).toEqual(['샷 연하게', '덜 달게', '얼음 적게']);
        // 같은 글은 한 줄이고 맨 위로 올라간다
        await payWith('얼음 적게');
        expect(await list()).toEqual(['얼음 적게', '샷 연하게', '덜 달게']);
        for (const note of ['빨대 빼고', '컵홀더', '뜨겁게'])
          await payWith(note);
        expect(await list()).toEqual([
          '뜨겁게',
          '컵홀더',
          '빨대 빼고',
          '얼음 적게',
          '샷 연하게',
        ]);
        expect(
          await prisma.pickupRecentRequestNote.count({ where: { customerId } }),
        ).toBe(5);
      });

      it('나중에 취소된 주문도 빼지 않고, 같은 주문의 승인을 다시 처리해도 한 번이다', async () => {
        const orderId = await newOrder(customerId, '얼음 적게');
        const { P_OID } = await start(orderId);
        await service.handleAuthResult(authOf(P_OID));
        const before = await prisma.pickupRecentRequestNote.findMany({
          where: { customerId },
        });
        // 새로고침 · 중복 전송은 처음 결과를 준다 — 시각도 바뀌지 않는다
        await service.handleAuthResult(authOf(P_OID));
        await prisma.$transaction((tx) =>
          orders.completePayment(tx, customerId, orderId, new Date()),
        );
        expect(
          await prisma.pickupRecentRequestNote.findMany({
            where: { customerId },
          }),
        ).toEqual(before);
        await orders.cancel(customerId, orderId);
        expect(await list()).toEqual(['얼음 적게']);
      });

      it('승인되지 않은 결제 · 요청사항 없는 주문은 넣지 않는다', async () => {
        const failed = await newOrder(customerId, '실패한 주문');
        await pay(failed, { P_STATUS: '01' });
        // 회원마다 결제 대기는 하나다
        await orders.abandon(customerId, failed);
        await pay(await newOrder());
        expect(await list()).toEqual([]);
      });

      it('[삭제]는 내 것만 지우고, 이미 지웠어도 204 다', async () => {
        await payWith('얼음 적게');
        const other = await newMember(9);
        await payAs(other, '남의 요청');
        const [mine] = await prisma.pickupRecentRequestNote.findMany({
          where: { customerId },
        });
        const [theirs] = await prisma.pickupRecentRequestNote.findMany({
          where: { customerId: other },
        });
        const remove = (id: number | string) =>
          http()
            .delete(`/pickup/me/request-notes/${id}`)
            .set('Authorization', `Bearer ${token}`);
        await remove(theirs.pickupRecentRequestNoteId).expect(204);
        await remove(mine.pickupRecentRequestNoteId).expect(204);
        await remove(mine.pickupRecentRequestNoteId).expect(204);
        await remove('abc').expect(404);
        expect(await list()).toEqual([]);
        expect(
          await prisma.pickupRecentRequestNote.count({
            where: { customerId: other },
          }),
        ).toBe(1);
        await http().get('/pickup/me/request-notes').expect(401);
      });

      it('탈퇴하면 지운다', async () => {
        const leaving = await newMember(8);
        expect((await payAs(leaving, '얼음 적게')).status).toBe('PAID');
        // 접수대기 주문이 있으면 탈퇴할 수 없다 — 픽업완료로 둔다
        await prisma.pickupOrder.updateMany({
          where: { customerId: leaving },
          data: { status: 'PICKED_UP', pickedUpAt: new Date() },
        });
        const { customerSessionId } = await app
          .get(CustomerSessionService, { strict: false })
          .issue(prisma, { customerId: leaving, isRemembered: false });
        await app
          .get(CustomerProfileService, { strict: false })
          .withdraw(leaving, customerSessionId, {
            reasons: ['APP_INCONVENIENT'],
          });
        expect(
          await prisma.pickupRecentRequestNote.count({
            where: { customerId: leaving },
          }),
        ).toBe(0);
      });
    });

    it('모르는 주문번호여도 같은 화면을 준다', async () => {
      const page = await http()
        .post(RETURN)
        .type('form')
        .send(authOf('PKunknown'))
        .expect(200);
      expect(page.text).toContain('결제 결과를 확인했습니다');
      expect(calls).toEqual([]);
    });

    it('모르는 결제수단 · 칸은 400, 주문 번호가 아니면 404, 공개 주소가 없으면 503 이다', async () => {
      const orderId = await newOrder();
      await open(orderId, { method: 'BANK' }).expect(400);
      await open(orderId, { method: 'CARD', cardCode: '11' }).expect(400);
      await open('abc').expect(404);
      await outcome(orderId).expect(404);
      for (const base of [
        ' ',
        'http://api.example.test',
        'https://api.example.test/?a=1',
        'api.example.test',
      ]) {
        process.env.API_PUBLIC_URL = base;
        await open(orderId).expect(503);
      }
      expect(await paymentsOf(orderId)).toEqual([]);
    });
  });
});
