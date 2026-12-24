import { IsOptional, IsString, MaxLength } from 'class-validator';

/** 점포명 · 메뉴명 검색어 (F-STRSCH · FAV-17). 대소문자를 가리지 않고 포함 여부로 찾는다. */
export class PickupSearchQueryDto {
  /** @example 아메리카노 */
  @IsOptional()
  @IsString()
  @MaxLength(50, { message: '검색어는 50자까지입니다.' })
  q?: string;
}
