import { isOpenForBusiness } from './store-open';

describe('isOpenForBusiness — 화면의 영업중 (ORD-07)', () => {
  const now = new Date('2026-12-23T03:00:00.000Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it.each([
    ['신호가 지금', 0, true],
    ['신호가 정확히 60초 전', 60_000, true],
    ['신호가 60초 1ms 전', 60_001, false],
  ])('주문받기 ON · %s → %s', (_, ms, open) => {
    expect(
      isOpenForBusiness(
        { isAcceptingOrders: true, lastHeartbeatAt: ago(ms) },
        now,
      ),
    ).toBe(open);
  });

  it('주문받기 OFF 면 신호가 있어도 준비중', () => {
    expect(
      isOpenForBusiness(
        { isAcceptingOrders: false, lastHeartbeatAt: now },
        now,
      ),
    ).toBe(false);
  });

  it('신호가 한 번도 없거나 설정 행이 없으면 준비중', () => {
    expect(
      isOpenForBusiness(
        { isAcceptingOrders: true, lastHeartbeatAt: null },
        now,
      ),
    ).toBe(false);
    expect(isOpenForBusiness(null, now)).toBe(false);
  });
});
