import { planPriceChanges, type PriceLine } from './price-rules';

const line = (
  basePriceAmount: number | null,
  services: Record<string, number> = {},
): PriceLine => ({
  basePriceAmount,
  services: new Map(Object.entries(services)),
});

describe('planPriceChanges — 바뀐 칸만 고른다', () => {
  it('처음 적은 가격은 빈 칸에서 바뀐 것이다 — 0 은 무료라 빈 칸과 다르다', () =>
    expect(
      planPriceChanges(new Map(), [
        { productId: 1, basePriceAmount: 0 },
        {
          productId: 2,
          basePriceAmount: null,
          servicePrices: [{ serviceCode: 'KIOSK', priceAmount: 3000 }],
        },
      ]),
    ).toEqual({
      lines: [
        { productId: 1, basePriceAmount: 0 },
        { productId: 2, basePriceAmount: null },
      ],
      cells: [
        { productId: 1, serviceCode: null, beforeAmount: null, afterAmount: 0 },
        {
          productId: 2,
          serviceCode: 'KIOSK',
          beforeAmount: null,
          afterAmount: 3000,
        },
      ],
    }));

  it('값이 같은 줄과 빈 채인 줄은 줄도 이력도 없다', () =>
    expect(
      planPriceChanges(new Map([[1, line(3300, { POS: 3000 })]]), [
        {
          productId: 1,
          basePriceAmount: 3300,
          servicePrices: [{ serviceCode: 'POS', priceAmount: 3000 }],
        },
        { productId: 2, basePriceAmount: null, servicePrices: [] },
      ]),
    ).toEqual({ lines: [], cells: [] }));

  it('보낸 부가서비스 목록에서 빠진 칸은 비운 것이다', () =>
    expect(
      planPriceChanges(new Map([[1, line(3300, { POS: 3000, KIOSK: 2900 })]]), [
        {
          productId: 1,
          basePriceAmount: null,
          servicePrices: [{ serviceCode: 'KIOSK', priceAmount: 2800 }],
        },
      ]).cells,
    ).toEqual([
      {
        productId: 1,
        serviceCode: null,
        beforeAmount: 3300,
        afterAmount: null,
      },
      {
        productId: 1,
        serviceCode: 'POS',
        beforeAmount: 3000,
        afterAmount: null,
      },
      {
        productId: 1,
        serviceCode: 'KIOSK',
        beforeAmount: 2900,
        afterAmount: 2800,
      },
    ]));

  it('servicePrices 를 보내지 않으면 부가서비스 칸은 그대로다', () =>
    expect(
      planPriceChanges(new Map([[1, line(3300, { POS: 3000 })]]), [
        { productId: 1, basePriceAmount: 3400 },
      ]).cells,
    ).toEqual([
      {
        productId: 1,
        serviceCode: null,
        beforeAmount: 3300,
        afterAmount: 3400,
      },
    ]));
});
