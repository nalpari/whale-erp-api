import { touchProducts } from './category-tree';

type Args = Parameters<typeof touchProducts>;

describe('배정이 바뀐 상품의 수정일시', () => {
  const txOf = () => ({
    $executeRaw: jest.fn().mockResolvedValue(1),
    product: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
  });
  const run = (
    tx: ReturnType<typeof txOf>,
    productListId: number | null,
    ids: number[],
  ) =>
    touchProducts(
      tx as unknown as Args[0],
      { bpCodeId: 7, categoryListId: 3, productListId, isActive: true },
      ids,
      9,
    );

  it('표준 카테고리면 option-products 잠금을 잡은 뒤 올린다 — 옵션 가격 변경과 교착하지 않게', async () => {
    const tx = txOf();
    await run(tx, null, [1, 2]);
    expect(tx.$executeRaw.mock.calls[0]).toContain('option-products:7');
    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: { productId: { in: [1, 2] } },
      data: { updatedBy: 9 },
    });
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.product.updateMany.mock.invocationCallOrder[0],
    );
  });

  it.each([
    ['카테고리 리스트', 5, [1]],
    ['바뀐 상품 없음', null, []],
  ])('%s — 잠그지도 올리지도 않는다', async (_, productListId, ids) => {
    const tx = txOf();
    await run(tx, productListId, ids);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.product.updateMany).not.toHaveBeenCalled();
  });
});
