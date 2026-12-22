import { NotFoundException } from '@nestjs/common';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import type { PrismaService } from '../prisma/prisma.service';
import { ProductListsService } from './product-lists.service';

jest.mock('../base-info/base-info-caller', () => ({
  baseInfoBpId: jest.fn().mockResolvedValue(7),
  baseInfoWrite: jest.fn(
    (
      _prisma: unknown,
      _resource: string,
      _bp: number,
      work: (tx: unknown) => unknown,
    ) => work(tx),
  ),
}));

const listAt = new Date('2026-12-22T00:00:00.000Z');
const touchedAt = new Date('2026-12-22T00:00:01.000Z');
const tx = {
  productList: {
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  product: { count: jest.fn() },
  productListItem: { createMany: jest.fn() },
};

/** 일괄 담기 — 잠금 · 409 · 404 는 e2e(DB)가 본다. 여기서는 세는 법과 updatedAt 을 올리는 조건만. */
describe('ProductListsService.addProducts', () => {
  const service = new ProductListsService({} as PrismaService);
  const bp = { bpCodeId: 7, isPlatformCaller: false } as TargetBpContext;

  beforeEach(() => {
    jest.clearAllMocks();
    tx.productList.findFirst.mockResolvedValue({ updatedAt: listAt });
    tx.productList.update.mockResolvedValue({ updatedAt: touchedAt });
  });

  it('같은 ID 는 한 번만 넣고 세며, 이미 담긴 것은 건너뛴 수로 센다', async () => {
    tx.product.count.mockResolvedValue(3);
    tx.productListItem.createMany.mockResolvedValue({ count: 2 });

    const result = await service.addProducts(1, bp, 10, {
      productIds: [5, 6, 6, 8],
    });

    expect(tx.product.count).toHaveBeenCalledWith({
      where: { productId: { in: [5, 6, 8] }, bpCodeId: 7 },
    });
    expect(tx.productListItem.createMany).toHaveBeenCalledWith({
      data: [5, 6, 8].map((productId) => ({
        productListId: 10,
        productId,
        createdBy: 1,
      })),
      skipDuplicates: true,
    });
    expect(result).toEqual({
      addedCount: 2,
      skippedCount: 1,
      updatedAt: touchedAt,
    });
    expect(tx.productList.update).toHaveBeenCalledTimes(1);
  });

  it('새로 담은 것이 없으면 리스트를 고치지 않고 updatedAt 도 그대로다', async () => {
    tx.product.count.mockResolvedValue(2);
    tx.productListItem.createMany.mockResolvedValue({ count: 0 });

    const result = await service.addProducts(1, bp, 10, {
      productIds: [5, 6],
    });

    expect(result).toEqual({
      addedCount: 0,
      skippedCount: 2,
      updatedAt: listAt,
    });
    expect(tx.productList.update).not.toHaveBeenCalled();
  });

  it('없거나 다른 BP 의 상품이 섞이면 아무것도 넣지 않고 404', async () => {
    tx.product.count.mockResolvedValue(1);

    await expect(
      service.addProducts(1, bp, 10, { productIds: [5, 999] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.productListItem.createMany).not.toHaveBeenCalled();
    expect(tx.productList.update).not.toHaveBeenCalled();
  });
});
