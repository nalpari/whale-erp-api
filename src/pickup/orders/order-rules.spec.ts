import type { CatalogProduct } from '../catalog/store-catalog.service';
import {
  amountsOf,
  checkLine,
  isPickupMinutesAllowed,
  minPickupMinutesOf,
  isTakingOrders,
  nextUpdatedAt,
  orderNumberOf,
  pickupNumberRangeOf,
  type OrderLine,
} from './order-rules';

const option = (
  productOptionId: number,
  data: Partial<CatalogProduct['optionSets'][number]['options'][number]> = {},
) => ({
  productOptionId,
  name: `옵션${productOptionId}`,
  extraPriceAmount: 500,
  maxQuantity: null,
  defaultQuantity: null,
  isDefault: false,
  isSoldOut: false,
  ...data,
});
const product = (data: Partial<CatalogProduct> = {}): CatalogProduct => ({
  productId: 1,
  name: '아메리카노',
  isTaxFree: false,
  priceAmount: 4000,
  listPriceAmount: null,
  isVisible: true,
  isSoldOut: false,
  optionSets: [
    {
      name: '온도',
      isRequired: true,
      isMultiple: false,
      options: [option(1, { extraPriceAmount: 0 }), option(2)],
    },
    {
      name: '추가',
      isRequired: false,
      isMultiple: true,
      options: [
        option(3),
        option(4, { maxQuantity: 5 }),
        option(5, { maxQuantity: 5, defaultQuantity: 2 }),
        option(6, { isSoldOut: true }),
      ],
    },
  ],
  ...data,
});
/** [옵션 ID, 수량] 들을 고른 한 줄. 온도(1)는 늘 고른다. */
const line = (
  options: [number, number][] = [],
  data: Partial<OrderLine> = {},
): OrderLine => ({
  productId: 1,
  quantity: 2,
  shownLineAmount: 8000,
  options: [[1, 1] as [number, number], ...options].map(
    ([productOptionId, quantity]) => ({ productOptionId, quantity }),
  ),
  ...data,
});

describe('checkLine', () => {
  it('값이 그대로면 문제가 없고 줄 금액을 준다', () => {
    expect(checkLine(line(), product())).toMatchObject({
      issues: [],
      priced: { unitPriceAmount: 4000, optionsAmount: 0, lineAmount: 8000 },
    });
  });

  // MNU-05
  it.each([
    ['수량 없는 옵션은 한 번', [3, 1], 500],
    ['기본 수량이 없는 수량 옵션은 수량과 상관없이 한 번', [4, 3], 500],
    ['기본 수량까지는 메뉴 가격에 들어 있다', [5, 2], 0],
    ['기본 수량보다 적어도 깎지 않는다', [5, 1], 0],
    ['기본 수량을 넘긴 개수마다 더한다', [5, 4], 1000],
  ] as [string, [number, number], number][])('%s', (_, picked, extra) => {
    const lineAmount = (4000 + extra) * 2;
    expect(
      checkLine(line([picked], { shownLineAmount: lineAmount }), product()),
    ).toMatchObject({
      issues: [],
      priced: { optionsAmount: extra, lineAmount },
    });
  });

  it('보인 금액을 주지 않으면(장바구니 보기) 가격 바뀜은 보지 않는다', () => {
    const shown = { ...line(), shownLineAmount: undefined };
    expect(checkLine(shown, product({ priceAmount: 4500 }))).toMatchObject({
      issues: [],
      priced: { lineAmount: 9000 },
    });
  });

  it('앱이 보인 금액과 다르면 PRICE_CHANGED 이고 지금 금액을 준다', () => {
    expect(checkLine(line(), product({ priceAmount: 4500 }))).toMatchObject({
      issues: ['PRICE_CHANGED'],
      priced: { lineAmount: 9000 },
    });
  });

  it.each([
    ['지워진 메뉴', line(), undefined, 'PRODUCT_REMOVED'],
    [
      '노출 조건 탈락',
      line(),
      product({ isVisible: false }),
      'PRODUCT_UNAVAILABLE',
    ],
    ['품절 메뉴', line(), product({ isSoldOut: true }), 'SOLD_OUT'],
    ['품절 옵션', line([[6, 1]]), product(), 'SOLD_OUT'],
    ['없거나 멈춘 옵션', line([[99, 1]]), product(), 'OPTION_UNAVAILABLE'],
    ['필수 옵션 없음', line([], { options: [] }), product(), 'OPTION_INVALID'],
    ['하나만 고르는 묶음에 둘', line([[2, 1]]), product(), 'OPTION_INVALID'],
    ['최대 수량 넘음', line([[4, 6]]), product(), 'OPTION_INVALID'],
    ['수량 없는 옵션에 2', line([[3, 2]]), product(), 'OPTION_INVALID'],
    [
      '같은 옵션 두 번',
      line([
        [3, 1],
        [3, 1],
      ]),
      product(),
      'OPTION_INVALID',
    ],
  ] as [string, OrderLine, CatalogProduct | undefined, string][])(
    '%s → %s',
    (_, l, p, code) => {
      expect(checkLine(l, p).issues).toContain(code);
    },
  );

  it('보이지 않는 메뉴에는 품절 · 옵션 · 가격 문제를 겹쳐 말하지 않는다', () => {
    const hidden = product({
      isVisible: false,
      isSoldOut: true,
      priceAmount: 1,
    });
    expect(checkLine(line([[99, 1]]), hidden)).toEqual({
      issues: ['PRODUCT_UNAVAILABLE'],
      priced: null,
    });
  });
});

describe('amountsOf', () => {
  it('부가세는 과세 합계 ÷ 11 에서 원 미만을 버리고 면세는 따로 합친다', () => {
    expect(
      amountsOf([
        { lineAmount: 4500, isTaxFree: false },
        { lineAmount: 5501, isTaxFree: false },
        { lineAmount: 3000, isTaxFree: true },
      ]),
    ).toEqual({
      itemsAmount: 13001,
      paymentAmount: 13001,
      vatAmount: 909,
      taxableAmount: 9092,
      taxFreeAmount: 3000,
    });
  });
  it('면세만 있으면 부가세가 0 이다', () => {
    expect(amountsOf([{ lineAmount: 3000, isTaxFree: true }])).toMatchObject({
      taxableAmount: 0,
      vatAmount: 0,
      taxFreeAmount: 3000,
    });
  });
});

describe('minPickupMinutesOf', () => {
  it('설정 값이고, 설정 행이 없으면 0(「지금」)이다', () => {
    expect(minPickupMinutesOf({ minPickupMinutes: 10 })).toBe(10);
    expect(minPickupMinutesOf(null)).toBe(0);
  });
});

describe('isPickupMinutesAllowed', () => {
  it.each([
    [0, true],
    [5, true],
    [30, true],
    [25, false],
    [35, false],
    [60, false],
    [12, false],
    [-5, false],
  ])('도착 최소 시간이 0분(지금)일 때 %i분 → %s', (minutes, allowed) => {
    expect(isPickupMinutesAllowed(minutes, 0)).toBe(allowed);
  });

  it.each([
    [0, false],
    [5, false],
    [10, true],
    [30, true],
  ])('도착 최소 시간이 10분일 때 %i분 → %s', (minutes, allowed) => {
    expect(isPickupMinutesAllowed(minutes, 10)).toBe(allowed);
  });
});

describe('isTakingOrders', () => {
  const now = new Date('2026-12-16T05:00:00.000Z');
  const at = (msAgo: number) => new Date(now.getTime() - msAgo);
  it.each([
    [
      '신호 30초까지',
      { isAcceptingOrders: true, lastHeartbeatAt: at(30_000) },
      true,
    ],
    [
      '신호 30초 넘음',
      { isAcceptingOrders: true, lastHeartbeatAt: at(30_001) },
      false,
    ],
    ['신호 없음', { isAcceptingOrders: true, lastHeartbeatAt: null }, false],
    ['주문받기 OFF', { isAcceptingOrders: false, lastHeartbeatAt: now }, false],
    ['설정 없음', null, false],
  ])('%s', (_, setting, expected) => {
    expect(isTakingOrders(setting, now)).toBe(expected);
  });
});

describe('번호', () => {
  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
  it('주문번호 = YYMMDD + 점포코드 숫자 6자리 + 순번 4자리', () => {
    expect(orderNumberOf(day('2026-12-06'), 'ST000012', 7)).toBe(
      '2612060000120007',
    );
  });
  it('바꾼 번호대는 적용 시작일부터 쓴다', () => {
    const setting = {
      pickupNumberStart: 900,
      pickupNumberEnd: 999,
      nextPickupNumberStart: 1,
      nextPickupNumberEnd: 200,
      nextPickupNumberDate: day('2026-12-17'),
    };
    expect(pickupNumberRangeOf(setting, day('2026-12-16'))).toEqual([900, 999]);
    expect(pickupNumberRangeOf(setting, day('2026-12-17'))).toEqual([1, 200]);
  });
});

describe('nextUpdatedAt', () => {
  const at = new Date('2026-12-22T03:00:00.000Z');
  const after = (ms: number) => new Date(at.getTime() + ms);
  it('지금이 앞 값보다 늦으면 지금이다', () => {
    expect(nextUpdatedAt(at, after(5))).toEqual(after(5));
  });
  it('같은 밀리초거나 시계가 뒤로 가도 앞 값보다 늦다', () => {
    expect(nextUpdatedAt(at, after(0))).toEqual(after(1));
    expect(nextUpdatedAt(at, after(-500))).toEqual(after(1));
  });
});
