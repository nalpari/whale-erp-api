import {
  priceOf,
  visibilityOf,
  type VisibilityInput,
} from './store-visibility';

const ok: VisibilityInput = {
  isProductActive: true,
  list: { isStandard: false, isActive: true, isDeleted: false },
  isTargetStore: true,
  isCategoryUsed: true,
  liveCategoryCount: 1,
  hqLiveCategoryCount: 1,
  offServices: [],
  serviceCount: 5,
};

describe('visibilityOf', () => {
  it('모두 맞으면 VISIBLE', () => {
    expect(visibilityOf(ok)).toEqual({
      state: 'VISIBLE',
      reasons: [],
      offServices: [],
    });
  });

  it.each([
    ['상품 비활성', { isProductActive: false }, 'PRODUCT_INACTIVE'],
    ['리스트 없음', { list: null }, 'LIST_INACTIVE'],
    [
      '리스트 비활성',
      { list: { isStandard: false, isActive: false, isDeleted: false } },
      'LIST_INACTIVE',
    ],
    [
      '리스트 삭제',
      { list: { isStandard: false, isActive: true, isDeleted: true } },
      'LIST_INACTIVE',
    ],
    ['대상 점포 아님', { isTargetStore: false }, 'NOT_TARGET_STORE'],
    [
      '본사 분류 0',
      { hqLiveCategoryCount: 0, liveCategoryCount: 0 },
      'UNCATEGORIZED',
    ],
    ['점포 통과 0', { liveCategoryCount: 0 }, 'CATEGORY_OFF_AT_STORE'],
  ] as const)('%s → HIDDEN', (_name, patch, reason) => {
    const v = visibilityOf({ ...ok, ...patch });
    expect(v.state).toBe('HIDDEN');
    expect(v.reasons).toEqual([reason]);
  });

  it('카테고리를 쓰지 않으면 분류가 0 이어도 이유가 없다', () => {
    const v = visibilityOf({
      ...ok,
      isCategoryUsed: false,
      liveCategoryCount: 0,
      hqLiveCategoryCount: 0,
    });
    expect(v).toEqual({ state: 'VISIBLE', reasons: [], offServices: [] });
  });

  it('채널을 모두 끄면 이유 없이 HIDDEN', () => {
    const off = ['A', 'B', 'C', 'D', 'E'];
    expect(visibilityOf({ ...ok, offServices: off })).toEqual({
      state: 'HIDDEN',
      reasons: [],
      offServices: off,
    });
  });

  it('채널 하나만 끄면 PARTIAL', () => {
    expect(visibilityOf({ ...ok, offServices: ['A'] }).state).toBe('PARTIAL');
  });

  it('이유가 여럿이면 모두 담는다', () => {
    const v = visibilityOf({
      ...ok,
      isProductActive: false,
      isTargetStore: false,
    });
    expect(v.reasons).toEqual(['PRODUCT_INACTIVE', 'NOT_TARGET_STORE']);
  });
});

describe('priceOf', () => {
  it('0 은 무료로 다음 순위로 넘기지 않는다', () => {
    expect(priceOf([null, 0], 3000)).toBe(0);
  });
  it('모두 비면 표준가격', () => {
    expect(priceOf([undefined, null], 3000)).toBe(3000);
  });
  it('앞 순위가 먼저', () => {
    expect(priceOf([4000, 3500], 3000)).toBe(4000);
  });
});
