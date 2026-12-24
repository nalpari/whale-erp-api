import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { NO_NUL } from '../../../common/no-nul';
import { trimText } from '../../../platform-admins/platform-admin-format';

/** 점포명 · 메뉴명 검색어 (F-STRSCH · FAV-17). 앞뒤 공백을 지운 뒤 세고, 대소문자를 가리지 않고 포함 여부로 찾는다. */
export class PickupSearchQueryDto {
  /** @example 아메리카노 */
  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(50, { message: '검색어는 50자까지입니다.' })
  @Matches(NO_NUL, { message: '검색어에 쓸 수 없는 문자가 있습니다.' })
  q?: string;
}
