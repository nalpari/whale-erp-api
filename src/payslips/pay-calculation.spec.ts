import { Weekday } from '@prisma/client';
import {
  addDay,
  calculatePay as rawCalculatePay,
  ContractTerms,
  employedDaysIn,
  hoursText,
  isEmployedOn,
  mondayOf,
  monthDaysOf,
  roundDiv,
  PayInput,
  PayResult,
  repriceOvertime,
  weekStats,
} from './pay-calculation';

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

/**
 * 불변식(PAY-23, WHALEERP-794) — 파트타이머 세 금액은 일자별 근무 내역 줄의 합이다. 날짜 줄은 금액 = 기본분 + 연장분, 0 ≤ 연장 분 ≤ 근무 분.
 * 주 줄은 앞 달 연장 분 0 ⇔ 그 시급 null(그때 금액 0), 주휴 지급 ⇔ 주휴 시급 있음(미지급이면 금액 · 기준 분 · 앞 달 근무 분 0), 기준 분 ≤ 40시간,
 * 주 시작은 월요일. 날짜 · 주는 겹치지 않고, 날짜 줄은 모두 어느 주에 들며, 주 근무 분 = 그 주 날짜 줄 합. 분 · 금액은 0 이상.
 * 정직원 · 세 금액 미계산이면 내역이 없다. 이 파일의 모든 calculatePay 호출에서 단언한다.
 */
function expectInvariant(input: PayInput, r: PayResult) {
  if (input.employmentType !== 'PART_TIME' || r.basePay === null) {
    expect(r.breakdown).toBeNull();
    return;
  }
  const b = r.breakdown!;
  expect(r.basePay).toBe(sum(b.days.map((d) => d.baseAmount)));
  expect(r.overtimePay).toBe(
    sum(b.days.map((d) => d.overtimeAmount)) +
      sum(b.weeks.map((w) => w.priorMonthOvertimeAmount)),
  );
  expect(r.weeklyHolidayPay).toBe(
    sum(b.weeks.map((w) => w.weeklyHolidayAmount)),
  );
  const nonNegative = (row: object) => {
    for (const [key, value] of Object.entries(row))
      if (typeof value === 'number')
        expect([key, value >= 0]).toEqual([key, true]);
  };
  for (const d of b.days) {
    nonNegative(d);
    expect(d.amount).toBe(d.baseAmount + d.overtimeAmount);
    expect(d.overtimeMinutes).toBeGreaterThanOrEqual(0);
    expect(d.overtimeMinutes).toBeLessThanOrEqual(d.workedMinutes);
    expect(
      d.workDate >= input.periodStart && d.workDate <= input.periodEnd,
    ).toBe(true);
  }
  expect(b.weeks.length).toBeGreaterThan(0);
  const mondays = b.weeks.map((w) => w.weekStartDate);
  expect(new Set(b.days.map((d) => d.workDate)).size).toBe(b.days.length);
  expect(new Set(mondays).size).toBe(mondays.length);
  for (const d of b.days) expect(mondays).toContain(mondayOf(d.workDate));
  for (const w of b.weeks) {
    nonNegative(w);
    expect(mondayOf(w.weekStartDate)).toBe(w.weekStartDate);
    expect(w.workedMinutes).toBe(
      sum(
        b.days
          .filter((d) => mondayOf(d.workDate) === w.weekStartDate)
          .map((d) => d.workedMinutes),
      ),
    );
    expect(w.priorMonthOvertimeMinutes === 0).toBe(
      w.priorMonthOvertimeHourlyWage === null,
    );
    if (w.priorMonthOvertimeMinutes === 0)
      expect(w.priorMonthOvertimeAmount).toBe(0);
    expect(w.weeklyHolidayStatus === 'PAID').toBe(
      w.weeklyHolidayHourlyWage !== null,
    );
    if (w.weeklyHolidayStatus !== 'PAID')
      expect([
        w.weeklyHolidayAmount,
        w.weeklyHolidayBaseMinutes,
        w.priorMonthWorkedMinutes,
      ]).toEqual([0, 0, 0]);
    expect(w.weeklyHolidayBaseMinutes).toBeLessThanOrEqual(2400);
  }
}

const calculatePay = (input: PayInput): PayResult => {
  const r = rawCalculatePay(input);
  expectInvariant(input, r);
  return r;
};

// 2026-10 — 10/1 은 목요일. 10월에 걸친 주: 9/28 · 10/5 · 10/12 · 10/19 · 10/26 주. 9/28 주는 9월 몫(9/28 ~ 30)만으로, 10/26 주는
// 10월 몫(10/26 ~ 31)만으로 주휴 조건을 채우면 그 달이 맡는다.
const PERIOD = { periodStart: '2026-10-01', periodEnd: '2026-10-31' };

/** from ~ to 에서 요일(0 일 ~ 6 토)이 맞는 날마다 minutes */
function days(from: string, to: string, weekdays: number[], minutes: number) {
  const out: Record<string, number> = {};
  for (let d = from; d <= to; d = addDay(d, 1))
    if (weekdays.includes(new Date(`${d}T00:00:00Z`).getUTCDay()))
      out[d] = minutes;
  return out;
}

/** 계약 하나짜리 입력 — 계약 조건 키(시급 · 계약 요일 · 계약 기간 등)를 덮으면 그 계약에 들어간다 */
type Over = Partial<Omit<PayInput, 'contracts'>> &
  Partial<Omit<ContractTerms, 'start' | 'end'>> & {
    contractStart?: string;
    contractEnd?: string | null;
    contracts?: ContractTerms[];
  };
function input(
  terms: ContractTerms,
  rest: Omit<PayInput, 'contracts'>,
  over: Over,
): PayInput {
  const {
    hourlyWage = terms.hourlyWage,
    baseHours = terms.baseHours,
    contractDays = terms.contractDays,
    includedOvertimeMinutes = terms.includedOvertimeMinutes,
    contractStart = terms.start,
    contractEnd = terms.end,
    contracts,
    ...others
  } = over;
  return {
    ...rest,
    ...others,
    contracts: contracts ?? [
      {
        start: contractStart,
        end: contractEnd,
        hourlyWage,
        baseHours,
        contractDays,
        includedOvertimeMinutes,
      },
    ],
  };
}

const partTimer = (over: Over = {}): PayInput =>
  input(
    {
      start: '2026-01-01',
      end: null,
      hourlyWage: 10_000,
      baseHours: null,
      contractDays: { MON: 300, WED: 300, FRI: 300 },
      includedOvertimeMinutes: 0,
    },
    {
      employmentType: 'PART_TIME',
      hiredDate: null,
      retiredDate: null,
      ...PERIOD,
      worked: days('2026-09-28', '2026-10-31', [1, 3, 5], 300),
      isPremiumApplied: true,
    },
    over,
  );

const fullTimer = (over: Over = {}): PayInput =>
  input(
    {
      start: '2026-01-01',
      end: null,
      hourlyWage: 10_030,
      baseHours: 209,
      contractDays: { MON: 480, TUE: 480, WED: 480, THU: 480, FRI: 480 },
      includedOvertimeMinutes: 0,
    },
    {
      employmentType: 'FULL_TIME',
      hiredDate: null,
      retiredDate: null,
      ...PERIOD,
      worked: days('2026-09-28', '2026-10-31', [1, 2, 3, 4, 5], 480),
      isPremiumApplied: true,
    },
    over,
  );

describe('calculatePay', () => {
  describe('파트타이머', () => {
    it('기본급은 근무 시간 × 시급, 주휴는 이 달이 맡은 개근 주마다 그 주 실근무 ÷ 5 × 시급', () => {
      // 10월 월 · 수 · 금 13일 × 5시간 = 65시간. 9/28 주는 9월 몫(월 · 수 10시간)이 15시간에 못 미쳐 10월이 주 전체로 맡고,
      // 10/26 주는 10월 몫(월 · 수 · 금 15시간)으로 채워 10월이 맡는다 — 개근 주 5개 × (실근무 15시간 ÷ 5 × 10,000 = 30,000)
      expect(calculatePay(partTimer())).toEqual({
        basePay: 650_000,
        weeklyHolidayPay: 150_000,
        overtimePay: 0,
        workedMinutes: 3_900,
        overtimeMinutes: 0,
        weeklyHolidayWeeks: 5,
        basis: {
          basePay: { minutes: 3_900, text: '65.0시간 × 10,000원' },
          weeklyHolidayPay: {
            minutes: 900,
            text: '5주 · 실근무(주 40시간까지) 75.0시간 ÷ 5 × 10,000원',
          },
          overtimePay: { minutes: 0, text: '0.0시간 × 10,000원 × 1.5배' },
        },
        // 일자별 근무 내역은 아래 「일자별 근무 내역(PAY-23)」에서 본다
        breakdown: expect.any(Object) as unknown,
      });
    });

    it('그 요일 소정근로시간을 넘긴 분은 연장 — 가산을 켜면 기본급에서 빼고 1.5배로 준다', () => {
      const input = partTimer();
      input.worked['2026-10-16'] = 420;
      const on = calculatePay(input);
      expect(on.overtimeMinutes).toBe(120);
      expect(on.basePay).toBe(650_000);
      expect(on.overtimePay).toBe(30_000);
    });

    it('가산을 끄면 연장근로수당을 가산 없이 1배로 준다(PAY-05)', () => {
      const input = partTimer({ isPremiumApplied: false });
      input.worked['2026-10-16'] = 420;
      const off = calculatePay(input);
      expect(off.overtimePay).toBe(20_000);
      expect(off.basePay).toBe(650_000);
      // 주휴는 가산을 꺼도 같다 — 연장(10/16 의 2시간)은 1배로 주더라도 주휴 실근무에 넣지 않는다(PAY-04 v237)
      expect(off.weeklyHolidayPay).toBe(5 * 30_000);
      expect(off.weeklyHolidayPay).toBe(
        calculatePay({ ...input, isPremiumApplied: true }).weeklyHolidayPay,
      );
    });

    it('계약하지 않은 요일의 근무는 전부 연장이다', () => {
      const input = partTimer();
      input.worked['2026-10-13'] = 180; // 화요일
      expect(calculatePay(input).overtimeMinutes).toBe(180);
    });

    it('소정근로일 하루라도 빠진 주는 주휴가 없고, 지각 · 조퇴나 퇴근 기록 없음(0 분)도 출근이다', () => {
      const input = partTimer();
      delete input.worked['2026-10-14'];
      input.worked['2026-10-21'] = 0;
      expect(calculatePay(input).weeklyHolidayWeeks).toBe(4);
    });

    it('주 전체가 계약 기간 안이어야 주휴를 센다', () => {
      expect(
        calculatePay(partTimer({ contractStart: '2026-10-01' }))
          .weeklyHolidayWeeks,
      ).toBe(4);
    });

    describe('달을 걸친 주(PAY-04, 2026-10-26)', () => {
      // 월 · 화 · 수 5시간 — 9/28 주는 9월 몫(9/28 ~ 30)만으로 15시간을 채운다
      const mtw = (over: Over = {}) =>
        partTimer({
          contractDays: { MON: 300, TUE: 300, WED: 300 },
          worked: days('2026-08-31', '2026-11-01', [1, 2, 3], 300),
          ...over,
        });

      it('앞 달 몫으로 주휴 조건을 채운 주는 앞 달이 맡는다', () => {
        // 9월: 8/31 주(9월 몫이 월요일뿐이라 9월이 주 전체로) · 9/7 · 9/14 · 9/21 · 9/28 주(9월 몫으로 채움)
        expect(
          calculatePay(
            mtw({ periodStart: '2026-09-01', periodEnd: '2026-09-30' }),
          ).weeklyHolidayWeeks,
        ).toBe(5);
        // 10월: 9/28 주는 9월이 맡아 빼고 10/5 · 10/12 · 10/19 · 10/26 주
        expect(calculatePay(mtw()).weeklyHolidayWeeks).toBe(4);
      });

      it('앞 달 몫으로 못 채운 주는 다음 달이 주 전체로 본다 — 앞 달 몫의 결근도 다음 달 주휴를 막는다', () => {
        const input = partTimer();
        delete input.worked['2026-09-30'];
        expect(calculatePay(input).weeklyHolidayWeeks).toBe(4);
      });
    });

    it('정직원이 아니면 월 고정 연장근로(포괄)를 빼지 않는다', () => {
      const input = partTimer({ includedOvertimeMinutes: 600 });
      input.worked['2026-10-16'] = 420;
      expect(calculatePay(input).overtimePay).toBe(30_000);
    });

    describe('주휴 금액은 그 주 실근무에서 연장을 뺀 시간으로(PAY-05 v234 · PAY-04 v237, 2026-10-28 · 29 재영 — 노무사 답 질문 1)', () => {
      it('계약 소정근로시간을 넘긴 시간(연장)은 주휴 금액에 넣지 않는다 — 계약하지 않은 요일 · 계약 요일의 초과 모두', () => {
        const input = partTimer();
        input.worked['2026-10-13'] = 300; // 10/12 주 화요일(계약 없는 요일) 5시간 — 전부 연장
        input.worked['2026-10-19'] = 420; // 10/19 주 월요일 7시간 — 계약 5시간을 넘긴 2시간은 연장
        const r = calculatePay(input);
        expect(r.weeklyHolidayWeeks).toBe(5);
        // 다섯 주 모두 연장을 빼면 계약 소정 15시간 ÷ 5 × 10,000
        expect(r.weeklyHolidayPay).toBe(5 * 30_000);
        // 뺀 시간은 연장근로수당으로 받는다(7시간 × 10,000 × 1.5)
        expect(r.overtimePay).toBe(105_000);
      });

      it('덜 일한 주(지각 · 조퇴, 퇴근 기록 없음 0 분)는 그만큼 줄어든다 — 개근이면 주휴 대상', () => {
        const input = partTimer();
        input.worked['2026-10-14'] = 120; // 10/12 주 수요일 2시간만 — 그 주 실근무 12시간
        input.worked['2026-10-21'] = 0; // 10/19 주 수요일 퇴근 기록 없음 — 그 주 실근무 10시간
        const r = calculatePay(input);
        expect(r.weeklyHolidayWeeks).toBe(5);
        expect(r.weeklyHolidayPay).toBe(3 * 30_000 + 24_000 + 20_000);
      });

      it('하루 8시간을 넘긴 시간은 주휴에 넣지 않는다 — 9시간 계약이어도 하루 8시간까지', () => {
        const r = calculatePay(
          partTimer({
            contractDays: { MON: 540, WED: 540, FRI: 540 },
            worked: days('2026-09-28', '2026-10-31', [1, 3, 5], 540),
          }),
        );
        // 9/28 주는 9월 몫(월 · 수 18시간)으로 채워 9월이 맡는다 — 10월은 10/5 ~ 10/26 주 4개. 주 27시간이라 주 40시간 상한에 닿지 않고,
        // 하루 1시간씩 연장을 빼 24시간 ÷ 5 × 10,000 = 48,000(하루 8시간 상한이 없으면 54,000)
        expect(r.weeklyHolidayWeeks).toBe(4);
        expect(r.weeklyHolidayPay).toBe(4 * 48_000);
        // 뺀 1시간씩은 연장 — 10월의 월 · 수 · 금 13일
        expect(r.overtimeMinutes).toBe(13 * 60);
      });

      it('하루 연장을 빼고도 40시간을 넘는 주는 40시간에서 멈춘다(8시간 × 시급)', () => {
        const r = calculatePay(
          partTimer({
            contractDays: {
              MON: 480,
              TUE: 480,
              WED: 480,
              THU: 480,
              FRI: 480,
              SAT: 480,
            },
            worked: days('2026-09-28', '2026-10-31', [1, 2, 3, 4, 5, 6], 480),
          }),
        );
        // 10/5 ~ 10/26 주 4개 — 하루 연장 없이 48시간, 40시간 상한으로 8 × 10,000. 넘긴 8시간은 주 40시간 연장
        expect(r.weeklyHolidayWeeks).toBe(4);
        expect(r.weeklyHolidayPay).toBe(4 * 80_000);
      });

      it('달을 걸친 주를 이 달이 주 전체로 맡으면 앞 달 몫의 실근무도 센다', () => {
        const input = partTimer();
        input.worked['2026-09-28'] = 120; // 9/28 주(앞 달 몫 10시간이라 10월이 주 전체로 맡음) 월요일 2시간만 — 그 주 12시간
        expect(calculatePay(input).weeklyHolidayPay).toBe(4 * 30_000 + 24_000);
      });

      it('달을 걸친 주를 앞 달이 맡으면 앞 달 날의 실근무만 센다 — 다음 달이 보충하지 않는다(PAY-04 v237)', () => {
        const fullWeek = (over: Over) =>
          partTimer({
            contractDays: { MON: 480, TUE: 480, WED: 480, THU: 480, FRI: 480 },
            worked: days('2026-08-31', '2026-10-31', [1, 2, 3, 4, 5], 480),
            ...over,
          });
        // 9월: 9/28 주는 9월 몫(월 ~ 수 24시간)으로 채워 9월이 맡는다 — 24 ÷ 5 × 10,000 = 48,000(10/1 · 2 는 넣지 않는다)
        const sep = calculatePay(
          fullWeek({ periodStart: '2026-09-01', periodEnd: '2026-09-30' }),
        );
        expect(sep.weeklyHolidayWeeks).toBe(5);
        expect(sep.weeklyHolidayPay).toBe(4 * 80_000 + 48_000);
        // 10월: 9/28 주는 빼고 10/5 ~ 10/26 주 4개 — 10/1 · 2 의 16시간은 어느 명세서의 주휴에도 들어가지 않는다
        const oct = calculatePay(fullWeek({}));
        expect(oct.weeklyHolidayWeeks).toBe(4);
        expect(oct.weeklyHolidayPay).toBe(4 * 80_000);
      });
    });

    it('1주 소정근로시간이 15시간 미만이면 주휴가 없다', () => {
      const r = calculatePay(
        partTimer({ contractDays: { MON: 300, WED: 300, FRI: 270 } }),
      );
      expect(r.weeklyHolidayPay).toBe(0);
      expect(r.weeklyHolidayWeeks).toBe(0);
    });
  });

  describe('정직원', () => {
    it('기본급은 시급 × 월 기본시간, 주휴는 기본급에 들어 있어 0', () => {
      expect(calculatePay(fullTimer())).toMatchObject({
        basePay: 2_096_270,
        weeklyHolidayPay: 0,
        overtimePay: 0,
      });
    });

    it('연장은 하루 8시간 · 주 40시간을 넘긴 분 — 같은 시간은 한 번만', () => {
      const input = fullTimer();
      input.worked['2026-10-14'] = 600; // 하루 +2시간
      input.worked['2026-10-17'] = 480; // 토요일 — 주 48시간
      const r = calculatePay(input);
      expect(r.overtimeMinutes).toBe(600);
      expect(r.overtimePay).toBe(150_450);
    });

    it('달을 걸친 주의 주 40시간 — 앞 달이 맡은 주는 앞 달이 센 만큼을 빼고 다음 달이 센다', () => {
      // 9/28 주: 9월 몫(9/28 ~ 30, 24시간)으로 주휴 조건을 채워 9월이 맡았고 9월 몫은 40시간 아래. 10/3(토) 8시간을 더해
      // 주 48시간 — 넘친 8시간을 10월이 센다
      const input = fullTimer();
      input.worked['2026-10-03'] = 480;
      expect(calculatePay(input).overtimeMinutes).toBe(480);
    });

    it('가산을 끄면 연장근로수당을 1배로 준다(PAY-05)', () => {
      const input = fullTimer({ isPremiumApplied: false });
      input.worked['2026-10-14'] = 600;
      expect(calculatePay(input).overtimePay).toBe(20_060);
    });

    it('연장근로수당은 근로계약 월 고정 연장근로(포괄)를 넘긴 분만 준다(PAY-04)', () => {
      const input = fullTimer({ includedOvertimeMinutes: 300 });
      input.worked['2026-10-14'] = 600; // 하루 +2시간
      input.worked['2026-10-17'] = 480; // 주 +8시간 — 연장 10시간 가운데 5시간은 포괄
      const r = calculatePay(input);
      expect(r.overtimeMinutes).toBe(600);
      expect(r.overtimePay).toBe(75_225);
    });

    it('급여 기간 중간에 입사 · 퇴사하면 기본급을 역일로 일할한다(PAY-22)', () => {
      // 2,096,270 × 16/31 · × 15/31
      expect(calculatePay(fullTimer({ hiredDate: '2026-10-16' })).basePay).toBe(
        1_081_946,
      );
      expect(
        calculatePay(fullTimer({ retiredDate: '2026-10-15' })).basePay,
      ).toBe(1_014_324);
      expect(calculatePay(fullTimer({ hiredDate: '2026-09-01' })).basePay).toBe(
        2_096_270,
      );
    });

    it('재직 역일(isEmployedOn · employedDaysIn) — 입사일 앞 · 퇴직일 뒤가 아닌 날, 비면 그쪽은 자르지 않는다. 세 수당 일할(결정 기록 17)과 같은 판정', () => {
      expect(isEmployedOn('2026-10-16', '2026-10-16', null)).toBe(true);
      expect(isEmployedOn('2026-10-15', '2026-10-16', null)).toBe(false);
      expect(isEmployedOn('2026-10-15', null, '2026-10-15')).toBe(true);
      expect(isEmployedOn('2026-10-16', null, '2026-10-15')).toBe(false);
      expect(employedDaysIn('2026-10-01', '2026-10-31', null, null)).toBe(31);
      // 위 기본급 일할과 같은 날 수 — 16 · 15
      expect(
        employedDaysIn('2026-10-01', '2026-10-31', '2026-10-16', null),
      ).toBe(16);
      expect(
        employedDaysIn('2026-10-01', '2026-10-31', null, '2026-10-15'),
      ).toBe(15);
      // 기간 밖 입사 · 퇴직은 자르지 않는다 · 기간 전에 퇴직했으면 0
      expect(
        employedDaysIn('2026-12-20', '2026-12-31', '2026-11-01', '2026-12-25'),
      ).toBe(6);
      expect(
        employedDaysIn('2026-12-20', '2026-12-31', null, '2026-12-10'),
      ).toBe(0);
      expect(monthDaysOf('2026-12-20')).toBe(31);
      expect(monthDaysOf('2026-11-16')).toBe(30);
    });

    it('월 고정 연장근로(포괄)도 기본급처럼 재직 역일로 일할한다 — 달 중간 퇴사면 포괄이 줄어 넘긴 분을 준다', () => {
      // 10/15 퇴사 · 포괄 600 분 → 600 × 15/31 분. 10/12 ~ 15 하루 +2시간씩 연장 480 분
      const input = fullTimer({
        includedOvertimeMinutes: 600,
        retiredDate: '2026-10-15',
      });
      for (const d of ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15'])
        input.worked[d] = 600;
      expect(calculatePay(input).overtimePay).toBe(
        Math.round(((480 - (600 * 15) / 31) / 60) * 10_030 * 1.5),
      );
    });

    it('월 기본시간이 없으면 기본급을 계산하지 않는다', () => {
      expect(calculatePay(fullTimer({ baseHours: null })).basePay).toBeNull();
    });
  });

  describe('기간 중 계약 변경 — 날마다 그날 효력이 있는 계약으로(2026-10-26)', () => {
    /** 늦게 시작한 것부터 — 10/15 까지 A, 10/16 부터 B */
    const terms = (
      over: Partial<ContractTerms>,
      base: ContractTerms,
    ): ContractTerms => ({ ...base, ...over });
    const PART: ContractTerms = {
      start: '2026-01-01',
      end: '2026-10-15',
      hourlyWage: 10_000,
      baseHours: null,
      contractDays: { MON: 300, WED: 300, FRI: 300 },
      includedOvertimeMinutes: 0,
    };

    it('파트타이머 시급이 달 중간에 바뀌면 기본급 · 주휴를 그날(그 주 마지막 날) 계약 시급으로', () => {
      const r = calculatePay(
        partTimer({
          contracts: [
            terms({ start: '2026-10-16', end: null, hourlyWage: 12_000 }, PART),
            PART,
          ],
        }),
      );
      // 기본급: 10/2 ~ 10/14 의 6일 × 5시간 × 10,000 + 10/16 ~ 10/30 의 7일 × 5시간 × 12,000
      expect(r.basePay).toBe(300_000 + 420_000);
      // 주휴: 9/28 · 10/5 주는 A(30,000), 10/12 주(일요일 10/18 이 B) · 10/19 · 10/26 주는 B(36,000)
      expect(r.weeklyHolidayWeeks).toBe(5);
      expect(r.weeklyHolidayPay).toBe(2 * 30_000 + 3 * 36_000);
    });

    it('고용형태가 다른 계약이 섞이면 기본급 · 주휴 · 연장을 계산하지 않는다(null — 관리자가 넣는다, PR #159 리뷰)', () => {
      const r = calculatePay(
        partTimer({
          contracts: [terms({ start: '2026-10-16', end: null }, PART), PART],
          isEmploymentMixed: true,
        }),
      );
      expect([r.basePay, r.weeklyHolidayPay, r.overtimePay]).toEqual([
        null,
        null,
        null,
      ]);
    });

    it('파트타이머 연장은 그날 계약의 소정근로시간 · 시급으로', () => {
      const input = partTimer({
        contracts: [
          terms(
            {
              start: '2026-10-16',
              end: null,
              hourlyWage: 12_000,
              contractDays: { MON: 360, WED: 360, FRI: 360 },
            },
            PART,
          ),
          PART,
        ],
      });
      input.worked['2026-10-14'] = 420; // A — 5시간 넘긴 2시간
      input.worked['2026-10-21'] = 420; // B — 6시간 넘긴 1시간
      const r = calculatePay(input);
      expect(r.overtimeMinutes).toBe(180);
      expect(r.overtimePay).toBe(2 * 10_000 * 1.5 + 12_000 * 1.5);
    });

    it('한 주가 두 계약에 걸치면 그 주 마지막 날 계약으로 주휴를 센다 — 개근은 그날 계약 요일로', () => {
      // A 는 월 · 수 10시간(주휴 없음), B 는 월 · 수 · 금 15시간. 10/12 주는 10/12 · 14(A) · 16(B) 개근이고 일요일이 B 라 센다
      const mw = terms({ contractDays: { MON: 300, WED: 300 } }, PART);
      const b = terms({ start: '2026-10-16', end: null }, PART);
      const worked = {
        ...days('2026-09-28', '2026-10-15', [1, 3], 300),
        ...days('2026-10-16', '2026-10-31', [1, 3, 5], 300),
      };
      const r = calculatePay(partTimer({ contracts: [b, mw], worked }));
      expect(r.weeklyHolidayWeeks).toBe(3); // 10/12 · 10/19 · 10/26 주
      // 금액은 날마다 그날 계약의 한도로 센 실근무(10/12 주 15시간) ÷ 5 × 마지막 날 계약 시급
      expect(r.weeklyHolidayPay).toBe(3 * 30_000);
      // 거꾸로(A 15시간 → B 10시간)면 10/12 주는 마지막 날 계약 B 가 15시간에 못 미쳐 없다
      const r2 = calculatePay(
        partTimer({
          contracts: [terms({ start: '2026-10-16', end: null }, mw), PART],
          worked: {
            ...days('2026-09-28', '2026-10-15', [1, 3, 5], 300),
            ...days('2026-10-16', '2026-10-31', [1, 3], 300),
          },
        }),
      );
      expect(r2.weeklyHolidayWeeks).toBe(2); // 9/28 · 10/5 주
    });

    describe('정직원', () => {
      const A: ContractTerms = {
        start: '2026-01-01',
        end: '2026-10-15',
        hourlyWage: 10_030,
        baseHours: 209,
        contractDays: { MON: 480, TUE: 480, WED: 480, THU: 480, FRI: 480 },
        includedOvertimeMinutes: 0,
      };
      const B = terms(
        { start: '2026-10-16', end: null, hourlyWage: 11_000 },
        A,
      );

      it('기본급은 계약마다 그 월급 × 효력인 역일 ÷ 기간 역일 — 입사 · 퇴사 일할과 함께', () => {
        // 2,096,270 × 15/31 + 2,299,000 × 16/31
        expect(calculatePay(fullTimer({ contracts: [B, A] })).basePay).toBe(
          2_200_905,
        );
        // 10/10 입사 — A 는 10/10 ~ 15 의 6일만: 2,096,270 × 6/31 + 2,299,000 × 16/31
        expect(
          calculatePay(
            fullTimer({ contracts: [B, A], hiredDate: '2026-10-10' }),
          ).basePay,
        ).toBe(1_592_310);
      });

      it('연장근로수당은 계약마다 그 계약 월 고정 연장근로(포괄)를 효력인 역일로 나눈 만큼을 넘긴 분 × 그 시급', () => {
        const input = fullTimer({
          contracts: [B, terms({ includedOvertimeMinutes: 600 }, A)],
        });
        input.worked['2026-10-14'] = 600; // A +2시간 — 포괄 600 × 15/31 분 안
        input.worked['2026-10-21'] = 600; // B +2시간
        const r = calculatePay(input);
        expect(r.overtimeMinutes).toBe(240);
        expect(r.overtimePay).toBe(2 * 11_000 * 1.5);
      });
    });
  });

  it('1일에 재계약해도 달을 걸친 주는 앞 계약까지 보고 주휴를 판정한다 — 앞 계약이 없으면 그 주를 잃는다', () => {
    // 9/28 주: 9월 몫(월 · 수 10시간)이 15시간에 못 미쳐 10월이 주 전체로 맡는다. 9/28 ~ 30 은 앞 계약 A 기간
    const A = {
      start: '2025-10-01',
      end: '2026-09-30',
      hourlyWage: 10_000,
      baseHours: null,
      contractDays: { MON: 300, WED: 300, FRI: 300 },
      includedOvertimeMinutes: 0,
    } satisfies ContractTerms;
    const B = { ...A, start: '2026-10-01', end: null };
    expect(
      calculatePay(partTimer({ contracts: [B], leadingContracts: [A] }))
        .weeklyHolidayWeeks,
    ).toBe(5);
    expect(calculatePay(partTimer({ contracts: [B] })).weeklyHolidayWeeks).toBe(
      4,
    );
  });

  it('달을 걸친 주의 앞 달 날은 앞 계약의 요일 소정근로시간으로 주휴 금액을 센다', () => {
    // 앞 계약 A(월 · 화)가 9/30 에 끝나고 B(월 · 수 · 금)가 10/1 에 시작 — 9/28 주는 9월 몫 10시간이라 10월이 주 전체로 맡는다
    const A = {
      start: '2025-10-01',
      end: '2026-09-30',
      hourlyWage: 10_000,
      baseHours: null,
      contractDays: { MON: 300, TUE: 300 },
      includedOvertimeMinutes: 0,
    } satisfies ContractTerms;
    const B = {
      ...A,
      start: '2026-10-01',
      end: null,
      contractDays: { MON: 300, WED: 300, FRI: 300 },
    };
    const worked = {
      '2026-09-28': 300,
      '2026-09-29': 300, // 화요일 — B 에는 없는 요일이지만 그날 계약 A 의 소정이라 연장이 아니다
      '2026-10-02': 300,
      ...days('2026-10-05', '2026-10-31', [1, 3, 5], 300),
    };
    const r = calculatePay(
      partTimer({ contracts: [B], leadingContracts: [A], worked }),
    );
    expect(r.weeklyHolidayWeeks).toBe(5);
    expect(r.weeklyHolidayPay).toBe(5 * 30_000);
  });

  it('앞 계약은 기간 앞 날에만 쓴다 — 시급이 없어도 이 달을 막지 않고, 기간 안 공백일에 쓰이지 않는다', () => {
    const A = {
      start: '2025-10-01',
      end: '2026-09-30',
      hourlyWage: null,
      baseHours: null,
      contractDays: { MON: 300, WED: 300, FRI: 300 },
      includedOvertimeMinutes: 0,
    } satisfies ContractTerms;
    const B = { ...A, start: '2026-10-05', hourlyWage: 10_000 };
    const r = calculatePay(
      partTimer({ contracts: [B], leadingContracts: [A] }),
    );
    // 10/2(금) 근무도 B 시급 — 앞 계약 A 로 셈하지 않는다
    expect(r.basePay).toBe(650_000);
  });

  it('시급이 없으면 셋 다 계산하지 않는다', () => {
    expect(calculatePay(partTimer({ hourlyWage: null }))).toMatchObject({
      basePay: null,
      weeklyHolidayPay: null,
      overtimePay: null,
    });
  });

  describe('계산 근거 — 시간 · 한 줄 계산식(WHALEERP-755)', () => {
    const PART: ContractTerms = {
      start: '2026-01-01',
      end: '2026-10-15',
      hourlyWage: 10_030,
      baseHours: null,
      contractDays: { MON: 300, WED: 300, FRI: 300 },
      includedOvertimeMinutes: 0,
    };
    const PART_B: ContractTerms = {
      ...PART,
      start: '2026-10-16',
      end: null,
      hourlyWage: 10_320,
    };

    it('파트타이머 연장은 「시간 × 시급 × 1.5배」, 기본급은 연장을 뺀 시간 — 가산을 끄면 1배', () => {
      const input = partTimer({ hourlyWage: 10_320 });
      input.worked['2026-10-16'] = 780; // 5시간 넘긴 8시간
      const r = calculatePay(input);
      expect(r.basis.overtimePay).toEqual({
        minutes: 480,
        text: '8.0시간 × 10,320원 × 1.5배',
      });
      expect(r.basis.basePay).toEqual({
        minutes: 3_900,
        text: '65.0시간 × 10,320원',
      });
      expect(
        calculatePay({ ...input, isPremiumApplied: false }).basis.overtimePay,
      ).toEqual({ minutes: 480, text: '8.0시간 × 10,320원 × 1배' });
    });

    it('기간 중 시급이 바뀌면 시급별 구간을 「 + 」로 잇는다 — 날짜 순', () => {
      const input = partTimer({ contracts: [PART_B, PART] });
      input.worked['2026-10-14'] = 540; // 10,030원 — 4시간 연장
      input.worked['2026-10-21'] = 540; // 10,320원 — 4시간 연장
      const r = calculatePay(input);
      expect(r.basis.overtimePay).toEqual({
        minutes: 480,
        text: '4.0시간 × 10,030원 × 1.5배 + 4.0시간 × 10,320원 × 1.5배',
      });
      // 10/2 ~ 14 의 6일 × 5시간, 10/16 ~ 30 의 7일 × 5시간
      expect(r.basis.basePay.text).toBe(
        '30.0시간 × 10,030원 + 35.0시간 × 10,320원',
      );
      // 9/28 · 10/5 주는 앞 계약, 10/12 주(일요일이 10/18) · 10/19 · 10/26 주는 뒤 계약 — 주마다 15시간 ÷ 5
      expect(r.basis.weeklyHolidayPay).toEqual({
        minutes: 900,
        text: '2주 · 실근무(주 40시간까지) 30.0시간 ÷ 5 × 10,030원 + 3주 · 실근무(주 40시간까지) 45.0시간 ÷ 5 × 10,320원',
      });
    });

    it('정직원 기본급은 「시급 × 월 기본시간」(시간 없음), 기간 중 입사 · 퇴사면 「× 재직일 / 기간 일」, 주휴는 「기본급에 포함」', () => {
      const r = calculatePay(fullTimer({ hourlyWage: 10_320 }));
      expect(r.basis.basePay).toEqual({
        minutes: null,
        text: '10,320원 × 월 209시간',
      });
      expect(r.basis.weeklyHolidayPay).toEqual({
        minutes: null,
        text: '기본급에 포함',
      });
      expect(
        calculatePay(fullTimer({ hourlyWage: 10_320, hiredDate: '2026-10-12' }))
          .basis.basePay.text,
      ).toBe('10,320원 × 월 209시간 × 20일 / 31일');
      // 계약이 바뀌면 계약마다
      const A = {
        ...PART,
        baseHours: 209,
        contractDays: { MON: 480, TUE: 480, WED: 480, THU: 480, FRI: 480 },
      };
      expect(
        calculatePay(
          fullTimer({
            contracts: [
              { ...A, start: '2026-10-16', end: null, hourlyWage: 10_320 },
              A,
            ],
          }),
        ).basis.basePay.text,
      ).toBe(
        '10,030원 × 월 209시간 × 15일 / 31일 + 10,320원 × 월 209시간 × 16일 / 31일',
      );
    });

    it('정직원 연장은 포괄 연장을 뺀 분으로 적는다', () => {
      const input = fullTimer({ includedOvertimeMinutes: 120 });
      input.worked['2026-10-14'] = 600; // 하루 +2시간
      input.worked['2026-10-17'] = 480; // 토요일 — 주 48시간
      const r = calculatePay(input);
      expect(r.overtimeMinutes).toBe(600);
      expect(r.basis.overtimePay).toEqual({
        minutes: 480,
        text: '8.0시간 × 10,030원 × 1.5배',
      });
      expect(r.overtimePay).toBe(Math.round(8 * 10_030 * 1.5));
    });

    it('식을 다시 셈한 값이 금액과 다르면 식 대신 시간만 — 기간 앞 날(앞 계약 시급)의 연장은 가산분만 연장근로수당에 든다(리뷰 · PAY-23)', () => {
      // 11/1 이 일요일. 앞 계약(10,030원)이 10/30 에 끝나 10/26 주는 앞 달 몫으로 주휴 조건을 못 채우고 11월이 주 전체로 맡는다 —
      // 그 주 48시간의 주 40시간 초과 8시간은 10/31(앞 계약 시급)에 매겨진다. 전에는 기본급에서 1배 빼고(10,030원 구간이 음수) 연장근로수당에
      // 1.5배를 넣었고, PAY-23 부터는 기본급에서 빼지 않고 가산분(0.5배)만 연장근로수당에 넣는다 — 합은 같다
      const worked: Record<string, number> = {
        ...days('2026-10-26', '2026-10-31', [1, 2, 3, 4, 5, 6], 480),
        ...days('2026-11-02', '2026-11-30', [1, 3, 5], 300),
      };
      const A: ContractTerms = {
        ...PART,
        end: '2026-10-30',
        contractDays: {
          MON: 480,
          TUE: 480,
          WED: 480,
          THU: 480,
          FRI: 480,
          SAT: 480,
        },
      };
      const r = calculatePay({
        ...partTimer(),
        contracts: [{ ...PART_B, start: '2026-11-01' }],
        leadingContracts: [A],
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        worked,
      });
      // 기본급: 11월 13일 × 5시간 × 10,320원 = 670,800(전: − 연장 8시간 × 10,030원 = 590,560). 식도 금액과 맞는다
      expect(r.basePay).toBe(65 * 10_320);
      expect(r.basis.basePay).toEqual({
        minutes: 3_900,
        text: '65.0시간 × 10,320원',
      });
      // 연장근로수당: 가산분 480 × 10,030 × 0.5 ÷ 60 = 40,120(전: × 1.5 = 120,360). 합 710,920 은 전과 같다
      expect(r.overtimePay).toBe(40_120);
      expect(r.basePay! + r.overtimePay!).toBe(
        Math.round(65 * 10_320 - 8 * 10_030) + 8 * 10_030 * 1.5,
      );
      // 식(8시간 × 10,030원 × 1.5배 = 120,360)이 금액과 달라 시간만 — 시간 수는 법정 기재사항이라 남긴다(PR #317 리뷰)
      expect(r.basis.overtimePay).toEqual({ minutes: 480, text: '8.0시간' });
    });

    it('식이 칸 길이(200자)를 넘으면 식 대신 시간만, 시간이 없는 정직원 기본급은 NULL — 시급이 여러 번 바뀐 연장 · 정직원 일할', () => {
      // 10월에 사흘마다 시급이 바뀐 계약 열 개(늦게 시작한 것부터) — 여덟 구간 연장식이 197자라 200자를 넘기려면 그만큼 바뀌어야 한다
      const wages = (base: ContractTerms) =>
        Array.from({ length: 10 }, (_, i) => ({
          ...base,
          start: addDay('2026-10-01', i * 3),
          end: i === 9 ? null : addDay('2026-10-01', i * 3 + 2),
          hourlyWage: 10_030 + i * 10,
        })).reverse();
      const part = partTimer({
        contracts: wages({
          ...PART,
          contractDays: { MON: 60, TUE: 60, WED: 60, THU: 60, FRI: 60 },
        }),
        worked: days('2026-10-01', '2026-10-31', [1, 2, 3, 4, 5], 120),
      });
      const r = calculatePay(part);
      expect(r.overtimePay).toBeGreaterThan(0);
      expect(r.basis.overtimePay.text).toBe(hoursText(r.overtimeMinutes));
      expect(r.basis.overtimePay.minutes).toBe(r.overtimeMinutes);

      const full = calculatePay(
        fullTimer({
          contracts: wages({
            ...PART,
            baseHours: 209,
            contractDays: { MON: 480, TUE: 480, WED: 480, THU: 480, FRI: 480 },
          }),
        }),
      );
      expect(full.basePay).toBeGreaterThan(0);
      expect(full.basis.basePay).toEqual({ minutes: null, text: null });
    });

    it('시간 글자는 소수 첫째 자리로 정확할 때(6의 배수 분)만 「7.8시간」, 아니면 「7시간 50분」(재영 리뷰)', () => {
      expect(hoursText(470)).toBe('7시간 50분');
      expect(hoursText(468)).toBe('7.8시간');
      expect(hoursText(480)).toBe('8.0시간');
      expect(hoursText(61)).toBe('1시간 1분');
      expect(hoursText(31)).toBe('31분');
      expect(hoursText(30)).toBe('0.5시간');
      expect(hoursText(0)).toBe('0.0시간');
      // 소수 분(주휴 ÷ 5 등)은 분으로 반올림해 적는다
      expect(hoursText(93.4)).toBe('1시간 33분');
    });

    it.each([
      [470, '7시간 50분'],
      [468, '7.8시간'],
      [480, '8.0시간'],
      [61, '1시간 1분'],
      [31, '31분'],
    ])(
      '식에 보이는 값을 다시 곱하면 금액과 같다 — 연장 %p 분은 「%s」 × 시급 × 1.5배, 기본급도',
      (minutes, hours) => {
        // 월요일 하루만 일했다 — 계약 5시간을 넘긴 분이 연장
        const r = calculatePay(
          partTimer({
            hourlyWage: 10_320,
            worked: { '2026-10-05': 300 + minutes },
          }),
        );
        expect(r.basis.overtimePay).toEqual({
          minutes,
          text: `${hours} × 10,320원 × 1.5배`,
        });
        expect(r.overtimePay).toBe(Math.round((minutes / 60) * 10_320 * 1.5));
        expect(r.basis.basePay.text).toBe('5.0시간 × 10,320원');
        expect(r.basePay).toBe(5 * 10_320);

        // 같은 분을 기본급으로(계약 8시간 안) — 「7시간 50분 × 10,320원」 = 80,840원
        const base = calculatePay(
          partTimer({
            hourlyWage: 10_320,
            contractDays: { MON: 480 },
            worked: { '2026-10-05': minutes },
          }),
        );
        expect(base.basis.basePay).toEqual({
          minutes,
          text: `${hours} × 10,320원`,
        });
        expect(base.basePay).toBe(Math.round((minutes * 10_320) / 60));
      },
    );

    describe('주휴 금액 · 식은 정수로 셈한다(최종 게이트)', () => {
      /** 2026-10-05(월) ~ 11(일) 한 주 — 계약 요일 분(월 ~ 금)과 그 주 실근무 */
      const oneWeek = (
        contractDays: Partial<Record<Weekday, number>>,
        worked: Record<string, number>,
        hourlyWage = 10_330,
      ) =>
        calculatePay(
          partTimer({
            hourlyWage,
            contractDays,
            periodStart: '2026-10-05',
            periodEnd: '2026-10-11',
            worked,
          }),
        );
      const weekdays = (minutes: number[], monday = '2026-10-05') =>
        Object.fromEntries(minutes.map((m, i) => [addDay(monday, i), m]));
      const FIVE = (m: number) => ({ MON: m, TUE: m, WED: m, THU: m, FRI: m });

      it('주 915분 · 시급 10,330원 → 915 × 10,330 ÷ 300 = 31,506.5 → 31,507원, 식 「1주 · 실근무(주 40시간까지) 15시간 15분 ÷ 5 × 10,330원」', () => {
        // 전에는 915 ÷ 5 ÷ 60 × 10,330 을 부동소수로 셈해 31,506.4999… → 31,506원이었다(1원 차)
        const r = oneWeek(FIVE(183), weekdays([183, 183, 183, 183, 183]));
        expect(r.weeklyHolidayPay).toBe(31_507);
        expect(r.basis.weeklyHolidayPay).toEqual({
          minutes: 183,
          text: '1주 · 실근무(주 40시간까지) 15시간 15분 ÷ 5 × 10,330원',
        });
      });

      it('두 주 915 + 1,230분 → 2,145 × 10,330 ÷ 300 = 73,859.5 → 73,860원(이것도 정확히 .5 원)', () => {
        const r = calculatePay(
          partTimer({
            hourlyWage: 10_330,
            contractDays: FIVE(246),
            periodStart: '2026-10-05',
            periodEnd: '2026-10-18',
            worked: {
              ...weekdays([183, 183, 183, 183, 183]),
              ...weekdays([246, 246, 246, 246, 246], '2026-10-12'),
            },
          }),
        );
        expect(r.weeklyHolidayPay).toBe(73_860);
        expect(r.basis.weeklyHolidayPay).toEqual({
          minutes: 429,
          text: '2주 · 실근무(주 40시간까지) 35시간 45분 ÷ 5 × 10,330원',
        });
      });

      it('901분 → 31,025원 「1주 · 실근무(주 40시간까지) 15시간 1분 ÷ 5 × 10,330원」, 정시간 900분 → 「15.0시간」', () => {
        const odd = oneWeek(
          { ...FIVE(180), MON: 181 },
          weekdays([181, 180, 180, 180, 180]),
        );
        expect(odd.weeklyHolidayPay).toBe(Math.round((901 * 10_330) / 300));
        expect(odd.basis.weeklyHolidayPay.text).toBe(
          '1주 · 실근무(주 40시간까지) 15시간 1분 ÷ 5 × 10,330원',
        );
        const even = oneWeek(FIVE(180), weekdays([180, 180, 180, 180, 180]));
        expect(even.weeklyHolidayPay).toBe(30_990);
        expect(even.basis.weeklyHolidayPay.text).toBe(
          '1주 · 실근무(주 40시간까지) 15.0시간 ÷ 5 × 10,330원',
        );
      });

      it('시급 10,320 ~ 15,000원(10원 단위) × 주 900 ~ 2,400분 전부 — 식으로 셈한 원이 정확한 반올림(분자 ÷ 300)과 같다', () => {
        // 식 「실근무 W ÷ 5 × 시급」을 셈한 원 = W × 시급 ÷ 300 의 반올림. 정수로 검산한다: 300q − 150 ≤ W × 시급 < 300q + 150
        let floatDiffers = 0;
        for (let wage = 10_320; wage <= 15_000; wage += 10)
          for (let w = 900; w <= 2_400; w++) {
            const n = w * wage;
            const q = roundDiv(n, 300);
            expect(300 * q - 150 <= n && n < 300 * q + 150).toBe(true);
            if (Math.round((w / 5 / 60) * wage) !== q) floatDiffers++;
          }
        // 옛 부동소수 셈과 1원 다른 경우가 있다(정확히 .5 원인 경계) — 몇 건인지 남긴다
        expect(floatDiffers).toBeGreaterThan(0);
      });

      it('시급 · 주 실근무를 성기게 훑어 calculatePay 의 식이 늘 나오고 식으로 셈한 원이 금액과 같다', () => {
        for (let wage = 10_320; wage <= 15_000; wage += 470)
          for (let w = 900; w <= 2_400; w += 37) {
            const day = Math.floor(w / 5);
            const days = [w - day * 4, day, day, day, day];
            const r = oneWeek(
              { MON: days[0], TUE: day, WED: day, THU: day, FRI: day },
              weekdays(days),
              wage,
            );
            const text = r.basis.weeklyHolidayPay.text!;
            expect(text).toBe(
              `1주 · 실근무(주 40시간까지) ${hoursText(w)} ÷ 5 × ${wage.toLocaleString('ko-KR')}원`,
            );
            expect(r.weeklyHolidayPay).toBe(roundDiv(w * wage, 300));
          }
      });
    });

    it('정직원 연장 지급 대상 분이 0.5분 미만인데 금액이 있으면 시간 · 식을 비운다(최종 게이트)', () => {
      // 10/7 입사(재직 25일), 포괄 74분 → 74 × 25 ÷ 31 = 59.68분을 빼면 10/14 의 연장 60분 가운데 0.32분이 남는다
      const input = fullTimer({
        includedOvertimeMinutes: 74,
        hiredDate: '2026-10-07',
      });
      input.worked['2026-10-14'] = 540;
      const r = calculatePay(input);
      // 0.3226분 × 10,030원 × 1.5 ÷ 60 = 80.9 → 81원
      expect(r.overtimePay).toBe(roundDiv(10 * 10_030 * 3, 31 * 60 * 2));
      expect(r.overtimePay).toBe(81);
      expect(r.basis.overtimePay).toEqual({ minutes: null, text: null });
    });

    it('계산하지 않으면(시급 없음 · 고용형태 섞임) 시간 · 식도 없다', () => {
      const none = { minutes: null, text: null };
      for (const r of [
        calculatePay(partTimer({ hourlyWage: null })),
        calculatePay(partTimer({ isEmploymentMixed: true })),
      ])
        expect(r.basis).toEqual({
          basePay: none,
          weeklyHolidayPay: none,
          overtimePay: none,
        });
      // 월 기본시간이 없는 정직원은 기본급만
      expect(
        calculatePay(fullTimer({ baseHours: null })).basis.basePay,
      ).toEqual(none);
    });
  });

  describe('일자별 근무 내역 — 반올림 단위만 날마다 · 주마다(PAY-23, WHALEERP-794)', () => {
    const PAID = (over: object = {}) => ({
      workedMinutes: 900,
      priorMonthOvertimeMinutes: 0,
      priorMonthOvertimeHourlyWage: null,
      priorMonthOvertimeAmount: 0,
      weeklyHolidayStatus: 'PAID',
      priorMonthWorkedMinutes: 0,
      weeklyHolidayBaseMinutes: 900,
      weeklyHolidayHourlyWage: 10_000,
      weeklyHolidayAmount: 30_000,
      ...over,
    });
    const day = (workDate: string, over: object = {}) => ({
      workDate,
      workedMinutes: 300,
      overtimeMinutes: 0,
      hourlyWage: 10_000,
      baseAmount: 50_000,
      overtimeAmount: 0,
      amount: 50_000,
      ...over,
    });

    it('계약 하나 · 연장 없음 — 출근한 날마다 한 줄, 기간에 걸친 주마다 한 줄(앞 달 날은 줄 없이 주휴에만)', () => {
      const r = calculatePay(partTimer());
      const b = r.breakdown!;
      // 10월 월 · 수 · 금 13일 — 날마다 300 × 10,000 ÷ 60 = 50,000
      expect(b.days).toHaveLength(13);
      expect(b.days[0]).toEqual(day('2026-10-02'));
      expect(b.days.at(-1)).toEqual(day('2026-10-30'));
      expect(b.weeks.map((w) => w.weekStartDate)).toEqual([
        '2026-09-28',
        '2026-10-05',
        '2026-10-12',
        '2026-10-19',
        '2026-10-26',
      ]);
      // 9/28 주 — 이 달이 주 전체를 맡는다. 주간 근무는 기간 안 10/2 만(300), 주휴 기준은 9/28 · 30 의 600 을 더한 900
      expect(b.weeks[0]).toEqual({
        weekStartDate: '2026-09-28',
        ...PAID({ workedMinutes: 300, priorMonthWorkedMinutes: 600 }),
      });
      expect(b.weeks[1]).toEqual({ weekStartDate: '2026-10-05', ...PAID() });
      // 10/26 주 — 다음 달에 걸치지만 10월 몫(10/26 · 28 · 30)으로 채워 이 달이 맡는다
      expect(b.weeks[4]).toEqual({ weekStartDate: '2026-10-26', ...PAID() });
    });

    it('기본급은 날마다 HALF_UP 한 합 — 기간 합계 한 번 반올림과 다를 수 있고, 그때 식은 시간만(10,030원 × 7시간 50분 사흘)', () => {
      const r = calculatePay(
        partTimer({
          hourlyWage: 10_030,
          contractDays: { MON: 470, WED: 470, FRI: 470 },
          periodStart: '2026-10-05',
          periodEnd: '2026-10-11',
          worked: { '2026-10-05': 470, '2026-10-07': 470, '2026-10-09': 470 },
        }),
      );
      // 하루 470 × 10,030 ÷ 60 = 78,568.33 → 78,568, 사흘 235,704. 한 번 반올림이면 1,410 × 10,030 ÷ 60 = 235,705
      expect(r.breakdown!.days.map((d) => d.baseAmount)).toEqual([
        78_568, 78_568, 78_568,
      ]);
      expect(r.basePay).toBe(235_704);
      expect(roundDiv(1_410 * 10_030, 60)).toBe(235_705);
      // 식 「23.5시간 × 10,030원」은 235,705 라 금액과 어긋나 시간만 남긴다(withHours)
      expect(r.basis.basePay).toEqual({ minutes: 1_410, text: '23.5시간' });
      // 주휴 1,410 × 10,030 ÷ 300 = 47,141 — 한 주라 식과 맞는다
      expect(r.weeklyHolidayPay).toBe(47_141);
      expect(r.basis.weeklyHolidayPay.text).toBe(
        '1주 · 실근무(주 40시간까지) 23.5시간 ÷ 5 × 10,030원',
      );
    });

    it('기본분 · 연장분은 따로 반올림한다 — 한 날에 둘 다 .5 원 꼬리(5시간 3분 계약 · 6시간 5분 근무 · 10,030원)', () => {
      const r = calculatePay(
        partTimer({
          hourlyWage: 10_030,
          contractDays: { MON: 303 },
          periodStart: '2026-10-05',
          periodEnd: '2026-10-11',
          worked: { '2026-10-05': 365 },
        }),
      );
      // 기본분 303 × 10,030 ÷ 60 = 50,651.5 → 50,652, 연장분 62 × 10,030 × 3 ÷ 120 = 15,546.5 → 15,547. 합쳐 한 번이면 66,198
      expect(r.breakdown!.days).toEqual([
        day('2026-10-05', {
          workedMinutes: 365,
          overtimeMinutes: 62,
          hourlyWage: 10_030,
          baseAmount: 50_652,
          overtimeAmount: 15_547,
          amount: 66_199,
        }),
      ]);
      expect(roundDiv(303 * 10_030 * 2 + 62 * 10_030 * 3, 120)).toBe(66_198);
      // 1주 소정 303분 — 15시간 미만
      expect(r.breakdown!.weeks).toEqual([
        {
          weekStartDate: '2026-10-05',
          workedMinutes: 365,
          priorMonthOvertimeMinutes: 0,
          priorMonthOvertimeHourlyWage: null,
          priorMonthOvertimeAmount: 0,
          weeklyHolidayStatus: 'UNDER_15_HOURS',
          priorMonthWorkedMinutes: 0,
          weeklyHolidayBaseMinutes: 0,
          weeklyHolidayHourlyWage: null,
          weeklyHolidayAmount: 0,
        },
      ]);
    });

    it('주휴는 주마다 HALF_UP — 두 주 모두 915분 · 10,330원이면 31,507 × 2(한 번 반올림이면 63,013), 식은 시간만', () => {
      const five = (m: number) => ({ MON: m, TUE: m, WED: m, THU: m, FRI: m });
      const worked: Record<string, number> = {};
      for (let i = 0; i < 12; i++)
        if (i % 7 < 5) worked[addDay('2026-10-05', i)] = 183;
      const r = calculatePay(
        partTimer({
          hourlyWage: 10_330,
          contractDays: five(183),
          periodStart: '2026-10-05',
          periodEnd: '2026-10-18',
          worked,
        }),
      );
      // 주마다 915 × 10,330 ÷ 300 = 31,506.5 → 31,507
      expect(r.breakdown!.weeks.map((w) => w.weeklyHolidayAmount)).toEqual([
        31_507, 31_507,
      ]);
      expect(r.weeklyHolidayPay).toBe(63_014);
      expect(roundDiv(1_830 * 10_330, 300)).toBe(63_013);
      // 주휴 시간 1,830 ÷ 5 = 366분
      expect(r.basis.weeklyHolidayPay).toEqual({
        minutes: 366,
        text: '6.1시간',
      });
    });

    it('기간 중 시급이 바뀌면 날짜 줄은 그날 시급, 주휴는 그 주 마지막 날 시급', () => {
      const PART: ContractTerms = {
        start: '2026-01-01',
        end: '2026-10-15',
        hourlyWage: 10_000,
        baseHours: null,
        contractDays: { MON: 300, WED: 300, FRI: 300 },
        includedOvertimeMinutes: 0,
      };
      const r = calculatePay(
        partTimer({
          contracts: [
            { ...PART, start: '2026-10-16', end: null, hourlyWage: 12_000 },
            PART,
          ],
        }),
      );
      const b = r.breakdown!;
      const of = (d: string) => b.days.find((x) => x.workDate === d);
      expect(of('2026-10-14')).toEqual(day('2026-10-14'));
      // 300 × 12,000 ÷ 60 = 60,000
      expect(of('2026-10-16')).toEqual(
        day('2026-10-16', {
          hourlyWage: 12_000,
          baseAmount: 60_000,
          amount: 60_000,
        }),
      );
      // 10/12 주는 일요일 10/18 이 뒤 계약 — 900 × 12,000 ÷ 300 = 36,000
      expect(b.weeks[2]).toEqual({
        weekStartDate: '2026-10-12',
        ...PAID({
          weeklyHolidayHourlyWage: 12_000,
          weeklyHolidayAmount: 36_000,
        }),
      });
      expect(b.weeks[1].weeklyHolidayHourlyWage).toBe(10_000);
    });

    it('가산 적용이면 연장분 1.5배, 끄면 1배 — 기본분 · 주휴는 같다', () => {
      const input = partTimer();
      input.worked['2026-10-16'] = 420; // 계약 5시간을 넘긴 2시간
      const on = calculatePay(input).breakdown!;
      const off = calculatePay({
        ...input,
        isPremiumApplied: false,
      }).breakdown!;
      const of = (b: typeof on) =>
        b.days.find((d) => d.workDate === '2026-10-16');
      // 120 × 10,000 × 3 ÷ 120 = 30,000 · 120 × 10,000 ÷ 60 = 20,000
      expect(of(on)).toEqual(
        day('2026-10-16', {
          workedMinutes: 420,
          overtimeMinutes: 120,
          overtimeAmount: 30_000,
          amount: 80_000,
        }),
      );
      expect(of(off)).toEqual(
        day('2026-10-16', {
          workedMinutes: 420,
          overtimeMinutes: 120,
          overtimeAmount: 20_000,
          amount: 70_000,
        }),
      );
      expect(off.weeks).toEqual(on.weeks);
    });

    describe('달을 걸친 주 셋', () => {
      it('앞 달이 맡은 주 — PAID_IN_PREVIOUS_MONTH, 주휴 0', () => {
        // 월 · 화 · 수 5시간 — 9/28 주는 9월 몫(9/28 ~ 30)으로 채워 9월이 맡는다. 10월의 그 주 날(10/1 ~ 4)은 출근이 없다
        const r = calculatePay(
          partTimer({
            contractDays: { MON: 300, TUE: 300, WED: 300 },
            worked: days('2026-08-31', '2026-11-01', [1, 2, 3], 300),
          }),
        );
        expect(r.breakdown!.weeks[0]).toEqual({
          weekStartDate: '2026-09-28',
          workedMinutes: 0,
          priorMonthOvertimeMinutes: 0,
          priorMonthOvertimeHourlyWage: null,
          priorMonthOvertimeAmount: 0,
          weeklyHolidayStatus: 'PAID_IN_PREVIOUS_MONTH',
          priorMonthWorkedMinutes: 0,
          weeklyHolidayBaseMinutes: 0,
          weeklyHolidayHourlyWage: null,
          weeklyHolidayAmount: 0,
        });
      });

      it('앞 달이 맡았어도 앞 달 몫 마지막 날 계약 1주 소정이 15시간 미만이면 UNDER_15_HOURS — 앞 달 명세서와 까닭이 같다', () => {
        // 2027-01-01 은 금요일. A(월 · 화 · 수 8시간)가 12/29 에 끝나고 B(수 4시간, 1주 240분)가 12/30 에 시작 — 12/28 주는 12월 몫
        // (12/28 A 480 · 12/29 A 480 · 12/30 B 240 = 1,200분, 개근)으로 채워 12월이 맡지만, 12월 몫 마지막 날(12/31) 계약 B 는 1주 15시간 미만
        const A: ContractTerms = {
          start: '2026-12-01',
          end: '2026-12-29',
          hourlyWage: 10_000,
          baseHours: null,
          contractDays: { MON: 480, TUE: 480, WED: 480 },
          includedOvertimeMinutes: 0,
        };
        const B: ContractTerms = {
          start: '2026-12-30',
          end: null,
          hourlyWage: 10_000,
          baseHours: null,
          contractDays: { WED: 240 },
          includedOvertimeMinutes: 0,
        };
        const worked = {
          '2026-12-28': 480,
          '2026-12-29': 480,
          '2026-12-30': 240,
        };
        const week = (r: PayResult) =>
          r.breakdown!.weeks.find((w) => w.weekStartDate === '2026-12-28');
        const january = calculatePay(
          partTimer({
            contracts: [B],
            leadingContracts: [A],
            periodStart: '2027-01-01',
            periodEnd: '2027-01-31',
            worked,
          }),
        );
        expect(week(january)).toMatchObject({
          weeklyHolidayStatus: 'UNDER_15_HOURS',
          weeklyHolidayAmount: 0,
          weeklyHolidayBaseMinutes: 0,
          weeklyHolidayHourlyWage: null,
        });
        const december = calculatePay(
          partTimer({
            contracts: [B, A],
            periodStart: '2026-12-01',
            periodEnd: '2026-12-31',
            worked,
          }),
        );
        expect(week(december)).toMatchObject({
          weeklyHolidayStatus: 'UNDER_15_HOURS',
          weeklyHolidayAmount: 0,
        });
      });

      it('이 달이 주 전체를 맡은 주 — 앞 달 근무가 주휴에 들어가 priorMonthWorkedMinutes > 0', () => {
        const input = partTimer();
        input.worked['2026-09-28'] = 120; // 9월 몫 420분(9/28 120 + 9/30 300)
        const w = calculatePay(input).breakdown!.weeks[0];
        // 주휴 기준 120 + 300 + 300(10/2) = 720 → 720 × 10,000 ÷ 300 = 24,000
        expect(w).toEqual({
          weekStartDate: '2026-09-28',
          ...PAID({
            workedMinutes: 300,
            priorMonthWorkedMinutes: 420,
            weeklyHolidayBaseMinutes: 720,
            weeklyHolidayAmount: 24_000,
          }),
        });
      });

      it('다음 달에 걸친 주를 이 달 몫으로 못 채움 — COUNTED_IN_NEXT_MONTH, 날짜 줄은 그대로', () => {
        const input = partTimer();
        delete input.worked['2026-10-28'];
        const b = calculatePay(input).breakdown!;
        expect(b.weeks[4]).toMatchObject({
          weekStartDate: '2026-10-26',
          workedMinutes: 600,
          weeklyHolidayStatus: 'COUNTED_IN_NEXT_MONTH',
          weeklyHolidayBaseMinutes: 0,
          weeklyHolidayHourlyWage: null,
          weeklyHolidayAmount: 0,
        });
        expect(b.days.map((d) => d.workDate).slice(-2)).toEqual([
          '2026-10-26',
          '2026-10-30',
        ]);
      });
    });

    describe('앞 달 근무 연장 가산', () => {
      // 11/1 이 일요일. 앞 계약 A(10,030원, 월 ~ 토 8시간)가 10/30 에 끝나고 B(10,320원, 월 · 수 · 금 5시간)가 11/1 에 시작 — 10/26 주는
      // 10/31 이 어느 계약에도 들지 않아 앞 달 몫으로 못 채우고 11월이 주 전체로 맡는다. 그 주 48시간의 40시간 초과 8시간이 10/31 에 매겨진다
      const prior = (isPremiumApplied: boolean) =>
        calculatePay({
          ...partTimer(),
          contracts: [
            {
              start: '2026-11-01',
              end: null,
              hourlyWage: 10_320,
              baseHours: null,
              contractDays: { MON: 300, WED: 300, FRI: 300 },
              includedOvertimeMinutes: 0,
            },
          ],
          leadingContracts: [
            {
              start: '2026-01-01',
              end: '2026-10-30',
              hourlyWage: 10_030,
              baseHours: null,
              contractDays: {
                MON: 480,
                TUE: 480,
                WED: 480,
                THU: 480,
                FRI: 480,
                SAT: 480,
              },
              includedOvertimeMinutes: 0,
            },
          ],
          periodStart: '2026-11-01',
          periodEnd: '2026-11-30',
          worked: {
            ...days('2026-10-26', '2026-10-31', [1, 2, 3, 4, 5, 6], 480),
            ...days('2026-11-02', '2026-11-30', [1, 3, 5], 300),
          },
          isPremiumApplied,
        });

      it('가산 적용이면 가산분(0.5배)만 연장근로수당에 들고 기본급에서 빼지 않는다 — 앞 달 날은 날짜 줄이 없다', () => {
        const r = prior(true);
        const b = r.breakdown!;
        // 480 × 10,030 × (3 − 2) ÷ 120 = 40,120
        expect(b.weeks[0]).toEqual({
          weekStartDate: '2026-10-26',
          workedMinutes: 0,
          priorMonthOvertimeMinutes: 480,
          priorMonthOvertimeHourlyWage: 10_030,
          priorMonthOvertimeAmount: 40_120,
          // 10/31 은 어느 계약도 덮지 않는다
          weeklyHolidayStatus: 'OUTSIDE_CONTRACT',
          priorMonthWorkedMinutes: 0,
          weeklyHolidayBaseMinutes: 0,
          weeklyHolidayHourlyWage: null,
          weeklyHolidayAmount: 0,
        });
        expect(b.days.every((d) => d.workDate >= '2026-11-01')).toBe(true);
        // 기본급 13일 × 300 × 10,320 ÷ 60 = 670,800 · 연장근로수당 40,120
        expect(r.basePay).toBe(670_800);
        expect(r.overtimePay).toBe(40_120);
        // 11/2 ~ 23 주 넷은 900 × 10,320 ÷ 300 = 30,960, 11/30 주는 11월 몫 300분이라 다음 달
        expect(b.weeks.map((w) => w.weeklyHolidayAmount)).toEqual([
          0, 30_960, 30_960, 30_960, 30_960, 0,
        ]);
        expect(b.weeks[5].weeklyHolidayStatus).toBe('COUNTED_IN_NEXT_MONTH');
      });

      it('가산 끔이면 가산분 0 — 분 · 시급은 남는다', () => {
        const r = prior(false);
        expect(r.breakdown!.weeks[0]).toMatchObject({
          priorMonthOvertimeMinutes: 480,
          priorMonthOvertimeHourlyWage: 10_030,
          priorMonthOvertimeAmount: 0,
        });
        expect(r.overtimePay).toBe(0);
        expect(r.basePay).toBe(670_800);
      });
    });

    describe('주휴 안 준 까닭', () => {
      const statusOf = (input: PayInput, monday: string) =>
        calculatePay(input).breakdown!.weeks.find(
          (w) => w.weekStartDate === monday,
        )!.weeklyHolidayStatus;

      it('소정근로일 결근 — ABSENT', () => {
        const input = partTimer();
        delete input.worked['2026-10-14'];
        expect(statusOf(input, '2026-10-12')).toBe('ABSENT');
      });

      it('1주 소정 15시간 미만 — UNDER_15_HOURS', () => {
        const input = partTimer({
          contractDays: { MON: 300, WED: 300, FRI: 270 },
        });
        expect(statusOf(input, '2026-10-12')).toBe('UNDER_15_HOURS');
      });

      it('근로계약 기간 밖 날 포함(10/1 계약 시작 · 9/28 주) — OUTSIDE_CONTRACT', () => {
        expect(
          statusOf(partTimer({ contractStart: '2026-10-01' }), '2026-09-28'),
        ).toBe('OUTSIDE_CONTRACT');
      });

      it('겹치면 계약 밖 > 15시간 미만 > 결근', () => {
        // 계약 밖 + 15시간 미만 + 결근(9/30)
        const all = partTimer({
          contractStart: '2026-10-01',
          contractDays: { MON: 300, WED: 300 },
        });
        delete all.worked['2026-09-30'];
        expect(statusOf(all, '2026-09-28')).toBe('OUTSIDE_CONTRACT');
        // 15시간 미만 + 결근(10/14)
        const under = partTimer({ contractDays: { MON: 300, WED: 300 } });
        delete under.worked['2026-10-14'];
        expect(statusOf(under, '2026-10-12')).toBe('UNDER_15_HOURS');
      });
    });

    it('퇴근 기록 없는 출근(0분)도 0 h · 0 원 줄로 있다', () => {
      const input = partTimer();
      input.worked['2026-10-21'] = 0;
      expect(
        calculatePay(input).breakdown!.days.find(
          (d) => d.workDate === '2026-10-21',
        ),
      ).toEqual(
        day('2026-10-21', { workedMinutes: 0, baseAmount: 0, amount: 0 }),
      );
    });

    it('정직원 · 고용 형태 섞임 · 시급 없음이면 내역이 없다(null)', () => {
      for (const input of [
        fullTimer(),
        partTimer({ isEmploymentMixed: true }),
        partTimer({ hourlyWage: null }),
        partTimer({ contracts: [] }),
      ])
        expect(rawCalculatePay(input).breakdown).toBeNull();
    });
  });

  describe('weekStats (근태 요약 한 주)', () => {
    const week = { periodStart: '2026-10-12', periodEnd: '2026-10-18' };

    it('근무 분 · 연장 분 · 주휴 대상 — 급여 계산과 같은 규칙', () => {
      const input = partTimer(week);
      input.worked['2026-10-16'] = 420;
      expect(weekStats(input)).toEqual({
        workedMinutes: 1_020,
        overtimeMinutes: 120,
        weeklyHoliday: true,
      });
    });

    it('정직원도 주휴 대상을 센다 — 계약 요일 하루를 빠지면 아니다', () => {
      const input = fullTimer(week);
      expect(weekStats(input).weeklyHoliday).toBe(true);
      delete input.worked['2026-10-14'];
      expect(weekStats(input).weeklyHoliday).toBe(false);
    });
  });
});

describe('repriceOvertime (가산만 바꾼 저장 — 저장된 표의 연장만 다시 셈, WHALEERP-794 리뷰 ⑦ · 계산 규칙 9)', () => {
  /** calculatePay 의 표 → 저장된 줄(id 는 줄 차례) */
  const storedOf = (r: PayResult) => ({
    days: r.breakdown!.days.map((d, i) => ({ ...d, id: 100 + i })),
    weeks: r.breakdown!.weeks.map((w, i) => ({ ...w, id: 200 + i })),
  });
  /** 다시 셈한 결과를 저장된 줄에 덮은 표 */
  const applied = (
    stored: ReturnType<typeof storedOf>,
    r: ReturnType<typeof repriceOvertime>,
  ) => ({
    days: stored.days.map((d) => ({
      ...d,
      ...r.days.find((x) => x.id === d.id),
    })),
    weeks: stored.weeks.map((w) => ({
      ...w,
      ...r.weeks.find((x) => x.id === w.id),
    })),
  });
  const withoutId = <T extends { id: number }>(row: T) => {
    const out: Partial<T> = { ...row };
    delete out.id;
    return out;
  };
  const strip = ({ days, weeks }: ReturnType<typeof applied>) => ({
    days: days.map(withoutId),
    weeks: weeks.map(withoutId),
  });

  it('켬 ↔ 끔 — 날짜 줄 연장분 · 줄 금액만 새 배율, 연장근로수당 = 표 연장 합, 같은 입력의 calculatePay 와 같다', () => {
    // 5시간 3분 계약 · 6시간 5분 근무 · 10,030원 — 연장 62분. 켬 62 × 10,030 × 3 ÷ 120 = 15,546.5 → 15,547, 끔 62 × 10,030 ÷ 60 =
    // 10,364.3 → 10,364
    const at = (isPremiumApplied: boolean) =>
      calculatePay(
        partTimer({
          hourlyWage: 10_030,
          contractDays: { MON: 303 },
          periodStart: '2026-10-05',
          periodEnd: '2026-10-11',
          worked: { '2026-10-05': 365 },
          isPremiumApplied,
        }),
      );
    const on = at(true);
    const off = at(false);
    const stored = storedOf(on);
    const r = repriceOvertime(stored, {
      isPremiumApplied: false,
      fallbackWage: 10_030,
    });
    expect(r.days).toEqual([
      { id: 100, overtimeAmount: 10_364, amount: 50_652 + 10_364 },
    ]);
    expect(r.weeks).toEqual([{ id: 200, priorMonthOvertimeAmount: 0 }]);
    expect(r.overtimePay).toBe(10_364);
    expect(r.overtimePay).toBe(off.overtimePay);
    expect(r.basis).toEqual(off.basis.overtimePay);
    expect(strip(applied(stored, r))).toEqual(off.breakdown);

    const back = repriceOvertime(storedOf(off), {
      isPremiumApplied: true,
      fallbackWage: 10_030,
    });
    expect(back.days).toEqual([
      { id: 100, overtimeAmount: 15_547, amount: 50_652 + 15_547 },
    ]);
    expect(back.overtimePay).toBe(on.overtimePay);
    expect(back.basis).toEqual(on.basis.overtimePay);
  });

  it('.5 원 꼬리는 줄마다 HALF_UP — 합이 식으로 한 번 셈한 값과 다르면 시간만, 같으면 식', () => {
    // 3분 × 10,010원 ÷ 60 = 500.5 → 501 이 이틀 = 1,002(한 번이면 6 × 10,010 ÷ 60 = 1,001)
    const stored = {
      days: [
        {
          id: 1,
          workDate: '2026-10-05',
          overtimeMinutes: 3,
          hourlyWage: 10_010,
          baseAmount: 50_000,
        },
        {
          id: 2,
          workDate: '2026-10-06',
          overtimeMinutes: 3,
          hourlyWage: 10_010,
          baseAmount: 50_000,
        },
      ],
      weeks: [
        {
          id: 9,
          priorMonthOvertimeMinutes: 0,
          priorMonthOvertimeHourlyWage: null,
        },
      ],
    };
    const off = repriceOvertime(stored, {
      isPremiumApplied: false,
      fallbackWage: 10_010,
    });
    expect(off.days).toEqual([
      { id: 1, overtimeAmount: 501, amount: 50_501 },
      { id: 2, overtimeAmount: 501, amount: 50_501 },
    ]);
    expect(off.overtimePay).toBe(1_002);
    expect(off.basis).toEqual({ minutes: 6, text: '0.1시간' });
    // 켬 3 × 10,010 × 3 ÷ 120 = 750.75 → 751 이 이틀 = 1,502, 식 6 × 10,010 × 3 ÷ 120 = 1,501.5 → 1,502 — 같아 식
    const on = repriceOvertime(stored, {
      isPremiumApplied: true,
      fallbackWage: 10_010,
    });
    expect(on.overtimePay).toBe(1_502);
    expect(on.basis).toEqual({
      minutes: 6,
      text: '0.1시간 × 10,010원 × 1.5배',
    });
  });

  it('식 구간은 날짜 줄 순(시급별) — 받은 줄 차례와 상관없다', () => {
    const stored = {
      days: [
        {
          id: 2,
          workDate: '2026-10-06',
          overtimeMinutes: 60,
          hourlyWage: 10_000,
          baseAmount: 0,
        },
        {
          id: 1,
          workDate: '2026-10-05',
          overtimeMinutes: 60,
          hourlyWage: 12_000,
          baseAmount: 0,
        },
      ],
      weeks: [],
    };
    const r = repriceOvertime(stored, {
      isPremiumApplied: true,
      fallbackWage: 10_000,
    });
    // 60 × 12,000 × 3 ÷ 120 = 18,000 · 60 × 10,000 × 3 ÷ 120 = 15,000
    expect(r.overtimePay).toBe(33_000);
    expect(r.basis).toEqual({
      minutes: 120,
      text: '1.0시간 × 12,000원 × 1.5배 + 1.0시간 × 10,000원 × 1.5배',
    });
  });

  describe('앞 달 근무 연장 가산', () => {
    // pay-calculation 「앞 달 근무 연장 가산」과 같은 입력 — 10/31 하루에 480분(10,030원)이 매겨진다
    const prior = (isPremiumApplied: boolean) =>
      calculatePay({
        ...partTimer(),
        contracts: [
          {
            start: '2026-11-01',
            end: null,
            hourlyWage: 10_320,
            baseHours: null,
            contractDays: { MON: 300, WED: 300, FRI: 300 },
            includedOvertimeMinutes: 0,
          },
        ],
        leadingContracts: [
          {
            start: '2026-01-01',
            end: '2026-10-30',
            hourlyWage: 10_030,
            baseHours: null,
            contractDays: {
              MON: 480,
              TUE: 480,
              WED: 480,
              THU: 480,
              FRI: 480,
              SAT: 480,
            },
            includedOvertimeMinutes: 0,
          },
        ],
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        worked: {
          ...days('2026-10-26', '2026-10-31', [1, 2, 3, 4, 5, 6], 480),
          ...days('2026-11-02', '2026-11-30', [1, 3, 5], 300),
        },
        isPremiumApplied,
      });

    it('끄면 앞 달 가산 0, 켜면 줄 하나로 HALF_UP(분 × 시급 × 1 ÷ 120) — 앞 달이 하루면 calculatePay 와 같다, 식은 시간만', () => {
      const on = prior(true);
      const off = prior(false);
      const stored = storedOf(on);
      const r = repriceOvertime(stored, {
        isPremiumApplied: false,
        fallbackWage: 10_320,
      });
      expect(r.weeks[0]).toEqual({ id: 200, priorMonthOvertimeAmount: 0 });
      expect(r.overtimePay).toBe(0);
      expect(r.overtimePay).toBe(off.overtimePay);
      // 시간 = 날짜 줄 연장 0 + 앞 달 480분. 식으로 셈하면 480 × 10,030 ÷ 60 = 80,240 ≠ 0 이라 시간만
      expect(r.basis).toEqual({ minutes: 480, text: '8.0시간' });
      expect(r.basis).toEqual(off.basis.overtimePay);
      const offTable = applied(stored, r);
      expect(strip(offTable)).toEqual(off.breakdown);

      // 다시 켬 — 480 × 10,030 × (3 − 2) ÷ 120 = 40,120, 처음 값
      const again = repriceOvertime(offTable, {
        isPremiumApplied: true,
        fallbackWage: 10_320,
      });
      expect(again.weeks[0]).toEqual({
        id: 200,
        priorMonthOvertimeAmount: roundDiv(480 * 10_030 * 1, 120),
      });
      expect(again.weeks[0].priorMonthOvertimeAmount).toBe(40_120);
      expect(again.overtimePay).toBe(on.overtimePay);
      expect(again.basis).toEqual(on.basis.overtimePay);
      expect(strip(applied(offTable, again))).toEqual(on.breakdown);
    });

    it('앞 달 분이 둘 이상의 날에 나뉘었어도 줄 하나로 한 번 반올림한다(승인 때 볼 점 5)', () => {
      // 7분 × 10,010원 × 1 ÷ 120 = 583.9 → 584 (날마다 3분 · 4분이면 250.25 + 333.67 → 250 + 334 = 584, 여기서는 같다)
      const r = repriceOvertime(
        {
          days: [],
          weeks: [
            {
              id: 1,
              priorMonthOvertimeMinutes: 7,
              priorMonthOvertimeHourlyWage: 10_010,
            },
          ],
        },
        { isPremiumApplied: true, fallbackWage: 10_010 },
      );
      expect(r.weeks).toEqual([
        { id: 1, priorMonthOvertimeAmount: roundDiv(7 * 10_010, 120) },
      ]);
      expect(r.overtimePay).toBe(584);
    });
  });

  it('연장 0 분이면 금액 0, 식은 기간 끝 계약 시급(fallbackWage) 0 분 한 구간 — 배율 글자만 바뀐다', () => {
    const on = calculatePay(partTimer());
    const off = calculatePay(partTimer({ isPremiumApplied: false }));
    const r = repriceOvertime(storedOf(on), {
      isPremiumApplied: false,
      fallbackWage: 10_000,
    });
    expect(r.overtimePay).toBe(0);
    expect(r.days.every((d) => d.overtimeAmount === 0)).toBe(true);
    expect(r.basis).toEqual({ minutes: 0, text: '0.0시간 × 10,000원 × 1배' });
    expect(r.basis).toEqual(off.basis.overtimePay);
    expect(
      repriceOvertime(storedOf(off), {
        isPremiumApplied: true,
        fallbackWage: 10_000,
      }).basis,
    ).toEqual({ minutes: 0, text: '0.0시간 × 10,000원 × 1.5배' });
  });

  it('연장 0 분에 fallbackWage 가 null(기간 끝 계약 없음 · 시급 null)이면 식 없이 시간만 「0.0시간」 — 금액 0', () => {
    const on = calculatePay(partTimer());
    const r = repriceOvertime(storedOf(on), {
      isPremiumApplied: false,
      fallbackWage: null,
    });
    expect(r.overtimePay).toBe(0);
    expect(r.days.every((d) => d.overtimeAmount === 0)).toBe(true);
    expect(r.basis).toEqual({ minutes: 0, text: '0.0시간' });
  });
});

// 고용 형태가 바뀐 달(PAY-25, WHALEERP-821) — 2026-12(1일 화, 31일), 시급 12,000원, 정직원 월 기본시간 209시간, 파트 월 ~ 금 하루 6시간
describe('calculatePay — 고용 형태가 바뀌어 나눈 장(PAY-25, WHALEERP-821)', () => {
  const PART_DAYS = { MON: 360, TUE: 360, WED: 360, THU: 360, FRI: 360 };
  const FULL_DAYS = { MON: 480, TUE: 480, WED: 480, THU: 480, FRI: 480 };
  const part = (start: string, end: string | null): ContractTerms => ({
    start,
    end,
    hourlyWage: 12_000,
    baseHours: null,
    contractDays: PART_DAYS,
    includedOvertimeMinutes: 0,
  });
  const full = (start: string, end: string | null): ContractTerms => ({
    start,
    end,
    hourlyWage: 12_000,
    baseHours: 209,
    contractDays: FULL_DAYS,
    includedOvertimeMinutes: 0,
  });
  const sheet = (over: Partial<PayInput>): PayInput => ({
    employmentType: 'PART_TIME',
    contracts: [],
    hiredDate: null,
    retiredDate: null,
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    worked: {},
    isPremiumApplied: true,
    ...over,
  });
  const weekStatus = (r: PayResult) =>
    Object.fromEntries(
      r.breakdown!.weeks.map((w) => [w.weekStartDate, w.weeklyHolidayStatus]),
    );

  it('사례 1 — 파트(~ 12/9) 장: 기본급 504,000 · 주휴 72,000 + 경계 주 43,200', () => {
    const r = calculatePay(
      sheet({
        periodEnd: '2026-12-09',
        contracts: [part('2026-11-01', '2026-12-09')],
        worked: days('2026-11-30', '2026-12-09', [1, 2, 3, 4, 5], 360),
        trailingBoundary: true,
      }),
    );
    expect(r).toMatchObject({ basePay: 504_000, weeklyHolidayPay: 115_200 });
    expect(r.basePay! + r.weeklyHolidayPay! + r.overtimePay!).toBe(619_200);
  });

  it('사례 1 — 정직원(12/10 ~) 장: 그 달 역일로 일할 1,779,871 · 「12,000원 × 월 209시간 × 22일 / 31일」', () => {
    const r = calculatePay(
      sheet({
        employmentType: 'FULL_TIME',
        periodStart: '2026-12-10',
        contracts: [full('2026-12-10', null)],
        worked: days('2026-12-10', '2026-12-31', [1, 2, 3, 4, 5], 480),
        leadingBoundary: true,
      }),
    );
    expect(r.basePay).toBe(1_779_871);
    expect(r.basis.basePay.text).toBe('12,000원 × 월 209시간 × 22일 / 31일');
  });

  it('사례 2 — 파트(~ 12/8) 장: 경계 주는 파트 날 소정 12시간이라 주휴 0, 까닭 UNDER_15_HOURS', () => {
    const r = calculatePay(
      sheet({
        periodEnd: '2026-12-08',
        contracts: [part('2026-11-01', '2026-12-08')],
        worked: days('2026-11-30', '2026-12-08', [1, 2, 3, 4, 5], 360),
        trailingBoundary: true,
      }),
    );
    expect(r).toMatchObject({ basePay: 432_000, weeklyHolidayPay: 72_000 });
    expect(weekStatus(r)['2026-12-07']).toBe('UNDER_15_HOURS');
  });

  it('사례 2 — 정직원(12/9 ~) 장 1,860,774', () => {
    expect(
      calculatePay(
        sheet({
          employmentType: 'FULL_TIME',
          periodStart: '2026-12-09',
          contracts: [full('2026-12-09', null)],
          leadingBoundary: true,
        }),
      ).basePay,
    ).toBe(1_860_774);
  });

  it('사례 3 — 정직원(~ 12/16) 장 1,294,452', () => {
    expect(
      calculatePay(
        sheet({
          employmentType: 'FULL_TIME',
          periodEnd: '2026-12-16',
          contracts: [full('2026-01-01', '2026-12-16')],
          trailingBoundary: true,
        }),
      ).basePay,
    ).toBe(1_294_452);
  });

  it('사례 3 — 파트(12/17 ~) 장: 12/14 주는 정직원 날을 보지 않아 UNDER_15_HOURS, 12/28 주는 이 달이 맡아 57,600 — 지급 921,600', () => {
    const r = calculatePay(
      sheet({
        periodStart: '2026-12-17',
        contracts: [part('2026-12-17', null)],
        worked: {
          ...days('2026-12-14', '2026-12-16', [1, 2, 3], 480),
          ...days('2026-12-17', '2026-12-31', [1, 2, 3, 4, 5], 360),
        },
        leadingBoundary: true,
      }),
    );
    expect(r).toMatchObject({
      basePay: 792_000,
      weeklyHolidayPay: 129_600,
      overtimePay: 0,
    });
    expect(weekStatus(r)).toEqual({
      '2026-12-14': 'UNDER_15_HOURS',
      '2026-12-21': 'PAID',
      '2026-12-28': 'PAID',
    });
    expect(
      r.breakdown!.weeks.find((w) => w.weekStartDate === '2026-12-28')!
        .weeklyHolidayAmount,
    ).toBe(57_600);
  });

  it('앞 경계가 없으면 12/14 주를 계약 밖 날로 본다(경계 표시가 판정을 바꾼다)', () => {
    const r = calculatePay(
      sheet({
        periodStart: '2026-12-17',
        contracts: [part('2026-12-17', null)],
        worked: days('2026-12-14', '2026-12-31', [1, 2, 3, 4, 5], 360),
      }),
    );
    expect(weekStatus(r)['2026-12-14']).toBe('OUTSIDE_CONTRACT');
  });

  it('1일 경계 — 11월 정직원 · 12월 파트: 11/30 ~ 12/6 주에 11/30 을 더하지 않는다(주휴)', () => {
    const input = (leadingBoundary: boolean) =>
      sheet({
        contracts: [part('2026-12-01', null)],
        leadingContracts: [full('2026-11-01', '2026-11-30')],
        worked: {
          '2026-11-30': 480,
          ...days('2026-12-01', '2026-12-31', [1, 2, 3, 4, 5], 360),
        },
        leadingBoundary,
      });
    const week = (r: PayResult) =>
      r.breakdown!.weeks.find((w) => w.weekStartDate === '2026-11-30')!;
    const bounded = week(calculatePay(input(true)));
    expect(bounded).toMatchObject({
      weeklyHolidayStatus: 'PAID',
      weeklyHolidayBaseMinutes: 4 * 360,
      priorMonthWorkedMinutes: 0,
    });
    // 경계가 없으면 앞 달 날(11/30 정직원 8시간)이 주휴에 들어간다
    expect(week(calculatePay(input(false))).weeklyHolidayBaseMinutes).toBe(
      4 * 360 + 480,
    );
  });

  it('1일 경계 — 주 40시간도 앞 달 날을 더하지 않는다', () => {
    const input = (leadingBoundary: boolean) =>
      sheet({
        employmentType: 'FULL_TIME',
        periodStart: '2026-12-10',
        contracts: [full('2026-12-10', null)],
        leadingContracts: [part('2026-11-01', '2026-12-09')],
        worked: {
          ...days('2026-12-07', '2026-12-09', [1, 2, 3], 360),
          ...days('2026-12-10', '2026-12-13', [0, 4, 5, 6], 480),
        },
        leadingBoundary,
      });
    expect(calculatePay(input(true)).overtimeMinutes).toBe(0);
    expect(calculatePay(input(false)).overtimeMinutes).toBe(600);
  });

  it('말일 경계 — 12월 정직원이 체결된 뒤 11월 파트 장: 11/30 ~ 12/6 주는 11월 날만으로 UNDER_15_HOURS(다음 달에서 셈 아님)', () => {
    const input = (trailingBoundary: boolean) =>
      sheet({
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        contracts: [part('2026-01-01', '2026-11-30')],
        worked: days('2026-10-26', '2026-11-30', [1, 2, 3, 4, 5], 360),
        trailingBoundary,
      });
    expect(weekStatus(calculatePay(input(true)))['2026-11-30']).toBe(
      'UNDER_15_HOURS',
    );
    expect(weekStatus(calculatePay(input(false)))['2026-11-30']).toBe(
      'COUNTED_IN_NEXT_MONTH',
    );
  });

  it('뒤 경계 주에 그 장 날로 소정을 채웠는데 결근이면 ABSENT', () => {
    const worked = days('2026-11-30', '2026-12-09', [1, 2, 3, 4, 5], 360);
    delete worked['2026-12-08'];
    const r = calculatePay(
      sheet({
        periodEnd: '2026-12-09',
        contracts: [part('2026-11-01', '2026-12-09')],
        worked,
        trailingBoundary: true,
      }),
    );
    expect(weekStatus(r)['2026-12-07']).toBe('ABSENT');
  });

  it('leadingFrom 으로 첫 주 앞 날이 잘려도 뒤 경계 주로 본다 — 1/1 하루 파트 장(12/30 ~), 1/2 · 1/3 정직원 날은 판정에 들지 않는다', () => {
    // 12/30(수) 정직원 → 파트, 1/2(토) 다시 정직원. 첫 주 12/28 ~ 1/3 이 leadingFrom 으로 12/30 ~ 1/3 다섯 날로 잘린다
    const r = calculatePay(
      sheet({
        periodStart: '2027-01-01',
        periodEnd: '2027-01-01',
        contracts: [part('2026-12-30', '2027-01-01')],
        worked: {
          ...days('2026-12-30', '2027-01-01', [1, 2, 3, 4, 5], 360),
          '2027-01-02': 480,
        },
        leadingFrom: '2026-12-30',
        trailingBoundary: true,
      }),
    );
    // 앞 달 몫(12/30 · 31, 12시간)은 조건을 못 채워 이 장이 12/30 ~ 1/1(18시간)로 판정한다
    expect(weekStatus(r)['2026-12-28']).toBe('PAID');
    expect(r.weeklyHolidayPay).toBeGreaterThan(0);
  });
});
