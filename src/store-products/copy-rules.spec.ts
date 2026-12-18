import { copySchedules, type CopySourceRow } from './copy-rules';

const row = (over: Partial<CopySourceRow> = {}): CopySourceRow => ({
  listRole: 'PERIOD',
  productListId: 6,
  productListName: '겨울',
  startDate: new Date('2026-12-20T00:00:00Z'),
  endDate: new Date('2026-12-31T00:00:00Z'),
  generalPriceListId: 11,
  promotionPriceListId: 12,
  ...over,
});
const base = (over: Partial<CopySourceRow> = {}) =>
  row({
    listRole: 'DEFAULT',
    startDate: null,
    endDate: null,
    ...over,
  });
const STANDARD = 5;
const copy = (source: CopySourceRow[], mapped: number[]) =>
  copySchedules(source, new Set(mapped), STANDARD);
const strip = (r: CopySourceRow) => {
  const copied: Partial<CopySourceRow> = { ...r };
  delete copied.productListName;
  return copied;
};

describe('copySchedules', () => {
  it('표준 상품 리스트 줄은 매핑이 없어도 늘 복사한다', () => {
    const source = [
      base({
        productListId: STANDARD,
        productListName: '표준',
        generalPriceListId: null,
      }),
      row({ productListId: STANDARD, productListName: '표준' }),
    ];
    expect(copy(source, [])).toEqual({
      rows: source.map(strip),
      skipped: [],
    });
  });

  it('대상에 매핑된 리스트의 줄은 가격 리스트까지 그대로 복사한다', () => {
    const source = [base({ productListId: 7 }), row()];
    expect(copy(source, [6, 7])).toEqual({
      rows: source.map(strip),
      skipped: [],
    });
  });

  it('매핑되지 않은 기간 줄은 빼고 skipped 에 적는다', () => {
    const source = [base({ productListId: STANDARD }), row()];
    expect(copy(source, [])).toEqual({
      rows: [strip(source[0])],
      skipped: [
        {
          productListName: '겨울',
          listRole: 'PERIOD',
          startDate: '2026-12-20',
          endDate: '2026-12-31',
        },
      ],
    });
  });

  it('매핑되지 않은 기본 줄은 표준 · 가격 비움으로 바꾸고 skipped 에 적는다', () => {
    expect(
      copy([base({ productListId: 7, productListName: '봄' })], []),
    ).toEqual({
      rows: [
        {
          listRole: 'DEFAULT',
          productListId: STANDARD,
          startDate: null,
          endDate: null,
          generalPriceListId: null,
          promotionPriceListId: null,
        },
      ],
      skipped: [
        {
          productListName: '봄',
          listRole: 'DEFAULT',
          startDate: null,
          endDate: null,
        },
      ],
    });
  });

  it('기본 줄이 없는 옛 데이터는 표준 기본 줄을 넣는다 — 빠진 것이 아니다', () => {
    expect(copy([], [])).toEqual({
      rows: [
        {
          listRole: 'DEFAULT',
          productListId: STANDARD,
          startDate: null,
          endDate: null,
          generalPriceListId: null,
          promotionPriceListId: null,
        },
      ],
      skipped: [],
    });
  });
});
