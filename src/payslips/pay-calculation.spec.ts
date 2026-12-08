import { Weekday } from '@prisma/client';
import {
  addDay,
  calculatePay,
  ContractTerms,
  hoursText,
  roundDiv,
  PayInput,
  weekStats,
} from './pay-calculation';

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

    it('식을 다시 셈한 값이 금액과 다르면 식 대신 시간만 — 기간 앞 날(앞 계약 시급)의 연장을 뺀 음수 구간(리뷰)', () => {
      // 11/1 이 일요일. 앞 계약(10,030원)이 10/30 에 끝나 10/26 주는 앞 달 몫으로 주휴 조건을 못 채우고 11월이 주 전체로 맡는다 —
      // 그 주 48시간의 주 40시간 초과 8시간은 10/31(앞 계약 시급)에 매겨지고, 기본급은 11월 날만 세므로 10,030원 구간이 음수가 된다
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
      // 금액(그대로): 11월 65시간 × 10,320원 − 연장 8시간 × 10,030원
      expect(r.basePay).toBe(Math.round(65 * 10_320 - 8 * 10_030));
      // 시간 수는 법정 기재사항이라 남긴다(PR #317 리뷰)
      expect(r.basis.basePay).toEqual({ minutes: 3_420, text: '57.0시간' });
      // 연장 · 주휴는 식과 금액이 맞아 그대로 낸다
      expect(r.basis.overtimePay.text).toBe('8.0시간 × 10,030원 × 1.5배');
      expect(r.overtimePay).toBe(8 * 10_030 * 1.5);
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
