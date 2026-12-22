import { InternalServerErrorException } from '@nestjs/common';
import type {
  EmploymentType,
  PayslipItemCategory,
  Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { matchesStoreScope } from '../stores/store-scope-type';
import type {
  PayslipHolidayDto,
  PayslipWorkBreakdownDto,
} from './dto/payslip.response.dto';
import { mondayOf, type PayBreakdown, weekdayOf } from './pay-calculation';

/** 날짜만 있는 값(@db.Date — Prisma 는 UTC 자정 Date)을 YYYY-MM-DD 로. */
export const dateOnly = (date: Date) => date.toISOString().slice(0, 10);

/**
 * 발송 중 표시(sendingStartedAt)가 이보다 오래되면 끊긴 것(처리 중 서버 종료 등)으로 본다 — 발송은 다시 잡게 두고, 확정 취소는
 * 막지 않는다. SMTP 연결 · 응답 제한이 각 30초라 정상 발송은 이 안에 끝난다.
 */
export const SENDING_STALE_MS = 5 * 60_000;

/** 발송 중이 아닌 명세서(표시가 없거나 끊긴 것) — 발송을 잡을 때와 확정 취소가 같이 쓴다 */
export const notSendingSince = (now: Date) => ({
  OR: [
    { sendingStartedAt: null },
    { sendingStartedAt: { lt: new Date(now.getTime() - SENDING_STALE_MS) } },
  ],
});

/** YYYY-MM 의 첫날부터 다음 달 첫날 전까지(날짜 칸 비교용). */
export function monthRange(month: string): { gte: Date; lt: Date } {
  const [year, m] = month.split('-').map(Number);
  return {
    gte: new Date(Date.UTC(year, m - 1, 1)),
    lt: new Date(Date.UTC(year, m, 1)),
  };
}

/** 기본급 급여 항목 코드(payslip_item_masters.item_code) */
export const BASE_PAY_ITEM_CODE = 'BASE_PAY';

/**
 * 상여 급여 항목 코드. 상여 줄은 상여 종류(BP 공통코드 BONUS_TYPE)마다 한 줄이고 줄의 bonus_type_code 가 종류를 가른다 —
 * 종류 없는 옛 「상여」 줄은 NULL(WHALEERP-796). 새 초안에는 만들지 않고 검토 화면의 [상여 추가]로 붙인다
 */
export const BONUS_ITEM_CODE = 'BONUS';

/**
 * 줄의 금액. 넣지 않았으면 null — 0 과 다르다(공제 미입력). 화면의 itemAmount 와 같다. 명세서 수정(지급 · 공제 총액)과
 * 직원 상세 급여명세서 요약의 기본급이 같은 식을 쓴다.
 */
export const amountOf = (l: {
  isEntered: boolean;
  adjustedAmount: number | null;
  calculatedAmount: number | null;
}) => (l.isEntered ? (l.adjustedAmount ?? l.calculatedAmount ?? 0) : null);

/**
 * 과세 지급액(PAY-25) — 지급 총액에서 비과세 지급 줄(isTaxFree)의 금액을 뺀 값. 지급 줄은 늘 보이므로 지급 총액에 든 비과세 줄을 뺀다.
 * [합계로 나눠 넣기]의 비율 기준이다(정직원 장에만 식대가 있어도 비율에 넣지 않는다)
 */
export const taxableGrossOf = (
  grossPayAmount: number,
  lines: readonly {
    itemCategory: PayslipItemCategory;
    isTaxFree: boolean;
    isEntered: boolean;
    adjustedAmount: number | null;
    calculatedAmount: number | null;
  }[],
) =>
  grossPayAmount -
  lines
    .filter((l) => l.itemCategory === 'EARNING' && l.isTaxFree)
    .reduce((s, l) => s + (amountOf(l) ?? 0), 0);

/**
 * 마이너스(돌려받는 환급분) 금액을 받는 추가 공제 — 정산 7개만이다. 넣은 음수는 공제액계에 그대로 더하고, 공제액계가 0원보다 작으면
 * 저장하지 않는다(실지급액 음수는 막지 않는다). 장기요양보험산정 · 퇴사자유보금 · 스톡옵션은 정산이 아니라 0 이상만(WHALEERP-826, S-LXEEFW)
 */
export const REFUNDABLE_ITEM_CODES: ReadonlySet<string> = new Set([
  'YEAR_END_SETTLEMENT',
  'YEAR_END_INCOME_TAX',
  'YEAR_END_LOCAL_TAX',
  'HEALTH_INSURANCE_SETTLEMENT',
  'LONG_TERM_CARE_SETTLEMENT',
  'EMPLOYMENT_INSURANCE_SETTLEMENT',
  'NATIONAL_PENSION_SETTLEMENT',
]);

/** 3.3% 원천징수를 켜면 빠지는 기본 공제 — 3.3% 가 사업소득세 3% + 지방소득세 0.3% 라서다(PAY-03). */
export const REPLACED_BY_WITHHOLDING = new Set([
  'INCOME_TAX',
  'LOCAL_INCOME_TAX',
]);

/** 건강보험 · 국민연금 가입이면 보이는 기본 공제 — 장기요양보험은 건강보험료에 붙어 같이 간다(WHALEERP-756, 2026-11-20 김지영) */
export const HEALTH_PENSION_ITEM_CODES = new Set([
  'NATIONAL_PENSION',
  'HEALTH_INSURANCE',
  'LONG_TERM_CARE_INSURANCE',
]);

/** 고용보험 · 산재보험 가입이면 보이는 기본 공제 — 산재보험은 사업주만 내 명세서 줄이 없다(WHALEERP-756) */
export const EMPLOYMENT_INJURY_ITEM_CODES = new Set(['EMPLOYMENT_INSURANCE']);

/**
 * 명세서의 4대보험 가입 여부 — 장의 계약 목록(장 구간과 고용 형태가 같은, 장 기간에 효력이 있던 계약 `validContractWhere`. 나누기
 * 전 섞인 장은 장 기간 계약 전부) 가운데 하나라도 그 칸을 체크했으면 true(payslip-insurance.ts, WHALEERP-756 · 821). 계약 칸이 null 이면
 * 체크하지 않은 것으로 본다.
 */
export interface PayslipInsurance {
  isHealthPensionInsured: boolean;
  isEmploymentInjuryInsured: boolean;
}

/**
 * 이 줄이 명세서에 보이는가 — 3.3% 를 켜면 소득세 · 지방소득세 대신 원천징수 둘. 4대보험 넷은 근로계약에서 가입했으면 보이고
 * (건강보험 · 국민연금 → 국민연금 · 건강보험 · 장기요양보험, 고용보험 · 산재보험 → 고용보험, WHALEERP-756 — 미가입 직원에게 0 을
 * 넣게 하지 않으려고), 미가입이면 **비었거나(`amount` null = 미입력) 0 원일 때만** 숨는다. 가입 체크 전에 넣어 둔 0 아닌 금액
 * (예전엔 4대보험을 모두 채워야 확정됐다)이 줄 없이 합계에만 남거나, 다음 저장에서 합계에서 조용히 빠지지 않게(2026-11-24 사용자
 * 결정). `amount` 는 줄 금액(`amountOf`). 화면(관리자 웹 · 직원 앱)의 isItemShown 과 같다.
 */
export function isItemCodeShown(
  line: {
    itemCategory: PayslipItemCategory;
    itemCode: string;
    amount: number | null;
  },
  withholding: boolean,
  insurance: PayslipInsurance,
): boolean {
  const { itemCategory, itemCode, amount } = line;
  if (itemCategory === 'WITHHOLDING') return withholding;
  if (itemCategory !== 'BASIC') return true;
  if (REPLACED_BY_WITHHOLDING.has(itemCode)) return !withholding;
  const filled = amount !== null && amount !== 0;
  if (HEALTH_PENSION_ITEM_CODES.has(itemCode))
    return insurance.isHealthPensionInsured || filled;
  if (EMPLOYMENT_INJURY_ITEM_CODES.has(itemCode))
    return insurance.isEmploymentInjuryInsured || filled;
  return true;
}

/**
 * 이 명세서에 보이는 줄(`isItemCodeShown`, 금액은 `amountOf`). 명세서 수정의 총액이 쓰고, 확정의 422 · 목록의 검토 대기가 직접 쓰는
 * 것은 `isAmountMissing` 이다 — 이 함수는 그 안의 공제 쪽 조건이다(목록의 필터 · 건수 where 는 payslip-list.service `deductionMissing`).
 */
export function isShown(
  l: {
    itemCategory: PayslipItemCategory;
    payslipItemMaster: { itemCode: string };
    isEntered: boolean;
    adjustedAmount: number | null;
    calculatedAmount: number | null;
  },
  withholding: boolean,
  insurance: PayslipInsurance,
): boolean {
  return isItemCodeShown(
    {
      itemCategory: l.itemCategory,
      itemCode: l.payslipItemMaster.itemCode,
      amount: amountOf(l),
    },
    withholding,
    insurance,
  );
}

/**
 * 금액 미입력(검토 대기 사유 DEDUCTION_MISSING — 표시 이름 「금액 미입력」, WHALEERP-796) — 보이는 공제(기본 공제 · 붙인 추가 공제 ·
 * 원천징수, `isShown`) 또는 종류 있는 상여 줄(옛 「상여」 줄은 세지 않는다 — PAY-06 · PAY-21, 2026-12-10 재영)인데 넣지 않은 줄. 확정의 422 · 목록 행의 검토 대기 사유가 이
 * 판정을 쓰고, 목록의 검토 대기 필터 · 건수는 같은 조건을 where 로 쓴다(payslip-list.service `deductionMissing`). 0 원은 넣은 것이다
 */
export function isAmountMissing(
  l: Parameters<typeof isShown>[0] & { bonusTypeCode: string | null },
  withholding: boolean,
  insurance: PayslipInsurance,
): boolean {
  if (l.isEntered) return false;
  if (l.payslipItemMaster.itemCode === BONUS_ITEM_CODE)
    return l.bonusTypeCode !== null;
  return l.itemCategory !== 'EARNING' && isShown(l, withholding, insurance);
}

/** 명세서 항목 순서 — 급여 항목 표의 순서, 같으면 줄 ID. */
export const ITEM_ORDER = [
  { payslipItemMaster: { sortOrder: 'asc' } },
  { payslipItemId: 'asc' },
] satisfies Prisma.PayslipItemOrderByWithRelationInput[];

/**
 * 점포 ID → 이름 · 본사 여부. 점포는 다른 팀 표라 Prisma 관계 없이 따로 읽는다. 명세서의 점포는 외래키로 묶여 있어, 못 찾으면
 * 데이터가 깨진 것이라 빈 칸으로 내보내지 않고 500 이다. 관리자 화면은 본사 점포를 「[본사] 상호」로 보인다 — 글자를 만드는
 * storeLabelOf(src/stores/store-label.ts)와 달리 이름 · 본사 여부를 따로 준다.
 */
export async function storeInfoOf(
  prisma: Pick<PrismaService, 'store'>,
  storeIds: number[],
): Promise<(storeId: number) => { name: string; isHq: boolean }> {
  const rows = await prisma.store.findMany({
    where: { storeId: { in: [...new Set(storeIds)] } },
    select: { storeId: true, name: true, isHq: true },
  });
  const byId = new Map(rows.map((s) => [s.storeId, s]));
  return (storeId) => {
    const store = byId.get(storeId);
    if (store === undefined)
      throw new InternalServerErrorException(
        `점포 ${storeId} 를 찾을 수 없습니다.`,
      );
    return { name: store.name, isHq: store.isHq };
  };
}

/** 응답 칸 storeName · storeIsHq */
export const storeFieldsOf = (s: { name: string; isHq: boolean }) => ({
  storeName: s.name,
  storeIsHq: s.isHq,
});

/** 점포 ID → 이름(storeInfoOf 의 이름만) — 직원 앱 · 발송 · 파일처럼 본사 표시를 싣지 않는 곳 */
export async function storeNames(
  prisma: Pick<PrismaService, 'store'>,
  storeIds: number[],
): Promise<(storeId: number) => string> {
  const label = await storeInfoOf(prisma, storeIds);
  return (storeId) => label(storeId).name;
}

/**
 * 목록 · 일괄 발송의 점포 — 관리 범위 안에서 고른 점포(storeIds)와 점포 유형(storeTypes, 상단 점포 범위의 직영 · 가맹)이 모두 맞는
 * 점포. 범위 밖 id 는 조용히 빠진다. 점포 유형을 주면 폐점 점포는 뺀다 — 직원 목록 · 출퇴근 · TO-DO 목록과 같다(2026-10-22 재영,
 * 폐점 점포는 전체 · 점포를 골라 본다).
 */
export async function pickedStores<
  S extends { storeId: number; storeTypeCode: string; isHq?: boolean },
>(
  prisma: Pick<PrismaService, 'store'>,
  manageable: readonly S[],
  storeIds: readonly number[] | undefined,
  storeTypes: readonly string[] | undefined,
): Promise<S[]> {
  const stores = manageable.filter(
    (s) =>
      (!storeIds || storeIds.includes(s.storeId)) &&
      matchesStoreScope(s, storeTypes),
  );
  if (!storeTypes || stores.length === 0) return stores;
  const open = new Set(
    (
      await prisma.store.findMany({
        where: {
          storeId: { in: stores.map((s) => s.storeId) },
          storeStatusCode: { not: 'CLOSED' },
        },
        select: { storeId: true },
      })
    ).map((s) => s.storeId),
  );
  return stores.filter((s) => open.has(s.storeId));
}

/**
 * 일자별 근무 내역 두 표(WHALEERP-794, S-DOVWAR) — 관리자 · 직원 상세 · 발송 PDF · 일괄 저장의 select 에 넣는다. 날짜 · 주 순서로 읽는다.
 */
export const WORK_BREAKDOWN_SELECT = {
  payslipWorkDays: {
    orderBy: { workDate: 'asc' },
    select: {
      workDate: true,
      workedMinutes: true,
      overtimeMinutes: true,
      hourlyWage: true,
      baseAmount: true,
      overtimeAmount: true,
      amount: true,
    },
  },
  payslipWorkWeeks: {
    orderBy: { weekStartDate: 'asc' },
    select: {
      weekStartDate: true,
      workedMinutes: true,
      priorMonthOvertimeMinutes: true,
      priorMonthOvertimeHourlyWage: true,
      priorMonthOvertimeAmount: true,
      weeklyHolidayStatus: true,
      priorMonthWorkedMinutes: true,
      weeklyHolidayBaseMinutes: true,
      weeklyHolidayHourlyWage: true,
      weeklyHolidayAmount: true,
    },
  },
} satisfies Prisma.PayslipSelect;

type StoredWorkBreakdown = Prisma.PayslipGetPayload<{
  select: typeof WORK_BREAKDOWN_SELECT;
}>;

const utcDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** 계산한 일자별 근무 내역 → 두 표의 행(payslipId 없이). 초안 생성 · 다시 계산 · 가산 변경이 같이 쓴다 */
export function workBreakdownRows(b: PayBreakdown) {
  return {
    days: b.days.map((d) => ({ ...d, workDate: utcDate(d.workDate) })),
    weeks: b.weeks.map((w) => ({
      ...w,
      weekStartDate: utcDate(w.weekStartDate),
    })),
  };
}

/**
 * 명세서의 일자별 근무 내역을 새로 — 두 표를 지우고 계산한 내역으로 다시 쓴다. 내역이 없으면(정직원 · 세 금액 미계산) 지우기만 한다.
 * 「출퇴근으로 다시 계산」 · 옛 명세서의 가산 변경이 같은 트랜잭션에서 부른다(S-DOVWAR 「규칙」).
 */
export async function replaceWorkBreakdown(
  tx: Prisma.TransactionClient,
  payslipId: number,
  b: PayBreakdown | null,
): Promise<void> {
  await tx.payslipWorkDay.deleteMany({ where: { payslipId } });
  await tx.payslipWorkWeek.deleteMany({ where: { payslipId } });
  if (!b) return;
  const rows = workBreakdownRows(b);
  await tx.payslipWorkDay.createMany({
    data: rows.days.map((r) => ({ ...r, payslipId })),
  });
  await tx.payslipWorkWeek.createMany({
    data: rows.weeks.map((r) => ({ ...r, payslipId })),
  });
}

const sumOf = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

type HolidayPeriod = { periodStartDate: Date; periodEndDate: Date };

/**
 * 명세서들의 급여 기간을 덮는 플랫폼 공식 휴일을 한 번에 읽고, 장마다 그 기간 안의 휴일을 돌려주는 함수를 준다(WHALEERP-825).
 * 일자별 근무 내역 비고의 「공휴일 · 이름」 — 명세서에 저장하지 않고 읽을 때마다 가져온다(S-DOVWAR). BP · 점포 휴일은 넣지 않는다.
 */
export async function publicHolidaysOf(
  prisma: Pick<PrismaService, 'publicHoliday'>,
  payslips: readonly HolidayPeriod[],
): Promise<(p: HolidayPeriod) => PayslipHolidayDto[]> {
  if (payslips.length === 0) return () => [];
  // 가장 이른 시작 ~ 가장 늦은 끝 — payslipInsuranceMany 와 같이, 인자 수 한도가 있는 Math.min(...배열) 대신 한 번 돌며 고른다
  let from = payslips[0].periodStartDate;
  let to = payslips[0].periodEndDate;
  for (const p of payslips) {
    if (p.periodStartDate < from) from = p.periodStartDate;
    if (p.periodEndDate > to) to = p.periodEndDate;
  }
  const rows = await prisma.publicHoliday.findMany({
    where: { holidayDate: { gte: from, lte: to } },
    orderBy: { holidayDate: 'asc' },
    select: { holidayDate: true, name: true },
  });
  const all = rows.map((r) => ({
    date: dateOnly(r.holidayDate),
    name: r.name,
  }));
  return (p) => {
    const start = dateOnly(p.periodStartDate);
    const end = dateOnly(p.periodEndDate);
    return all.filter((h) => h.date >= start && h.date <= end);
  };
}

/**
 * 응답의 workBreakdown — 저장된 주 줄이 없거나(정직원 · 세 금액 미계산 · 이 기능 전에 만든 명세서) 가리면(직원 앱 검토 중) null.
 * 날짜 줄을 그 주 월요일로 주에 넣고 요일 · 주 소계 · 주휴 시간(÷ 5) · 급여 소계 · 안내 여부를 셈한다 — 화면은 더하거나 곱하지 않는다.
 * `items` 는 그 명세서의 지급 항목(itemCode · 계산값 · 고친 값), `holidays` 는 그 장 급여 기간 안의 공식 휴일(publicHolidaysOf).
 */
export function workBreakdownOf(
  rows: StoredWorkBreakdown,
  items: readonly {
    itemCode: string;
    calculatedAmount: number | null;
    adjustedAmount: number | null;
  }[],
  { hidden, holidays }: { hidden: boolean; holidays: PayslipHolidayDto[] },
): PayslipWorkBreakdownDto | null {
  if (hidden || rows.payslipWorkWeeks.length === 0) return null;
  const days = rows.payslipWorkDays.map((d) => {
    const workDate = dateOnly(d.workDate);
    return { ...d, workDate, weekday: weekdayOf(workDate) };
  });
  const weeks = rows.payslipWorkWeeks.map((w) => {
    const weekStartDate = dateOnly(w.weekStartDate);
    const own = days.filter((d) => mondayOf(d.workDate) === weekStartDate);
    const amount = sumOf(own.map((d) => d.amount)) + w.priorMonthOvertimeAmount;
    return {
      ...w,
      weekStartDate,
      days: own,
      amount,
      weeklyHolidayMinutes: w.weeklyHolidayBaseMinutes / 5,
      totalAmount: amount + w.weeklyHolidayAmount,
    };
  });
  // 날짜 합은 주에 든 날짜 줄만 — 표에 보이는 줄과 같다
  const shown = weeks.flatMap((w) => w.days);
  const sums: Record<string, number> = {
    BASE_PAY: sumOf(shown.map((d) => d.baseAmount)),
    OVERTIME_PAY:
      sumOf(shown.map((d) => d.overtimeAmount)) +
      sumOf(weeks.map((w) => w.priorMonthOvertimeAmount)),
    WEEKLY_HOLIDAY_PAY: sumOf(weeks.map((w) => w.weeklyHolidayAmount)),
  };
  const isDifferentFromItems = Object.entries(sums).some(([code, total]) => {
    const item = items.find((i) => i.itemCode === code);
    return (
      !item || item.adjustedAmount !== null || item.calculatedAmount !== total
    );
  });
  return {
    weeks,
    totalAmount: sumOf(weeks.map((w) => w.totalAmount)),
    isDifferentFromItems,
    holidays,
  };
}

/** 장 이름 · 사유 · 메일에 쓰는 고용 형태 글자(PAY-25) */
export const EMPLOYMENT_LABEL: Record<EmploymentType, string> = {
  FULL_TIME: '정직원',
  PART_TIME: '파트타이머',
};

/** 「12/1」 — `YYYY-MM-DD` 의 월 · 일, 0 을 채우지 않는다(PAY-25 장 이름 · 사유) */
export const monthDaySlash = (day: string) =>
  `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
