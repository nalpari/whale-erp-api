import { ApiProperty } from '@nestjs/swagger';
import { PayslipItemCategory } from '@prisma/client';

/** 「항목 추가」로 붙일 수 있는 추가 공제 — 사용 중인 급여 항목(ADDITIONAL), 순서대로 */
export class PayslipAdditionalItemDto {
  payslipItemMasterId: number;
  itemCode: string;
  name: string;
}

export class PayslipAdditionalItemsResponseDto {
  items: PayslipAdditionalItemDto[];
}

/** 「상여 추가」로 붙일 수 있는 상여 종류 — 명세서 BP 의 BP 공통코드 BONUS_TYPE 상세 코드(WHALEERP-796) */
export class PayslipBonusTypeDto {
  /** 상세 코드, 예: PERFECT_ATTENDANCE */
  bonusTypeCode: string;
  /** 지금 코드명, 예: 만근상여 */
  name: string;
}

export class PayslipBonusTypesResponseDto {
  /** 상여(BONUS) 급여 항목 id — 새 초안엔 상여 줄이 없어 상세 items 로는 알 수 없다. 붙일 때 items[].payslipItemMasterId 에 넣는다 */
  payslipItemMasterId: number;
  /** 사용 중(status ACTIVE · 미삭제)인 BONUS_TYPE 상세 코드, 표시 순서(sortOrder → itemCode). 없으면 빈 배열 */
  items: PayslipBonusTypeDto[];
}

/** 지난 명세서의 한 줄 값 — 넣은 값만(미입력은 싣지 않는다) */
export class PayslipPreviousItemDto {
  payslipItemMasterId: number;
  itemCode: string;
  itemName: string;
  @ApiProperty({ enum: PayslipItemCategory, enumName: 'PayslipItemCategory' })
  itemCategory: PayslipItemCategory;
  amount: number;
  /** 상여 줄의 종류 코드. 상여가 아닌 줄 · 종류 없는 옛 상여 줄은 null(WHALEERP-796) */
  bonusTypeCode: string | null;
}

export class PayslipPreviousDto {
  payslipId: number;
  /** 급여 기간 시작일(YYYY-MM-DD) */
  periodStartDate: string;
  /** 급여 기간 종료일(YYYY-MM-DD) */
  periodEndDate: string;
  /** 공제(기본 · 추가 · 원천징수)와 관리자가 넣는 지급 항목(시스템 계산 항목 제외) */
  items: PayslipPreviousItemDto[];
}

export class PayslipPreviousResponseDto {
  /** 같은 직원의 지난 명세서(급여 기간이 앞선 것 중 가장 늦은 것). 없으면 null */
  previous: PayslipPreviousDto | null;
}
