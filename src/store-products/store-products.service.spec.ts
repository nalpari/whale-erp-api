import type { AdminScopeService } from '../admin-scope/admin-scope.service';
import type { PrismaService } from '../prisma/prisma.service';
import type {
  SaveStoreApplyDto,
  StoreProductSettingInputDto,
} from './dto/store-product.dto';
import { StoreProductsService } from './store-products.service';

describe('StoreProductsService.saveApply', () => {
  const tx = {
    $executeRaw: jest.fn(),
    productList: { findFirst: jest.fn(), findMany: jest.fn() },
    storeMasterDataSetting: { findUnique: jest.fn(), upsert: jest.fn() },
    productListSchedule: { deleteMany: jest.fn(), createMany: jest.fn() },
  };
  const prisma = {
    adminAccount: { findFirst: jest.fn() },
    store: { findFirst: jest.fn() },
    $transaction: jest.fn((work: (t: typeof tx) => unknown) => work(tx)),
  };
  const scope = { getManageableStores: jest.fn() };
  const service = new StoreProductsService(
    prisma as unknown as PrismaService,
    scope as unknown as AdminScopeService,
  );
  const bp = { bpCodeId: 7, isPlatformCaller: false };
  const savedAt = new Date('2026-12-18T01:00:00.000Z');
  const dto = (over: Partial<SaveStoreApplyDto> = {}): SaveStoreApplyDto => ({
    base: { productListId: 5 },
    periods: [
      { productListId: 6, startDate: '2026-12-20', endDate: '2026-12-31' },
    ],
    updatedAt: savedAt.toISOString(),
    ...over,
  });
  const save = (body = dto()) => service.saveApply(1, bp, 3, body);
  const given = (roleTypeCode: string, storeStatusCode = 'OPERATING') => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode,
      stores: [{ storeId: 3, isHq: false }],
    });
    prisma.store.findFirst.mockResolvedValue({ storeId: 3, storeStatusCode });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.adminAccount.findFirst.mockResolvedValue({
      bpCodeId: 7,
      roleTypeCode: 'BM',
      bpCode: { isPlatform: false },
    });
    given('BM');
    tx.productList.findFirst.mockResolvedValue({ productListId: 5 });
    tx.productList.findMany.mockResolvedValue([
      { productListId: 5, name: '표준', isStandard: true, priceLists: [] },
      { productListId: 6, name: '겨울', isStandard: false, priceLists: [] },
    ]);
    tx.storeMasterDataSetting.findUnique.mockResolvedValue({
      updatedAt: savedAt,
    });
    tx.storeMasterDataSetting.upsert.mockResolvedValue({
      updatedAt: new Date('2026-12-18T02:00:00.000Z'),
    });
  });

  it.each(['FM', 'FA'])('가맹 역할 %s 는 403', async (role) => {
    given(role);
    await expect(save()).rejects.toMatchObject({ status: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('폐점 점포는 409', async () => {
    given('BA', 'CLOSED');
    await expect(save()).rejects.toMatchObject({
      status: 409,
      message: '폐점 점포는 보기만 할 수 있습니다.',
    });
  });

  it('관리 범위 밖은 404', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'BM',
      stores: [],
    });
    await expect(save()).rejects.toMatchObject({ status: 404 });
    expect(prisma.store.findFirst).not.toHaveBeenCalled();
  });

  it('본사 · 다른 BP 점포는 찾지 않아 404', async () => {
    prisma.store.findFirst.mockResolvedValue(null);
    await expect(save()).rejects.toMatchObject({ status: 404 });
    expect(prisma.store.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { storeId: 3, bpCodeId: 7, isDeleted: false, isHq: false },
      }),
    );
  });

  it.each([
    ['다른 시각', '2026-12-18T00:59:00.000Z'],
    ['처음 저장이라며 null', null],
  ])('버전 충돌(%s)은 409 이고 쓰지 않는다', async (_name, updatedAt) => {
    await expect(save(dto({ updatedAt }))).rejects.toMatchObject({
      status: 409,
      message: '다른 사람이 먼저 바꿨습니다. 새로 고친 뒤 다시 저장해 주세요.',
    });
    expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
  });

  it('고를 수 없는 리스트는 400', async () => {
    await expect(
      save(dto({ base: { productListId: 99 } })),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('정상 저장 — 줄을 모두 지우고 다시 넣고 새 버전을 준다', async () => {
    tx.storeMasterDataSetting.findUnique.mockResolvedValue(null);
    await expect(save(dto({ updatedAt: null }))).resolves.toEqual({
      updatedAt: '2026-12-18T02:00:00.000Z',
    });
    expect(tx.productListSchedule.deleteMany).toHaveBeenCalledWith({
      where: { storeId: 3 },
    });
    const by = { createdBy: 1, updatedBy: 1 };
    expect(tx.productListSchedule.createMany).toHaveBeenCalledWith({
      data: [
        {
          storeId: 3,
          productListId: 5,
          listRole: 'DEFAULT',
          generalPriceListId: null,
          promotionPriceListId: null,
          ...by,
        },
        {
          storeId: 3,
          productListId: 6,
          listRole: 'PERIOD',
          startDate: new Date('2026-12-20T00:00:00.000Z'),
          endDate: new Date('2026-12-31T00:00:00.000Z'),
          generalPriceListId: null,
          promotionPriceListId: null,
          ...by,
        },
      ],
    });
    expect(tx.storeMasterDataSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { updatedBy: 1 } }),
    );
  });
});

describe('StoreProductsService 상품 줄 · 판매 설정', () => {
  const tx = {
    $executeRaw: jest.fn(),
    product: { findMany: jest.fn() },
    productOption: { findMany: jest.fn() },
    storeProductSetting: {
      findMany: jest.fn(),
      createManyAndReturn: jest.fn(),
      updateMany: jest.fn(),
    },
    storeProductServiceSetting: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const prisma = {
    adminAccount: { findFirst: jest.fn() },
    store: { findFirst: jest.fn() },
    productListSchedule: { findMany: jest.fn() },
    productList: { findFirst: jest.fn() },
    product: { findMany: jest.fn() },
    $transaction: jest.fn((work: (t: typeof tx) => unknown) => work(tx)),
  };
  const scope = { getManageableStores: jest.fn() };
  const service = new StoreProductsService(
    prisma as unknown as PrismaService,
    scope as unknown as AdminScopeService,
  );
  const bp = { bpCodeId: 7, isPlatformCaller: false };
  const given = (roleTypeCode: string, storeStatusCode = 'OPERATING') => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode,
      stores: [{ storeId: 3, isHq: false }],
    });
    prisma.store.findFirst.mockResolvedValue({ storeId: 3, storeStatusCode });
  };
  const list = (over: Record<string, unknown> = {}) => ({
    productListId: 6,
    isStandard: false,
    isActive: true,
    isDeleted: false,
    storeProductLists: [{ isCategoryUsed: true }],
    ...over,
  });
  const priceList = (priceListId: number, over = {}) => ({
    priceListId,
    isDeleted: false,
    startDate: null,
    endDate: null,
    ...over,
  });

  type ProductQuery = {
    where: unknown;
    include: { priceListItems: { where: unknown } };
  };
  const productQuery = () =>
    (prisma.product.findMany.mock.calls as ProductQuery[][])[0][0];

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.adminAccount.findFirst.mockResolvedValue({
      bpCodeId: 7,
      roleTypeCode: 'BM',
      bpCode: { isPlatform: false },
    });
    given('BM');
    prisma.productList.findFirst.mockResolvedValue(list());
    prisma.product.findMany.mockResolvedValue([]);
  });

  describe('products', () => {
    const rows = (productListId = 6) =>
      service.products(1, bp, 3, productListId);

    it('그 점포 스케줄 줄의 리스트가 아니면 400', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          listRole: 'DEFAULT',
          productListId: 5,
          generalPriceList: null,
          promotionPriceList: null,
        },
      ]);
      await expect(rows()).rejects.toMatchObject({
        status: 400,
        message: '이 점포에 적용되지 않은 상품 리스트입니다.',
      });
      expect(prisma.product.findMany).not.toHaveBeenCalled();
    });

    it('기본 줄이 없는 옛 데이터는 표준 상품 리스트가 적용된 것으로 본다', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([]);
      prisma.productList.findFirst.mockResolvedValue(
        list({ productListId: 5, isStandard: true, storeProductLists: [] }),
      );
      await expect(rows(5)).resolves.toMatchObject({
        productListId: 5,
        isStandard: true,
        serviceCodes: [
          'POS',
          'KIOSK',
          'TABLE_ORDER',
          'PICK_UP_ORDER',
          'QR_ORDER',
        ],
        items: [],
      });
      // 표준이면 BP 의 모든 단위 상품
      expect(prisma.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { bpCodeId: 7 } }),
      );
    });

    it('다른 BP 의 리스트는 400', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([]);
      prisma.productList.findFirst.mockResolvedValue(null);
      await expect(rows(5)).rejects.toMatchObject({ status: 400 });
      expect(prisma.productList.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { productListId: 5, bpCodeId: 7 },
        }),
      );
    });

    it('그 리스트의 첫 줄(DEFAULT 먼저)의 가격 리스트로 셈하고, 리스트 상품만 읽는다', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          listRole: 'DEFAULT',
          productListId: 6,
          generalPriceList: priceList(11),
          promotionPriceList: priceList(12, {
            startDate: new Date('2026-12-01T00:00:00Z'),
            endDate: new Date('2026-12-31T00:00:00Z'),
          }),
        },
        {
          listRole: 'PERIOD',
          productListId: 6,
          generalPriceList: priceList(21),
          promotionPriceList: null,
        },
      ]);
      prisma.product.findMany.mockResolvedValue([
        {
          productId: 10,
          productCode: 'PD000010',
          name: '아메리카노',
          isActive: true,
          isAllStores: true,
          standardPriceAmount: 3000,
          productStoreMappings: [],
          categoryProducts: [],
          priceListItems: [
            { priceListId: 11, basePriceAmount: 2500 },
            { priceListId: 12, basePriceAmount: 2000 },
          ],
          storeProductSettings: [],
          productOptionSets: [],
        },
      ]);
      const result = await rows();
      const query = productQuery();
      expect(query.where).toEqual({
        bpCodeId: 7,
        productListItems: { some: { productListId: 6 } },
      });
      expect(query.include.priceListItems.where).toEqual({
        priceListId: { in: [11, 12] },
      });
      expect(result.items[0]).toMatchObject({
        priceAmount: 2500,
        priceSource: 'GENERAL',
        promotion: {
          amount: 2000,
          startDate: '2026-12-01',
          endDate: '2026-12-31',
        },
      });
    });

    it('지운 가격 리스트는 쓰지 않는다', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          listRole: 'DEFAULT',
          productListId: 6,
          generalPriceList: priceList(11, { isDeleted: true }),
          promotionPriceList: null,
        },
      ]);
      await rows();
      expect(productQuery().include.priceListItems.where).toEqual({
        priceListId: { in: [] },
      });
    });
  });

  describe('saveSettings', () => {
    const save = (items: StoreProductSettingInputDto[]) =>
      service.saveSettings(1, bp, 3, { items });

    beforeEach(() => {
      tx.product.findMany.mockResolvedValue([{ productId: 10 }]);
      tx.productOption.findMany.mockResolvedValue([
        { productOptionId: 7, productOptionSet: { productId: 10 } },
      ]);
      tx.storeProductSetting.findMany.mockResolvedValue([]);
      tx.storeProductSetting.createManyAndReturn.mockResolvedValue([]);
    });

    it('폐점 점포는 409', async () => {
      given('FM', 'CLOSED');
      await expect(save([{ productId: 10 }])).rejects.toMatchObject({
        status: 409,
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('다른 BP 의 상품은 400', async () => {
      tx.product.findMany.mockResolvedValue([]);
      await expect(save([{ productId: 10 }])).rejects.toMatchObject({
        status: 400,
      });
      expect(tx.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { bpCodeId: 7, productId: { in: [10] } },
        }),
      );
    });

    it('그 상품의 옵션이 아니면 400 — 줄 조회에 보이는 옵션만 찾는다', async () => {
      tx.productOption.findMany.mockResolvedValue([
        { productOptionId: 7, productOptionSet: { productId: 99 } },
      ]);
      await expect(
        save([{ productId: 10, productOptionId: 7 }]),
      ).rejects.toMatchObject({ status: 400 });
      expect(tx.productOption.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            productOptionId: { in: [7] },
            isActive: true,
            optionProduct: { isDeleted: false },
            productOptionSet: { isActive: true, productComponentId: null },
          },
        }),
      );
      expect(tx.storeProductSetting.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('같은 (상품, 옵션)을 두 번 보내면 400 — 빈 옵션끼리도', async () => {
      await expect(
        save([{ productId: 10 }, { productId: 10, productOptionId: null }]),
      ).rejects.toMatchObject({
        status: 400,
        message: '같은 상품 · 옵션 줄을 두 번 보냈습니다.',
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each(['FM', 'FA'])(
      '가맹 역할 %s 도 저장한다 — 없는 줄은 한 번에 만들고 품절 기본 false',
      async (role) => {
        given(role);
        tx.storeProductSetting.createManyAndReturn.mockResolvedValue([
          { storeProductSettingId: 50, productId: 10, productOptionId: null },
          { storeProductSettingId: 51, productId: 10, productOptionId: 7 },
        ]);
        await save([
          {
            productId: 10,
            services: [{ serviceCode: 'POS', isOnSale: false }],
          },
          { productId: 10, productOptionId: 7, isSoldOut: true },
        ]);
        expect(tx.storeProductSetting.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { storeId: 3, productId: { in: [10] } },
          }),
        );
        expect(tx.storeProductSetting.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              {
                storeId: 3,
                productId: 10,
                productOptionId: null,
                isSoldOut: false,
                updatedBy: 1,
              },
              {
                storeId: 3,
                productId: 10,
                productOptionId: 7,
                isSoldOut: true,
                updatedBy: 1,
              },
            ],
          }),
        );
        // 새 줄의 품절은 만들 때 정했다 — 다시 고치지 않는다
        expect(tx.storeProductSetting.updateMany).not.toHaveBeenCalled();
        expect(tx.storeProductServiceSetting.createMany).toHaveBeenCalledWith({
          data: [
            {
              storeProductSettingId: 50,
              serviceCode: 'POS',
              isOnSale: false,
              updatedBy: 1,
            },
          ],
          skipDuplicates: true,
        });
        expect(tx.storeProductServiceSetting.updateMany).toHaveBeenCalledWith({
          where: { serviceCode: 'POS', storeProductSettingId: { in: [50] } },
          data: { isOnSale: false, updatedBy: 1 },
        });
      },
    );

    it('있는 줄은 짝지어 값별로 한 번씩 고친다 — 빠진 칸은 그대로', async () => {
      tx.storeProductSetting.findMany.mockResolvedValue([
        { storeProductSettingId: 40, productId: 10, productOptionId: null },
        { storeProductSettingId: 41, productId: 10, productOptionId: 7 },
        { storeProductSettingId: 42, productId: 11, productOptionId: null },
      ]);
      tx.product.findMany.mockResolvedValue([
        { productId: 10 },
        { productId: 11 },
      ]);
      await save([
        { productId: 10, isSoldOut: true },
        {
          productId: 10,
          productOptionId: 7,
          services: [
            { serviceCode: 'POS', isOnSale: true },
            { serviceCode: 'KIOSK', isOnSale: false },
          ],
        },
        { productId: 11, isSoldOut: false },
      ]);
      expect(tx.storeProductSetting.createManyAndReturn).not.toHaveBeenCalled();
      expect(tx.storeProductSetting.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.storeProductSetting.updateMany).toHaveBeenCalledWith({
        where: { storeProductSettingId: { in: [40] } },
        data: { isSoldOut: true, updatedBy: 1 },
      });
      expect(tx.storeProductSetting.updateMany).toHaveBeenCalledWith({
        where: { storeProductSettingId: { in: [42] } },
        data: { isSoldOut: false, updatedBy: 1 },
      });
      expect(tx.storeProductServiceSetting.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.storeProductServiceSetting.updateMany).toHaveBeenCalledWith({
        where: { serviceCode: 'KIOSK', storeProductSettingId: { in: [41] } },
        data: { isOnSale: false, updatedBy: 1 },
      });
    });

    it('줄 수와 상관없이 쿼리 수가 같다', async () => {
      const ids = Array.from({ length: 1000 }, (_, i) => i + 1);
      tx.product.findMany.mockResolvedValue(
        ids.map((productId) => ({ productId })),
      );
      tx.storeProductSetting.findMany.mockResolvedValue(
        ids.map((productId) => ({
          storeProductSettingId: productId,
          productId,
          productOptionId: null,
        })),
      );
      await save(
        ids.map((productId) => ({
          productId,
          isSoldOut: productId % 2 === 0,
          services: [{ serviceCode: 'POS', isOnSale: false }],
        })),
      );
      expect(tx.storeProductSetting.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.storeProductServiceSetting.createMany).toHaveBeenCalledTimes(1);
      expect(tx.storeProductServiceSetting.updateMany).toHaveBeenCalledTimes(1);
    });
  });
});
