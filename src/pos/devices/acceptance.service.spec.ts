import { HttpException, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { AcceptanceService } from './acceptance.service';

const NOW = new Date('2026-12-24T03:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MINE = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const RUN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OLD = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SAVED_AT = new Date('2026-12-01T00:00:00.000Z');
const STORE = {
  type: 'store' as const,
  storeId: 7,
  sid: 9,
  accountKind: 'STORE' as const,
  adminAccountId: null,
  tossMerchantId: null,
};

type Data = Record<string, unknown>;
const device = (deviceUid: string, over: Data = {}) => ({
  storeId: 7,
  deviceUid,
  lastRunUid: RUN as string | null,
  endedRunUids: [] as string[],
  lastHeartbeatAt: ago(1_000) as Date | null,
  closedAt: null as Date | null,
  ...over,
});

describe('AcceptanceService — 판정 (ORD-07)', () => {
  const setting = {
    storeId: 7,
    isAcceptingOrders: true,
    lastHeartbeatAt: ago(1_000),
    updatedAt: SAVED_AT,
    autoOffReason: null as 'UNACCEPTED_STREAK' | null,
    unacceptedStreak: 0,
  };
  const tx = {
    pickupStoreSetting: {
      createMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    posDevice: { findMany: jest.fn(), update: jest.fn() },
    posSession: { findUnique: jest.fn(), findFirst: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const prisma = {
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  };
  let service: AcceptanceService;
  let warn: jest.SpyInstance;

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW });
    tx.posSession.findFirst.mockReset();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    tx.pickupStoreSetting.findUniqueOrThrow.mockResolvedValue(setting);
    tx.pickupStoreSetting.update.mockImplementation(
      ({ data }: { data: Data }) => ({
        ...setting,
        ...Object.fromEntries(
          Object.entries(data).filter(([, v]) => v !== undefined),
        ),
      }),
    );
    tx.posSession.findUnique.mockResolvedValue({
      deviceUid: MINE,
      revokedAt: null,
    });
    const module = await Test.createTestingModule({
      providers: [
        AcceptanceService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(AcceptanceService);
  });
  afterEach(() => jest.useRealTimers());

  const devices = (...rows: ReturnType<typeof device>[]) =>
    tx.posDevice.findMany.mockResolvedValue(rows);
  const writtenTo = (mock: jest.Mock) =>
    (mock.mock.calls[0] as [{ data: Data }])[0].data;
  const savedSetting = () => writtenTo(tx.pickupStoreSetting.update);
  const savedDevice = () => writtenTo(tx.posDevice.update);
  const nothingWritten = () => {
    expect(tx.pickupStoreSetting.update).not.toHaveBeenCalled();
    expect(tx.posDevice.update).not.toHaveBeenCalled();
  };

  describe('연결 신호', () => {
    it('새 실행 · 켜져 있는 다른 PC 없음 → OFF, 앞 실행은 끝난 실행이 된다', async () => {
      devices(device(MINE, { lastRunUid: OLD, closedAt: ago(5_000) }));

      await expect(service.heartbeat(STORE, RUN)).resolves.toEqual({
        isAcceptingOrders: false,
        autoOffReason: null,
        serverTime: '2026-12-24T12:00:00.000+09:00',
      });
      expect(savedSetting()).toEqual({
        isAcceptingOrders: false,
        lastHeartbeatAt: NOW,
        updatedAt: SAVED_AT,
      });
      expect(savedDevice()).toEqual({
        lastRunUid: RUN,
        endedRunUids: [OLD],
        lastHeartbeatAt: NOW,
        closedAt: null,
      });
    });

    it('첫 신호도 새 실행이다', async () => {
      devices(device(MINE, { lastRunUid: null, lastHeartbeatAt: null }));

      await expect(service.heartbeat(STORE, RUN)).resolves.toMatchObject({
        isAcceptingOrders: false,
      });
      expect(savedDevice().endedRunUids).toBeUndefined();
    });

    it('새 실행 · 다른 PC 켜짐 → 그대로', async () => {
      devices(device(MINE, { lastRunUid: OLD }), device(OTHER));

      await expect(service.heartbeat(STORE, RUN)).resolves.toMatchObject({
        isAcceptingOrders: true,
      });
    });

    it.each([
      [60_000, true],
      [60_001, false],
    ])('다른 PC 의 신호가 %i ms 전 → 그대로 %s', async (ms, kept) => {
      devices(
        device(MINE, { lastRunUid: OLD }),
        device(OTHER, { lastHeartbeatAt: ago(ms) }),
      );

      await expect(service.heartbeat(STORE, RUN)).resolves.toMatchObject({
        isAcceptingOrders: kept,
      });
    });

    it('로그인만 하고 첫 신호 전인 다른 PC 는 켜져 있지 않다', async () => {
      devices(
        device(MINE, { lastRunUid: OLD }),
        device(OTHER, { lastRunUid: null }),
      );

      await expect(service.heartbeat(STORE, RUN)).resolves.toMatchObject({
        isAcceptingOrders: false,
      });
    });

    it('종료를 알린 다른 PC 는 켜져 있지 않다', async () => {
      devices(
        device(MINE, { lastRunUid: OLD }),
        device(OTHER, { closedAt: ago(500) }),
      );

      await expect(service.heartbeat(STORE, RUN)).resolves.toMatchObject({
        isAcceptingOrders: false,
      });
    });

    it('같은 실행 → 그대로. 대문자 실행 ID 도 같은 실행이다', async () => {
      devices(device(MINE, { lastHeartbeatAt: ago(600_000) }));

      await expect(
        service.heartbeat(STORE, RUN.toUpperCase()),
      ).resolves.toMatchObject({ isAcceptingOrders: true });
      expect(savedSetting()).toEqual({
        lastHeartbeatAt: NOW,
        updatedAt: SAVED_AT,
      });
    });

    it('끝난 실행은 최근 20개만 기억한다', async () => {
      const ended = Array.from({ length: 20 }, (_, i) => `run-${i}`);
      devices(device(MINE, { lastRunUid: OLD, endedRunUids: ended }));

      await service.heartbeat(STORE, RUN);

      expect(savedDevice().endedRunUids).toEqual([...ended.slice(1), OLD]);
    });

    const failure = (promise: Promise<unknown>) =>
      promise.then(
        () => {
          throw new Error('실패해야 한다');
        },
        (e: unknown) => (e as HttpException).getResponse(),
      );

    it.each([
      ['종료를 알린 같은 실행', { closedAt: ago(500) }],
      ['끝난 옛 실행', { lastRunUid: OLD, endedRunUids: [RUN] }],
    ])(
      '%s 의 신호 · 켜기는 409 RUN_ENDED 이고 쓰지 않는다',
      async (_, over) => {
        devices(device(MINE, over));

        for (const request of [
          () => service.heartbeat(STORE, RUN),
          () => service.setAccepting(STORE, RUN, false),
        ])
          await expect(failure(request())).resolves.toMatchObject({
            statusCode: 409,
            code: 'RUN_ENDED',
            message: '이미 종료한 실행입니다. 새 실행 ID로 다시 보내 주세요.',
          });
        nothingWritten();
        expect(warn).toHaveBeenCalledWith('끝난 실행의 요청 store=7 session=9');
      },
    );

    it('기다리는 사이 끝난 접속의 신호는 401 이고 쓰지 않는다', async () => {
      tx.posSession.findUnique.mockResolvedValue({
        deviceUid: MINE,
        revokedAt: ago(1),
      });
      devices(device(MINE, { lastRunUid: null }));

      await expect(
        failure(service.heartbeat(STORE, RUN)),
      ).resolves.toMatchObject({ statusCode: 401, code: 'SESSION_EXPIRED' });
      nothingWritten();
    });

    it('설정 행 → PC 행 순서로 잠그고 읽는다', async () => {
      devices(device(MINE));

      await service.heartbeat(STORE, RUN);

      const sql = tx.$queryRaw.mock.calls.map((call) =>
        (call as [string[]])[0].join('?'),
      );
      expect(sql[0]).toContain('pickup_store_settings');
      expect(sql[1]).toContain('pos_devices');
      expect(sql[1]).toContain('FOR UPDATE');
      expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
        tx.posDevice.findMany.mock.invocationCallOrder[0],
      );
    });
  });

  describe('켜기 · 끄기', () => {
    it('새 실행이어도 보낸 값을 저장한다', async () => {
      devices(device(MINE, { lastRunUid: OLD }));

      await expect(
        service.setAccepting(STORE, RUN, true),
      ).resolves.toMatchObject({ isAcceptingOrders: true });
      expect(savedSetting()).toEqual({
        isAcceptingOrders: true,
        autoOffReason: null,
        unacceptedStreak: 0,
        lastHeartbeatAt: NOW,
        updatedAt: SAVED_AT,
      });
      expect(savedDevice().lastRunUid).toBe(RUN);
    });

    it('끄기는 이유를 비우고 미접수 횟수는 바꾸지 않는다', async () => {
      devices(device(MINE));

      await service.setAccepting(STORE, RUN, false);

      expect(savedSetting()).toEqual({
        isAcceptingOrders: false,
        autoOffReason: null,
        lastHeartbeatAt: NOW,
        updatedAt: SAVED_AT,
      });
    });

    it('연결 신호는 저장된 이유를 답하고 바꾸지 않는다', async () => {
      tx.pickupStoreSetting.findUniqueOrThrow.mockResolvedValue({
        ...setting,
        isAcceptingOrders: false,
        autoOffReason: 'UNACCEPTED_STREAK',
      });
      tx.pickupStoreSetting.update.mockImplementation(() => ({
        isAcceptingOrders: false,
        autoOffReason: 'UNACCEPTED_STREAK',
      }));
      devices(device(MINE, { lastRunUid: OLD }));

      await expect(service.heartbeat(STORE, RUN)).resolves.toMatchObject({
        autoOffReason: 'UNACCEPTED_STREAK',
      });
      // undefined 는 Prisma 가 그 칸을 쓰지 않는다.
      expect(savedSetting().autoOffReason).toBeUndefined();
      expect(savedSetting().unacceptedStreak).toBeUndefined();
    });

    it('같은 실행에서 끄면 false 를 저장하고 답한다', async () => {
      devices(device(MINE));

      await expect(
        service.setAccepting(STORE, RUN, false),
      ).resolves.toMatchObject({ isAcceptingOrders: false });
      expect(savedSetting()).toMatchObject({ isAcceptingOrders: false });
    });
  });

  describe('종료 알림', () => {
    it('다른 PC 없음 → OFF, 점포의 신호 시각은 null', async () => {
      devices(device(MINE));

      await service.close(STORE, RUN);

      expect(savedDevice()).toEqual({ closedAt: NOW });
      expect(savedSetting()).toEqual({
        isAcceptingOrders: false,
        lastHeartbeatAt: null,
        updatedAt: SAVED_AT,
      });
    });

    it('다른 PC 켜짐 → 그대로, 점포의 신호 시각은 닫히지 않은 PC 가운데 가장 늦은 것', async () => {
      devices(
        device(MINE),
        device(OTHER, { lastHeartbeatAt: ago(20_000) }),
        device(OLD, { lastHeartbeatAt: ago(10_000) }),
        device(RUN, { lastHeartbeatAt: ago(1), closedAt: ago(1) }),
      );

      await service.close(STORE, RUN);

      expect(savedSetting()).toEqual({
        lastHeartbeatAt: ago(10_000),
        updatedAt: SAVED_AT,
      });
    });

    it.each([
      [60_000, undefined],
      [60_001, false],
    ])('다른 PC 의 신호가 %i ms 전 → 주문받기 %s', async (ms, saved) => {
      devices(device(MINE), device(OTHER, { lastHeartbeatAt: ago(ms) }));

      await service.close(STORE, RUN);

      expect(savedSetting().isAcceptingOrders).toBe(saved);
    });

    it('첫 신호 전인 다른 PC 만 있으면 OFF 이고 그 PC 의 신호 시각은 쓰지 않는다', async () => {
      devices(device(MINE), device(OTHER, { lastRunUid: null }));

      await service.close(STORE, RUN);

      expect(savedSetting()).toEqual({
        isAcceptingOrders: false,
        lastHeartbeatAt: null,
        updatedAt: SAVED_AT,
      });
    });

    it('PC 행이 없으면 기록만 하고 바꾸지 않는다', async () => {
      devices(device(OTHER));

      await service.close(STORE, RUN);

      nothingWritten();
      expect(warn).toHaveBeenCalledWith('매장 PC 행이 없다 store=7');
    });

    const nothingClosed = () => {
      expect(tx.pickupStoreSetting.update).not.toHaveBeenCalled();
    };

    it('이미 닫힌 PC 의 같은 실행은 무시한다', async () => {
      devices(device(MINE, { closedAt: ago(500) }));

      await service.close(STORE, RUN);

      nothingWritten();
    });

    it('옛 실행의 늦은 종료는 PC 를 닫지 않고 그 실행만 끝난 실행으로 기록한다', async () => {
      devices(device(MINE, { endedRunUids: ['x'] }));

      await service.close(STORE, OLD.toUpperCase());

      expect(savedDevice()).toEqual({ endedRunUids: ['x', OLD] });
      expect(tx.posDevice.update).toHaveBeenCalledTimes(1);
      nothingClosed();
    });

    it('이미 끝난 실행의 종료가 되풀이돼도 다시 넣지 않고 닫지 않는다', async () => {
      devices(device(MINE, { lastRunUid: null, endedRunUids: [OLD] }));

      await service.close(STORE, OLD);

      nothingWritten();
    });

    it('첫 신호 전의 종료는 그 실행을 끝내고 PC 를 닫는다', async () => {
      devices(device(MINE, { lastRunUid: null }));

      await service.close(STORE, RUN);

      expect(savedDevice()).toEqual({ endedRunUids: [RUN] });
      expect(tx.posDevice.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: { closedAt: NOW } }),
      );
      expect(savedSetting()).toMatchObject({ isAcceptingOrders: false });
    });

    it('첫 신호 전의 종료라도 더 나중의 살아 있는 접속이 있으면 닫지 않는다', async () => {
      devices(device(MINE, { lastRunUid: null }));
      tx.posSession.findFirst.mockResolvedValue({ posSessionId: 10 });

      await service.close(STORE, RUN);

      expect(tx.posDevice.update).toHaveBeenCalledTimes(1);
      nothingClosed();
    });
  });
});
