import type { SaveProductDto } from './dto/product.dto';
import {
  assertComposition,
  isPriceOverridden,
  promotionStatusOf,
} from './product-rules';

const option = (over: object = {}) => ({
  optionProductId: 1,
  extraPriceAmount: 500,
  isDefault: false,
  isActive: true,
  ...over,
});
const set = (options: object[], over: object = {}) => ({
  name: '추가',
  isRequired: false,
  isMultiple: true,
  isActive: true,
  options,
  ...over,
});
const check = (over: object) => () =>
  assertComposition({
    productType: 'SINGLE',
    components: [],
    optionSets: [],
    ...over,
  } as never);

describe('assertComposition', () => {
  it('세트는 연결 상품이 하나 이상, 단일 상품은 없어야 한다', () => {
    expect(check({ productType: 'SET' })).toThrow(
      '세트에 넣을 상품을 1개 이상 골라 주세요.',
    );
    const components = [{ componentProductId: 2, optionSets: [] }];
    expect(check({ components })).toThrow(
      '세트에 넣은 상품을 모두 빼야 단일 상품으로 저장할 수 있습니다.',
    );
    // 같은 상품이 두 개면 두 줄이다
    expect(
      check({ productType: 'SET', components: [...components, ...components] }),
    ).not.toThrow();
  });

  it('옵션 줄은 옵션 상품 ID 와 새 옵션 이름 중 하나만', () => {
    const message = '옵션은 등록된 옵션 상품이나 새 옵션 이름 중 하나로 보내';
    for (const bad of [
      option({ optionProductId: undefined }),
      option({ newOptionName: '펄' }),
    ])
      expect(check({ optionSets: [set([bad])] })).toThrow(message);
  });

  it('기본 선택은 묶음마다 하나 — 기본 수량을 넣은 줄도 기본 선택으로 센다', () => {
    const message = '기본 선택은 옵션 묶음마다 하나만 정할 수 있습니다.';
    const two = [
      option({ isDefault: true }),
      option({ optionProductId: 2, maxQuantity: 3, defaultQuantity: 1 }),
    ];
    expect(check({ optionSets: [set(two)] })).toThrow(message);
    expect(check({ optionSets: [set([two[0]]), set([two[1]])] })).not.toThrow();
  });

  it('기본 수량은 최대 수량이 있을 때 그 안에서만 — 연결 상품의 묶음도 본다', () => {
    const message = '기본 수량은 최대 수량까지만 넣을 수 있습니다.';
    for (const bad of [
      option({ defaultQuantity: 1 }),
      option({ maxQuantity: 2, defaultQuantity: 3 }),
    ]) {
      expect(check({ optionSets: [set([bad])] })).toThrow(message);
      expect(
        check({
          productType: 'SET',
          components: [{ componentProductId: 2, optionSets: [set([bad])] }],
        }),
      ).toThrow(message);
    }
  });

  it('고치는 연결 줄 · 묶음 ID 를 두 번 보내면 거절한다', () => {
    const line = {
      productComponentId: 7,
      componentProductId: 2,
      optionSets: [],
    };
    expect(check({ productType: 'SET', components: [line, line] })).toThrow(
      '같은 연결 상품 줄',
    );
    const same = set([], { productOptionSetId: 9 });
    expect(check({ optionSets: [same, same] })).toThrow('같은 옵션 묶음');
  });

  it('상품 하나의 묶음 200개 · 옵션 1,000줄까지 — 연결 상품의 것도 합친다', () => {
    const lines = (n: number) =>
      Array.from({ length: n }, () => ({ optionProductId: 1 }));
    const sets = (n: number, options = 0) =>
      Array.from({ length: n }, () => set(lines(options)));
    const component = {
      componentProductId: 1,
      optionSets: sets(1),
    } as SaveProductDto['components'][number];
    const inSet = { productType: 'SET' as const, components: [component] };
    expect(check({ optionSets: sets(20, 50) })).not.toThrow();
    expect(check({ ...inSet, optionSets: sets(199) })).not.toThrow();
    expect(check({ ...inSet, optionSets: sets(200) })).toThrow('묶음 200개');
    expect(check({ optionSets: [...sets(20, 50), ...sets(1, 1)] })).toThrow(
      '옵션 1,000줄',
    );
  });
});

describe('isPriceOverridden (PL-45)', () => {
  it('새 줄은 옵션 상품의 기본 추가 가격과 다르면 따로 바꾼 것이다', () => {
    expect(isPriceOverridden(500, 500, null)).toBe(false);
    expect(isPriceOverridden(0, 500, null)).toBe(true);
  });

  it('있던 줄은 가격을 안 바꿨으면 표시를 그대로 두고, 바꾸면 다시 정한다', () => {
    const kept = { extraPriceAmount: 700, isPriceOverridden: true };
    expect(isPriceOverridden(700, 700, kept)).toBe(true);
    expect(isPriceOverridden(700, 500, kept)).toBe(true);
    // 기본 가격으로 되돌리면 다시 따라간다
    expect(isPriceOverridden(500, 500, kept)).toBe(false);
    expect(
      isPriceOverridden(500, 500, {
        extraPriceAmount: 500,
        isPriceOverridden: false,
      }),
    ).toBe(false);
  });
});

describe('promotionStatusOf (PL-35)', () => {
  const on = (today: string) =>
    promotionStatusOf(
      {
        startDate: new Date('2026-12-20T00:00:00Z'),
        endDate: new Date('2026-12-31T00:00:00Z'),
      },
      today,
    );

  it('시작일 · 종료일 당일까지 진행 중이다', () => {
    expect(on('2026-12-19')).toBe('SCHEDULED');
    expect(on('2026-12-20')).toBe('ONGOING');
    expect(on('2026-12-31')).toBe('ONGOING');
    expect(on('2027-01-01')).toBe('ENDED');
  });

  it('일반 가격 리스트는 기간이 없다', () => {
    expect(
      promotionStatusOf({ startDate: null, endDate: null }, '2026-12-20'),
    ).toBeNull();
  });
});
