import { ApiProperty } from '@nestjs/swagger';
import {
  EmploymentType,
  PayslipItemCategory,
  PayslipLogType,
  PayslipStatus,
} from '@prisma/client';
import { PayslipWorkBreakdownDto } from './payslip.response.dto';

/** 직원에게 보이는 처리 이력 — 발송 · 확정 취소만(PAY-1). 관리자 이름은 싣지 않는다 */
export class MyPayslipLogDto {
  payslipLogId: number;
  /** SEND · CANCEL_CONFIRMATION 만 온다 */
  @ApiProperty({ enum: PayslipLogType, enumName: 'PayslipLogType' })
  logType: PayslipLogType;
  changedAt: Date;
}

export class MyPayslipItemDto {
  payslipItemId: number;
  @ApiProperty({ enum: PayslipItemCategory, enumName: 'PayslipItemCategory' })
  itemCategory: PayslipItemCategory;
  /** 급여 항목 코드(예: BASE_PAY) */
  itemCode: string;
  /** 발송 당시 항목 이름 */
  itemName: string;
  isTaxFree: boolean;
  calculatedAmount: number | null;
  adjustedAmount: number | null;
  isEntered: boolean;
  /** 계산 · 입력에 쓴 시간(분). 없으면 null(WHALEERP-755) */
  workMinutes: number | null;
  /** 한 줄 계산식 — 관리자 상세와 같은 글자(「8.0시간 × 10,320원 × 1.5배」 · 「직접 입력」). 없으면 null(WHALEERP-755) */
  calculationText: string | null;
}

/** 직원 앱 명세서 목록 한 줄 */
export class MyPayslipSummaryDto {
  payslipId: number;
  /** YYYY-MM-DD */
  periodStartDate: string;
  /** YYYY-MM-DD */
  periodEndDate: string;
  @ApiProperty({ enum: EmploymentType, enumName: 'EmploymentType' })
  employmentType: EmploymentType;
  /** 기간이 그 달 1일 ~ 말일이 아님(고용 형태가 바뀌어 나눈 장, PAY-25). 앱은 라벨 규칙으로 제목을 만든다(「12월 · 파트타이머(12/1 ~ 12/6)」) */
  isSplit: boolean;
  /** 보통 SENT. 발송 뒤 확정을 취소해 고치는 중이면 그때 상태(검토 중 · 확정) — correcting 이 true 다 */
  @ApiProperty({ enum: PayslipStatus, enumName: 'PayslipStatus' })
  status: PayslipStatus;
  /** 검토 중 — 보낸 뒤 확정을 취소해 관리자가 고치는 중이다. 금액 · 항목은 다시 보낼 때까지 싣지 않는다(null · 빈 목록) */
  correcting: boolean;
  /** 검토 중이면 null */
  grossPayAmount: number | null;
  /** 검토 중이면 null */
  totalDeductionAmount: number | null;
  /** 검토 중이면 null */
  netPayAmount: number | null;
  /** 만든 일시 — 보존 기간(3년)의 기준 */
  createdAt: Date;
  /** 근무지 점포 ID */
  storeId: number;
  /** 근무지 점포 이름 */
  storeName: string;
  /** 받은 날 — 가장 최근 발송 시각(다시 보냈으면 그때). 발송 이력이 없으면 null */
  sentAt: Date | null;
  /** 발송 · 확정 취소 이력, 최근 것이 위 */
  logs: MyPayslipLogDto[];
}

/** 맨 위 카드 — 이번 달(한국 시간)에 받은 명세서. 필터와 관계없고 근무지와 관계없이 모두 센다(PAY-9 · PAY-8) */
export class MyPayslipThisMonthDto {
  /** YYYY-MM — 한국 시간 기준 이번 달 */
  month: string;
  /** 받은 명세서 수(검토 중인 것은 빼고). 0 이면 앱이 「이번 달에 받은 명세서가 없습니다」를 적는다 */
  count: number;
  /** 실지급액 합계 */
  totalNetPayAmount: number;
  /** 받은 명세서의 점포 이름 — 겹치지 않게, 최근에 받은 것부터 */
  storeNames: string[];
}

/** 점포 필터에 고를 점포 — 명세서를 받은 적이 있는 곳 모두, 퇴직한 곳도(PAY-10) */
export class MyPayslipStoreDto {
  storeId: number;
  storeName: string;
}

export class MyPayslipListResponseDto {
  thisMonth: MyPayslipThisMonthDto;
  /** 이름순 */
  stores: MyPayslipStoreDto[];
  /** 점포 · 연도로 거른 명세서, 급여 기간의 달 최신순 · 같은 달이면 최근에 받은(발송일, 한국 날짜) 것이 위 · 같은 날이면 기간이 늦은 장이 위 */
  items: MyPayslipSummaryDto[];
}

/** 직원 앱 명세서 상세 — 목록 줄에 항목을 더한다 */
export class MyPayslipDetailResponseDto extends MyPayslipSummaryDto {
  /** 3.3% 원천징수 적용 — 원천징수 · 소득세 줄을 어떻게 보일지 화면이 정한다 */
  isWithholdingApplied: boolean;
  /**
   * 연장 · 야간 · 휴일 가산 적용(PAY-05) — 이 명세서에 저장된 값. false 면 화면 · PDF 가 지급 항목 아래에
   * 가산 미적용 안내 문장을 보인다. 검토 중(correcting)이면 null — 고치는 중인 값을 싣지 않는다(PAY-20)
   */
  isPremiumApplied: boolean | null;
  /**
   * 건강보험 · 국민연금 가입 — 급여 기간에 효력이 있던 근로계약 중 하나라도 체크했으면 true. false 면 국민연금 · 건강보험 ·
   * 장기요양보험 줄 가운데 금액이 비었거나 0 원인 줄을 보이지 않는다 — 0 아닌 금액이 든 줄은 미가입이어도 보인다(WHALEERP-756)
   */
  isHealthPensionInsured: boolean;
  /** 고용보험 · 산재보험 가입 — 같은 계약 기준. false 면 고용보험 줄이 비었거나 0 원일 때 보이지 않는다(0 아닌 금액이면 보임, WHALEERP-756) */
  isEmploymentInjuryInsured: boolean;
  /** 지급 · 공제 항목, 급여 항목 순서. 검토 중이면 빈 목록 */
  items: MyPayslipItemDto[];
  /**
   * 일자별 근무 내역(WHALEERP-794, S-LISIJZ) — 관리자 상세와 같은 모양 · 같은 저장값. 검토 중(correcting)이면 null(items 가 빈 목록인 것과
   * 같다). 정직원 · 세 금액 미계산 · 이 기능 전에 만든 명세서도 null
   */
  @ApiProperty({ type: PayslipWorkBreakdownDto, nullable: true })
  workBreakdown: PayslipWorkBreakdownDto | null;
}
