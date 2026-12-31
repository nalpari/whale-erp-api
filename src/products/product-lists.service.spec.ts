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
    create: jest.fn(),
  },
  product: { count: jest.fn() },
  productListItem: { createMany: jest.fn(), findMany: jest.fn() },
  storeProductList: { createMany: jest.fn() },
  $queryRaw: jest.fn(),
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

/** 복사 — 폐점 제외 · 404 는 e2e(DB)가 본다(점포 잠금의 경합은 시험하지 않는다). 여기서는 순서와 점포 포함 여부만. */
describe('ProductListsService.copy', () => {
  const service = new ProductListsService({} as PrismaService);
  const bp = { bpCodeId: 7, isPlatformCaller: false } as TargetBpContext;

  beforeEach(() => {
    jest.clearAllMocks();
    tx.productList.findFirst.mockResolvedValue({
      updatedAt: listAt,
      isActive: true,
    });
    tx.productList.create.mockResolvedValue({
      productListId: 20,
      updatedAt: touchedAt,
    });
    // 원본의 차례 — 최근에 넣은 것이 위
    tx.productListItem.findMany.mockResolvedValue([
      { productId: 5 },
      { productId: 9 },
      { productId: 6 },
    ]);
  });

  it('원본이 활성이어도 비활성 새 리스트로, 상품을 원본과 같은 차례로 넣는다', async () => {
    await expect(
      service.copy(1, bp, 10, { name: '사본', includeStores: false }),
    ).resolves.toEqual({ productListId: 20, updatedAt: touchedAt });

    expect(tx.productList.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { bpCodeId: 7, name: '사본', createdBy: 1, updatedBy: 1 },
      }),
    );
    const [{ data }] = tx.productListItem.createMany.mock.calls[0] as [
      { data: { productListId: number; productId: number; createdAt: Date }[] },
    ];
    expect(data.every((d) => d.productListId === 20)).toBe(true);
    // 조회는 등록 일시가 늦은 것부터다
    expect(
      [...data]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((d) => d.productId),
    ).toEqual([5, 9, 6]);
    expect(new Set(data.map((d) => d.createdAt.getTime())).size).toBe(3);
  });

  it('적용 점포를 체크하지 않으면 점포를 읽지도 넣지도 않는다', async () => {
    await service.copy(1, bp, 10, { name: '사본', includeStores: false });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.storeProductList.createMany).not.toHaveBeenCalled();
  });

  it('적용 점포를 체크하면 새 리스트에 점포를 넣는다', async () => {
    tx.$queryRaw.mockResolvedValue([{ storeId: 3 }, { storeId: 4 }]);
    await service.copy(1, bp, 10, { name: '사본', includeStores: true });
    expect(tx.storeProductList.createMany).toHaveBeenCalledWith({
      data: [3, 4].map((storeId) => ({
        storeId,
        productListId: 20,
        createdBy: 1,
      })),
    });
  });
});
