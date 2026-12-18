import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsDateOnly } from '../../common/is-date-only';
import { IsUpdatedAt } from '../../common/updated-at';
import { IsId } from '../../products/dto/product.dto';

const DATE_MESSAGE = '날짜는 YYYY-MM-DD 로 보내 주세요.';
/** 한 점포의 기간 상품 리스트 — 화면에서 손으로 넣는 줄이라 넉넉히 둔다 */
export const PERIOD_MAX = 200;

/** 점포 적용 한 줄. 기본 줄은 날짜를 보내지 않는다 — 보내도 쓰지 않는다 */
export class ScheduleInputDto {
  @IsId()
  productListId: number;

  /** 기간 줄의 시작일 YYYY-MM-DD(한국 날짜) */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  startDate?: string;

  /** 기간 줄의 종료일 YYYY-MM-DD — 시작일과 같거나 뒤 */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  endDate?: string;

  /** 일반 가격 리스트 — 비우면 표준가격. 표준 상품 리스트에는 고를 수 없다 */
  @IsOptional()
  @IsId()
  @ApiProperty({ type: Number, nullable: true, required: false })
  generalPriceListId?: number | null;

  /** 프로모션 가격 리스트 — 비우면 일반 가격 */
  @IsOptional()
  @IsId()
  @ApiProperty({ type: Number, nullable: true, required: false })
  promotionPriceListId?: number | null;
}

/** 점포 적용 저장 — 기본 하나와 기간 줄 전부를 통째로 바꾼다 */
export class SaveStoreApplyDto {
  @ValidateNested()
  @Type(() => ScheduleInputDto)
  base: ScheduleInputDto;

  @IsArray()
  @ArrayMaxSize(PERIOD_MAX)
  @ValidateNested({ each: true })
  @Type(() => ScheduleInputDto)
  periods: ScheduleInputDto[];

  /** 조회 응답의 updatedAt 그대로(처음 저장이면 null) — 그 사이 다른 관리자가 저장했으면 409 */
  @ValidateIf((_, value) => value !== null)
  @IsUpdatedAt()
  @ApiProperty({ type: String, nullable: true })
  updatedAt: string | null;
}
