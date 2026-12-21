import type {
  MyPayslipDetailResponseDto,
  MyPayslipItemDto,
} from './dto/my-payslip.response.dto';

// 급여명세서 PDF 의 표 줄 — 관리자 웹 [급여명세서 미리보기](whale-erp-front src/app/payslips/[payslipId]/work-breakdown.ts · payslip-review.tsx
// calculationRows)와 직원 앱 상세(whale-erp-staff src/lib/work-breakdown.ts)를 그대로 옮겼다. 사장님이 미리보기로 본 명세서와 직원이 받는 화면 · PDF 가
// 같아야 해서다(2026-12-11 통합테스트 사용자 지정). 세 곳 중 하나를 고치면 나머지도 같이 고친다.

type Breakdown = NonNullable<MyPayslipDetailResponseDto['workBreakdown']>;
type Week = Breakdown['weeks'][number];

/** 일자별 근무 내역 표 한 줄. 날짜 줄(day)은 날짜 · 요일 · 비고 칸, 그 밖(summary)은 이름 칸 */
export interface WorkBreakdownRow {
  key: string;
  kind: 'day' | 'summary';
  /** 「2026-12-01」 — 날짜 줄만 */
  date: string;
  /** 요일 한 글자 — 날짜 줄만 */
  weekday: string;
  /** 줄 이름 — 날짜 줄이 아닐 때만 */
  label: string;
  /** 비고 칸 — 「연장근로 1 h」 · 「10월 명세서에 포함」 · 「미지급 · 까닭」, 날짜 줄이 공식 휴일이면 앞에 「공휴일 · 성탄절」 */
  note: string | null;
  hours: string;
  wage: string;
  amount: string;
  /** 한 달 합계 줄(기본급 · 연장근로수당 · 주휴수당)만 — 계산 방법 식을 셀 분 · 시급(한 달에 하나일 때만) · 출퇴근으로 셈한 금액 */
  calculation?: { minutes: number; wage: number | null; amount: number };
}

/** 「계산 방법」 표 한 줄 — 항목 · 산출식 · 금액 */
export interface CalculationRow {
  name: string;
  formula: string;
  amount: number;
}

/** 표 안 시간 글자 「8 h」 · 「6.5 h」 · 「7.83 h」 */
export const workHoursText = (minutes: number) =>
  `${Number((minutes / 60).toFixed(2))} h`;
const formatAmount = (amount: number) => amount.toLocaleString('ko-KR');
/** 미리보기의 원 표기 「11,000 원」 */
export const won = (amount: number) => `${formatAmount(amount)} 원`;

/** 계산 방법 식의 시간 「13시간 20분」 — 표의 「13.33 h」는 반올림이라 시급을 곱하면 금액과 어긋난다(2026-12-11 통합테스트 리뷰). 주휴는 ÷ 5 라 「7시간 50.4분」도 된다 */
export function exactHoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Number((minutes - h * 60).toFixed(1));
  return m === 0 ? `${h}시간` : h === 0 ? `${m}분` : `${h}시간 ${m}분`;
}

/**
 * 「시간 × 시급(× 배율)」 식 — 그 곱을 원 단위로 반올림한 값이 금액과 꼭 같을 때만. 금액은 날마다(주휴는 주마다) 반올림해 더한 값이라 몇 원 어긋날 수 있고,
 * 그때 식을 두면 곱해 본 직원이 금액이 틀렸다고 읽는다 — null 이면 부르는 쪽이 「일자별 근무 내역 합계」로 쓴다(근로기준법 시행령 제27조의2 계산방법).
 * 관리자 웹 · 직원 앱 work-breakdown.ts 의 exactFormula 와 같다
 */
export function exactFormula(
  minutes: number,
  wage: number | null,
  amount: number,
  rate?: 1 | 1.5,
): string | null {
  if (!minutes || !wage) return null;
  if (Math.round((minutes * wage * (rate ?? 1)) / 60) !== amount) return null;
  return `${exactHoursText(minutes)} × ${won(wage)}${rate === undefined ? '' : ` × ${rate}배`}`;
}

// 공제 보이는 순서 — 관리자 웹 [급여명세서 미리보기](front payslip-row.ts sortDeductions) · 직원 앱과 같다: 4대보험(국민연금 · 건강보험 ·
// 장기요양보험 · 고용보험) → 세금(소득세 · 지방소득세) → 3.3% 두 줄 → 추가 공제(받은 순서). 항목 마스터 순서는 고용보험이 장기요양보험 앞, 3.3% 가 추가 공제 뒤다
const DEDUCTION_ORDER = [
  'NATIONAL_PENSION',
  'HEALTH_INSURANCE',
  'LONG_TERM_CARE_INSURANCE',
  'EMPLOYMENT_INSURANCE',
  'INCOME_TAX',
  'LOCAL_INCOME_TAX',
  'BUSINESS_INCOME_TAX',
  'BUSINESS_LOCAL_INCOME_TAX',
];

/** 공제 줄을 관리자 미리보기 순서로 — 모르는 기본 공제는 세금 뒤, 추가 공제(ADDITIONAL)는 맨 뒤에 받은 순서대로 */
export function sortDeductions<
  T extends Pick<MyPayslipItemDto, 'itemCode' | 'itemCategory'>,
>(items: readonly T[]): T[] {
  const rank = (item: T) => {
    if (item.itemCategory === 'ADDITIONAL') return DEDUCTION_ORDER.length + 1;
    const i = DEDUCTION_ORDER.indexOf(item.itemCode);
    return i < 0 ? DEDUCTION_ORDER.length : i;
  };
  return items
    .map((item, index) => ({ item, index }))
    .sort((x, y) => rank(x.item) - rank(y.item) || x.index - y.index)
    .map((x) => x.item);
}

/** 식이 맞지 않을 때의 계산 방법 글자 — 위 「일자별 근무 내역」 표의 날짜별 금액을 더한 값이라는 뜻 */
export const WORK_TABLE_SUM = '일자별 근무 내역 합계';

const WEEKDAY_CODES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const addDays = (ymd: string, n: number) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const weekdayCode = (ymd: string) =>
  WEEKDAY_CODES[new Date(`${ymd}T00:00:00Z`).getUTCDay()];
const monthName = (start: string, n: number) =>
  `${((Number(start.slice(5, 7)) - 1 + n + 12) % 12) + 1}월`;
const mondayOf = (ymd: string) =>
  addDays(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7));

/** 근무 · 금액 없이 앞 · 다음 달 명세서가 맡는 주 — 날짜 줄(비고에 까닭) + 「주간 소계 -」 한 줄만 */
const otherMonthWeek = (w: Week) =>
  w.days.length === 0 &&
  w.totalAmount === 0 &&
  w.priorMonthOvertimeAmount === 0 &&
  (w.weeklyHolidayStatus === 'PAID_IN_PREVIOUS_MONTH' ||
    w.weeklyHolidayStatus === 'COUNTED_IN_NEXT_MONTH');

/**
 * workBreakdown → 표 줄. 그 달 1일부터 말일까지 모든 날짜(근무하지 않은 날은 「-」), 주마다 날짜 줄 → (앞 달 근무 연장 가산) → 주간 소계 →
 * 주휴 수당 → 주간 소계(주휴 포함), 맨 아래 기본급 · 연장근로수당(있을 때만) · 주휴수당 · 급여 소계
 */
export function workBreakdownRows(
  b: Breakdown,
  labels: {
    weekday: (value: string) => string;
    holidayStatus: (value: string) => string;
  },
  period: { start: string; end: string },
): WorkBreakdownRow[] {
  const summary = (
    key: string,
    label: string,
    hours: string,
    wage: string,
    amount: string,
    note: string | null = null,
  ): WorkBreakdownRow => ({
    key,
    kind: 'summary',
    date: '',
    weekday: '',
    label,
    note,
    hours,
    wage,
    amount,
  });
  const rows: WorkBreakdownRow[] = [];
  const elsewhereText = (status: string) =>
    status === 'PAID_IN_PREVIOUS_MONTH'
      ? `${monthName(period.start, -1)} 명세서에 포함`
      : `${monthName(period.start, 1)} 명세서에 포함`;
  // 공식 휴일인 날은 비고 맨 앞에 「공휴일 · 이름」, 다른 비고가 있으면 뒤에 「 · 」로 잇는다(WHALEERP-825, S-DOVWAR)
  const holidayNames = new Map(b.holidays.map((h) => [h.date, h.name]));
  const withHoliday = (date: string, note: string | null) => {
    const name = holidayNames.get(date);
    if (name === undefined) return note;
    return note === null ? `공휴일 · ${name}` : `공휴일 · ${name} · ${note}`;
  };
  const weeks = new Map(b.weeks.map((w) => [w.weekStartDate, w]));
  const starts = new Set(b.weeks.map((w) => w.weekStartDate));
  for (
    let monday = mondayOf(period.start);
    monday <= period.end;
    monday = addDays(monday, 7)
  )
    starts.add(monday);
  for (const start of [...starts].sort()) {
    const w = weeks.get(start);
    const at = (suffix: string) => `${start}/${suffix}`;
    const holidayNote = (status: string) =>
      status === 'PAID_IN_PREVIOUS_MONTH' || status === 'COUNTED_IN_NEXT_MONTH'
        ? elsewhereText(status)
        : `미지급 · ${labels.holidayStatus(status)}`;
    const elsewhere =
      !w || !otherMonthWeek(w) ? null : elsewhereText(w.weeklyHolidayStatus);
    const worked = new Map((w?.days ?? []).map((d) => [d.workDate, d]));
    const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter(
      (date) => date >= period.start && date <= period.end,
    );
    for (const date of dates) {
      const d = worked.get(date);
      rows.push(
        d
          ? {
              key: at(d.workDate),
              kind: 'day',
              date: d.workDate,
              weekday: labels.weekday(d.weekday),
              label: '',
              note: withHoliday(
                d.workDate,
                d.overtimeMinutes > 0
                  ? `연장근로 ${workHoursText(d.overtimeMinutes)}`
                  : null,
              ),
              hours: workHoursText(d.workedMinutes),
              wage: won(d.hourlyWage),
              amount: won(d.amount),
            }
          : {
              key: at(date),
              kind: 'day',
              date,
              weekday: labels.weekday(weekdayCode(date)),
              label: '',
              note: withHoliday(date, elsewhere),
              hours: '-',
              wage: '',
              amount: '-',
            },
      );
    }
    if (!w || otherMonthWeek(w)) {
      if (dates.length)
        rows.push(summary(at('subtotal'), '주간 소계', '-', '', '-'));
      continue;
    }
    if (w.priorMonthOvertimeAmount > 0)
      rows.push(
        summary(
          at('prior-overtime'),
          '앞 달 근무 연장 가산',
          workHoursText(w.priorMonthOvertimeMinutes),
          w.priorMonthOvertimeHourlyWage === null
            ? ''
            : won(w.priorMonthOvertimeHourlyWage),
          won(w.priorMonthOvertimeAmount),
        ),
      );
    // 시급은 비운다 — 소계에는 연장 1.5배 · 주휴가 섞여 시간 × 시급이 금액과 맞지 않는다(2026-12-11 통합테스트 리뷰)
    rows.push(
      summary(
        at('subtotal'),
        '주간 소계',
        workHoursText(w.workedMinutes),
        '',
        won(w.amount),
      ),
    );
    rows.push(
      w.weeklyHolidayStatus === 'PAID'
        ? summary(
            at('holiday'),
            '주휴 수당',
            workHoursText(w.weeklyHolidayMinutes),
            w.weeklyHolidayHourlyWage === null
              ? ''
              : won(w.weeklyHolidayHourlyWage),
            won(w.weeklyHolidayAmount),
            w.priorMonthWorkedMinutes > 0
              ? `${monthName(period.start, -1)} 근무 ${workHoursText(w.priorMonthWorkedMinutes)} 포함`
              : null,
          )
        : summary(
            at('holiday'),
            '주휴 수당',
            '',
            '',
            won(w.weeklyHolidayAmount),
            holidayNote(w.weeklyHolidayStatus),
          ),
    );
    rows.push(
      summary(
        at('total'),
        '주간 소계(주휴 포함)',
        workHoursText(
          w.workedMinutes +
            (w.weeklyHolidayStatus === 'PAID' ? w.weeklyHolidayMinutes : 0),
        ),
        '',
        won(w.totalAmount),
      ),
    );
  }
  const sum = (pick: (w: Week) => number) =>
    b.weeks.reduce((total, w) => total + pick(w), 0);
  const single = (wages: number[]) =>
    new Set(wages).size === 1 ? won(wages[0]) : '';
  const paid = (w: Week) => w.weeklyHolidayStatus === 'PAID';
  const dayWages = b.weeks.flatMap((w) => w.days.map((d) => d.hourlyWage));
  const holidayWages = b.weeks.flatMap((w) =>
    paid(w) && w.weeklyHolidayHourlyWage !== null
      ? [w.weeklyHolidayHourlyWage]
      : [],
  );
  const workMinutes = sum((w) => w.workedMinutes);
  const holidayMinutes = sum((w) => (paid(w) ? w.weeklyHolidayMinutes : 0));
  const days = b.weeks.flatMap((w) => w.days);
  const overtimeMinutes = days.reduce((t, d) => t + d.overtimeMinutes, 0);
  const overtimeAmount =
    days.reduce((t, d) => t + d.overtimeAmount, 0) +
    sum((w) => w.priorMonthOvertimeAmount);
  const one = (wages: number[]) =>
    new Set(wages).size === 1 ? wages[0] : null;
  const baseAmount = days.reduce((t, d) => t + d.baseAmount, 0);
  const holidayAmount = sum((w) => w.weeklyHolidayAmount);
  rows.push({
    ...summary(
      'month/work',
      '기본급',
      workHoursText(workMinutes - overtimeMinutes),
      single(dayWages),
      won(baseAmount),
    ),
    calculation: {
      minutes: workMinutes - overtimeMinutes,
      wage: one(dayWages),
      amount: baseAmount,
    },
  });
  if (overtimeMinutes > 0 || overtimeAmount > 0)
    rows.push({
      ...summary(
        'month/overtime',
        '연장근로수당',
        workHoursText(
          overtimeMinutes + sum((w) => w.priorMonthOvertimeMinutes),
        ),
        '',
        won(overtimeAmount),
      ),
      // 식은 이 달 날 연장만 센다 — 앞 달 근무 연장 가산이 섞이면 금액이 맞지 않아 식 대신 「일자별 근무 내역 합계」가 된다
      calculation: {
        minutes: overtimeMinutes,
        wage: one(dayWages),
        amount: overtimeAmount,
      },
    });
  rows.push({
    ...summary(
      'month/holiday',
      '주휴수당',
      workHoursText(holidayMinutes),
      single(holidayWages),
      won(holidayAmount),
    ),
    calculation: {
      minutes: holidayMinutes,
      wage: one(holidayWages),
      amount: holidayAmount,
    },
  });
  rows.push(
    summary(
      'total',
      '급여 소계',
      workHoursText(workMinutes + holidayMinutes),
      single([...dayWages, ...holidayWages]),
      won(b.totalAmount),
    ),
  );
  return rows;
}

/** 한 달 합계 줄(기본급 · 연장근로수당 · 주휴수당)을 지급 항목 금액(관리자가 고친 값)에 맞추고, 급여 소계는 세 줄의 합 */
export function withItemAmounts(
  rows: WorkBreakdownRow[],
  items: readonly Pick<MyPayslipItemDto, 'itemCode' | 'adjustedAmount'>[],
): WorkBreakdownRow[] {
  const codes: Record<string, string> = {
    'month/work': 'BASE_PAY',
    'month/overtime': 'OVERTIME_PAY',
    'month/holiday': 'WEEKLY_HOLIDAY_PAY',
  };
  let changed = false;
  let total = 0;
  const next = rows.map((r) => {
    const code = codes[r.key];
    if (!code) return r;
    const calculated = Number(r.amount.replace(/[^\d]/g, '')) || 0;
    const now = items.find((i) => i.itemCode === code)?.adjustedAmount ?? null;
    if (now === null || now === calculated) {
      total += calculated;
      return r;
    }
    changed = true;
    total += now;
    return { ...r, amount: won(now) };
  });
  return changed
    ? next.map((r) => (r.key === 'total' ? { ...r, amount: won(total) } : r))
    : next;
}

const amountOf = (i: MyPayslipItemDto) =>
  i.adjustedAmount ?? i.calculatedAmount ?? 0;

/**
 * 「계산 방법」 표 줄 — 근로기준법 시행령 제27조의2(항목별 계산방법 · 연장 · 야간 · 휴일근로 시간 수). 시스템 계산 항목은 식, 관리자가 고친 금액 ·
 * 직접 입력하는 야간 · 휴일근로수당은 시간 + 「사업장 지급 금액」, 고친 3.3% 는 「사업장 공제 금액」. 식이 없는 줄과 0원 줄은 두지 않는다
 */
export function calculationRows(
  p: Pick<
    MyPayslipDetailResponseDto,
    'isPremiumApplied' | 'isWithholdingApplied' | 'grossPayAmount'
  >,
  items: readonly MyPayslipItemDto[],
  rows: readonly WorkBreakdownRow[] | null,
): CalculationRow[] {
  const out: CalculationRow[] = [];
  const edited = (i: MyPayslipItemDto) =>
    i.adjustedAmount !== null && i.adjustedAmount !== i.calculatedAmount;
  const month = (key: string) => rows?.find((r) => r.key === key);
  const paid = (minutes: number | null) =>
    minutes
      ? `${workHoursText(minutes)} · 사업장 지급 금액`
      : '사업장 지급 금액';
  for (const i of items) {
    const amount = amountOf(i);
    if (amount === 0) continue;
    let formula: string | null = null;
    if (i.itemCode === 'BASE_PAY' || i.itemCode === 'WEEKLY_HOLIDAY_PAY') {
      const r = month(
        i.itemCode === 'BASE_PAY' ? 'month/work' : 'month/holiday',
      );
      formula = edited(i)
        ? '사업장 지급 금액'
        : r?.calculation
          ? (exactFormula(r.calculation.minutes, r.calculation.wage, amount) ??
            WORK_TABLE_SUM)
          : i.calculationText;
    } else if (i.itemCode === 'OVERTIME_PAY') {
      // 시간 × 시급 × 배율이 금액과 꼭 같을 때만 식, 아니면 「일자별 근무 내역 합계」(2026-12-11 통합테스트 리뷰)
      const calculation = month('month/overtime')?.calculation;
      formula = edited(i)
        ? paid(i.workMinutes)
        : calculation && i.workMinutes && p.isPremiumApplied !== null
          ? (exactFormula(
              calculation.minutes,
              calculation.wage,
              amount,
              p.isPremiumApplied ? 1.5 : 1,
            ) ?? WORK_TABLE_SUM)
          : i.calculationText;
    } else if (
      i.itemCode === 'NIGHT_WORK_PAY' ||
      i.itemCode === 'HOLIDAY_WORK_PAY'
    ) {
      formula = paid(i.workMinutes);
    }
    if (formula) out.push({ name: i.itemName, formula, amount });
  }
  // 3.3% — 사업소득세 = 지급액계의 3%(10원 미만 버림), 지방소득세 = 사업소득세의 10%. 그 값과 다르면 고친 금액
  const income = items.find((i) => i.itemCode === 'BUSINESS_INCOME_TAX');
  const local = items.find((i) => i.itemCode === 'BUSINESS_LOCAL_INCOME_TAX');
  const gross = p.grossPayAmount;
  if (
    p.isWithholdingApplied &&
    income &&
    amountOf(income) !== 0 &&
    gross !== null
  )
    out.push({
      name: income.itemName,
      formula:
        amountOf(income) === Math.floor((gross * 3) / 1000) * 10
          ? `${formatAmount(gross)} × 3%`
          : '사업장 공제 금액',
      amount: amountOf(income),
    });
  if (p.isWithholdingApplied && income && local && amountOf(local) !== 0)
    out.push({
      name: local.itemName,
      formula:
        amountOf(local) === Math.floor(amountOf(income) / 100) * 10
          ? `${formatAmount(amountOf(income))} × 10%`
          : '사업장 공제 금액',
      amount: amountOf(local),
    });
  return out;
}
