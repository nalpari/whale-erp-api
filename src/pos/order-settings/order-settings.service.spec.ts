import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { OrderSettingsService } from './order-settings.service';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const row = (over: object = {}) => ({
  storeId: 7,
  autoCancelMinutes: 15,
  minPickupMinutes: 5,
  pickupNumberStart: 900,
  pickupNumberEnd: 999,
  nextPickupNumberStart: null,
  nextPickupNumberEnd: null,
  nextPickupNumberDate: null,
  updatedAt: new Date('2026-12-24T01:00:00.000Z'),
  ...over,
});
const reserved = (date: string) => ({
  nextPickupNumberStart: 100,
  nextPickupNumberEnd: 299,
  nextPickupNumberDate: day(date),
});

describe('OrderSettingsService', () => {
  const table = {
    findUnique: jest.fn(),
    findUniqueOrThrow: jest.fn(),
    createMany: jest.fn(),
    update: jest.fn(),
  };
  const counter = { findUnique: jest.fn() };
  const tx = {
    pickupStoreSetting: table,
    pickupNumberCounter: counter,
    $queryRaw: jest.fn(),
  };
  const prisma = {
    pickupStoreSetting: table,
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  };
  let service: OrderSettingsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    // 한국 2026-12-24 23:59:59.999
    jest.useFakeTimers({ now: new Date('2026-12-24T14:59:59.999Z') });
    table.update.mockImplementation(({ data }: { data: object }) => row(data));
    // 기본은 오늘 픽업번호가 이미 나간 점포다.
    counter.findUnique.mockResolvedValue({ storeId: 7 });
    const module = await Test.createTestingModule({
      providers: [
        OrderSettingsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(OrderSettingsService);
  });
  afterEach(() => jest.useRealTimers());

  const current = (over: object = {}) =>
    table.findUniqueOrThrow.mockResolvedValue(row(over));
  const written = () =>
    (table.update.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;

  it('행이 없으면 기본값, updatedAt 은 null — 행을 만들지 않는다', async () => {
    table.findUnique.mockResolvedValue(null);

    await expect(service.get(7)).resolves.toEqual({
      autoCancelMinutes: 15,
      minPickupMinutes: 5,
      pickupNumberRange: { start: 900, end: 999 },
      nextPickupNumberRange: null,
      updatedAt: null,
    });
    expect(table.createMany).not.toHaveBeenCalled();
  });

  it('한국 23:59 에는 예약이 내일 값이고, 0시부터 오늘 값이다', async () => {
    table.findUnique.mockResolvedValue(row(reserved('2026-12-25')));

    await expect(service.get(7)).resolves.toMatchObject({
      pickupNumberRange: { start: 900, end: 999 },
      nextPickupNumberRange: { start: 100, end: 299, startsOn: '2026-12-25' },
      updatedAt: '2026-12-24T10:00:00.000+09:00',
    });

    jest.setSystemTime(new Date('2026-12-24T15:00:00.000Z'));
    await expect(service.get(7)).resolves.toMatchObject({
      pickupNumberRange: { start: 100, end: 299 },
      nextPickupNumberRange: null,
    });
  });

  it('빈 본문은 400 — 아무것도 쓰지 않는다', async () => {
    const error = await service.patch(7, {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      message: ['저장할 값을 보내 주세요.'],
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('행을 만들고 잠근 뒤 읽고, 보낸 칸만 쓴다', async () => {
    current();

    await service.patch(7, { autoCancelMinutes: 20 });

    expect(table.createMany).toHaveBeenCalledWith({
      data: { storeId: 7 },
      skipDuplicates: true,
    });
    const [sql] = tx.$queryRaw.mock.calls[0] as [string[]];
    expect(sql.join('?')).toContain(
      'pickup_store_settings WHERE store_id = ? FOR UPDATE',
    );
    expect((tx.$queryRaw.mock.calls[0] as unknown[])[1]).toBe(7);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      table.findUniqueOrThrow.mock.invocationCallOrder[0],
    );
    expect(written()).toEqual({ autoCancelMinutes: 20 });
    expect(counter.findUnique).not.toHaveBeenCalled();
  });

  it('오늘 번호가 나가기 전이면 오늘 날짜로 적어 바로 쓴다 — 어제 번호대는 그대로다', async () => {
    current(reserved('2026-12-25'));
    counter.findUnique.mockResolvedValue(null);

    await expect(
      service.patch(7, { pickupNumberRange: { start: 500, end: 599 } }),
    ).resolves.toMatchObject({
      pickupNumberRange: { start: 500, end: 599 },
      nextPickupNumberRange: null,
    });
    expect(written()).toEqual({
      pickupNumberStart: 900,
      pickupNumberEnd: 999,
      nextPickupNumberStart: 500,
      nextPickupNumberEnd: 599,
      nextPickupNumberDate: day('2026-12-24'),
    });
  });

  it('지난 예약이 있고 오늘 번호가 안 나갔으면 예약을 현재 값으로 옮기고 오늘부터 새 값이다', async () => {
    current(reserved('2026-12-23'));
    counter.findUnique.mockResolvedValue(null);

    await service.patch(7, { pickupNumberRange: { start: 500, end: 599 } });

    expect(written()).toEqual({
      pickupNumberStart: 100,
      pickupNumberEnd: 299,
      nextPickupNumberStart: 500,
      nextPickupNumberEnd: 599,
      nextPickupNumberDate: day('2026-12-24'),
    });
  });

  it('어제 카운터만 있으면 바로 쓴다 — 오늘 영업일의 행만 본다', async () => {
    current();
    counter.findUnique.mockResolvedValue(null);

    await service.patch(7, { pickupNumberRange: { start: 100, end: 299 } });

    expect(counter.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          storeId_businessDate: {
            storeId: 7,
            businessDate: day('2026-12-24'),
          },
        },
      }),
    );
    expect(written().nextPickupNumberDate).toEqual(day('2026-12-24'));
  });

  it('번호가 나간 뒤의 새 번호대는 내일(한국 날짜)부터 — 오늘 값은 그대로다', async () => {
    current();

    await expect(
      service.patch(7, { pickupNumberRange: { start: 100, end: 299 } }),
    ).resolves.toMatchObject({
      pickupNumberRange: { start: 900, end: 999 },
      nextPickupNumberRange: { start: 100, end: 299, startsOn: '2026-12-25' },
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      counter.findUnique.mock.invocationCallOrder[0],
    );
    expect(written()).toEqual({
      pickupNumberStart: 900,
      pickupNumberEnd: 999,
      ...reserved('2026-12-25'),
    });
  });

  it('번호가 나간 뒤 한국 0시에 저장하면 그 다음 날부터다', async () => {
    jest.setSystemTime(new Date('2026-12-24T15:00:00.000Z'));
    current();

    await service.patch(7, { pickupNumberRange: { start: 100, end: 299 } });

    expect(written().nextPickupNumberDate).toEqual(day('2026-12-26'));
  });

  it('번호가 나간 뒤 잠금을 기다리다 한국 0시를 넘기면 새 날짜의 다음 날부터다', async () => {
    current();
    tx.$queryRaw.mockImplementationOnce(() => {
      jest.setSystemTime(new Date('2026-12-24T15:00:00.000Z'));
    });

    await service.patch(7, { pickupNumberRange: { start: 100, end: 299 } });

    expect(written().nextPickupNumberDate).toEqual(day('2026-12-26'));
  });

  it('오늘 번호대와 같은 값을 보내면 예약이 삭제된다', async () => {
    current(reserved('2026-12-25'));

    await service.patch(7, { pickupNumberRange: { start: 900, end: 999 } });

    expect(written()).toEqual({
      pickupNumberStart: 900,
      pickupNumberEnd: 999,
      nextPickupNumberStart: null,
      nextPickupNumberEnd: null,
      nextPickupNumberDate: null,
    });
  });

  it.each([
    [900, 1099],
    [800, 999],
  ])(
    '시작 · 끝 가운데 하나만 달라도 새 번호대다 — %i~%i',
    async (start, end) => {
      current();

      await service.patch(7, { pickupNumberRange: { start, end } });

      expect(written()).toMatchObject({
        nextPickupNumberStart: start,
        nextPickupNumberEnd: end,
        nextPickupNumberDate: day('2026-12-25'),
      });
    },
  );

  it('지난 예약의 값을 다시 보내면 현재 값이 되고 예약은 없다', async () => {
    current(reserved('2026-12-24'));

    await service.patch(7, { pickupNumberRange: { start: 100, end: 299 } });

    expect(written()).toEqual({
      pickupNumberStart: 100,
      pickupNumberEnd: 299,
      nextPickupNumberStart: null,
      nextPickupNumberEnd: null,
      nextPickupNumberDate: null,
    });
  });

  it('지난 예약은 현재 값으로 옮긴 뒤 새 값을 예약한다', async () => {
    current(reserved('2026-12-24'));

    await service.patch(7, { pickupNumberRange: { start: 500, end: 599 } });

    expect(written()).toEqual({
      pickupNumberStart: 100,
      pickupNumberEnd: 299,
      nextPickupNumberStart: 500,
      nextPickupNumberEnd: 599,
      nextPickupNumberDate: day('2026-12-25'),
    });
  });
});
