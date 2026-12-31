import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { IsDateOnly } from '../../../common/is-date-only';

export const POS_ORDER_TABS = [
  'ALL',
  'WAITING_ACCEPTANCE',
  'PREPARING',
  'READY',
  'PICKED_UP',
  'CANCELED',
] as const;
export type PosOrderTab = (typeof POS_ORDER_TABS)[number];

export const POS_ORDER_PAGE_SIZES = [20, 50, 100] as const;

const DATE = 'from · to 는 YYYY-MM-DD 날짜입니다.';

/** 주문내역 목록 (HST-01 · HST-05 · HST-07). */
export class PosOrderListQueryDto {
  /** YYYY-MM-DD. 결제한 날(한국 날짜)의 시작. 한 달 전 같은 날부터 */
  @IsDateOnly(DATE)
  from: string;

  /** YYYY-MM-DD. 결제한 날(한국 날짜)의 끝, 그날 포함. 오늘까지 */
  @IsDateOnly(DATE)
  to: string;

  /** 기본 ALL */
  @ApiPropertyOptional({ enum: POS_ORDER_TABS, enumName: 'PosOrderTab' })
  @IsOptional()
  @IsIn(POS_ORDER_TABS)
  tab?: PosOrderTab;

  /**
   * 주문번호 16자리, 휴대전화 끝 4자리 · 픽업번호(앞의 # 허용). 있으면 최근 한 달 전체에서 찾는다.
   * 이때도 from · to 는 보내야 하고 모양만 검사한다. 숫자가 아니면 빈 결과다.
   */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsString()
  q?: string;

  /** 1부터, 기본 1 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  page?: number;

  /** 기본 50 */
  @ApiPropertyOptional({ enum: POS_ORDER_PAGE_SIZES, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsIn(POS_ORDER_PAGE_SIZES)
  pageSize?: number;
}
