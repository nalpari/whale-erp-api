import { ApiProperty } from '@nestjs/swagger';
import {
  ContractStatus,
  DispatchResult,
  EmploymentType,
  PayslipDispatchChannel,
  PayslipItemCategory,
  PayslipLogType,
  PayslipReviewReasonValue,
  PayslipStatus,
  PayslipWeeklyHolidayStatus,
  Weekday,
} from '@prisma/client';
import { StaffMemberPayrollAccountDto } from '../../staff-members/dto/staff-member-summary.response.dto';

/** [합계로 나눠 넣기]로 나눌 수 있는 공제 항목 코드(PAY-25) — payslip-split SPLIT_ITEM_CODES 와 같은 순서 */
export const PAYSLIP_SPLIT_ITEM_CODES = [
  'NATIONAL_PENSION',
  'HEALTH_INSURANCE',
  'LONG_TERM_CARE_INSURANCE',
  'INCOME_TAX',
  'LOCAL_INCOME_TAX',
] as const;
export type PayslipSplitItemCode = (typeof PAYSLIP_SPLIT_ITEM_CODES)[number];

/** 공용 enum 스키마 PayslipReviewReason 의 설명 — 이 enum 을 쓰는 칸의 설명이 공용 스키마에 올라가지 않게 두 칸 모두 같은 값을 준다 */
const REVIEW_REASON_ENUM_DESCRIPTION =
  '급여명세서 검토 사유 — 출퇴근 누락 · 계약 만료 후 기록 · 기간 중 계약 변경 · 금액 미입력 · 확인 필요 기록 포함';

/** 일자별 근무 내역의 날짜 줄(WHALEERP-794, S-DOVWAR) — 금액은 계산에 쓴 원 단위 값(PAY-23) */
export class PayslipWorkDayDto {
  /** YYYY-MM-DD. 급여 기간 안의 날만 */
  workDate: string;
  /** workDate 의 요일 — 저장하지 않고 workDate 로 만든다 */
  @ApiProperty({ enum: Weekday, enumName: 'Weekday' })
  weekday: Weekday;
  /** 그날 근무 분(휴게 뺀). 퇴근 없는 출근은 0 */
  workedMinutes: number;
  /** 그중 연장 분(하루 연장 + 그날에 매긴 주 40시간 초과). 0 ≤ overtimeMinutes ≤ workedMinutes */
  overtimeMinutes: number;
  /** 그날 효력인 계약 시급(원) */
  hourlyWage: number;
  /** 기본분(원) = HALF_UP((workedMinutes − overtimeMinutes) × hourlyWage ÷ 60) */
  baseAmount: number;
  /** 연장분(원) = HALF_UP(overtimeMinutes × hourlyWage × 배율 ÷ 60), 배율 = 가산 적용 1.5 · 끔 1 */
  overtimeAmount: number;
  /** 줄 금액(원) = baseAmount + overtimeAmount */
  amount: number;
}

/** 일자별 근무 내역의 주 줄(월~일) */
export class PayslipWorkWeekDto {
  /** 그 주 월요일 YYYY-MM-DD(급여 기간 앞일 수 있다) */
  weekStartDate: string;
  /** 그 주의 급여 기간 안 날 가운데 출근한 날(0분 포함), workDate 순. 빈 배열일 수 있다 */
  days: PayslipWorkDayDto[];
  /** 주간 소계 근무 분 = Σ days.workedMinutes. 앞 달 날 근무는 넣지 않는다 */
  workedMinutes: number;
  /** 앞 달 날에 매긴 주 40시간 초과 연장 분. 이 달이 달 걸친 주 전체를 맡을 때만 > 0, 보통 0 */
  priorMonthOvertimeMinutes: number;
  /** 그 연장이 매겨진 앞 달 날 가운데 가장 늦은 날의 시급. priorMonthOvertimeMinutes 가 0 이면 null */
  priorMonthOvertimeHourlyWage: number | null;
  /** 앞 달 근무 연장 가산(원) = Σ 앞 달 날마다 HALF_UP(분 × 그날 시급 × (배율 − 1) ÷ 60). 가산 끔이면 0 */
  priorMonthOvertimeAmount: number;
  /** 주간 소계 금액 = Σ days.amount + priorMonthOvertimeAmount */
  amount: number;
  /** 주휴 지급 여부와 안 준 까닭 */
  @ApiProperty({
    enum: PayslipWeeklyHolidayStatus,
    enumName: 'PayslipWeeklyHolidayStatus',
  })
  weeklyHolidayStatus: PayslipWeeklyHolidayStatus;
  /** 주휴 계산에 넣은 앞 달 날 근무 분(하루 연장 뺀, 40시간 상한 전). PAID 이고 그 주에 앞 달 날이 들어갔을 때만 > 0 */
  priorMonthWorkedMinutes: number;
  /** 주휴 기준 분 = min(그 주 근무 − 하루 연장, 2400). PAID 아니면 0 */
  weeklyHolidayBaseMinutes: number;
  /** 주휴 시간(분) = weeklyHolidayBaseMinutes ÷ 5 — 소수일 수 있다 */
  weeklyHolidayMinutes: number;
  /** 그 주(맡은 몫) 마지막 날 계약 시급. PAID 아니면 null */
  weeklyHolidayHourlyWage: number | null;
  /** 주휴 수당(원) = HALF_UP(weeklyHolidayBaseMinutes × weeklyHolidayHourlyWage ÷ 300). PAID 아니면 0 */
  weeklyHolidayAmount: number;
  /** 주간 소계(주휴 포함) = amount + weeklyHolidayAmount */
  totalAmount: number;
}

/**
 * 급여 기간 안의 플랫폼 공식 휴일 하루(WHALEERP-825) — 일자별 근무 내역 날짜 줄 비고에 「공휴일 · 이름」으로 붙인다. 한 날짜에 한 건이라,
 * 겹친 휴일은 이름이 이어 붙어 있다(예 `어린이날 · 부처님오신날`)
 */
export class PayslipHolidayDto {
  /** YYYY-MM-DD */
  date: string;
  /** 휴일명(예: 성탄절) */
  name: string;
}

/**
 * 파트타이머 명세서 일자별 근무 내역(WHALEERP-794, S-DOVWAR · PAY-23). 날짜 줄(+ 앞 달 근무 연장 가산) 합 = 기본급 + 연장근로수당,
 * 주휴 줄 합 = 주휴수당 — 표를 만든 시점의 계산값과 같다. 그 뒤 손으로 고치면 다를 수 있다(가산을 바꾸면 표의 연장 금액도 함께 고친다)(isDifferentFromItems).
 * 소계 · 주휴 시간 · 안내 여부는 api 가 셈하고 화면은 그대로 쓴다
 */
export class PayslipWorkBreakdownDto {
  /** 급여 기간에 걸친 모든 주(월~일), weekStartDate 순. 1개 이상 */
  weeks: PayslipWorkWeekDto[];
  /** 급여 소계 = Σ weeks.totalAmount */
  totalAmount: number;
  /**
   * 표 아래 「계산값 기준 내역이며 고친 금액과 다를 수 있습니다」를 보일지. 기본급 · 주휴수당 · 연장근로수당 줄 가운데 고친 값이 있거나,
   * Σ 기본분 ≠ 기본급 계산값 · Σ 연장분 + Σ 앞 달 연장 가산 ≠ 연장근로수당 계산값 · Σ 주휴 ≠ 주휴수당 계산값이면 true(세 줄 가운데 없는 줄 ·
   * 계산값 null 도 true)
   */
  isDifferentFromItems: boolean;
  /**
   * 급여 기간(periodStartDate ~ periodEndDate) 안의 플랫폼 공식 휴일, date 순. 근무하지 않은 날도 들어 있다 — weeks[].days 에는 근무한 날만
   * 있다. BP · 점포 휴일은 넣지 않는다. 저장하지 않고 읽을 때마다 public_holidays 에서 가져온다(WHALEERP-825, S-DOVWAR)
   */
  holidays: PayslipHolidayDto[];
}

/**
 * 목록 한 줄. isMasked 면 본사 제공 동의가 없는 가맹 점포 직원의 명세서이고(BP 마스터 · BP 관리자에게만, ATT-30),
 * 근무지 · 급여 기간 · isSplit · isMasked 밖의 칸은 payslipId 까지 모두 null 이다 — 상세로 가지 못한다. 가린 줄의 급여 기간은 그 달 1일 ~
 * 말일, isSplit 은 false 다(나눈 장이어도 — 결정 기록 9).
 */
export class PayslipListItemDto {
  payslipId: number | null;
  isMasked: boolean;
  staffName: string | null;
  storeId: number;
  storeName: string;
  /** 본사 점포(stores.is_hq) — 화면은 「[본사] 상호」로 보인다 */
  storeIsHq: boolean;
  /** 급여 기간 시작일(YYYY-MM-DD) */
  periodStartDate: string;
  /** 급여 기간 종료일(YYYY-MM-DD) */
  periodEndDate: string;
  /**
   * 기간이 그 달 1일 ~ 말일이 아님 — 고용 형태가 바뀌어 나눈 장(PAY-25). 같은 직원의 같은 달 장은 기간 순으로 붙어 선다. 가린 줄(isMasked)은
   * 기간을 그 달 1일 ~ 말일로 싣고 늘 false(고용 형태가 바뀐 날이 드러나지 않게, 결정 기록 9)
   */
  isSplit: boolean;
  @ApiProperty({
    enum: EmploymentType,
    enumName: 'EmploymentType',
    nullable: true,
  })
  employmentType: EmploymentType | null;
  /**
   * 출퇴근 확인 여부. 검토 대기 사유 「출퇴근 누락」(MISSING_ATTENDANCE)이 없거나 확인(acknowledgedAt)됐으면 true,
   * 확인 전이면 false. 누락 일수는 스키마에 칸이 없어(사유 상세는 글자) 내지 않는다
   */
  isAttendanceConfirmed: boolean | null;
  @ApiProperty({
    enum: PayslipStatus,
    enumName: 'PayslipStatus',
    nullable: true,
  })
  status: PayslipStatus | null;
  /** 발송일 — 성공한 발송 이력 중 가장 늦은 시각. 발송 전이면 null */
  lastSentAt: Date | null;
  /**
   * 검토 대기 사유(WHALEERP-234) — 확인하지 않은 검토 사유와 금액 미입력(공제 칸 · 붙인 상여 줄로 판정, 운영 정책 PAY-06 · WHALEERP-796). 하나라도
   * 있으면 검토 대기다. 사유 다섯 — 출퇴근 누락 · 계약 만료 후 기록 · 기간 중 계약 변경 · 금액 미입력 · 확인 필요 기록 포함 — 의
   * 순서. 작성 중 · 검토 중이 아니면 빈 배열, 가린 줄은 null
   */
  @ApiProperty({
    enum: PayslipReviewReasonValue,
    enumName: 'PayslipReviewReason',
    enumSchema: { description: REVIEW_REASON_ENUM_DESCRIPTION },
    isArray: true,
    nullable: true,
  })
  pendingReviewReasons: PayslipReviewReasonValue[] | null;
}

/** 상태 건수 — 작성 중 · 검토 중 · 확정 · 발송 완료 */
export class PayslipStatusCountsDto {
  DRAFTING: number;
  REVIEWING: number;
  CONFIRMED: number;
  SENT: number;
}

export class PayslipListResponseDto {
  items: PayslipListItemDto[];
  /** 모든 필터(상태 · 점포 · 직원명)를 건 건수(페이지 수 계산용) */
  total: number;
  /** 그 달 · 관리 범위의 상태 건수. 상태 필터와 상관없고 점포 · 직원명 필터는 따른다 — 직원명으로 거르면 가린 줄은 빼고, 아니면 가린 줄도 센다 */
  statusCounts: PayslipStatusCountsDto;
  /** 그 달 · 고른 점포(직원명으로 거르면 그 이름)의 검토 대기 명세서 수 — 본사 역할에게 가린 줄은 세지 않는다(ATT-30, 운영 정책 v218 — 검토 대기(근태 이상 · 금액 미입력) 여부가 드러나지 않게). 관리자 웹 건수 줄의 「검토 대기 N」 꼬리표 */
  reviewPendingCount: number;
}

/** 명세서 금액 한 줄. 금액은 adjustedAmount ?? calculatedAmount, 아직 넣지 않았으면 isEntered = false */
export class PayslipItemDto {
  payslipItemId: number;
  @ApiProperty({ enum: PayslipItemCategory, enumName: 'PayslipItemCategory' })
  itemCategory: PayslipItemCategory;
  payslipItemMasterId: number;
  /** 급여 항목 코드(예: BASE_PAY) */
  itemCode: string;
  /** 발송 당시 항목 이름 */
  itemName: string;
  isTaxFree: boolean;
  /** 시스템 계산값 — 지급 항목만 */
  calculatedAmount: number | null;
  /** 관리자 수정값 */
  adjustedAmount: number | null;
  /** 입력 여부 — 미입력과 0 을 가른다 */
  isEntered: boolean;
  /** 계산 · 입력에 쓴 시간(분) — 기본급(파트타이머) · 주휴 · 연장은 계산 때, 야간 · 휴일근로수당은 관리자가 넣은 값. 없으면 null(WHALEERP-755) */
  workMinutes: number | null;
  /**
   * 한 줄 계산식(「8.0시간 × 10,320원 × 1.5배」, WHALEERP-755). 관리자가 계산값과 다른 금액으로 고치면 「직접 입력」(연장근로수당은
   * 「8.0시간 · 직접 입력」), 야간 · 휴일근로수당은 「2.0시간」. 계산하지 않은 줄 · 2026-11-24 전에 만든 줄은 null
   */
  calculationText: string | null;
  /** 상여 종류 코드(BONUS_TYPE 상세 코드) — 종류를 골라 붙인 상여 줄만. 다른 줄 · 종류 없는 옛 「상여」 줄은 null(WHALEERP-796). 상여 줄은 itemCode 가 BONUS, 종류 이름은 itemName */
  bonusTypeCode: string | null;
}

export class PayslipReviewReasonDto {
  payslipReviewReasonId: number;
  @ApiProperty({
    enum: PayslipReviewReasonValue,
    enumName: 'PayslipReviewReason',
    enumSchema: { description: REVIEW_REASON_ENUM_DESCRIPTION },
  })
  reviewReason: PayslipReviewReasonValue;
  /** 상세 — 누락 일수 등(글자) */
  detail: string | null;
  acknowledgedAt: Date | null;
}

export class PayslipLogDto {
  payslipLogId: number;
  @ApiProperty({ enum: PayslipLogType, enumName: 'PayslipLogType' })
  logType: PayslipLogType;
  @ApiProperty({
    enum: PayslipStatus,
    enumName: 'PayslipStatus',
    nullable: true,
  })
  fromStatus: PayslipStatus | null;
  @ApiProperty({
    enum: PayslipStatus,
    enumName: 'PayslipStatus',
    nullable: true,
  })
  toStatus: PayslipStatus | null;
  summary: string;
  /** 처리한 관리자 ID. 시스템 처리는 null */
  changedBy: number | null;
  /** 처리한 관리자 이름. 시스템 처리 · 이름 없는 계정은 null */
  changedByName: string | null;
  changedAt: Date;
}

/** 발송 이력 한 줄 — 채널마다 한 줄 */
export class PayslipDispatchDto {
  payslipDispatchId: number;
  @ApiProperty({
    enum: PayslipDispatchChannel,
    enumName: 'PayslipDispatchChannel',
  })
  channel: PayslipDispatchChannel;
  @ApiProperty({ enum: DispatchResult, enumName: 'DispatchResult' })
  status: DispatchResult;
  sentAt: Date;
}

/** 참조한 근로계약 */
export class PayslipContractDto {
  contractId: number;
  @ApiProperty({
    enum: ContractStatus,
    enumName: 'ContractStatus',
    nullable: true,
  })
  status: ContractStatus | null;
  wageAmount: number | null;
}

/** 같은 달 장 하나(나눈 장의 다른 장 카드, PAY-25) */
export class PayslipSiblingDto {
  payslipId: number;
  /** YYYY-MM-DD */
  periodStartDate: string;
  /** YYYY-MM-DD */
  periodEndDate: string;
  @ApiProperty({ enum: EmploymentType, enumName: 'EmploymentType' })
  employmentType: EmploymentType;
  @ApiProperty({ enum: PayslipStatus, enumName: 'PayslipStatus' })
  status: PayslipStatus;
  /** 과세 지급액 — 지급 총액에서 비과세 줄 금액을 뺀 값 */
  taxableGrossAmount: number;
  grossPayAmount: number;
  totalDeductionAmount: number;
  netPayAmount: number;
  /** [합계로 나눠 넣기] 요청의 sheets[].updatedAt 에 그대로 */
  updatedAt: Date;
}

/** 같은 달 장들의 합계 */
export class PayslipSplitTotalsDto {
  taxableGrossAmount: number;
  grossPayAmount: number;
  totalDeductionAmount: number;
  netPayAmount: number;
}

/** [합계로 나눠 넣기]로 나눌 수 있는 공제 하나 */
export class PayslipSplitItemDto {
  payslipItemMasterId: number;
  @ApiProperty({
    enum: PAYSLIP_SPLIT_ITEM_CODES,
    enumName: 'PayslipSplitItemCode',
  })
  itemCode: PayslipSplitItemCode;
  itemName: string;
  /** 참여 장(그 공제 줄이 보이는 장), 기간 순 — 2장 이상일 때만 이 항목이 목록에 선다 */
  payslipIds: number[];
}

/** 나눈 장의 [합계로 나눠 넣기] 정보(PAY-25) */
export class PayslipDeductionSplitDto {
  /** 지금 나눠 넣을 수 있는 항목. 없으면 [] — 화면은 버튼을 끄고 「나눠 넣을 공제가 없습니다」 */
  items: PayslipSplitItemDto[];
  /**
   * 나눈 뒤 지급액이 바뀌어 공제가 과세 지급액 비율과 어긋났는가 — items 의 항목마다 참여 장이 모두 입력돼 있고, 그 합을 지금 과세
   * 지급액으로 다시 나눈 몫과 장별 금액이 하나라도 다르면 true. 막지 않고 안내만(기본안)
   */
  isStale: boolean;
}

/** 명세서 상세(GET /payslips/:id). 가려지는 명세서는 404 라 늘 직원 이름이 있다 */
export class PayslipDetailResponseDto {
  payslipId: number;
  staffMemberId: number;
  staffName: string;
  /**
   * 그 명세서 직원 레코드의 퇴직일(staff_members.retired_date, YYYY-MM-DD). 없으면 null. 화면은 오늘(한국) 전이면 「퇴직」,
   * 오늘 이후면 「퇴직 예정」으로 보인다 — 퇴직한 달 마지막 급여(근로기준법 제36조 14일 안 청산)를 가리려는 것이다
   */
  retiredDate: string | null;
  storeId: number;
  storeName: string;
  /** 본사 점포(stores.is_hq) — 화면은 「[본사] 상호」로 보인다 */
  storeIsHq: boolean;
  contractId: number;
  /** YYYY-MM-DD */
  periodStartDate: string;
  /** YYYY-MM-DD */
  periodEndDate: string;
  @ApiProperty({ enum: EmploymentType, enumName: 'EmploymentType' })
  employmentType: EmploymentType;
  @ApiProperty({ enum: PayslipStatus, enumName: 'PayslipStatus' })
  status: PayslipStatus;
  isPremiumApplied: boolean;
  isWithholdingApplied: boolean;
  /**
   * 건강보험 · 국민연금 가입 — 장의 계약 목록(이 장 구간과 고용 형태가 같은, 장 기간에 효력이 있던 체결 완료 · 체결 뒤 종료 계약.
   * 나누기 전 섞인 장은 장 기간 계약 전부) 중 하나라도 체크했으면 true(PAY-25 · WHALEERP-821). false 면
   * 국민연금 · 건강보험 · 장기요양보험 줄 가운데 금액이 비었거나 0 원인 줄을 보이지 않고 확정에서도 세지 않는다 — 0 아닌 금액이 든 줄은
   * 미가입이어도 보이고 합계에 든다(WHALEERP-756)
   */
  isHealthPensionInsured: boolean;
  /** 고용보험 · 산재보험 가입 — 같은 계약(장의 계약 목록) 기준. false 면 고용보험 줄이 비었거나 0 원일 때 보이지 않고 확정에서도 세지 않는다(0 아닌 금액이면 보임, WHALEERP-756) */
  isEmploymentInjuryInsured: boolean;
  /** 기간이 그 달 1일 ~ 말일이 아님 — 고용 형태가 바뀌어 나눈 장(PAY-25) */
  isSplit: boolean;
  /** 이 장 과세 지급액 — 지급 총액에서 비과세 줄 금액을 뺀 값 */
  taxableGrossAmount: number;
  /**
   * 작성 중 · 검토 중이고 이 장 기간을 구간 나누기 규칙으로 자르면 둘 이상(옛 섞인 명세서 · 작성 뒤 다른 형태 계약 체결)이거나, 유일
   * 구간의 고용 형태가 이 장 고용 형태와 다름(예: 파트 초안 뒤 1일자 정직원 재계약 — 다시 계산하면 형태가 맞춰져 false). 참조 계약만
   * 다르고 형태가 같으면 false. 재계약 첫날 하루 겹침은 섞임으로 보지 않는다. 화면은
   * 「출퇴근으로 다시 계산을 누르면 고용 형태별로 명세서를 나눕니다」를 보이고 [확정]을 끈다(true 면 확정 422 PAYSLIP_NEEDS_SPLIT,
   * 2026-12-11 사용자 결정). 확정 · 발송이면 false
   */
  needsSplit: boolean;
  /** 나눈 장이면 같은 달 모든 장(자기 포함), 기간 순. 아니면 [] */
  siblings: PayslipSiblingDto[];
  /** 나눈 장이면 siblings 합계, 아니면 null */
  @ApiProperty({ type: PayslipSplitTotalsDto, nullable: true })
  splitTotals: PayslipSplitTotalsDto | null;
  /** 나눈 장이면 [합계로 나눠 넣기] 정보, 아니면 null */
  @ApiProperty({ type: PayslipDeductionSplitDto, nullable: true })
  deductionSplit: PayslipDeductionSplitDto | null;
  /**
   * 지금 [발송](POST /payslips/:id/send)하면 메일이 나갈 장 수(이 장 포함, PAY-25 · 결정 기록 18) — 발송과 같은 함수로 정한다. 이 장이 CONFIRMED 이고
   * 같은 달 묶음이 처음 보냄(성공한 메일 발송 이력이 없는 장이 있음)이면 1 + 같은 달 다른 CONFIRMED 장 수, 처음 보냄이 아니면 1. 이 장이
   * CONFIRMED 가 아니거나, 처음 보냄인데 확정 · 발송이 아닌 장이 있으면(발송 422 SPLIT_SIBLING_NOT_CONFIRMED) 0. 나누지 않은 장도 같은
   * 규칙(확정이면 1). 화면은 2 이상일 때만 「같은 달 N장을 함께 보냅니다」를 띄운다. 상세를 연 뒤 다른 장이 바뀌면 낡을 수 있다(실제 발송은
   * 발송 때 다시 판정)
   */
  @ApiProperty({ type: 'integer' })
  sendTogetherCount: number;
  grossPayAmount: number;
  totalDeductionAmount: number;
  /** 실지급액 */
  netPayAmount: number;
  /** 출퇴근 참조 시작일(YYYY-MM-DD) */
  attendanceStartDate: string;
  /** 출퇴근 참조 종료일(YYYY-MM-DD) */
  attendanceEndDate: string;
  /** 목록과 같은 출퇴근 확인 여부 */
  isAttendanceConfirmed: boolean;
  confirmedAt: Date | null;
  /**
   * 확정할 수 있는 첫날(YYYY-MM-DD, 한국) — 확정의 422 PERIOD_NOT_ENDED 와 같은 판정이다(규칙은 그 422 설명). 나눈 장이면 같은 달
   * 마지막 장의 확정할 수 있는 날이라 모든 장이 같은 값이다(PAY-25 · PAY-06). 작성 중 · 검토 중이 아니면 null. 화면은 그 전에 [확정]을 막는다
   */
  confirmableFrom: string | null;
  createdAt: Date;
  updatedAt: Date;
  contract: PayslipContractDto;
  /** 지급 · 공제 항목, 급여 항목 순서 */
  items: PayslipItemDto[];
  /** 검토 대기 사유 */
  reviewReasons: PayslipReviewReasonDto[];
  /** 처리 이력, 최근 것이 위 */
  logs: PayslipLogDto[];
  /** 발송 이력, 보낸 순서 */
  dispatches: PayslipDispatchDto[];
  /**
   * 이 관리자가 이 직원의 급여 계좌를 볼 수 있는가 — 직원 상세 근로계약 요약과 같은 기준이다: 근로계약 관리(`/contracts`) 조회 권한이
   * 있고(급여명세서 권한만으로는 보지 않는다 — 계좌를 보는 사람 범위를 넓히지 않게, 2026-11-30 사용자 결정), 본사 역할이 가맹 점포 직원을
   * 보는 것이 아니어야 한다(운영 정책 TAX-07 · TAX-08, 재영 2026-10-29). false 이면 화면은 「급여 계좌」 줄 자체를 숨긴다(2026-11-30)
   */
  canViewPayrollAccount: boolean;
  /**
   * 그 명세서 직원의 신고 정보 급여 계좌 — 은행 이름 · 계좌번호 전체(하이픈 없음, 가리지 않음). 급여를 보내는 화면에서 바로 복사하게
   * 싣는다(2026-11-30). 신고 정보가 없으면 null. canViewPayrollAccount 가 false 이면 신고 정보를 읽지 않고 항상 null. 풀 수 없으면 null 이고
   * payrollAccountUnavailable 이 true
   */
  @ApiProperty({ type: StaffMemberPayrollAccountDto, nullable: true })
  payrollAccount: StaffMemberPayrollAccountDto | null;
  /** 신고 정보는 있지만 지금 풀 수 없다(암호화 키 없음 · 복호화 실패, WHALEERP-758). canViewPayrollAccount 가 false 이거나 신고 정보가 없으면 false */
  payrollAccountUnavailable: boolean;
  /**
   * 일자별 근무 내역(WHALEERP-794) — 파트타이머 명세서에 저장된 주 줄이 있을 때만. 정직원 · 세 금액 미계산(고용 형태 섞임 · 시급 없음) ·
   * 이 기능 전에 만든 명세서는 null
   */
  @ApiProperty({ type: PayslipWorkBreakdownDto, nullable: true })
  workBreakdown: PayslipWorkBreakdownDto | null;
}

/** 요약의 한 묶음 — 명세서 건수와 지급 합계(grossPayAmount 의 합) */
export class PayslipSummaryGroupDto {
  count: number;
  grossPayAmount: number;
}

/**
 * 점포 하나 · 급여 월 하나의 급여명세서 요약 (WHALEERP-621). 작성 중 · 검토 중 · 확정 · 발송 완료를 모두 센다. 본사
 * 역할에게 가린 명세서(본사 제공 동의 없는 가맹 점포 직원, ATT-30)는 건수 · 금액 모두에서 뺀다.
 */
export class PayslipSummaryResponseDto {
  @ApiProperty({ example: '2026-09' })
  month: string;
  total: PayslipSummaryGroupDto;
  /** 정직원(명세서의 고용형태 FULL_TIME) */
  fullTime: PayslipSummaryGroupDto;
  /** 파트타이머(PART_TIME) */
  partTime: PayslipSummaryGroupDto;
}
