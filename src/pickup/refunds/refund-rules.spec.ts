import { nextAttemptOf } from './refund-rules';

describe('nextAttemptOf (ORD-19)', () => {
  const MINUTE = 60_000;
  const first = new Date('2026-12-17T01:00:00.000Z');
  const after = (minutes: number) =>
    new Date(first.getTime() + minutes * MINUTE);

  it.each([
    [1, 1],
    [2, 5],
    [3, 30],
    [4, 60],
    [20, 60],
  ])('%i번째 실패면 %i분 뒤에 다시 한다', (attempt, minutes) => {
    expect(nextAttemptOf(attempt, first, first)).toEqual(after(minutes));
  });

  it('처음 실패한 때부터 24시간이 지나면 다시 하지 않는다', () => {
    const day = 24 * 60;
    expect(nextAttemptOf(25, first, after(day - 1))).toEqual(after(day + 59));
    expect(nextAttemptOf(26, first, after(day))).toBeNull();
  });
});
