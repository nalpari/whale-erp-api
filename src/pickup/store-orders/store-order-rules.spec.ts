import {
  judgeStoreAction,
  maskCustomerName,
  nextUpdatedAt,
  type StoreAction,
} from './store-order-rules';

const PICKED_UP_AT = new Date('2026-12-16T05:00:00.000Z');
const after = (ms: number) => new Date(PICKED_UP_AT.getTime() + ms);
const order = (status: string, pickedUpAt: Date | null = null) =>
  ({ status, pickedUpAt }) as Parameters<typeof judgeStoreAction>[1];

const ACTIONS: StoreAction[] = [
  'ACCEPT',
  'READY',
  'PICKUP',
  'UNDO_PICKUP',
  'REJECT',
  'CANCEL',
  'REMAKE',
];
// S-SYCHNG 「요청별 허용 상태」
const ALLOWED: Record<string, StoreAction[]> = {
  WAITING_ACCEPTANCE: ['ACCEPT', 'REJECT'],
  PREPARING: ['READY', 'CANCEL'],
  READY: ['PICKUP', 'CANCEL', 'REMAKE'],
  PICKED_UP: ['UNDO_PICKUP', 'CANCEL', 'REMAKE'],
};

describe('매장 요청 판정 (S-SYCHNG)', () => {
  for (const [status, allowed] of Object.entries(ALLOWED))
    for (const action of ACTIONS) {
      const ok = allowed.includes(action);
      it(`${status} 에서 ${action} 은 ${ok ? '받는다' : '이미 처리됨으로 거절한다'}`, () => {
        const pickedUpAt = status === 'PICKED_UP' ? PICKED_UP_AT : null;
        expect(
          judgeStoreAction(action, order(status, pickedUpAt), PICKED_UP_AT),
        ).toBe(ok ? null : 'ORDER_ALREADY_PROCESSED');
      });
    }

  it.each(ACTIONS)('취소된 주문은 %s 를 받지 않는다', (action) => {
    expect(
      judgeStoreAction(action, order('CUSTOMER_CANCELED'), PICKED_UP_AT),
    ).toBe('CUSTOMER_ALREADY_CANCELED');
    expect(
      judgeStoreAction(action, order('STORE_CANCELED'), PICKED_UP_AT),
    ).toBe('ORDER_ALREADY_CANCELED');
  });

  it('완료 취소는 픽업 시각에서 10초까지 받는다', () => {
    const o = order('PICKED_UP', PICKED_UP_AT);
    expect(judgeStoreAction('UNDO_PICKUP', o, after(10_000))).toBeNull();
    expect(judgeStoreAction('UNDO_PICKUP', o, after(10_001))).toBe(
      'PICKUP_UNDO_EXPIRED',
    );
  });

  it.each(['CANCEL', 'REMAKE'] as const)(
    '%s 는 픽업 시각 + 30분까지 받는다',
    (action) => {
      const o = order('PICKED_UP', PICKED_UP_AT);
      expect(judgeStoreAction(action, o, after(30 * 60_000))).toBeNull();
      expect(judgeStoreAction(action, o, after(30 * 60_000 + 1))).toBe(
        'CLAIM_DEADLINE_PASSED',
      );
    },
  );
});

describe('nextUpdatedAt', () => {
  it('지금이 앞 값보다 늦으면 지금이다', () => {
    expect(nextUpdatedAt(PICKED_UP_AT, after(5))).toEqual(after(5));
  });
  it('같은 밀리초거나 시계가 뒤로 가도 앞 값보다 늦다', () => {
    expect(nextUpdatedAt(PICKED_UP_AT, after(0))).toEqual(after(1));
    expect(nextUpdatedAt(PICKED_UP_AT, after(-500))).toEqual(after(1));
  });
});

describe('maskCustomerName', () => {
  it.each([
    ['박민준', '박*준'],
    ['남궁민수', '남**수'],
    ['이준', '이*'],
    ['준', '*'],
  ])('%s → %s', (name, masked) => {
    expect(maskCustomerName(name)).toBe(masked);
  });
});
