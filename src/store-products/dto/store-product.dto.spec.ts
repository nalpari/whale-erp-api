import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CopyStoreApplyDto,
  SaveStoreCategoriesDto,
  SaveStoreProductSettingsDto,
  StoreCategoriesQueryDto,
  StoreProductRowsQueryDto,
} from './store-product.dto';

const errorsOf = (body: object) =>
  validateSync(plainToInstance(SaveStoreProductSettingsDto, body));

describe('SaveStoreProductSettingsDto', () => {
  it('한 줄에 같은 판매 채널을 두 번 보내면 거른다', () => {
    const services = [
      { serviceCode: 'POS', isOnSale: true },
      { serviceCode: 'POS', isOnSale: false },
    ];
    expect(errorsOf({ items: [{ productId: 1, services }] })).not.toEqual([]);
  });

  it('SalesService 값이 아닌 채널 · 빈 목록 · 1,000줄 넘김은 거른다', () => {
    expect(
      errorsOf({
        items: [
          { productId: 1, services: [{ serviceCode: 'BAD', isOnSale: true }] },
        ],
      }),
    ).not.toEqual([]);
    expect(errorsOf({ items: [] })).not.toEqual([]);
    expect(
      errorsOf({
        items: Array.from({ length: 1001 }, (_, i) => ({ productId: i + 1 })),
      }),
    ).not.toEqual([]);
  });

  it('옵션 · 품절 · 채널은 빼도 된다', () => {
    expect(
      errorsOf({
        productListId: 6,
        items: [{ productId: 1, productOptionId: null }],
      }),
    ).toEqual([]);
  });

  it.each(['isSoldOut', 'services'])(
    '%s 에 null 을 보내면 거른다 — 빼는 것만 그대로',
    (key) => {
      expect(
        errorsOf({ productListId: 6, items: [{ productId: 1, [key]: null }] }),
      ).not.toEqual([]);
    },
  );

  it('상품 리스트는 꼭 보낸다', () => {
    expect(errorsOf({ items: [{ productId: 1 }] })).not.toEqual([]);
  });
});

describe('SaveStoreCategoriesDto', () => {
  const errors = (body: object) =>
    validateSync(plainToInstance(SaveStoreCategoriesDto, body));

  it('같은 분류를 두 번 보내면 거른다', () => {
    const categories = [
      { categoryId: 1, isUsed: true },
      { categoryId: 1, isUsed: false },
    ];
    expect(errors({ productListId: 6, categories })).not.toEqual([]);
  });

  it.each(['isCategoryUsed', 'categories'])(
    '%s 에 null 을 보내면 거른다',
    (key) => {
      expect(errors({ productListId: 6, [key]: null })).not.toEqual([]);
    },
  );

  it('isCategoryUsed 만 · categories 만 보내도 된다', () => {
    expect(errors({ productListId: 6, isCategoryUsed: false })).toEqual([]);
    expect(
      errors({
        productListId: 6,
        categories: [{ categoryId: 1, isUsed: true }],
      }),
    ).toEqual([]);
  });
});

describe('StoreProductRowsQueryDto', () => {
  const errors = (query: object) =>
    validateSync(plainToInstance(StoreProductRowsQueryDto, query));

  it('priceDate 는 빼도 되고, 형식이 다르거나 없는 날짜는 거른다', () => {
    expect(errors({ productListId: '6' })).toEqual([]);
    expect(errors({ productListId: '6', priceDate: '2026-12-05' })).toEqual([]);
    for (const priceDate of ['', '20261205', '2026-02-30'])
      expect(errors({ productListId: '6', priceDate })).not.toEqual([]);
  });

  it('분류 조회는 priceDate 를 받지 않는다', () => {
    expect(
      validateSync(
        plainToInstance(StoreCategoriesQueryDto, {
          productListId: '6',
          priceDate: '2026-12-05',
        }),
        { whitelist: true, forbidNonWhitelisted: true },
      ),
    ).not.toEqual([]);
  });
});

describe('CopyStoreApplyDto', () => {
  const errors = (targetStoreIds: number[]) =>
    validateSync(
      plainToInstance(CopyStoreApplyDto, {
        targetStoreIds,
        includeCategory: true,
        includeSales: true,
        applyFrom: 'TODAY',
        updatedAt: null,
      }),
    );
  const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  it('대상은 50 곳까지', () => {
    expect(errors(ids(50))).toEqual([]);
    expect(errors(ids(51))).not.toEqual([]);
  });
});
