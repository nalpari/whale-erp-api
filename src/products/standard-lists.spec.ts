import {
  ensureStandardLists,
  nextBaseInfoCode,
  nextBaseInfoCodes,
} from './standard-lists';

describe('표준 상품 리스트 · 표준 카테고리', () => {
  const txOf = (found: object | null) => ({
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([{ last: 1 }]),
    productList: {
      findFirst: jest.fn().mockResolvedValue(found),
      create: jest.fn().mockResolvedValue({ productListId: 5 }),
    },
    categoryList: { create: jest.fn().mockResolvedValue({}) },
  });
  type Tx = Parameters<typeof ensureStandardLists>[0];

  it('없으면 products 잠금을 잡은 뒤 둘을 함께, 등록자 없이 만든다', async () => {
    const tx = txOf(null);
    expect(await ensureStandardLists(tx as unknown as Tx, 7)).toBe(5);
    expect(tx.$executeRaw.mock.calls[0]).toContain('products:7');
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.productList.findFirst.mock.invocationCallOrder[0],
    );
    expect(tx.categoryList.create).toHaveBeenCalledWith({
      data: {
        bpCodeId: 7,
        isStandard: true,
        categoryListCode: 'CT000001',
        name: '표준 카테고리',
      },
    });
    expect(tx.productList.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          bpCodeId: 7,
          isStandard: true,
          name: '표준 상품 리스트',
          isActive: true,
        },
      }),
    );
  });

  it('있으면 그 ID 만 준다', async () => {
    const tx = txOf({ productListId: 9 });
    expect(await ensureStandardLists(tx as unknown as Tx, 7)).toBe(9);
    expect(tx.productList.create).not.toHaveBeenCalled();
    expect(tx.categoryList.create).not.toHaveBeenCalled();
  });

  it('여러 개를 한 번에 따면 이어진 번호다. 분류 코드는 4자리까지', async () => {
    const tx = txOf(null);
    const next = (prefix: 'SC' | 'CL') => nextBaseInfoCodes(tx, 7, prefix, 3);
    tx.$queryRaw.mockResolvedValue([{ last: 12 }]);
    expect(await next('CL')).toEqual(['CL0010', 'CL0011', 'CL0012']);
    tx.$queryRaw.mockResolvedValue([{ last: 10_000 }]);
    await expect(next('SC')).rejects.toMatchObject({ status: 409 });
  });

  it('6자리를 다 쓰면 409', async () => {
    const tx = txOf(null);
    tx.$queryRaw.mockResolvedValue([{ last: 1_000_000 }]);
    await expect(
      nextBaseInfoCode(tx as unknown as Tx, 7, 'PD'),
    ).rejects.toMatchObject({ status: 409 });
  });
});
