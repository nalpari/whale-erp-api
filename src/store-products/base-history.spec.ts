import { baseHistoryPlan, sameBase } from './base-history';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const row = (id: number, start: string | null, end: string) => ({
  productListScheduleHistoryId: id,
  startDate: start ? d(start) : null,
  endDate: d(end),
});

describe('baseHistoryPlan', () => {
  it('이력이 없으면 지금 기본을 처음부터 전날까지로 저장한다', () => {
    expect(baseHistoryPlan([], d('2026-12-23'))).toEqual({
      trim: null,
      deleteIds: [],
      insert: { startDate: null, endDate: d('2026-12-22') },
    });
  });

  it('앞 이력이 있으면 그 다음 날부터 전날까지로 저장한다', () => {
    expect(
      baseHistoryPlan([row(1, null, '2026-11-30')], d('2026-12-23')).insert,
    ).toEqual({ startDate: d('2026-12-01'), endDate: d('2026-12-22') });
  });

  it('오늘 이미 바꿨으면(이력이 어제까지) 더 저장하지 않는다', () => {
    expect(
      baseHistoryPlan([row(1, null, '2026-12-22')], d('2026-12-23')),
    ).toEqual({ trim: null, deleteIds: [], insert: null });
  });

  it('익일부터 복사한 날 오늘부터 바꾸면 그 이력을 어제까지로 줄인다', () => {
    expect(
      baseHistoryPlan(
        [row(1, null, '2026-11-30'), row(2, '2026-12-01', '2026-12-23')],
        d('2026-12-23'),
      ),
    ).toEqual({
      trim: { id: 2, endDate: d('2026-12-22') },
      deleteIds: [],
      insert: null,
    });
  });

  it('줄인 이력 뒤의 이력은 지운다', () => {
    expect(
      baseHistoryPlan(
        [row(2, null, '2026-12-23'), row(3, '2026-12-24', '2026-12-24')],
        d('2026-12-23'),
      ).deleteIds,
    ).toEqual([3]);
  });
});

describe('sameBase', () => {
  it('상품 리스트 · 가격 리스트가 모두 같아야 같다', () => {
    const a = {
      productListId: 1,
      generalPriceListId: 2,
      promotionPriceListId: null,
    };
    expect(sameBase(a, { ...a })).toBe(true);
    expect(sameBase(a, { ...a, generalPriceListId: 3 })).toBe(false);
  });
});
