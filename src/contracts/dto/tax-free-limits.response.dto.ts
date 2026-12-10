import { ApiProperty } from '@nestjs/swagger';

/** 지금 식대 · 자가운전보조금 월 비과세 상한 — 공통코드 TAX_FREE_LIMIT(WHALEERP-817). 육아수당은 상한이 없다 */
export class TaxFreeLimitsResponseDto {
  /** 식대 월 상한(원). 그 상세 코드를 쓸 수 없으면 null — 다른 항목은 따로 본다 */
  @ApiProperty({ type: Number, nullable: true, example: 200000 })
  mealAllowanceAmount: number | null;
  /** 자가운전보조금 월 상한(원). 그 상세 코드를 쓸 수 없으면 null — 다른 항목은 따로 본다 */
  @ApiProperty({ type: Number, nullable: true, example: 200000 })
  carAllowanceAmount: number | null;
  /**
   * 쓸 수 없는 상세 코드의 까닭(없음 · 사용 중지 · 코드명이 숫자 아님, 둘이면 이어 붙인다) — 그 항목이 0 이 아닌 저장은 그 문장으로
   * 400 이다. 근로계약은 보낸 값 전체를 보고(임시저장 · 템플릿은 저장한다), 급여명세서는 고친 값만 본다. 둘 다 쓸 수 있으면 null
   */
  @ApiProperty({ type: String, nullable: true, example: null })
  problem: string | null;
}
