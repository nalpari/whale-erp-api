import type { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { BADGE_COLORS } from './badge-colors';
import { createDefaultBadges, DEFAULT_BADGES } from './default-badges';
import { ProductBadgesService } from './product-badges.service';

const BP = { bpCodeId: 7, isPlatformCaller: false };
const AT = new Date('2026-12-16T01:00:00.123Z');
const SAVE = {
  name: '매운맛',
  color: '#d70000',
  isActive: true,
};
const row = (id: number, over: Record<string, unknown> = {}) => ({
  productBadgeId: id,
  name: 'NEW',
  color: '#00875f',
  isActive: true,
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

describe('BADGE_COLORS', () => {
  it('xterm 256색이고 모두 #rrggbb 소문자다', () => {
    expect(BADGE_COLORS).toHaveLength(256);
    expect(BADGE_COLORS.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
    expect([BADGE_COLORS[16], BADGE_COLORS[231]]).toEqual([
      '#000000',
      '#ffffff',
    ]);
    expect([BADGE_COLORS[232], BADGE_COLORS[255]]).toEqual([
      '#080808',
      '#eeeeee',
    ]);
  });

  it('기본 뱃지 색이 모두 들어 있다', () => {
    for (const { color } of DEFAULT_BADGES)
      expect(BADGE_COLORS).toContain(color);
  });
});

describe('createDefaultBadges', () => {
  it('정한 다섯과 순서다', () => {
    expect(DEFAULT_BADGES).toEqual([
      { name: 'NEW', color: '#00875f' },
      { name: 'BEST', color: '#d78700' },
      { name: '추천', color: '#af5fd7' },
      { name: 'ICED', color: '#0087d7' },
      { name: 'HOT', color: '#d70000' },
    ]);
  });

  it('새 BP 에 다섯을 넣는다', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 5 });
    await createDefaultBadges({ productBadge: { createMany } } as never, 7);
    const [{ data }] = createMany.mock.calls[0] as [
      { data: { bpCodeId: number; name: string }[] },
    ];
    expect(data.map((b) => [b.bpCodeId, b.name])).toEqual([
      [7, 'NEW'],
      [7, 'BEST'],
      [7, '추천'],
      [7, 'ICED'],
      [7, 'HOT'],
    ]);
  });
});

describe('ProductBadgesService', () => {
  let prisma: {
    adminAccount: { findFirst: jest.Mock };
    productBadgeMapping: { count: jest.Mock };
    productBadge: Record<
      'findMany' | 'findFirst' | 'count' | 'create' | 'update',
      jest.Mock
    >;
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  let service: ProductBadgesService;

  beforeEach(() => {
    prisma = {
      adminAccount: {
        findFirst: jest.fn().mockResolvedValue({
          bpCodeId: 7,
          roleTypeCode: 'BM',
          bpCode: { isPlatform: false },
        }),
      },
      productBadgeMapping: { count: jest.fn().mockResolvedValue(0) },
      productBadge: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({ productBadgeId: 31 }),
        update: jest.fn().mockResolvedValue({ updatedAt: AT }),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => unknown)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new ProductBadgesService(prisma as unknown as PrismaService);
  });

  it.each([
    ['등록', () => service.create(1, BP, SAVE)],
    [
      '수정',
      () => service.update(1, BP, 2, { ...SAVE, updatedAt: AT.toISOString() }),
    ],
    ['상태 변경', () => service.changeActive(1, BP, 2, false)],
    ['삭제', () => service.remove(1, BP, 2)],
  ])('%s 은(는) BP 잠금을 잡은 뒤에 읽는다', async (_name, write) => {
    prisma.productBadge.findFirst.mockResolvedValue(row(2));
    await write();
    expect(prisma.$executeRaw.mock.calls[0]).toContain('product-badges:7');
    const [locked] = prisma.$executeRaw.mock.invocationCallOrder;
    for (const read of [prisma.productBadge.findFirst, prisma.$queryRaw])
      for (const order of read.mock.invocationCallOrder)
        expect(order).toBeGreaterThan(locked);
  });

  it('목록은 최근 등록이 위고 상태 · 찾는 글자로 거른다', async () => {
    prisma.$queryRaw.mockResolvedValue([{ id: 3 }]);
    prisma.productBadge.findMany.mockResolvedValue([row(3)]);
    prisma.productBadge.count.mockResolvedValue(1);
    const res = await service.list(1, BP, {
      page: 1,
      pageSize: 50,
      keyword: 'new',
      isActive: false,
    });
    const where = {
      bpCodeId: 7,
      isDeleted: false,
      isActive: false,
      productBadgeId: { in: [3] },
    };
    expect(prisma.productBadge.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ createdAt: 'desc' }, { productBadgeId: 'desc' }],
        skip: 0,
        take: 50,
      }),
    );
    expect(prisma.productBadge.count).toHaveBeenCalledWith({ where });
    expect(res.total).toBe(1);
  });

  it('없거나 다른 BP 의 뱃지는 404', async () => {
    await expect(service.detail(1, BP, 3)).rejects.toMatchObject({
      status: 404,
    });
    expect(prisma.productBadge.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productBadgeId: 3, bpCodeId: 7, isDeleted: false },
      }),
    );
  });

  it('등록은 BP 잠금 뒤 이름을 확인하고 넣는다', async () => {
    const input = {
      name: '디카페인',
      color: '#875f00',
      isActive: true,
    } as const;
    await expect(service.create(1, BP, input)).resolves.toEqual({
      productBadgeId: 31,
    });
    expect(prisma.$executeRaw.mock.calls[0]).toContain('product-badges:7');
    expect(prisma.productBadge.create).toHaveBeenCalledWith({
      data: { bpCodeId: 7, ...input, createdBy: 1, updatedBy: 1 },
      select: { productBadgeId: true },
    });
  });

  it('이름이 겹치면 409 — 겹친 뱃지의 이름과 code 를 알린다', async () => {
    prisma.$queryRaw.mockResolvedValue([{ name: 'NEW' }]);
    await expect(
      service.create(1, BP, {
        name: 'n ew',
        color: '#875f00',
        isActive: true,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        statusCode: 409,
        error: 'Conflict',
        message: '이미 있는 명칭입니다(NEW).',
        code: 'PRODUCT_BADGE_NAME_DUPLICATE',
      },
    });
    expect(prisma.productBadge.create).not.toHaveBeenCalled();
  });

  it('읽은 뒤 다른 관리자가 고쳤으면 409, 아니면 저장한다', async () => {
    const input = {
      name: 'NEW',
      color: '#d70000',
      isActive: false,
      updatedAt: AT.toISOString(),
    };
    prisma.productBadge.findFirst.mockResolvedValue(
      row(3, { updatedAt: new Date(AT.getTime() + 1) }),
    );
    const stale: unknown = await service
      .update(1, BP, 3, input)
      .catch((error: unknown) => error);
    expect(stale).toMatchObject({ status: 409 });
    expect((stale as ConflictException).getResponse()).not.toHaveProperty(
      'code',
    );
    prisma.productBadge.findFirst.mockResolvedValue(row(3));
    await expect(service.update(1, BP, 3, input)).resolves.toEqual({
      updatedAt: AT,
    });
    expect(prisma.productBadge.update).toHaveBeenCalledTimes(1);
    expect(prisma.productBadge.update).toHaveBeenCalledWith({
      where: { productBadgeId: 3 },
      data: {
        name: 'NEW',
        color: '#d70000',
        isActive: false,
        updatedBy: 1,
      },
      select: { updatedAt: true },
    });
  });

  it('상품에 단 뱃지는 지울 수 없다고 알리고, 지우면 409', async () => {
    prisma.productBadge.findFirst.mockResolvedValue(row(3));
    prisma.productBadgeMapping.count.mockResolvedValue(2);
    await expect(service.detail(1, BP, 3)).resolves.toMatchObject({
      isDeletable: false,
    });
    await expect(service.remove(1, BP, 3)).rejects.toMatchObject({
      status: 409,
    });
    expect(prisma.productBadge.update).not.toHaveBeenCalled();
  });

  it('상태 스위치 · 삭제(지움 표시), 없으면 404', async () => {
    await expect(service.changeActive(1, BP, 3, false)).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.remove(1, BP, 3)).rejects.toMatchObject({
      status: 404,
    });
    prisma.productBadge.findFirst.mockResolvedValue(row(3));
    await service.changeActive(1, BP, 3, false);
    await service.remove(1, BP, 3);
    expect(prisma.productBadge.update.mock.calls).toEqual([
      [
        {
          where: { productBadgeId: 3 },
          data: { isActive: false, updatedBy: 1 },
          select: { updatedAt: true },
        },
      ],
      [
        {
          where: { productBadgeId: 3 },
          data: { isDeleted: true, updatedBy: 1 },
        },
      ],
    ]);
  });
});
