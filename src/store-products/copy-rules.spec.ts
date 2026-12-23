import {
  applyFromDate,
  copySchedules,
  dayBefore,
  fromDate,
  type CopySourceRow,
} from './copy-rules';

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

describe('fromDate — 적용 시작일부터 옮긴다(2026-12-23)', () => {
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const today = d('2026-12-23');
  const period = (startDate: string, endDate: string) => ({
    listRole: 'PERIOD' as const,
    startDate: d(startDate),
    endDate: d(endDate),
  });
  const base = { listRole: 'DEFAULT' as const, startDate: null, endDate: null };

  it('오늘부터 — 끝난 기간은 빼고, 걸친 기간은 오늘부터, 기본 · 예정은 그대로', () => {
    expect(
      fromDate(
        [
          base,
          period('2026-12-05', '2026-12-20'),
          period('2026-12-21', '2027-01-05'),
          period('2027-01-16', '2027-01-28'),
        ],
        applyFromDate('TODAY', today),
      ),
    ).toEqual([
      base,
      period('2026-12-23', '2027-01-05'),
      period('2027-01-16', '2027-01-28'),
    ]);
  });

  it('익일부터 — 오늘 끝나는 기간도 빼고, 걸친 기간은 익일부터', () => {
    const from = applyFromDate('TOMORROW', today);
    expect(from).toEqual(d('2026-12-24'));
    expect(dayBefore(from)).toEqual(today);
    expect(
      fromDate(
        [
          period('2026-12-10', '2026-12-23'),
          period('2026-12-21', '2027-01-05'),
        ],
        from,
      ),
    ).toEqual([period('2026-12-24', '2027-01-05')]);
  });
});
