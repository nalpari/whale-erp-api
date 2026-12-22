import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsUpdatedAt } from '../../common/updated-at';

const MAX_INT = 2_147_483_647;
/** 한 줄 금액 상한(원). 줄을 더한 합계가 integer 칸을 넘지 않게 낮게 둔다 — 합계도 따로 본다 */
export const PAYSLIP_AMOUNT_MAX = 100_000_000;
/** 한 줄 근무시간 상한(분) — 한 달 31일 × 24시간 */
export const PAYSLIP_WORK_MINUTES_MAX = 31 * 24 * 60;

/** 명세서 한 줄의 금액. null 은 미입력이고 0 과 다르다(공제 대상이 아니면 0 을 넣는다). */
export class PayslipItemAmountDto {
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  payslipItemMasterId: number;

  /**
   * 원. null 이면 미입력 — 시스템 계산 항목은 계산값으로 돌아간다. 음수는 정산 추가 공제 7개(REFUNDABLE_ITEM_CODES)만 받는다 — 다른 줄의
   * 음수는 400 NEGATIVE_AMOUNT_NOT_ALLOWED(서비스가 항목을 가려 본다, DTO 는 항목을 모른다. WHALEERP-826)
   */
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      '원. null 이면 미입력 — 시스템 계산 항목은 계산값으로 돌아간다. 음수는 정산 추가 공제 7개만(그 밖의 줄은 400 NEGATIVE_AMOUNT_NOT_ALLOWED), 공제액계가 0원보다 작으면 400 NEGATIVE_DEDUCTION_TOTAL(WHALEERP-826)',
    minimum: -PAYSLIP_AMOUNT_MAX,
    maximum: PAYSLIP_AMOUNT_MAX,
  })
  @ValidateIf((o: PayslipItemAmountDto) => o.amount !== null)
  @IsInt()
  @Min(-PAYSLIP_AMOUNT_MAX)
  @Max(PAYSLIP_AMOUNT_MAX)
  amount: number | null;

  /**
   * 근무시간(분), 0 이상 — 야간근로수당 · 휴일근로수당만 쓰고 다른 줄은 무시한다(WHALEERP-755). 그 두 줄은 30분 단위이고 금액이 0보다
   * 크면 함께 넣어야 한다(아니면 400 — 서비스가 본다. 다른 줄에 실린 값까지 30분 단위로 막지 않게, PR #317 리뷰). null 이면 시간
   * 없음. 키를 빼면(근무시간 칸이 없는 옛 관리자 화면) 그 줄의 저장된 시간을 그대로 두고 위 검사도 하지 않는다 — 시간 없이 금액이
   * 남으면 확정이 422 WORK_HOURS_MISSING 으로 막는다
   */
  @ApiProperty({
    type: Number,
    nullable: true,
    required: false,
    minimum: 0,
    maximum: PAYSLIP_WORK_MINUTES_MAX,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(PAYSLIP_WORK_MINUTES_MAX)
  workMinutes?: number | null;

  /**
   * 상여(BONUS) 줄만. BONUS_TYPE 상세 코드 — /^[A-Z][A-Z0-9_]{0,19}$/. 생략 · null 이면 종류 없는 옛 「상여」 줄 — 이미 있는 옛 줄의
   * 금액만 고칠 수 있고 새로 붙이지는 못한다(400). 상여가 아닌 항목에 값이 오면 400(서비스가 본다, WHALEERP-796). 줄은
   * (payslipItemMasterId, bonusTypeCode) 로 가른다
   */
  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    pattern: '^[A-Z][A-Z0-9_]{0,19}$',
  })
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_]{0,19}$/)
  bonusTypeCode?: string | null;
}

/**
 * 임시저장 (WHALEERP-228). 지급 · 기본 공제 · 원천징수 줄은 실은 것만 고치고(빠진 줄은 그대로), 추가 공제와 상여 줄(WHALEERP-796)은
 * 실은 것이 곧 붙은 목록이다 — 새 항목 · 종류는 붙이고, 빠진 것은 뗀다.
 */
export class SavePayslipDto {
  /** 상세 응답의 updatedAt 그대로 — 그사이 누가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;

  /** 연장 · 야간 · 휴일 가산 적용(PAY-05) */
  @IsBoolean()
  isPremiumApplied: boolean;

  /** 3.3% 원천징수 적용(PAY-03). 파트타이머 명세서만 켤 수 있다 — 정직원이 true 면 400 */
  @IsBoolean()
  isWithholdingApplied: boolean;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PayslipItemAmountDto)
  items: PayslipItemAmountDto[];
}

/** 확정 · 확정 취소 (WHALEERP-230) */
export class PayslipStatusChangeDto {
  /** 상세 응답의 updatedAt 그대로 — 그사이 누가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

/** [합계로 나눠 넣기] 같은 달 장 하나 — 상세 siblings 의 id · updatedAt 그대로 */
export class PayslipSplitSheetDto {
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  payslipId: number;

  /** 상세 siblings[].updatedAt 그대로 */
  @IsUpdatedAt()
  updatedAt: string;
}

/** [합계로 나눠 넣기] 항목 하나의 그달 합계 */
export class PayslipSplitTotalDto {
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  payslipItemMasterId: number;

  /** 그달 합계(원). 0 이면 모든 참여 장에 0 */
  @IsInt()
  @Min(0)
  @Max(PAYSLIP_AMOUNT_MAX)
  amount: number;
}

/** [합계로 나눠 넣기](PAY-25) — 그달 합계를 장들의 과세 지급액 비율로 나눈다. 미리 보기(dryRun)와 저장이 같은 본문이다 */
export class SplitPayslipDeductionsDto {
  /** true 면 저장하지 않고 나눈 결과만 돌려준다(창의 미리 보기). 기본 false */
  @ValidateIf((o: SplitPayslipDeductionsDto) => o.dryRun !== undefined)
  @IsBoolean()
  dryRun?: boolean;

  /** 같은 달 모든 장 — 빠지거나 남는 장이 있으면 409 SPLIT_SHEETS_MISMATCH */
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(12)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => PayslipSplitSheetDto)
  sheets: PayslipSplitSheetDto[];

  /** 나눌 항목마다 합계. 상세 deductionSplit.items 에 있는 항목만 */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => PayslipSplitTotalDto)
  totals: PayslipSplitTotalDto[];
}
