import { EmploymentType, Prisma, PrismaClient, Weekday } from '@prisma/client';
import { addDays, kstDayStart } from '../staff-members/kst-date';
import {
  CONTRACT_END_SELECT,
  effectiveEnd,
  employmentMixed,
  periodContractIds,
} from './payslip-attendance-reasons';
import {
  calculatePay,
  contractOn,
  ContractTerms,
  employedDaysIn,
  hoursText,
  mondayOf,
  monthDaysOf,
  PayBasis,
  PayInput,
  PayResult,
  roundDiv,
} from './pay-calculation';
import { employmentBoundaries } from './payslip-split';

type Db = PrismaClient | Prisma.TransactionClient;

/** 시스템이 계산하는 지급 항목 코드(payslip_item_masters.is_system_calculated) */
export const CALCULATED_ITEM_CODES = [
  'BASE_PAY',
  'WEEKLY_HOLIDAY_PAY',
  'OVERTIME_PAY',
] as const;
export type CalculatedItemCode = (typeof CALCULATED_ITEM_CODES)[number];

const KST_MS = 9 * 60 * 60 * 1000;
const kstDate = (at: Date) =>
  new Date(at.getTime() + KST_MS).toISOString().slice(0, 10);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const timeMinutes = (t: Date) => t.getUTCHours() * 60 + t.getUTCMinutes();
const WEEKDAYS: readonly Weekday[] = [
  'SUN',
  'MON',
  'TUE',
  'WED',
  'THU',
  'FRI',
  'SAT',
];

export interface PayslipBasis {
  staffMemberId: number;
  /**
   * 급여 기간에 걸친 체결 완료 근로계약(`periodContractIds`). 날마다 그날 효력이 있는 계약으로 계산한다. 비어 있으면(근태 요약에서
   * 계약이 없는 직원) 시급 · 계약 요일 없이 근무 분만 센다
   */
  contractIds: readonly number[];
  employmentType: EmploymentType;
  periodStartDate: Date;
  periodEndDate: Date;
  isPremiumApplied: boolean;
  /** 고용 형태 경계(`employmentBoundaries`) — 부르는 쪽이 이미 읽었으면 넘긴다. 없으면 calculatePayslip 이 읽는다 */
  boundaries?: {
    leadingBoundary: boolean;
    trailingBoundary: boolean;
    leadingFrom?: string | null;
  };
}

/**
 * 명세서 하나의 기본급 · 주휴수당 · 연장근로수당(WHALEERP-227). 급여 기간에 걸친 근로계약의 시급 · 월 기본시간 · 월간
 * 연장 · 요일별 근무(날마다 그날 효력이 있는 계약, 2026-10-26)와 그 직원 레코드의 입사일 · 퇴직일 · 출퇴근 기록으로 셈한다. 기간 앞 날 ·
 * 뒤 날이 다른 고용 형태면(나눈 장 · 1일 · 말일 경계, PAY-25 · WHALEERP-821) 그 경계를 넘겨 주휴 · 주 40시간을 판정하지 않는다.
 *
 * 하루 근무는 그날(한국) 출근한 기록과 그 짝 퇴근 사이의 분 합에서 휴게를 뺀 것이다. 휴게는 그날 근무스케줄의 휴게 분,
 * 근무스케줄이 없으면 그날 계약의 그 요일 휴게다. 퇴근이 없는 출근은 0 분이지만 출근한 날로는 센다(주휴 개근). 확인 필요 사유가
 * 남은 기록도 넣는다(ATT-11 — 명세서에 검토 대기 사유로 알린다).
 */
export async function calculatePayslip(
  db: Db,
  basis: PayslipBasis,
): Promise<PayResult> {
  const input = await payInputOf(db, basis);
  // 고용 형태 경계(PAY-25) — 앞 날 · 뒤 날이 다른 형태면 주휴 · 주 40시간을 그 장 날만으로
  return calculatePay({
    ...input,
    ...(basis.boundaries ?? (await employmentBoundaries(db, basis))),
  });
}

/** 계산 입력 — 근로계약 · 그 직원 레코드의 출퇴근 기록 · 근무스케줄 휴게를 읽어 PayInput 으로 */
export async function payInputOf(
  db: Db,
  basis: PayslipBasis,
): Promise<PayInput> {
  const periodStart = ymd(basis.periodStartDate);
  const periodEnd = ymd(basis.periodEndDate);
  const monday = new Date(`${mondayOf(periodStart)}T00:00:00Z`);
  const from = kstDayStart(monday);
  const to = kstDayStart(addDays(basis.periodEndDate, 1));
  // 계산은 기간 앞 주(월요일부터)의 날도 본다 — 달을 걸친 주의 주휴 · 주 40시간을 앞 달 몫까지 그날 계약으로 판정해야 해서, 그 날들을
  // 덮는 계약도 읽는다(1일에 재계약하면 앞 계약). 명세서가 참조하는 계약 · 계약 변경 사유는 기간 계약(`basis.contractIds`) 그대로다
  const leading =
    monday < basis.periodStartDate
      ? await periodContractIds(
          db,
          basis.staffMemberId,
          monday,
          addDays(basis.periodStartDate, -1),
        )
      : [];
  const contractIds = [...new Set([...basis.contractIds, ...leading])];

  const [contracts, staff, checkIns, schedules] = await Promise.all([
    db.contract.findMany({
      where: { contractId: { in: contractIds } },
      orderBy: [{ startDate: 'desc' }, { contractId: 'desc' }],
      select: {
        contractId: true,
        employmentType: true,
        wageAmount: true,
        baseHours: true,
        monthlyOvertimeHours: true,
        startDate: true,
        ...CONTRACT_END_SELECT,
        contractWorkDays: {
          select: {
            weekday: true,
            startTime: true,
            endTime: true,
            breakStartTime: true,
            breakEndTime: true,
          },
        },
      },
    }),
    db.staffMember.findUniqueOrThrow({
      where: { staffMemberId: basis.staffMemberId },
      select: { hiredDate: true, retiredDate: true },
    }),
    db.attendanceRecord.findMany({
      where: {
        staffMemberId: basis.staffMemberId,
        kind: 'CHECK_IN',
        recordedAt: { gte: from, lt: to },
      },
      select: { attendanceRecordId: true, recordedAt: true },
    }),
    db.workSchedule.findMany({
      where: {
        staffMemberId: basis.staffMemberId,
        isDeleted: false,
        startAt: { gte: from, lt: to },
      },
      select: { startAt: true, breakMinutes: true },
    }),
  ]);
  const checkOuts = await db.attendanceRecord.findMany({
    where: {
      kind: 'CHECK_OUT',
      checkInAttendanceRecordId: {
        in: checkIns.map((r) => r.attendanceRecordId),
      },
    },
    select: { checkInAttendanceRecordId: true, recordedAt: true },
  });
  const outOf = new Map(
    checkOuts.map((r) => [r.checkInAttendanceRecordId, r.recordedAt]),
  );

  const terms: (ContractTerms & {
    contractId: number;
    breaks: Partial<Record<Weekday, number>>;
  })[] = contracts.map((c) => {
    const contractDays: Partial<Record<Weekday, number>> = {};
    const breaks: Partial<Record<Weekday, number>> = {};
    for (const d of c.contractWorkDays) {
      const rest =
        d.breakStartTime && d.breakEndTime
          ? timeMinutes(d.breakEndTime) - timeMinutes(d.breakStartTime)
          : 0;
      contractDays[d.weekday] =
        timeMinutes(d.endTime) - timeMinutes(d.startTime) - rest;
      breaks[d.weekday] = rest;
    }
    return {
      contractId: c.contractId,
      start: c.startDate ? ymd(c.startDate) : periodStart,
      end: effectiveEnd(c),
      hourlyWage: c.wageAmount,
      baseHours: c.baseHours === null ? null : Number(c.baseHours),
      contractDays,
      includedOvertimeMinutes: c.monthlyOvertimeHours
        ? Math.round(Number(c.monthlyOvertimeHours) * 60)
        : 0,
      breaks,
    };
  });
  const scheduledBreak = new Map<string, number>();
  for (const s of schedules) {
    const day = kstDate(s.startAt);
    scheduledBreak.set(day, (scheduledBreak.get(day) ?? 0) + s.breakMinutes);
  }

  const raw = new Map<string, number>();
  for (const r of checkIns) {
    const day = kstDate(r.recordedAt);
    const out = outOf.get(r.attendanceRecordId);
    const minutes = out
      ? Math.max(
          0,
          Math.floor((out.getTime() - r.recordedAt.getTime()) / 60_000),
        )
      : 0;
    raw.set(day, (raw.get(day) ?? 0) + minutes);
  }
  const worked: Record<string, number> = {};
  for (const [day, minutes] of raw) {
    const weekday = WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
    const rest =
      scheduledBreak.get(day) ?? contractOn(terms, day)?.breaks[weekday] ?? 0;
    worked[day] = Math.max(0, minutes - rest);
  }

  return {
    employmentType: basis.employmentType,
    // 앞 계약은 기간 앞 날에만 쓴다 — 기간 안 공백일 · 시급 없음 판정에 섞이지 않게(계약이 없으면 근무 분만 세는 규칙도 그대로)
    contracts: terms.filter((t) => basis.contractIds.includes(t.contractId)),
    leadingContracts: terms.filter(
      (t) => !basis.contractIds.includes(t.contractId),
    ),
    hiredDate: staff.hiredDate ? ymd(staff.hiredDate) : null,
    retiredDate: staff.retiredDate ? ymd(staff.retiredDate) : null,
    periodStart,
    periodEnd,
    worked,
    isPremiumApplied: basis.isPremiumApplied,
    isEmploymentMixed: employmentMixed(
      contracts.filter((c) => basis.contractIds.includes(c.contractId)),
    ),
  };
}

/** 항목 코드별 계산값 */
export const amountsOf = (
  r: PayResult,
): Record<CalculatedItemCode, number | null> => ({
  BASE_PAY: r.basePay,
  WEEKLY_HOLIDAY_PAY: r.weeklyHolidayPay,
  OVERTIME_PAY: r.overtimePay,
});

/** 항목 코드별 시간 · 계산식(WHALEERP-755) — 금액(amountsOf)과 함께 줄의 work_minutes · calculation_text 에 쓴다 */
export const basisOf = (
  r: PayResult,
): Record<CalculatedItemCode, PayBasis> => ({
  BASE_PAY: r.basis.basePay,
  WEEKLY_HOLIDAY_PAY: r.basis.weeklyHolidayPay,
  OVERTIME_PAY: r.basis.overtimePay,
});

/**
 * 관리자가 계산값과 다른 금액으로 고친 계산 항목 줄 — 시간은 계산 때 값 그대로, 식은 「직접 입력」(연장근로수당은 「8.0시간 · 직접 입력」).
 * 고친 금액과 맞지 않는 식을 직원에게 보이지 않는다(WHALEERP-755, 2026-11-20 김지영)
 */
export const enteredBasis = (
  code: CalculatedItemCode,
  minutes: number | null,
): PayBasis => ({
  minutes,
  text:
    code === 'OVERTIME_PAY' && minutes !== null
      ? `${hoursText(minutes)} · 직접 입력`
      : '직접 입력',
});

/** 관리자가 시간을 넣는 지급 항목(WHALEERP-755) — 금액이 있으면 시간을 함께 받는다. 식은 시간만(시급 · 배율은 금액에 들어 있다) */
export const ENTERED_HOURS_ITEM_CODES = [
  'NIGHT_WORK_PAY',
  'HOLIDAY_WORK_PAY',
] as const;

/**
 * 참조 근로계약의 금액을 채우는 비과세 지급 항목과 그 계약 칸(PAY-24, WHALEERP-815) — 이 금액은 adjustedAmount(시스템 계산이
 * 아닌 줄의 입력 칸, 임시저장 nextValue 와 같은 칸)에 들어간다.
 */
const CONTRACT_ALLOWANCE_FIELDS = {
  MEAL_ALLOWANCE: 'mealAllowanceAmount',
  CAR_ALLOWANCE: 'carAllowanceAmount',
  CHILDCARE_ALLOWANCE: 'childcareAllowanceAmount',
} as const satisfies Record<string, keyof Prisma.ContractSelect>;
type ContractAllowanceField =
  (typeof CONTRACT_ALLOWANCE_FIELDS)[keyof typeof CONTRACT_ALLOWANCE_FIELDS];

/** 계약에서 읽는 세 금액 칸 — FIELDS 와 같은 칸이어야 한다(빠지거나 남는 칸이 있으면 컴파일 오류) */
export const CONTRACT_ALLOWANCE_SELECT = {
  mealAllowanceAmount: true,
  carAllowanceAmount: true,
  childcareAllowanceAmount: true,
} as const satisfies Record<ContractAllowanceField, true>;

export type ContractAllowances = Prisma.ContractGetPayload<{
  select: typeof CONTRACT_ALLOWANCE_SELECT;
}>;

/** 그 항목의 참조 계약 금액. 세 항목이 아니거나, 계약이 없거나, 계약 칸이 비면 null(미입력) — 0 은 0 이다 */
export const contractAllowanceOf = (
  itemCode: string,
  contract: ContractAllowances | null,
): number | null => {
  const field = (
    CONTRACT_ALLOWANCE_FIELDS as Record<
      string,
      ContractAllowanceField | undefined
    >
  )[itemCode];
  return field ? (contract?.[field] ?? null) : null;
};

/**
 * 세 수당 일할 정보(PAY-24, WHALEERP-821 결정 기록 17) — 장 기간 안 재직 역일과 그 달 역일. 같은 달에 같은 고용 형태 장이 둘 이상일
 * 때만 쓴다(아니면 null 로 월 금액 그대로)
 */
export interface AllowanceProration {
  employedDays: number;
  monthDays: number;
}

/**
 * 장 기간의 세 수당 일할 정보 — 재직 역일은 직원 레코드 입사일 · 퇴직일로만 자른다(정직원 기본급 일할과 같은 판정 `isEmployedOn`,
 * 계약 효력으로 자르지 않음), 분모는 그 달 역일(`monthDaysOf`)
 */
export async function allowanceProrationOf(
  db: Db,
  staffMemberId: number,
  periodStartDate: Date,
  periodEndDate: Date,
): Promise<AllowanceProration> {
  const staff = await db.staffMember.findUniqueOrThrow({
    where: { staffMemberId },
    select: { hiredDate: true, retiredDate: true },
  });
  const start = ymd(periodStartDate);
  return {
    employedDays: employedDaysIn(
      start,
      ymd(periodEndDate),
      staff.hiredDate && ymd(staff.hiredDate),
      staff.retiredDate && ymd(staff.retiredDate),
    ),
    monthDays: monthDaysOf(start),
  };
}

/**
 * 그 항목에 채울 금액 — 참조 계약 금액(`contractAllowanceOf`), 일할 정보가 있으면 roundDiv(월 금액 × 재직 역일, 그 달 역일)(원 단위
 * HALF_UP, 정직원 기본급 일할과 같은 끝수 · 항목마다 따로 반올림, PAY-24 · 결정 기록 17). 계약 칸이 비면 null(미입력), 0 이면 0
 */
export const allowanceAmountOf = (
  itemCode: string,
  contract: ContractAllowances | null,
  proration: AllowanceProration | null,
): number | null => {
  const monthly = contractAllowanceOf(itemCode, contract);
  if (monthly === null || proration === null) return monthly;
  return roundDiv(monthly * proration.employedDays, proration.monthDays);
};
