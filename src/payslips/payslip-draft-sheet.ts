import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  attendanceReviewReasons,
  contractsEmploymentMixed,
  NO_ATTENDANCE_DETAIL,
  reviewReasonsOf,
  type SplitRange,
} from './payslip-attendance-reasons';
import {
  amountsOf,
  basisOf,
  CALCULATED_ITEM_CODES,
  allowanceAmountOf,
  allowanceProrationOf,
  calculatePayslip,
  CalculatedItemCode,
  ContractAllowances,
} from './payslip-calculation';
import {
  isInsured,
  payslipInsurance,
  type PayslipPeriod,
} from './payslip-insurance';
import { BONUS_ITEM_CODE, workBreakdownRows } from './payslip-shared';
import { employmentBoundaries, type PayslipSegment } from './payslip-split';

type Db = PrismaClient | Prisma.TransactionClient;

/** integer 칸 상한 — 임시저장 · 다시 계산(payslip-edit.service MAX_INT)과 같은 기준 */
const MAX_INT = 2_147_483_647;

const utcDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * 새 명세서에 처음부터 서는 항목 구분. 추가 공제(ADDITIONAL)는 검토 화면에서 붙인다. 상여(항목 코드 BONUS, 상여 종류마다 한 줄 —
 * WHALEERP-796)는 EARNING 이지만 `loadDraftMasters` 가 항목 코드로 빼고, 역시 검토 화면에서 붙인다.
 */
const DRAFT_CATEGORIES = ['EARNING', 'BASIC', 'WITHHOLDING'] as const;

export type DraftMaster = {
  payslipItemMasterId: number;
  itemCode: string;
  name: string;
  category: (typeof DRAFT_CATEGORIES)[number] | 'ADDITIONAL';
  isTaxFree: boolean;
};

/** 초안에 서는 급여 항목(사용 중, 상여 제외), 급여 항목 순서 */
export function loadDraftMasters(db: Db): Promise<DraftMaster[]> {
  return db.payslipItemMaster.findMany({
    where: {
      isActive: true,
      category: { in: [...DRAFT_CATEGORIES] },
      itemCode: { not: BONUS_ITEM_CODE },
    },
    orderBy: [{ sortOrder: 'asc' }, { payslipItemMasterId: 'asc' }],
    select: {
      payslipItemMasterId: true,
      itemCode: true,
      name: true,
      category: true,
      isTaxFree: true,
    },
  });
}

/** 초안 한 장의 재료 — 직원 · 점포 · 구간(장 기간 · 고용 형태 · 참조 계약) */
export interface DraftSheetInput {
  staffMemberId: number;
  storeId: number;
  segment: PayslipSegment;
  /** 참조 계약(segment.contractId)의 식대 · 자가운전보조금 · 육아수당, 계약이 없으면 null(PAY-24) */
  allowances: ContractAllowances | null;
  /**
   * 그 달에 이 장과 같은 고용 형태 장이 둘 이상이다(만든 뒤 기준) — 세 수당을 장 기간 안 재직 역일 ÷ 그 달 역일로 일할해 채운다(PAY-24,
   * WHALEERP-821 결정 기록 17). 아니면 월 금액 그대로
   */
  prorateAllowances: boolean;
  /** 그 달 1일 — 가산 · 3.3% 시작값을 이보다 앞선 명세서에서 읽는다(같은 달 앞 장을 보지 않게, PAY-25) */
  monthStart: Date;
  /** 나눈 장이면 같은 달 모든 장의 기간 · 형태(검토 사유 문구), 아니면 null */
  split: readonly SplitRange[] | null;
  /** 처리 이력(초안 생성) 문구 */
  summary: string;
}

/** 같은 직원의 그 달 1일보다 앞선 명세서 가운데 가장 늦은 것 — 가산 · 3.3% 시작값(PAY-05 · PAY-03) */
export function previousSheetOf(
  tx: Prisma.TransactionClient,
  staffMemberId: number,
  monthStart: Date,
) {
  return tx.payslip.findFirst({
    where: { staffMemberId, periodStartDate: { lt: monthStart } },
    orderBy: [{ periodStartDate: 'desc' }, { payslipId: 'desc' }],
    select: {
      isPremiumApplied: true,
      isWithholdingApplied: true,
      employmentType: true,
    },
  });
}

/**
 * 3.3% 시작값(PAY-03) — 초안과 「출퇴근으로 다시 계산」이 장을 파트타이머로 바꿀 때(결정 기록 10) 같이 쓴다. 파트타이머 장만 —
 * 4대보험 가입(장의 계약 목록)이면 꺼짐, 아니면 앞선 명세서(`previousSheetOf`)가 파트타이머일 때 그 값, 없으면 켬. 정직원 장은 꺼짐.
 */
export async function withholdingStartOf(
  tx: Prisma.TransactionClient,
  sheet: PayslipPeriod,
  previous: Awaited<ReturnType<typeof previousSheetOf>>,
): Promise<boolean> {
  if (sheet.employmentType !== 'PART_TIME') return false;
  if (isInsured(await payslipInsurance(tx, sheet))) return false;
  return previous?.employmentType === 'PART_TIME'
    ? previous.isWithholdingApplied
    : true;
}

/**
 * 초안 한 장을 부르는 쪽의 트랜잭션 안에서 만든다 — 명세서 · 항목 · 검토 사유 · 처리 이력(WHALEERP-226). 초안 작성(구간마다 한 장,
 * PAY-25)과 「출퇴근으로 다시 계산」의 나누기(나머지 구간)가 같이 쓴다.
 * - 가산은 같은 직원의 그 달 1일보다 앞선 명세서 값, 없으면 적용(PAY-05).
 * - 3.3% 는 파트타이머 장만 — 그 장이 4대보험 가입 계약(장의 계약 목록 가운데 하나라도 건강보험 · 국민연금 또는 고용보험 · 산재보험)이면
 *   늘 꺼짐(PAY-03), 아니면 앞선 명세서가 파트타이머일 때 그 값, 없으면 적용. 정직원 장은 원천징수 줄 없이 꺼짐.
 * - 기본급 · 주휴 · 연장은 그 가산 값과 장 기간(고용 형태 경계 포함)으로 계산해 넣고, 식대 · 자가운전보조금 · 육아수당은 참조 계약 금액을
 *   고친 값 칸에 넣는다 — 그 달에 그 형태 장이 하나뿐이면 입사 · 퇴사 달도 월 금액, 같은 형태 장이 둘 이상이면(`prorateAllowances`)
 *   재직 역일 일할 roundDiv(월 금액 × 장 기간 안 재직 역일, 그 달 역일)(결정 기록 17, PAY-24). 공제는 비어 있어 지급 총액 = 실지급액이다(실지급액 CHECK).
 * - 출퇴근 참조 기간 = 장 기간. `hasMissingAttendance` 는 그 장 기간에 출퇴근 기록이 없어 「출퇴근 누락」 사유를 붙였는가.
 */
export async function createDraftSheet(
  tx: Prisma.TransactionClient,
  adminAccountId: number,
  masters: readonly DraftMaster[],
  input: DraftSheetInput,
): Promise<{ payslipId: number; hasMissingAttendance: boolean }> {
  const { segment, staffMemberId } = input;
  const periodStartDate = utcDate(segment.start);
  const periodEndDate = utcDate(segment.end);
  const sheet = {
    staffMemberId,
    periodStartDate,
    periodEndDate,
    employmentType: segment.employmentType,
  };
  const partTime = segment.employmentType === 'PART_TIME';
  // 같은 달 같은 형태 장이 둘 이상이면 세 수당을 재직 역일로 일할(PAY-24, 결정 기록 17) — 아니면 월 금액
  const proration = input.prorateAllowances
    ? await allowanceProrationOf(
        tx,
        staffMemberId,
        periodStartDate,
        periodEndDate,
      )
    : null;
  const allowanceOf = (m: DraftMaster) =>
    allowanceAmountOf(m.itemCode, input.allowances, proration);
  const allowanceTotal = masters.reduce(
    (sum, m) => sum + (allowanceOf(m) ?? 0),
    0,
  );
  const boundaries = await employmentBoundaries(tx, sheet);
  // 검토 대기 사유(WHALEERP-229) — 출퇴근 누락(빠진 날) · 기간 중 계약 변경 · 계약 만료 후 기록 · 확인 필요 기록 포함(ATT-11).
  // 명세서는 가장 늦게 시작한 계약을 참조 계약으로 두고, 금액은 날마다 그날 계약으로 계산한다(2026-10-26)
  const attendance = await attendanceReviewReasons(tx, {
    staffMemberId,
    contractIds: segment.contractIds,
    periodStartDate,
    periodEndDate,
    leadingBoundary: boundaries.leadingBoundary,
    leadingFrom: boundaries.leadingFrom,
  });
  const reasons = reviewReasonsOf(
    attendance,
    segment.contractIds,
    await contractsEmploymentMixed(tx, segment.contractIds),
    input.split,
  );
  const previous = await previousSheetOf(tx, staffMemberId, input.monthStart);
  const isPremiumApplied = previous?.isPremiumApplied ?? true;
  const isWithholdingApplied = await withholdingStartOf(tx, sheet, previous);
  const pay = await calculatePayslip(tx, {
    ...sheet,
    contractIds: segment.contractIds,
    isPremiumApplied,
    boundaries,
  });
  const calculated = amountsOf(pay);
  const calculatedOf = (m: DraftMaster) =>
    (CALCULATED_ITEM_CODES as readonly string[]).includes(m.itemCode)
      ? calculated[m.itemCode as CalculatedItemCode]
      : null;
  // 계산 항목의 시간 · 계산식(WHALEERP-755) — 나머지 줄은 비운다(야간 · 휴일근로수당 시간은 관리자가 넣는다)
  const basisOfMaster = (m: DraftMaster) =>
    (CALCULATED_ITEM_CODES as readonly string[]).includes(m.itemCode)
      ? basisOf(pay)[m.itemCode as CalculatedItemCode]
      : null;
  const gross = masters.reduce((sum, m) => sum + (calculatedOf(m) ?? 0), 0);
  // 다시 계산(payslip-edit)과 같은 기준 — 넘으면 DB Int 범위 오류(500) 대신 400
  if (gross + allowanceTotal > MAX_INT)
    throw new BadRequestException('금액 합계가 너무 큽니다.');
  // 일자별 근무 내역(WHALEERP-794, S-DOVWAR) — 파트타이머 계산값이 있을 때만 항목과 함께 쓴다
  const workRows = pay.breakdown && workBreakdownRows(pay.breakdown);
  const { payslipId } = await tx.payslip.create({
    data: {
      staffMemberId,
      storeId: input.storeId,
      contractId: segment.contractId,
      periodStartDate,
      periodEndDate,
      employmentType: segment.employmentType,
      attendanceStartDate: periodStartDate,
      attendanceEndDate: periodEndDate,
      status: 'DRAFTING',
      isPremiumApplied,
      isWithholdingApplied,
      grossPayAmount: gross + allowanceTotal,
      totalDeductionAmount: 0,
      netPayAmount: gross + allowanceTotal,
      payslipItems: {
        createMany: {
          data: masters
            .filter((m) => partTime || m.category !== 'WITHHOLDING')
            .map((m) => ({
              payslipItemMasterId: m.payslipItemMasterId,
              itemCategory: m.category,
              itemName: m.name,
              isTaxFree: m.isTaxFree,
              calculatedAmount: calculatedOf(m),
              adjustedAmount: allowanceOf(m),
              isEntered: calculatedOf(m) !== null || allowanceOf(m) !== null,
              workMinutes: basisOfMaster(m)?.minutes ?? null,
              calculationText: basisOfMaster(m)?.text ?? null,
            })),
        },
      },
      payslipReviewReasons: { createMany: { data: reasons } },
      ...(workRows && {
        payslipWorkDays: { createMany: { data: workRows.days } },
        payslipWorkWeeks: { createMany: { data: workRows.weeks } },
      }),
      payslipLogs: {
        create: {
          logType: 'DRAFT',
          fromStatus: null,
          toStatus: 'DRAFTING',
          summary: input.summary,
          changedBy: adminAccountId,
        },
      },
    },
    select: { payslipId: true },
  });
  return {
    payslipId,
    hasMissingAttendance: reasons.some(
      (r) =>
        r.reviewReason === 'MISSING_ATTENDANCE' &&
        r.detail === NO_ATTENDANCE_DETAIL,
    ),
  };
}
