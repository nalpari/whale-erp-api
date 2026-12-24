import { toKstIso } from './to-kst-iso';

describe('toKstIso', () => {
  it('UTC 값을 +09:00 으로 쓰고 밀리초를 늘 포함한다', () => {
    expect(toKstIso(new Date('2026-12-23T06:30:00.000Z'))).toBe(
      '2026-12-23T15:30:00.000+09:00',
    );
  });

  it('한국 0시 경계에서 날짜가 넘어간다', () => {
    expect(toKstIso(new Date('2026-12-23T14:59:59.999Z'))).toBe(
      '2026-12-23T23:59:59.999+09:00',
    );
    expect(toKstIso(new Date('2026-12-23T15:00:00.000Z'))).toBe(
      '2026-12-24T00:00:00.000+09:00',
    );
  });
});
