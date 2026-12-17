import type { PrismaService } from '../prisma/prisma.service';
import { nextOptionProductCode } from './option-product-rules';
import { OptionProductsService } from './option-products.service';

const BP = { bpCodeId: 7, isPlatformCaller: false };
const AT = new Date('2026-12-16T01:00:00.123Z');
const ISO = AT.toISOString();
const SAVE = { name: '샷 추가', extraPriceAmount: 500, isActive: true };
const row = (id: number, over: Record<string, unknown> = {}) => ({
  optionProductId: id,
  optionProductCode: `OP00000${id}`,
  name: `옵션${id}`,
  extraPriceAmount: 500,
  isActive: true,
  createdAt: AT,
  updatedAt: AT,
  favorites: [],
  ...over,
});

describe('nextOptionProductCode', () => {
  it('첫 코드는 OP000001, 그 뒤는 마지막 코드 + 1', () => {
    expect(nextOptionProductCode(null)).toBe('OP000001');
    expect(nextOptionProductCode('OP000009')).toBe('OP000010');
  });

  it('여섯 자리를 다 쓰면 409', () => {
    expect(() => nextOptionProductCode('OP999999')).toThrow(
      '옵션 코드를 더 만들 수 없습니다.',
    );
  });
});

describe('OptionProductsService', () => {
  let prisma: {
    adminAccount: { findFirst: jest.Mock };
    optionProduct: Record<
      'findMany' | 'findFirst' | 'count' | 'create' | 'update',
      jest.Mock
    >;
    productOption: Record<'findMany' | 'count' | 'updateMany', jest.Mock>;
    product: { updateMany: jest.Mock };
    optionProductFavorite: Record<
      'findMany' | 'create' | 'update' | 'delete',
      jest.Mock
    >;
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  let service: OptionProductsService;

  beforeEach(() => {
    prisma = {
      adminAccount: {
        findFirst: jest.fn().mockResolvedValue({
          bpCodeId: 7,
          roleTypeCode: 'BM',
          bpCode: { isPlatform: false },
        }),
      },
      optionProduct: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(({ data }: { data: { optionProductCode: string } }) =>
          Promise.resolve({
            optionProductId: 31,
            optionProductCode: data.optionProductCode,
          }),
        ),
        update: jest.fn().mockResolvedValue({ updatedAt: AT }),
      },
      productOption: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      product: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      optionProductFavorite: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => unknown)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new OptionProductsService(prisma as unknown as PrismaService);
  });

  const favorites = (...ids: number[]) =>
    prisma.optionProductFavorite.findMany.mockResolvedValue(
      ids.map((id, i) => ({
        optionProductFavoriteId: 100 + id,
        optionProductId: id,
        displayOrder: i + 1,
        optionProduct: row(id),
      })),
    );

  it.each([
    ['등록', () => service.create(1, BP, { ...SAVE, isFavorite: true })],
    ['수정', () => service.update(1, BP, 2, { ...SAVE, updatedAt: ISO })],
    ['상태 변경', () => service.changeActive(1, BP, 2, false)],
    ['삭제', () => service.remove(1, BP, 2)],
    ['즐겨찾기 넣기', () => service.addFavorite(1, BP, 2)],
    ['즐겨찾기 빼기', () => service.removeFavorite(1, BP, 2)],
    ['순서 바꾸기', () => service.reorderFavorites(1, BP, [])],
  ])('%s 은(는) BP 잠금을 잡은 뒤에 읽는다', async (_name, write) => {
    prisma.optionProduct.findFirst.mockResolvedValue(row(2));
    await write();
    expect(prisma.$executeRaw.mock.calls[0]).toContain('option-products:7');
    const [locked] = prisma.$executeRaw.mock.invocationCallOrder;
    for (const read of [
      prisma.optionProduct.findFirst,
      prisma.optionProductFavorite.findMany,
      prisma.$queryRaw,
    ])
      for (const order of read.mock.invocationCallOrder)
        expect(order).toBeGreaterThan(locked);
  });

  it('즐겨찾기는 다루는 BP 의 것만 읽는다', async () => {
    await service.favorites(1, BP);
    expect(prisma.optionProductFavorite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { bpCodeId: 7 } }),
    );
  });

  it('이미 활성인 즐겨찾기를 다시 켜도 즐겨찾기에서 빠지지 않는다', async () => {
    favorites(2);
    prisma.optionProduct.findFirst.mockResolvedValue(row(2));
    await service.changeActive(1, BP, 2, true);
    expect(prisma.optionProductFavorite.delete).not.toHaveBeenCalled();
  });

  describe('목록', () => {
    it('비활성만 고르면 isActive: false 로 거른다', async () => {
      await service.list(1, BP, { page: 1, pageSize: 50, isActive: false });
      expect(prisma.optionProduct.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { bpCodeId: 7, isDeleted: false, isActive: false },
        }),
      );
    });

    it('BP 의 지우지 않은 옵션을 코드 내림차순으로, 숫자 카드는 조건과 상관없이 BP 전체로 센다', async () => {
      prisma.optionProduct.findMany.mockResolvedValue([
        row(2, { favorites: [{ displayOrder: 1 }] }),
      ]);
      prisma.optionProduct.count
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(9)
        .mockResolvedValueOnce(8)
        .mockResolvedValueOnce(6);
      prisma.$queryRaw.mockResolvedValue([{ id: 2, count: 3 }]);
      const res = await service.list(1, BP, {
        page: 2,
        pageSize: 50,
        isActive: true,
        favoriteOnly: true,
        unusedOnly: true,
      });
      const where = {
        bpCodeId: 7,
        isDeleted: false,
        isActive: true,
        favorites: { some: {} },
        productOptions: { none: {} },
      };
      expect(prisma.optionProduct.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ optionProductCode: 'desc' }, { optionProductId: 'desc' }],
          skip: 50,
          take: 50,
        }),
      );
      expect(prisma.optionProduct.count).toHaveBeenNthCalledWith(1, { where });
      expect(prisma.optionProduct.count).toHaveBeenNthCalledWith(2, {
        where: { bpCodeId: 7, isDeleted: false },
      });
      expect(prisma.optionProduct.count).toHaveBeenNthCalledWith(3, {
        where: { bpCodeId: 7, isDeleted: false, isActive: true },
      });
      expect(res).toEqual({
        items: [
          {
            optionProductId: 2,
            optionProductCode: 'OP000002',
            name: '옵션2',
            extraPriceAmount: 500,
            isActive: true,
            isFavorite: true,
            productCount: 3,
            updatedAt: AT,
          },
        ],
        total: 1,
        counts: { all: 9, active: 8, inactive: 1, unused: 6 },
      });
    });

    it('찾는 글자가 있으면 SQL 로 찾은 ID 로 좁힌다', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: 3 }, { id: 5 }]);
      await service.list(1, BP, { page: 1, pageSize: 50, keyword: '샷 추가' });
      expect(prisma.optionProduct.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            bpCodeId: 7,
            isDeleted: false,
            optionProductId: { in: [3, 5] },
          },
        }),
      );
    });
  });

  describe('상세', () => {
    it('없거나 다른 BP 의 옵션은 404', async () => {
      await expect(service.detail(1, BP, 3)).rejects.toMatchObject({
        status: 404,
      });
      expect(prisma.optionProduct.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { optionProductId: 3, bpCodeId: 7, isDeleted: false },
        }),
      );
    });

    it('즐겨찾기 순서와 지울 수 있는지를 함께 준다', async () => {
      prisma.optionProduct.findFirst.mockResolvedValue(
        row(3, { favorites: [{ displayOrder: 4 }] }),
      );
      await expect(service.detail(1, BP, 3)).resolves.toMatchObject({
        isFavorite: true,
        favoriteOrder: 4,
        productCount: 0,
        usages: [],
        isDeletable: true,
        createdAt: AT,
      });
    });
  });

  describe('등록', () => {
    const input = {
      name: '샷 추가',
      extraPriceAmount: 500,
      isActive: true,
      isFavorite: false,
    };

    it('BP 잠금 뒤 다음 코드로 만든다 — 지운 옵션의 코드도 세어 다시 쓰지 않는다', async () => {
      prisma.optionProduct.findFirst.mockResolvedValue({
        optionProductCode: 'OP000012',
      });
      await expect(service.create(1, BP, input)).resolves.toEqual({
        optionProductId: 31,
        optionProductCode: 'OP000013',
        favoriteOrder: null,
      });
      expect(prisma.$executeRaw.mock.calls[0]).toContain('option-products:7');
      expect(prisma.optionProduct.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { bpCodeId: 7 } }),
      );
      expect(prisma.optionProduct.create).toHaveBeenCalledWith({
        data: {
          bpCodeId: 7,
          optionProductCode: 'OP000013',
          name: '샷 추가',
          extraPriceAmount: 500,
          isActive: true,
          createdBy: 1,
          updatedBy: 1,
        },
        select: { optionProductId: true, optionProductCode: true },
      });
      expect(prisma.optionProductFavorite.create).not.toHaveBeenCalled();
    });

    it('즐겨찾기에도 넣으면 맨 뒤에 넣는다', async () => {
      favorites(1, 2);
      await expect(
        service.create(1, BP, { ...input, isFavorite: true }),
      ).resolves.toMatchObject({ favoriteOrder: 3 });
      expect(prisma.optionProductFavorite.create).toHaveBeenCalledWith({
        data: {
          bpCodeId: 7,
          optionProductId: 31,
          displayOrder: 3,
          createdBy: 1,
        },
      });
    });

    it('비활성이면서 즐겨찾기면 400', async () => {
      await expect(
        service.create(1, BP, { ...input, isActive: false, isFavorite: true }),
      ).rejects.toMatchObject({
        status: 400,
        message: '비활성 옵션 상품은 즐겨찾기에 넣을 수 없습니다.',
      });
    });

    it('즐겨찾기 10개가 찼으면 409 이고 등록하지 않는다', async () => {
      favorites(1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
      await expect(
        service.create(1, BP, { ...input, isFavorite: true }),
      ).rejects.toMatchObject({ status: 409 });
      expect(prisma.optionProduct.create).not.toHaveBeenCalled();
    });

    it('이름이 겹치면 그 옵션을 실어 409', async () => {
      const duplicate = {
        optionProductId: 4,
        optionProductCode: 'OP000004',
        name: '샷추가',
        isActive: false,
      };
      prisma.$queryRaw.mockResolvedValue([duplicate]);
      await expect(service.create(1, BP, input)).rejects.toMatchObject({
        status: 409,
        response: {
          message: '이미 있는 옵션 상품명입니다(OP000004).',
          code: 'OPTION_PRODUCT_NAME_DUPLICATED',
          duplicate,
        },
      });
      expect(prisma.optionProduct.create).not.toHaveBeenCalled();
    });
  });

  describe('수정 · 상태 · 삭제', () => {
    const input = {
      name: '샷',
      extraPriceAmount: 0,
      isActive: true,
      updatedAt: AT.toISOString(),
    };

    it('읽은 뒤 다른 관리자가 고쳤으면 409', async () => {
      prisma.optionProduct.findFirst.mockResolvedValue(
        row(3, { updatedAt: new Date(AT.getTime() + 1) }),
      );
      await expect(service.update(1, BP, 3, input)).rejects.toMatchObject({
        status: 409,
      });
      expect(prisma.optionProduct.update).not.toHaveBeenCalled();
    });

    it('이름 · 가격 · 상태를 저장하고 활성이면 즐겨찾기는 그대로다', async () => {
      favorites(3);
      prisma.optionProduct.findFirst.mockResolvedValue(row(3));
      await expect(service.update(1, BP, 3, input)).resolves.toEqual({
        updatedAt: AT,
      });
      expect(prisma.optionProduct.update).toHaveBeenCalledWith({
        where: { optionProductId: 3 },
        data: {
          name: '샷',
          extraPriceAmount: 0,
          isActive: true,
          updatedBy: 1,
        },
        select: { updatedAt: true },
      });
      expect(prisma.optionProductFavorite.delete).not.toHaveBeenCalled();
    });

    it.each([
      ['수정', () => service.update(1, BP, 2, { ...input, isActive: false })],
      ['상태 스위치', () => service.changeActive(1, BP, 2, false)],
      ['삭제', () => service.remove(1, BP, 2)],
    ])(
      '%s 로 비활성 · 삭제되면 즐겨찾기에서 빼고 뒤 번호를 당긴다',
      async (_name, act) => {
        favorites(1, 2, 3);
        prisma.optionProduct.findFirst.mockResolvedValue(row(2));
        await act();
        expect(prisma.optionProductFavorite.delete).toHaveBeenCalledWith({
          where: { optionProductFavoriteId: 102 },
        });
        expect(prisma.optionProductFavorite.update.mock.calls).toEqual([
          [
            {
              where: { optionProductFavoriteId: 103 },
              data: { displayOrder: 2 },
            },
          ],
        ]);
      },
    );

    it('추가 가격을 바꾸면 따로 바꾸지 않은 상품 옵션 줄에만 반영하고 그 상품의 수정일시를 올린다', async () => {
      prisma.optionProduct.findFirst.mockResolvedValue(
        row(3, { extraPriceAmount: 0 }),
      );
      await service.update(1, BP, 3, input);
      expect(prisma.productOption.updateMany).not.toHaveBeenCalled();
      prisma.optionProduct.findFirst.mockResolvedValue(row(3));
      await service.update(1, BP, 3, input);
      const lines = { optionProductId: 3, isPriceOverridden: false };
      expect(prisma.productOption.updateMany).toHaveBeenCalledWith({
        where: lines,
        data: { extraPriceAmount: 0, updatedBy: 1 },
      });
      expect(prisma.product.updateMany).toHaveBeenCalledWith({
        where: {
          productOptionSets: { some: { productOptions: { some: lines } } },
        },
        data: { updatedBy: 1 },
      });
    });

    it('쓰는 단위 상품이 있으면 지우지 않고 409', async () => {
      prisma.optionProduct.findFirst.mockResolvedValue(row(2));
      prisma.productOption.count.mockResolvedValue(1);
      await expect(service.remove(1, BP, 2)).rejects.toMatchObject({
        status: 409,
      });
      expect(prisma.optionProduct.update).not.toHaveBeenCalled();
    });

    it('삭제는 지움 표시다', async () => {
      prisma.optionProduct.findFirst.mockResolvedValue(row(2));
      await service.remove(1, BP, 2);
      expect(prisma.optionProduct.update).toHaveBeenCalledWith({
        where: { optionProductId: 2 },
        data: { isDeleted: true, updatedBy: 1 },
      });
    });

    it('없는 옵션이면 404', async () => {
      await expect(service.changeActive(1, BP, 3, false)).rejects.toMatchObject(
        { status: 404 },
      );
      await expect(service.remove(1, BP, 3)).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('즐겨찾기', () => {
    it('넣으면 맨 뒤다', async () => {
      favorites(1);
      prisma.optionProduct.findFirst.mockResolvedValue(row(2));
      await service.addFavorite(1, BP, 2);
      expect(prisma.optionProductFavorite.create).toHaveBeenCalledWith({
        data: {
          bpCodeId: 7,
          optionProductId: 2,
          displayOrder: 2,
          createdBy: 1,
        },
      });
    });

    it('이미 있으면 그대로다 — 10개가 찼어도 오류가 아니다', async () => {
      favorites(1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
      prisma.optionProduct.findFirst.mockResolvedValue(row(2));
      await expect(service.addFavorite(1, BP, 2)).resolves.toMatchObject({
        total: 10,
      });
      expect(prisma.optionProductFavorite.create).not.toHaveBeenCalled();
    });

    it('비활성이면 409, 10개가 찼으면 409', async () => {
      prisma.optionProduct.findFirst.mockResolvedValue(
        row(2, { isActive: false }),
      );
      await expect(service.addFavorite(1, BP, 2)).rejects.toMatchObject({
        status: 409,
        message: '비활성 옵션 상품은 즐겨찾기에 넣을 수 없습니다.',
      });
      favorites(11, 12, 13, 14, 15, 16, 17, 18, 19, 20);
      prisma.optionProduct.findFirst.mockResolvedValue(row(2));
      await expect(service.addFavorite(1, BP, 2)).rejects.toMatchObject({
        status: 409,
        message:
          '즐겨찾기는 10개까지 둘 수 있습니다. 오른쪽에서 하나를 빼 주세요.',
      });
    });

    it('새 순서로 바뀐 줄만 고친다', async () => {
      favorites(1, 2, 3);
      await service.reorderFavorites(1, BP, [2, 1, 3]);
      expect(prisma.optionProductFavorite.update.mock.calls).toEqual([
        [
          {
            where: { optionProductFavoriteId: 102 },
            data: { displayOrder: 1 },
          },
        ],
        [
          {
            where: { optionProductFavoriteId: 101 },
            data: { displayOrder: 2 },
          },
        ],
      ]);
    });

    it.each([[[1, 2]], [[1, 2, 4]], [[1, 2, 3, 4]]])(
      '지금 목록과 구성이 다르면(%p) 409',
      async (ids) => {
        favorites(1, 2, 3);
        await expect(
          service.reorderFavorites(1, BP, ids),
        ).rejects.toMatchObject({ status: 409 });
        expect(prisma.optionProductFavorite.update).not.toHaveBeenCalled();
      },
    );
  });
});
