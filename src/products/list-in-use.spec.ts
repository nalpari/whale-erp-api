import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import {
  assertNotInUse,
  inUseStoresOfPriceList,
  inUseStoresOfProductList,
  LIST_IN_USE_BY_STORES,
  scheduledStoresOfProductList,
} from './list-in-use';

const store = {
  storeId: 3,
  storeCode: 'ST000003',
  name: '강남점',
  storeTypeCode: 'DIRECT',
  storeStatusCode: 'OPERATING',
};

describe('쓰는 점포', () => {
  const findMany = jest.fn().mockResolvedValue([store]);
  const db = { store: { findMany } } as unknown as PrismaService;
  beforeEach(() => findMany.mockClear());

  it('상품 리스트 — 점포 상품 관리에서 끝나지 않은 줄(기본 · 기간)이 이 리스트인 점포와 오늘 바뀐 줄의 오늘 값. 적용만 하고 고르지 않았거나 끝난 줄뿐이면 쓰지 않는다', async () => {
    const today = new Date('2026-12-22T00:00:00.000Z');
    const historyFind = jest
      .fn()
      .mockResolvedValueOnce([
        { productListScheduleId: 1 },
        { productListScheduleId: 2 },
      ])
      // 오늘 남긴 이력 — 1 은 오늘 7 을 걸어 등록, 13 은 앞으로의 기간 줄을 오늘 넣었다 뺐다(오늘 팔지 않았다)
      .mockResolvedValueOnce([
        {
          storeId: 11,
          changeType: 'CREATE',
          startDate: null,
          endDate: null,
          productListId: 7,
          generalPriceListId: null,
          promotionPriceListId: null,
        },
        {
          storeId: 13,
          changeType: 'DELETE',
          startDate: new Date('2026-12-27T00:00:00.000Z'),
          endDate: new Date('2026-12-31T00:00:00.000Z'),
          productListId: 7,
          generalPriceListId: null,
          promotionPriceListId: null,
        },
      ])
      // 오늘 0시의 값 — 2 는 7 이었다(오늘 다른 리스트로 바뀜)
      .mockResolvedValueOnce([
        {
          storeId: 12,
          changeType: 'UPDATE',
          endDate: null,
          productListId: 7,
          generalPriceListId: null,
          promotionPriceListId: null,
        },
      ]);
    const withHistory = {
      store: { findMany },
      productListScheduleHistory: { findMany: historyFind },
    } as unknown as PrismaService;
    expect(await inUseStoresOfProductList(withHistory, 7, today)).toEqual([
      store,
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        isDeleted: false,
        storeStatusCode: { not: 'CLOSED' },
        OR: [
          {
            productListSchedules: {
              some: {
                AND: [
                  { OR: [{ endDate: null }, { endDate: { gte: today } }] },
                  { productListId: 7 },
                ],
              },
            },
          },
          { storeId: { in: [11, 12] } },
        ],
      },
      orderBy: [{ name: 'asc' }, { storeId: 'asc' }],
      select: {
        storeId: true,
        storeCode: true,
        name: true,
        storeTypeCode: true,
        storeStatusCode: true,
      },
    });
  });

  it('상품 리스트가 없으면(표준 카테고리) 묻지 않고 빈 목록', async () => {
    expect(await inUseStoresOfProductList(db, null, new Date())).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('상품 리스트에서 빼려는 점포 — 노출 줄이 이 리스트를 거는 점포만. 끝나지 않은 줄(지금 · 앞으로의 기본 · 기간)만', async () => {
    const today = new Date('2026-12-24T00:00:00.000Z');
    expect(await scheduledStoresOfProductList(db, 7, [3, 4], today)).toEqual([
      store,
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        isDeleted: false,
        storeStatusCode: { not: 'CLOSED' },
        storeId: { in: [3, 4] },
        productListSchedules: {
          some: {
            productListId: 7,
            OR: [{ endDate: null }, { endDate: { gte: today } }],
          },
        },
      },
      orderBy: [{ name: 'asc' }, { storeId: 'asc' }],
      select: {
        storeId: true,
        storeCode: true,
        name: true,
        storeTypeCode: true,
        storeStatusCode: true,
      },
    });
  });

  it('빼려는 점포가 없으면 묻지 않고 빈 목록', async () => {
    expect(await scheduledStoresOfProductList(db, 7, [], new Date())).toEqual(
      [],
    );
    expect(findMany).not.toHaveBeenCalled();
  });

  it('가격 리스트 — 끝나지 않은 줄(종료일 없음 · 오늘 이후)과 오늘 바뀐 줄의 오늘 값', async () => {
    const today = new Date('2026-12-22T00:00:00.000Z');
    const dayStart = new Date('2026-12-21T15:00:00.000Z');
    const historyFind = jest
      .fn()
      // 오늘 바뀐 일정 줄
      .mockResolvedValueOnce([
        { productListScheduleId: 1 },
        { productListScheduleId: 2 },
        { productListScheduleId: 3 },
      ])
      // 오늘 남긴 이력 — 1 은 오늘 9 를 걸어 등록, 2 는 9 에서 다른 리스트로 수정
      .mockResolvedValueOnce([
        {
          storeId: 11,
          changeType: 'CREATE',
          endDate: null,
          generalPriceListId: 9,
          promotionPriceListId: null,
        },
        {
          storeId: 12,
          changeType: 'UPDATE',
          endDate: null,
          generalPriceListId: 8,
          promotionPriceListId: null,
        },
      ])
      // 오늘 0시의 값 — 2 는 9 였다, 3 은 9 였지만 이미 끝난 줄, 4 는 어제 삭제된 줄
      .mockResolvedValueOnce([
        {
          storeId: 12,
          changeType: 'UPDATE',
          endDate: null,
          generalPriceListId: 9,
          promotionPriceListId: null,
        },
        {
          storeId: 13,
          changeType: 'CREATE',
          endDate: new Date('2026-12-21T00:00:00.000Z'),
          generalPriceListId: 9,
          promotionPriceListId: null,
        },
        {
          storeId: 14,
          changeType: 'DELETE',
          endDate: null,
          generalPriceListId: null,
          promotionPriceListId: 9,
        },
      ]);
    const withHistory = {
      store: { findMany },
      productListScheduleHistory: { findMany: historyFind },
    } as unknown as PrismaService;
    await inUseStoresOfPriceList(withHistory, 9, today);
    expect(historyFind).toHaveBeenNthCalledWith(1, {
      where: { createdAt: { gte: dayStart } },
      select: { productListScheduleId: true },
      distinct: ['productListScheduleId'],
    });
    expect(historyFind).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        where: {
          productListScheduleId: { in: [1, 2, 3] },
          createdAt: { lt: dayStart },
        },
        distinct: ['productListScheduleId'],
      }),
    );
    const priceListIs = [
      { generalPriceListId: 9 },
      { promotionPriceListId: 9 },
    ];
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isDeleted: false,
          storeStatusCode: { not: 'CLOSED' },
          OR: [
            {
              productListSchedules: {
                some: {
                  AND: [
                    {
                      OR: [{ endDate: null }, { endDate: { gte: today } }],
                    },
                    { OR: priceListIs },
                  ],
                },
              },
            },
            { storeId: { in: [11, 12] } },
          ],
        },
      }),
    );
  });

  it('가격 리스트 — 오늘 바뀐 줄이 없으면 이력을 더 읽지 않는다', async () => {
    const historyFind = jest.fn().mockResolvedValue([]);
    await inUseStoresOfPriceList(
      {
        store: { findMany },
        productListScheduleHistory: { findMany: historyFind },
      } as unknown as PrismaService,
      9,
      new Date('2026-12-22T00:00:00.000Z'),
    );
    expect(historyFind).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [expect.anything(), { storeId: { in: [] } }],
        }) as object,
      }),
    );
  });
});

describe('assertNotInUse', () => {
  it('쓰는 점포가 없으면 지나간다', () => {
    expect(() => assertNotInUse([], '막힘')).not.toThrow();
  });

  it('있으면 409 — code 와 점포 목록을 싣는다', () => {
    let error: unknown;
    try {
      assertNotInUse([store], '점포 1곳이 쓰는 리스트입니다.');
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: LIST_IN_USE_BY_STORES,
      message: '점포 1곳이 쓰는 리스트입니다.',
      stores: [store],
    });
  });
});
