import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import {
  assertNotInUse,
  inUseStoresOfPriceList,
  inUseStoresOfProductList,
  LIST_IN_USE_BY_STORES,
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

  it('상품 리스트 — 이 리스트를 적용한, 폐점 · 삭제하지 않은 점포를 이름순으로', async () => {
    expect(await inUseStoresOfProductList(db, 7)).toEqual([store]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        isDeleted: false,
        storeStatusCode: { not: 'CLOSED' },
        storeProductLists: { some: { productListId: 7 } },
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
    expect(await inUseStoresOfProductList(db, null)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('가격 리스트 — 기본 줄은 늘, 기간 줄과 기본 이력은 끝나지 않은 것만', async () => {
    const today = new Date('2026-12-22T00:00:00.000Z');
    await inUseStoresOfPriceList(db, 9, today);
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
                      OR: [
                        { listRole: 'DEFAULT' },
                        { endDate: { gte: today } },
                      ],
                    },
                    { OR: priceListIs },
                  ],
                },
              },
            },
            {
              productListScheduleHistories: {
                some: {
                  createdAt: { gte: new Date('2026-12-21T15:00:00.000Z') },
                  AND: [
                    {
                      OR: [
                        { listRole: 'DEFAULT' },
                        { endDate: { gte: today } },
                      ],
                    },
                    { OR: priceListIs },
                  ],
                },
              },
            },
          ],
        },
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
