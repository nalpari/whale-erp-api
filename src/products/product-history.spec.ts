import {
  optionProductPriceRow,
  productChangeRows,
  productOnly,
  type ProductSnapshot,
} from './product-history';

const product = (over: Partial<ProductSnapshot['product']> = {}) => ({
  productId: 1,
  productCode: 'PD000001',
  name: '아메리카노',
  productType: 'SINGLE' as const,
  nameEn: null,
  nameJa: null,
  nameZhHans: null,
  nameZhHant: null,
  description: null,
  taxType: 'TAXABLE' as const,
  isAllStores: true,
  isActive: false,
  ...over,
});
const set = (over = {}) => ({
  productOptionSetId: 10,
  name: '사이즈',
  isRequired: true,
  isMultiple: false,
  isActive: true,
  ...over,
});
const option = (over = {}) => ({
  productOptionId: 100,
  productOptionSetId: 10,
  optionProductId: 7,
  optionProductName: '샷 추가',
  extraPriceAmount: 500,
  isPriceOverridden: false,
  maxQuantity: null,
  defaultQuantity: null,
  isDefault: false,
  isActive: true,
  ...over,
});
const snap = (
  p = product(),
  sets = [set()],
  options = [option()],
): ProductSnapshot => ({ product: p, sets, options });

describe('productChangeRows', () => {
  it('등록은 비어 있지 않은 칸마다 CREATE 줄 — 사용 여부도 사건이 아니라 칸 한 줄', () => {
    const rows = productChangeRows(null, snap(product(), [], []));
    expect(rows.filter((r) => r.changeType === 'CREATE')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          targetType: 'PRODUCT',
          fieldName: 'name',
          beforeValue: null,
          afterValue: '아메리카노',
        }),
        expect.objectContaining({
          fieldName: 'tax_type',
          afterValue: 'TAXABLE',
        }),
        expect.objectContaining({
          fieldName: 'is_all_stores',
          afterValue: 'true',
        }),
      ]),
    );
    expect(rows.some((r) => r.fieldName === 'name_en')).toBe(false);
    expect(rows).toContainEqual(
      expect.objectContaining({
        changeType: 'CREATE',
        targetType: 'PRODUCT',
        fieldName: 'is_active',
        afterValue: 'false',
      }),
    );
    expect(rows.some((r) => r.changeType === 'DEACTIVATE')).toBe(false);
    expect(rows.every((r) => r.productName === '아메리카노')).toBe(true);
  });

  it('바뀌지 않았으면 줄이 없다', () => {
    expect(productChangeRows(snap(), snap())).toEqual([]);
  });

  it('바뀐 칸만 UPDATE 줄로 — 이전 값과 새 값을 글자로, 이름은 새 값', () => {
    const rows = productChangeRows(
      snap(product({ description: '진한 맛' })),
      snap(
        product({
          name: '아이스 아메리카노',
          taxType: 'EXEMPT',
          description: null,
        }),
      ),
    );
    expect(rows).toEqual([
      expect.objectContaining({
        changeType: 'UPDATE',
        fieldName: 'name',
        beforeValue: '아메리카노',
        afterValue: '아이스 아메리카노',
        productName: '아이스 아메리카노',
      }),
      expect.objectContaining({
        fieldName: 'description',
        beforeValue: '진한 맛',
        afterValue: null,
      }),
      expect.objectContaining({
        fieldName: 'tax_type',
        beforeValue: 'TAXABLE',
        afterValue: 'EXEMPT',
      }),
    ]);
  });

  it('사용 여부는 값 칸 없는 ACTIVATE · DEACTIVATE 사건 한 줄', () => {
    const rows = productChangeRows(snap(), snap(product({ isActive: true })));
    expect(rows).toEqual([
      expect.objectContaining({
        changeType: 'ACTIVATE',
        targetType: 'PRODUCT',
        fieldName: null,
        beforeValue: null,
        afterValue: null,
      }),
    ]);
  });

  it('옵션 줄의 가격 · 직접 수정 여부 변경은 옵션 SET · 옵션 상품 이름과 함께', () => {
    const rows = productChangeRows(
      snap(),
      snap(
        product(),
        [set()],
        [option({ extraPriceAmount: 700, isPriceOverridden: true })],
      ),
    );
    expect(rows).toEqual([
      expect.objectContaining({
        changeType: 'UPDATE',
        targetType: 'OPTION',
        productOptionSetId: 10,
        optionSetName: '사이즈',
        productOptionId: 100,
        optionProductId: 7,
        optionProductName: '샷 추가',
        fieldName: 'extra_price_amount',
        beforeValue: '500',
        afterValue: '700',
      }),
      expect.objectContaining({
        targetType: 'OPTION',
        fieldName: 'is_price_overridden',
        beforeValue: 'false',
        afterValue: 'true',
      }),
    ]);
  });

  it('새 옵션 SET · 줄은 CREATE, 빠진 것은 DELETE 사건 한 줄', () => {
    const rows = productChangeRows(
      snap(),
      snap(
        product(),
        [set({ productOptionSetId: 11, name: '온도' })],
        [
          option({
            productOptionId: 101,
            productOptionSetId: 11,
            optionProductId: 8,
            optionProductName: '얼음 적게',
          }),
        ],
      ),
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          changeType: 'DELETE',
          targetType: 'OPTION_SET',
          productOptionSetId: 10,
          optionSetName: '사이즈',
          fieldName: null,
        }),
        expect.objectContaining({
          changeType: 'DELETE',
          targetType: 'OPTION',
          productOptionId: 100,
          optionSetName: '사이즈',
          optionProductName: '샷 추가',
        }),
        expect.objectContaining({
          changeType: 'CREATE',
          targetType: 'OPTION_SET',
          productOptionSetId: 11,
          fieldName: 'name',
          afterValue: '온도',
        }),
        expect.objectContaining({
          changeType: 'CREATE',
          targetType: 'OPTION',
          productOptionId: 101,
          optionSetName: '온도',
          fieldName: 'extra_price_amount',
          afterValue: '500',
        }),
        expect.objectContaining({
          changeType: 'CREATE',
          targetType: 'OPTION',
          productOptionId: 101,
          fieldName: 'is_active',
          afterValue: 'true',
        }),
      ]),
    );
    // 빈 칸(최대 · 기본 수량)은 등록 줄을 만들지 않는다
    expect(
      rows.some(
        (r) => r.productOptionId === 101 && r.fieldName === 'max_quantity',
      ),
    ).toBe(false);
  });
});

describe('productChangeRows — 옵션 SET · 옵션 줄 칸', () => {
  it('SET 의 이름 · 필수 · 여러 개와 사용 전환, 줄의 수량 · 기본 칸이 각각 한 줄 — 줄의 SET 이름은 새 값', () => {
    const rows = productChangeRows(
      snap(),
      snap(
        product(),
        [
          set({
            name: '크기',
            isRequired: false,
            isMultiple: true,
            isActive: false,
          }),
        ],
        [option({ maxQuantity: 3, defaultQuantity: 1, isDefault: true })],
      ),
    );
    expect(
      rows.map((r) => [
        r.changeType,
        r.targetType,
        r.fieldName,
        r.beforeValue,
        r.afterValue,
      ]),
    ).toEqual([
      ['UPDATE', 'OPTION_SET', 'name', '사이즈', '크기'],
      ['UPDATE', 'OPTION_SET', 'is_required', 'true', 'false'],
      ['UPDATE', 'OPTION_SET', 'is_multiple', 'false', 'true'],
      ['DEACTIVATE', 'OPTION_SET', null, null, null],
      ['UPDATE', 'OPTION', 'max_quantity', null, '3'],
      ['UPDATE', 'OPTION', 'default_quantity', null, '1'],
      ['UPDATE', 'OPTION', 'is_default', 'false', 'true'],
    ]);
    expect(
      rows.filter((r) => r.targetType === 'OPTION').map((r) => r.optionSetName),
    ).toEqual(['크기', '크기', '크기']);
  });
});

describe('productOnly', () => {
  it('옵션을 건드리지 않는 저장은 그사이 바뀐 옵션 가격을 적지 않고 상품 칸만 견준다', () => {
    const before = snap();
    const after = snap(
      product({ isActive: true }),
      [set()],
      [option({ extraPriceAmount: 900 })],
    );
    const rows = productChangeRows(before, productOnly(before, after));
    expect(rows.map((r) => [r.changeType, r.targetType])).toEqual([
      ['ACTIVATE', 'PRODUCT'],
    ]);
  });
});

describe('optionProductPriceRow', () => {
  it('옵션 상품 가격 반영 한 줄 — 금액은 글자, 묶음 · 변경자는 meta', () => {
    const changedAt = new Date('2026-12-24T00:00:00Z');
    expect(
      optionProductPriceRow(
        {
          productId: 1,
          productCode: 'PD000001',
          productName: '아메리카노',
          productOptionSetId: 10,
          optionSetName: '사이즈',
          productOptionId: 100,
          optionProductId: 7,
          optionProductName: '샷 추가',
          beforeAmount: 500,
          afterAmount: 0,
        },
        { batchId: 'b', by: 3, changedAt },
      ),
    ).toEqual({
      productId: 1,
      productCode: 'PD000001',
      productName: '아메리카노',
      productOptionSetId: 10,
      optionSetName: '사이즈',
      productOptionId: 100,
      optionProductId: 7,
      optionProductName: '샷 추가',
      changeType: 'OPTION_PRODUCT_PRICE',
      targetType: 'OPTION',
      fieldName: 'extra_price_amount',
      beforeValue: '500',
      afterValue: '0',
      changeBatchId: 'b',
      changedAt,
      changedBy: 3,
    });
  });
});
