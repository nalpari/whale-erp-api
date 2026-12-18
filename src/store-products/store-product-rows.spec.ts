import {
  buildStoreProductRow,
  type RowContext,
  type RowProduct,
} from './store-product-rows';

const category = (over: Record<string, unknown> = {}) => ({
  category: {
    name: '커피',
    isActive: true,
    categoryList: { isActive: true },
    storeCategorySettings: [],
    parentCategory: null,
    ...over,
  },
});

const product = (over: Record<string, unknown> = {}) =>
  ({
    productId: 10,
    productCode: 'PD000010',
    name: '아메리카노',
    isActive: true,
    isAllStores: true,
    standardPriceAmount: 3000,
    productStoreMappings: [],
    categoryProducts: [category()],
    priceListItems: [],
    storeProductSettings: [],
    productOptionSets: [],
    ...over,
  }) as unknown as RowProduct;

const ctx = (over: Partial<RowContext> = {}): RowContext => ({
  list: { isStandard: false, isActive: true, isDeleted: false },
  mapping: { isCategoryUsed: true },
  serviceCodes: ['POS', 'KIOSK'],
  generalPriceListId: 1,
  promotion: {
    priceListId: 2,
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    status: 'ONGOING',
  },
  ...over,
});

describe('buildStoreProductRow', () => {
  it('설정 행이 없으면 품절 아님 · 모든 채널 판매 · 보임', () => {
    const row = buildStoreProductRow(product(), ctx());
    expect(row.isSoldOut).toBe(false);
    expect(row.services).toEqual([
      { serviceCode: 'POS', isOnSale: true },
      { serviceCode: 'KIOSK', isOnSale: true },
    ]);
    expect(row.visibility).toBe('VISIBLE');
    expect(row.hiddenReasons).toEqual([]);
  });

  it('0 원 프로모션도 값이다', () => {
    const row = buildStoreProductRow(
      product({
        priceListItems: [
          { priceListId: 1, basePriceAmount: 2500 },
          { priceListId: 2, basePriceAmount: 0 },
        ],
      }),
      ctx(),
    );
    expect(row.priceAmount).toBe(2500);
    expect(row.priceSource).toBe('GENERAL');
    expect(row.promotion).toEqual({
      amount: 0,
      status: 'ONGOING',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
  });

  it('일반 가격 줄이 없거나 비면 표준가격, 프로모션 줄이 없으면 null', () => {
    const row = buildStoreProductRow(
      product({ priceListItems: [{ priceListId: 1, basePriceAmount: null }] }),
      ctx(),
    );
    expect(row.priceAmount).toBe(3000);
    expect(row.priceSource).toBe('STANDARD');
    expect(row.promotion).toBeNull();
  });

  it('채널 일부를 끄면 PARTIAL, 모두 끄면 HIDDEN', () => {
    const setting = (offs: string[]) => [
      {
        productOptionId: null,
        isSoldOut: true,
        storeProductServiceSettings: offs.map((serviceCode) => ({
          serviceCode,
          isOnSale: false,
        })),
      },
    ];
    const partial = buildStoreProductRow(
      product({ storeProductSettings: setting(['KIOSK']) }),
      ctx(),
    );
    expect(partial.visibility).toBe('PARTIAL');
    expect(partial.isSoldOut).toBe(true);
    expect(partial.services[1]).toEqual({
      serviceCode: 'KIOSK',
      isOnSale: false,
    });
    expect(
      buildStoreProductRow(
        product({ storeProductSettings: setting(['POS', 'KIOSK']) }),
        ctx(),
      ).visibility,
    ).toBe('HIDDEN');
  });

  it('옵션 줄 — 옵션 상품 비활성 표시 · 옵션 설정', () => {
    const row = buildStoreProductRow(
      product({
        productOptionSets: [
          {
            name: '샷 추가',
            productOptions: [
              {
                productOptionId: 7,
                maxQuantity: 3,
                defaultQuantity: null,
                optionProduct: { name: '샷', isActive: false },
              },
            ],
          },
        ],
        storeProductSettings: [
          {
            productOptionId: 7,
            isSoldOut: true,
            storeProductServiceSettings: [
              { serviceCode: 'POS', isOnSale: false },
            ],
          },
        ],
      }),
      ctx(),
    );
    expect(row.isSoldOut).toBe(false);
    expect(row.options).toEqual([
      {
        productOptionId: 7,
        optionSetName: '샷 추가',
        name: '샷',
        maxQuantity: 3,
        defaultQuantity: null,
        isOptionProductActive: false,
        isSoldOut: true,
        services: [
          { serviceCode: 'POS', isOnSale: false },
          { serviceCode: 'KIOSK', isOnSale: true },
        ],
      },
    ]);
  });

  it('분류 경로 · 점포 분류 미사용 · 카테고리 미배정', () => {
    const parent = {
      name: '음료',
      isActive: true,
      storeCategorySettings: [{ isUsed: false }],
    };
    const off = buildStoreProductRow(
      product({ categoryProducts: [category({ parentCategory: parent })] }),
      ctx(),
    );
    expect(off.categoryPaths).toEqual(['음료 › 커피']);
    expect(off.hiddenReasons).toEqual(['CATEGORY_OFF_AT_STORE']);
    const none = buildStoreProductRow(
      product({ categoryProducts: [category({ isActive: false })] }),
      ctx(),
    );
    expect(none.hiddenReasons).toEqual(['UNCATEGORIZED']);
    // 카테고리를 쓰지 않는 리스트는 분류를 보지 않는다
    expect(
      buildStoreProductRow(
        product({ categoryProducts: [] }),
        ctx({ mapping: { isCategoryUsed: false } }),
      ).visibility,
    ).toBe('VISIBLE');
  });

  it('표준 상품 리스트 — 대상 점포가 아니면 NOT_TARGET_STORE', () => {
    const row = buildStoreProductRow(
      product({ isAllStores: false, isActive: false }),
      ctx({
        list: { isStandard: true, isActive: true, isDeleted: false },
        mapping: null,
        generalPriceListId: null,
      }),
    );
    expect(row.hiddenReasons).toEqual(['PRODUCT_INACTIVE', 'NOT_TARGET_STORE']);
  });
});
