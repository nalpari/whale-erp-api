import { priceListChangeRows } from './price-history';

const list = (over = {}) => ({
  priceListId: 3,
  name: '여름 프로모션',
  priceListType: 'PROMOTION' as const,
  productListId: 2,
  startDate: new Date('2026-07-01'),
  endDate: new Date('2026-07-31'),
  referencePriceListId: null as number | null,
  ...over,
});

describe('priceListChangeRows', () => {
  it('등록은 비어 있지 않은 칸마다 CREATE 줄 — 날짜는 YYYY-MM-DD', () => {
    expect(priceListChangeRows(null, list())).toEqual([
      {
        changeType: 'CREATE',
        priceListId: 3,
        priceListName: '여름 프로모션',
        fieldName: 'name',
        beforeValue: null,
        afterValue: '여름 프로모션',
      },
      {
        changeType: 'CREATE',
        priceListId: 3,
        priceListName: '여름 프로모션',
        fieldName: 'price_list_type',
        beforeValue: null,
        afterValue: 'PROMOTION',
      },
      {
        changeType: 'CREATE',
        priceListId: 3,
        priceListName: '여름 프로모션',
        fieldName: 'product_list_id',
        beforeValue: null,
        afterValue: '2',
      },
      {
        changeType: 'CREATE',
        priceListId: 3,
        priceListName: '여름 프로모션',
        fieldName: 'start_date',
        beforeValue: null,
        afterValue: '2026-07-01',
      },
      {
        changeType: 'CREATE',
        priceListId: 3,
        priceListName: '여름 프로모션',
        fieldName: 'end_date',
        beforeValue: null,
        afterValue: '2026-07-31',
      },
    ]);
  });

  it('수정은 기간 · 기준 가격 리스트 중 바뀐 칸만', () => {
    expect(
      priceListChangeRows(
        list(),
        list({
          endDate: new Date('2026-08-15'),
          referencePriceListId: 5,
          name: '이름은 보지 않는다',
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        changeType: 'UPDATE',
        fieldName: 'end_date',
        beforeValue: '2026-07-31',
        afterValue: '2026-08-15',
      }),
      expect.objectContaining({
        changeType: 'UPDATE',
        fieldName: 'reference_price_list_id',
        beforeValue: null,
        afterValue: '5',
      }),
    ]);
  });

  it('바뀐 것이 없으면 줄이 없다', () => {
    expect(priceListChangeRows(list(), list())).toEqual([]);
  });
});
