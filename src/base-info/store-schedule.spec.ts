import { covers, isBaseChain, pickOnDate } from './store-schedule';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const row = (
  productListScheduleId: number,
  listRole: 'DEFAULT' | 'PERIOD',
  startDate: string | null,
  endDate: string | null,
) => ({
  productListScheduleId,
  listRole,
  startDate: startDate ? d(startDate) : null,
  endDate: endDate ? d(endDate) : null,
});

describe('점포 적용 날짜 규칙', () => {
  it('비어 있는 날짜는 그쪽으로 열려 있다', () => {
    expect(covers(row(1, 'DEFAULT', null, null), d('2026-12-24'))).toBe(true);
    expect(covers(row(1, 'DEFAULT', null, '2026-12-24'), d('2026-12-25'))).toBe(
      false,
    );
    expect(covers(row(1, 'DEFAULT', '2026-12-25', null), d('2026-12-24'))).toBe(
      false,
    );
  });

  it('익일부터 복사한 날 — 오늘은 오늘 끝나는 기본, 익일부터는 새 기본', () => {
    const rows = [
      row(1, 'DEFAULT', null, '2026-12-24'),
      row(2, 'DEFAULT', '2026-12-25', null),
    ];
    expect(pickOnDate(rows, d('2026-12-24'))?.productListScheduleId).toBe(1);
    expect(pickOnDate(rows, d('2026-12-25'))?.productListScheduleId).toBe(2);
  });

  it('기간 줄이 기본보다 먼저, 겹치면 늦게 시작한 기간', () => {
    const rows = [
      row(1, 'DEFAULT', null, null),
      row(2, 'PERIOD', '2026-12-20', '2026-12-31'),
      row(3, 'PERIOD', '2026-12-24', '2026-12-26'),
    ];
    expect(pickOnDate(rows, d('2026-12-24'))?.productListScheduleId).toBe(3);
    expect(pickOnDate(rows, d('2027-01-01'))?.productListScheduleId).toBe(1);
  });

  it('기본 줄은 빈틈 · 겹침 없이 이어지고 마지막은 종료일이 없다', () => {
    expect(isBaseChain([row(1, 'DEFAULT', null, null)])).toBe(true);
    expect(isBaseChain([])).toBe(true);
    expect(
      isBaseChain([
        row(2, 'DEFAULT', '2026-12-25', null),
        row(1, 'DEFAULT', null, '2026-12-24'),
        row(3, 'PERIOD', '2026-12-01', '2026-12-31'),
      ]),
    ).toBe(true);
    // 빈틈
    expect(
      isBaseChain([
        row(1, 'DEFAULT', null, '2026-12-23'),
        row(2, 'DEFAULT', '2026-12-25', null),
      ]),
    ).toBe(false);
    // 겹침
    expect(
      isBaseChain([
        row(1, 'DEFAULT', null, '2026-12-25'),
        row(2, 'DEFAULT', '2026-12-25', null),
      ]),
    ).toBe(false);
    // 마지막 줄이 끝남
    expect(isBaseChain([row(1, 'DEFAULT', null, '2026-12-24')])).toBe(false);
  });
});
