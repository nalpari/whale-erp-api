import { randomUUID } from 'node:crypto';
import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { AuthSessionService } from '../src/auth-session/auth-session.service';
import {
  FcmClient,
  type PushMessage,
  type PushResult,
} from '../src/notifications/push/fcm.client';
import { PushSendService } from '../src/notifications/push/push-send.service';
import { PrismaService } from '../src/prisma/prisma.service';

const MINUTE = 60_000;
const RETRY: PushResult = { type: 'RETRY', code: 'UNAVAILABLE', waitMs: 0 };

// Firebase 는 가짜 응답으로 바꾸고, 발송 대기 줄 · 접속 · 결과는 진짜 DB 에 쓴다. 실제 기기 수신은 여기서 증명되지 않는다.
describe('직원 앱 푸시 발송 (e2e, DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let scoped: PrismaService;
  let sessions: AuthSessionService;
  let push: PushSendService;
  let accountIds: number[];
  let sent: PushMessage[];
  let reply: (message: PushMessage) => PushResult | Promise<PushResult>;
  const newService = () =>
    new PushSendService(scoped, sessions, {
      send: async (message: PushMessage) => {
        sent.push(message);
        return reply(message);
      },
    } as unknown as FcmClient);

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const fixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = fixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    sessions = app.get(AuthSessionService);
    // 함께 도는 다른 스위트가 만든 발송 대기 줄을 건드리지 않게 이 스위트의 계정만 보게 한다
    const mine = <A extends { where?: object }>(args: A) => ({
      ...args,
      where: {
        AND: [
          args.where ?? {},
          { notificationRecipient: { accountId: { in: accountIds } } },
        ],
      },
    });
    scoped = prisma.$extends({
      query: {
        notificationDelivery: {
          findMany: ({ args, query }) => query(mine(args)),
          updateMany: ({ args, query }) => query(mine(args)),
          deleteMany: ({ args, query }) => query(mine(args)),
        },
      },
    }) as unknown as PrismaService;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  }, 30_000);

  beforeEach(() => {
    accountIds = [];
    sent = [];
    reply = () => ({ type: 'SENT' });
    push = newService();
  });

  afterEach(async () => {
    const where = { accountId: { in: accountIds } };
    const recipients = await prisma.notificationRecipient.findMany({ where });
    await prisma.notificationDelivery.deleteMany({
      where: { notificationRecipient: where },
    });
    await prisma.notificationRecipient.deleteMany({ where });
    await prisma.notification.deleteMany({
      where: {
        notificationId: { in: recipients.map((r) => r.notificationId) },
      },
    });
    await prisma.authSession.deleteMany({ where });
    await prisma.account.deleteMany({ where });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  const createAccount = async () => {
    const { accountId } = await prisma.account.create({
      data: {
        email: `${randomUUID()}@test.invalid`,
        passwordHash: '!',
        realName: '테스트',
        birthDate: new Date('1990-01-01'),
        phone: '01012345678',
        status: 'JOINED',
      },
    });
    accountIds.push(accountId);
    return accountId;
  };
  const addDevice = async (accountId: number) => {
    const { authSessionId } = await sessions.issue({
      accountId,
      deviceIdentifier: randomUUID(),
    });
    const token = randomUUID();
    await sessions.setPushToken(authSessionId, accountId, token, 'IOS');
    return { authSessionId, token };
  };
  /** 업무 저장이 만드는 것과 같은 발송 대기 줄 */
  const queue = async (
    accountId: number,
    ageMs = 0,
    sentAt?: Date,
    relatedType = 'WORK_SCHEDULE',
  ) => {
    const { notificationRecipients } = await prisma.notification.create({
      data: {
        notificationTarget: 'STAFF',
        templateCode: 'PUSH_SCHEDULE_CHANGED',
        relatedType,
        title: '근무스케줄 변경',
        body: '10월 21일(수)',
        notificationRecipients: {
          create: {
            accountId,
            createdAt: new Date(Date.now() - ageMs),
            notificationDeliveries: { create: { channel: 'PUSH', sentAt } },
          },
        },
      },
      include: {
        notificationRecipients: { include: { notificationDeliveries: true } },
      },
    });
    const [recipient] = notificationRecipients;
    return {
      recipientId: recipient.notificationRecipientId,
      deliveryId: recipient.notificationDeliveries[0].notificationDeliveryId,
    };
  };
  const stateOf = async (notificationDeliveryId: number) => {
    const row = await prisma.notificationDelivery.findUnique({
      where: { notificationDeliveryId },
    });
    return row && [row.result, row.sentAt !== null];
  };
  const PENDING = [null, false];
  const SUCCEEDED = ['SUCCEEDED', true];
  const FAILED = ['FAILED', false];

  it('로그인한 모든 기기에 알림 번호가 든 주소로 보내고 성공을 기록한다', async () => {
    const accountId = await createAccount();
    const devices = [await addDevice(accountId), await addDevice(accountId)];
    const { recipientId, deliveryId } = await queue(accountId);
    await push.processDue();
    expect(sent.map((m) => m.token).sort()).toEqual(
      devices.map((d) => d.token).sort(),
    );
    expect(sent[0]).toMatchObject({
      title: '근무스케줄 변경',
      body: '10월 21일(수)',
      path: `/notifications/${recipientId}`,
      tag: `notification-${recipientId}`,
    });
    expect(await stateOf(deliveryId)).toEqual(SUCCEEDED);
    await push.processDue();
    expect(sent).toHaveLength(2);
  });

  it('TO-DO 알림은 1시간, 나머지는 24시간이 지나면 전하지 않게 한다', async () => {
    const accountId = await createAccount();
    await addDevice(accountId);
    const todo = await queue(accountId, 0, undefined, 'TODO');
    const others = ['WORK_SCHEDULE', 'CONTRACT', 'PAYSLIP'];
    for (const type of others) await queue(accountId, 0, undefined, type);
    await push.processDue();
    const ttl = new Map(sent.map((m) => [m.path, m.ttlSeconds]));
    expect(ttl.get(`/notifications/${todo.recipientId}`)).toBe(3600);
    expect([...ttl.values()].sort((a, b) => a - b)).toEqual([
      3600, 86400, 86400, 86400,
    ]);
  });

  it('로그아웃 · 만료 · 탈퇴한 접속에는 보내지 않고, 보낼 기기가 없으면 줄을 삭제한다', async () => {
    const [none, loggedOut, expired, withdrawn] = [
      await createAccount(),
      await createAccount(),
      await createAccount(),
      await createAccount(),
    ];
    await sessions.revoke((await addDevice(loggedOut)).authSessionId);
    await prisma.authSession.update({
      where: { authSessionId: (await addDevice(expired)).authSessionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await addDevice(withdrawn);
    await prisma.account.update({
      where: { accountId: withdrawn },
      data: { status: 'WITHDRAWN' },
    });
    const rows: Awaited<ReturnType<typeof queue>>[] = [];
    for (const id of [none, loggedOut, expired, withdrawn])
      rows.push(await queue(id));
    await push.processDue();
    expect(sent).toHaveLength(0);
    for (const { deliveryId, recipientId } of rows) {
      expect(await stateOf(deliveryId)).toBeNull();
      // 알림함 줄은 그대로다
      expect(
        await prisma.notificationRecipient.count({
          where: { notificationRecipientId: recipientId },
        }),
      ).toBe(1);
    }
  });

  it('없는 토큰이라는 답을 받으면 그 토큰만 삭제한다', async () => {
    const accountId = await createAccount();
    const [gone, alive] = [
      await addDevice(accountId),
      await addDevice(accountId),
    ];
    reply = (m) => ({ type: m.token === gone.token ? 'UNREGISTERED' : 'SENT' });
    const first = await queue(accountId);
    await push.processDue();
    expect(await stateOf(first.deliveryId)).toEqual(SUCCEEDED);
    expect(
      (await sessions.pushTokensOf(accountId)).map((d) => d.pushToken),
    ).toEqual([alive.token]);

    reply = () => ({ type: 'UNREGISTERED' });
    const second = await queue(accountId);
    await push.processDue();
    expect(await stateOf(second.deliveryId)).toEqual(FAILED);
    expect(await sessions.pushTokensOf(accountId)).toEqual([]);
  });

  it('보내는 사이 새로 등록한 토큰은 삭제하지 않는다', async () => {
    const accountId = await createAccount();
    const { authSessionId } = await addDevice(accountId);
    const fresh = randomUUID();
    reply = async () => {
      await sessions.setPushToken(authSessionId, accountId, fresh, 'IOS');
      return { type: 'UNREGISTERED' };
    };
    await queue(accountId);
    await push.processDue();
    expect(await sessions.pushTokensOf(accountId)).toEqual([
      { authSessionId, pushToken: fresh },
    ]);
  });

  it('거절은 실패로 끝내고 토큰은 그대로 둔다', async () => {
    const accountId = await createAccount();
    await addDevice(accountId);
    const { deliveryId } = await queue(accountId);
    reply = () => ({ type: 'REJECTED', code: 'INVALID_ARGUMENT' });
    await push.processDue();
    await push.processDue();
    expect(sent).toHaveLength(1);
    expect(await stateOf(deliveryId)).toEqual(FAILED);
    expect(await sessions.pushTokensOf(accountId)).toHaveLength(1);
  });

  it('켜기 전에 쌓인 발송 대기 줄은 보내지 않고 삭제한다', async () => {
    const accountId = await createAccount();
    await addDevice(accountId);
    const old = await queue(accountId, 11 * MINUTE);
    const recent = await queue(accountId, 9 * MINUTE);
    await push.processDue();
    expect(sent).toHaveLength(1);
    expect(await stateOf(old.deliveryId)).toBeNull();
    expect(await stateOf(recent.deliveryId)).toEqual(SUCCEEDED);
  });

  it('Firebase 가 바쁘면 쉬었다가 다시 보내고, 기한 안에 못 보내면 실패로 기록한다', async () => {
    const accountId = await createAccount();
    await addDevice(accountId);
    const { deliveryId } = await queue(accountId);
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      reply = () => RETRY;
      await push.processDue();
      expect(await stateOf(deliveryId)).toEqual(PENDING);
      // 쉬는 중에는 부르지 않는다
      clock.mockReturnValue(start + 9_000);
      await push.processDue();
      expect(sent).toHaveLength(1);
      clock.mockReturnValue(start + 10_000);
      await push.processDue();
      expect(sent).toHaveLength(2);
      // 두 번째는 20초를 쉰다
      clock.mockReturnValue(start + 25_000);
      await push.processDue();
      expect(sent).toHaveLength(2);
      reply = () => ({ type: 'SENT' });
      clock.mockReturnValue(start + 30_000);
      await push.processDue();
      expect(await stateOf(deliveryId)).toEqual(SUCCEEDED);

      reply = () => ({ ...RETRY, waitMs: 60 * MINUTE });
      const [late, waiting] = [await queue(accountId), await queue(accountId)];
      await push.processDue();
      clock.mockReturnValue(start + 11 * MINUTE);
      await push.processDue();
      expect(await stateOf(late.deliveryId)).toEqual(FAILED);
      expect(await stateOf(waiting.deliveryId)).toEqual(FAILED);
    } finally {
      clock.mockRestore();
    }
  });

  it('한 기기라도 받았으면 다시 보내지 않는다', async () => {
    const accountId = await createAccount();
    const busy = await addDevice(accountId);
    await addDevice(accountId);
    reply = (m) => (m.token === busy.token ? RETRY : { type: 'SENT' });
    const { deliveryId } = await queue(accountId);
    await push.processDue();
    expect(await stateOf(deliveryId)).toEqual(SUCCEEDED);
  });

  it('보내다 서버가 꺼진 줄은 다시 보내지 않고 실패로 끝낸다', async () => {
    const accountId = await createAccount();
    await addDevice(accountId);
    const stuck = await queue(accountId, 0, new Date(Date.now() - 6 * MINUTE));
    const sending = await queue(accountId, 0, new Date());
    await push.processDue();
    expect(sent).toHaveLength(0);
    expect(await stateOf(stuck.deliveryId)).toEqual(FAILED);
    expect(await stateOf(sending.deliveryId)).toEqual([null, true]);
  });

  it('여러 서버가 함께 돌아도 한 번만 보낸다', async () => {
    const accountId = await createAccount();
    await addDevice(accountId);
    for (let i = 0; i < 15; i++) await queue(accountId);
    await Promise.all(
      [push, newService(), newService()].map((s) => s.processDue()),
    );
    expect(new Set(sent.map((m) => m.path)).size).toBe(15);
    expect(sent).toHaveLength(15);
  });

  it('서버 키가 없으면 발송 대기 줄을 건드리지 않는다', async () => {
    const accountId = await createAccount();
    const { deliveryId } = await queue(accountId, 11 * MINUTE);
    await new PushSendService(scoped, sessions, null).processDue();
    expect(await stateOf(deliveryId)).toEqual(PENDING);
    expect(app.get(FcmClient)).toBeNull();
  });
});
