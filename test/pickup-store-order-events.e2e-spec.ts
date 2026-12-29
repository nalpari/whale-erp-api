import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { STORE_ORDER_STREAM_TIMING } from '../src/pickup/store-orders/store-order-events.controller';
import {
  STORE_ORDER_EVENT_TIMING,
  StoreOrderEventsService,
} from '../src/pickup/store-orders/store-order-events.service';
import { purgeOldStoreOrderRecords } from '../src/pickup/store-orders/store-order-purge';
import { PosJwtService } from '../src/pos/session/pos-jwt.service';
import { PosSessionService } from '../src/pos/session/pos-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps, freeStoreCode } from './hq-bp';

// SSE 는 실제 포트로 띄워 스트림을 읽어야 증명된다 — 이벤트 전달 · ping · 접속 종료 · 토큰 만료 (S-SYEVNT).
describe('매장 주문 이벤트 SSE (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let baseUrl: string;
  let bpCodeId: number;
  let storeId: number;
  let otherStoreId: number;
  let seq = 0;
  const n = randomInt(100_000, 999_999);
  const KST = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+09:00$/;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const timing = { ...STORE_ORDER_EVENT_TIMING };
  const pingMs = STORE_ORDER_STREAM_TIMING.pingMs;

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    // 기다리는 시간을 줄인다 — 첫 연결 때 타이머가 이 값을 읽는다
    STORE_ORDER_EVENT_TIMING.pollMs = 100;
    STORE_ORDER_STREAM_TIMING.pingMs = 300;
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const { port } = (
      app.getHttpServer() as unknown as import('node:http').Server
    ).address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    prisma = app.get(PrismaService);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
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

  afterEach(async () => {
    const order = { bpCodeId };
    await prisma.pickupOrderEvent.deleteMany({ where: { order } });
    await prisma.pickupPayment.deleteMany({ where: { order } });
    await prisma.pickupOrder.deleteMany({ where: order });
  });

  afterAll(async () => {
    Object.assign(STORE_ORDER_EVENT_TIMING, timing);
    STORE_ORDER_STREAM_TIMING.pingMs = pingMs;
    if (bpCodeId) {
      const stores = { storeId: { in: [storeId, otherStoreId] } };
      await prisma.pickupStoreRequest.deleteMany({ where: stores });
      await prisma.posSession.deleteMany({ where: stores });
      await prisma.store.deleteMany({ where: stores });
      await deleteBps(prisma, [bpCodeId]);
    }
    await app?.close();
  });

  /** 점포번호 로그인 접속을 만들고 접근 토큰을 준다. expiresIn 을 주면 그만큼 뒤에 끝나는 토큰이다. */
  const login = async (store = storeId, expiresIn?: number) => {
    const { sessionId } = await app
      .get(PosSessionService, { strict: false })
      .issue(prisma, {
        storeId: store,
        deviceUid: randomUUID(),
        accountKind: 'STORE',
        adminAccountId: null,
      });
    const token = await app
      .get(PosJwtService, { strict: false })
      .signAsync(
        { sub: store, type: 'store', sid: sessionId, typ: 'access' },
        expiresIn ? { expiresIn } : {},
      );
    return { token, sessionId };
  };

  /** 스트림을 열고 받은 글을 모은다. */
  const open = async (token: string) => {
    const abort = new AbortController();
    const res = await fetch(`${baseUrl}/pickup/pos/order-events/stream`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: abort.signal,
    });
    const state = { status: res.status, text: '', ended: false };
    const decoder = new TextDecoder();
    void (async () => {
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>)
          state.text += decoder.decode(chunk, { stream: true });
      } catch {
        // 끊었다
      }
      state.ended = true;
    })();
    return { state, close: () => abort.abort() };
  };
  const until = async (done: () => boolean, ms = 5_000) => {
    const end = Date.now() + ms;
    while (!done() && Date.now() < end) await sleep(50);
    return done();
  };

  /** 결제된 접수대기 주문과 그 새 주문 이벤트. */
  const newOrderEvent = async (store = storeId) => {
    seq += 1;
    const paidAt = new Date();
    const { pickupOrderId } = await prisma.pickupOrder.create({
      data: {
        bpCodeId,
        storeId: store,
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
        autoCancelAt: new Date(paidAt.getTime() + 15 * 60_000),
        payments: {
          create: {
            storeId: store,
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
    const event = await prisma.pickupOrderEvent.create({
      data: {
        pickupOrderId,
        storeId: store,
        kind: 'ORDER_CREATED',
        status: 'WAITING_ACCEPTANCE',
      },
    });
    return { pickupOrderId, eventUid: event.eventUid };
  };

  it('토큰이 없으면 401 이고 스트림을 열지 않는다', async () => {
    await request(app.getHttpServer())
      .get('/pickup/pos/order-events/stream')
      .expect(401);
  });

  it('연결한 뒤 생긴 그 점포의 이벤트만 SSE 로 받고, ping 을 받는다', async () => {
    const { token } = await login();
    const stream = await open(token);
    try {
      expect(stream.state.status).toBe(200);
      const mine = await newOrderEvent();
      const others = await newOrderEvent(otherStoreId);
      expect(await until(() => stream.state.text.includes(mine.eventUid))).toBe(
        true,
      );
      expect(await until(() => stream.state.text.includes(': ping'))).toBe(
        true,
      );
      expect(stream.state.text).not.toContain(others.eventUid);

      const block = stream.state.text
        .split('\n\n')
        .find((b) => b.includes(`id: ${mine.eventUid}`))!;
      expect(block).toContain('event: order');
      const data = JSON.parse(
        block
          .split('\n')
          .find((l) => l.startsWith('data: '))!
          .slice(6),
      ) as Record<string, any>;
      expect(data).toMatchObject({
        eventId: mine.eventUid,
        kind: 'ORDER_CREATED',
        orderId: mine.pickupOrderId,
        status: 'WAITING_ACCEPTANCE',
        order: { orderId: mine.pickupOrderId, status: 'WAITING_ACCEPTANCE' },
      });
      expect(data.occurredAt).toMatch(KST);
      // 같은 이벤트는 한 번만 보낸다
      await sleep(500);
      expect(stream.state.text.split(`id: ${mine.eventUid}`)).toHaveLength(2);
    } finally {
      stream.close();
    }
  });

  it('같은 점포 PC 는 모두 받고, 다른 점포 연결은 자기 점포 것만 받는다', async () => {
    const pcs = await Promise.all([
      open((await login()).token),
      open((await login()).token),
    ]);
    const other = await open((await login(otherStoreId)).token);
    try {
      const mine = await newOrderEvent();
      const others = await newOrderEvent(otherStoreId);
      for (const pc of pcs)
        expect(await until(() => pc.state.text.includes(mine.eventUid))).toBe(
          true,
        );
      expect(
        await until(() => other.state.text.includes(others.eventUid)),
      ).toBe(true);
      await sleep(300);
      for (const pc of pcs)
        expect(pc.state.text).not.toContain(others.eventUid);
      expect(other.state.text).not.toContain(mine.eventUid);
    } finally {
      for (const stream of [...pcs, other]) stream.close();
    }
  });

  it('매장이 끊으면 연결을 정리한다', async () => {
    const events = app.get(StoreOrderEventsService, { strict: false });
    expect(await until(() => events.connectionCount === 0)).toBe(true);
    const stream = await open((await login()).token);
    expect(await until(() => events.connectionCount === 1)).toBe(true);
    stream.close();
    expect(await until(() => events.connectionCount === 0)).toBe(true);
  });

  it('로그아웃(접속 종료)하면 ping 을 기다리지 않고 이벤트 조회 차례에 끊는다', async () => {
    // ping 이 오기 전에 끊기는지 본다 — 연결할 때 타이머가 이 값을 읽는다
    const shortPing = STORE_ORDER_STREAM_TIMING.pingMs;
    STORE_ORDER_STREAM_TIMING.pingMs = 60_000;
    const events = app.get(StoreOrderEventsService, { strict: false });
    let stream: Awaited<ReturnType<typeof open>> | undefined;
    let kept: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const { token, sessionId } = await login();
      const other = await login();
      stream = await open(token);
      kept = await open(other.token);
      const opened = stream;
      expect(await until(() => opened.state.text.includes(': connected'))).toBe(
        true,
      );
      await app
        .get(PosSessionService, { strict: false })
        .revoke(sessionId, 'LOGOUT');
      expect(await until(() => opened.state.ended, 2_000)).toBe(true);
      // 같은 점포의 다른 접속은 그대로다 — 조회 몇 차례를 더 기다려 본다
      await sleep(300);
      expect(kept.state.ended).toBe(false);
      expect(events.connectionCount).toBe(1);
    } finally {
      STORE_ORDER_STREAM_TIMING.pingMs = shortPing;
      stream?.close();
      kept?.close();
    }
  });

  it('접속 확인이 실패해도 그 차례의 이벤트는 보낸다', async () => {
    const { token } = await login();
    const stream = await open(token);
    const findMany = jest
      .spyOn(prisma.posSession, 'findMany')
      .mockRejectedValue(new Error('접속 확인 실패'));
    try {
      const { eventUid } = await newOrderEvent();
      expect(await until(() => stream.state.text.includes(eventUid))).toBe(
        true,
      );
      expect(findMany).toHaveBeenCalled();
      expect(stream.state.ended).toBe(false);
    } finally {
      findMany.mockRestore();
      stream.close();
    }
  });

  it('로그아웃(접속 종료)하면 ping 때도 끊는다', async () => {
    const events = app.get(StoreOrderEventsService, { strict: false });
    // 연결하기 전에 이벤트 조회 차례를 막아 ping 확인만 남긴다 — 이 연결을 확인하는 조회 차례가 없다
    const poll = jest.spyOn(events, 'poll').mockResolvedValue();
    let stream: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const { token, sessionId } = await login();
      stream = await open(token);
      const opened = stream;
      await app
        .get(PosSessionService, { strict: false })
        .revoke(sessionId, 'LOGOUT');
      expect(await until(() => opened.state.ended)).toBe(true);
    } finally {
      poll.mockRestore();
      stream?.close();
    }
  });

  it('접속 토큰이 만료되는 시각에 끊는다', async () => {
    const { token } = await login(storeId, 2);
    const stream = await open(token);
    try {
      expect(stream.state.status).toBe(200);
      await sleep(500);
      expect(stream.state.ended).toBe(false);
      expect(await until(() => stream.state.ended, 4_000)).toBe(true);
    } finally {
      stream.close();
    }
  });

  it('수신 확인은 처음 시각만 남기고, 남의 점포 · 없는 이벤트는 404 다', async () => {
    const { eventUid } = await newOrderEvent();
    const ack = async (id: string, token: string, status: number) =>
      request(app.getHttpServer())
        .post(`/pickup/pos/order-events/${id}/acknowledgements`)
        .set('Authorization', `Bearer ${token}`)
        .expect(status);
    const { token } = await login();
    await ack(eventUid.toUpperCase(), token, 204);
    const first = await prisma.pickupOrderEvent.findUniqueOrThrow({
      where: { eventUid },
    });
    expect(first.acknowledgedAt).not.toBeNull();
    await sleep(20);
    await ack(eventUid, token, 204);
    expect(
      (await prisma.pickupOrderEvent.findUniqueOrThrow({ where: { eventUid } }))
        .acknowledgedAt,
    ).toEqual(first.acknowledgedAt);

    const other = await login(otherStoreId);
    expect((await ack(eventUid, other.token, 404)).body).toMatchObject({
      code: 'EVENT_NOT_FOUND',
    });
    await ack(randomUUID(), token, 404);
    await ack('not-a-uuid', token, 404);
  });

  it('30일이 지난 이벤트와 매장 요청 결과만 지운다', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 30 * 24 * 60 * 60_000 - 1_000);
    const { eventUid: oldEvent } = await newOrderEvent();
    const { eventUid: newEvent } = await newOrderEvent();
    await prisma.pickupOrderEvent.update({
      where: { eventUid: oldEvent },
      data: { createdAt: old },
    });
    const request_ = (createdAt: Date) =>
      prisma.pickupStoreRequest.create({
        data: {
          storeId,
          idempotencyKey: randomUUID(),
          requestHash: 'x',
          responseStatus: 200,
          responseBody: {},
          createdAt,
        },
      });
    const oldRequest = await request_(old);
    const newRequest = await request_(now);

    const purged = await purgeOldStoreOrderRecords(prisma, now);
    expect(purged.events).toBeGreaterThanOrEqual(1);
    expect(purged.requests).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.pickupOrderEvent.findMany({
        where: { eventUid: { in: [oldEvent, newEvent] } },
        select: { eventUid: true },
      }),
    ).toEqual([{ eventUid: newEvent }]);
    expect(
      await prisma.pickupStoreRequest.findMany({
        where: {
          pickupStoreRequestId: {
            in: [
              oldRequest.pickupStoreRequestId,
              newRequest.pickupStoreRequestId,
            ],
          },
        },
        select: { pickupStoreRequestId: true },
      }),
    ).toEqual([{ pickupStoreRequestId: newRequest.pickupStoreRequestId }]);
  });

  it('서버를 끌 때 열린 연결을 닫는다', async () => {
    const events = app.get(StoreOrderEventsService, { strict: false });
    const stream = await open((await login()).token);
    try {
      expect(await until(() => events.connectionCount === 1)).toBe(true);
      events.onModuleDestroy();
      expect(await until(() => stream.state.ended, 2_000)).toBe(true);
      expect(events.connectionCount).toBe(0);
      // 끄는 중에 다시 붙으면 503 — 그 연결이 종료를 또 붙잡지 않게
      const again = await fetch(`${baseUrl}/pickup/pos/order-events/stream`, {
        headers: { Authorization: `Bearer ${(await login()).token}` },
      });
      expect(again.status).toBe(503);
      expect(events.connectionCount).toBe(0);
    } finally {
      stream.close();
    }
  });
});
