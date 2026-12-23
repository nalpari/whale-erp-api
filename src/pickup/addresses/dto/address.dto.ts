import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** 도로명 · 지번 · 건물명 검색어. 2글자 미만(다듬은 뒤)이면 빈 결과다. */
export class AddressSearchQueryDto {
  /** @example 세종대로 110 */
  @IsString()
  @MaxLength(200)
  keyword: string;

  /** 한 쪽 10건, 1부터 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  page?: number = 1;
}

/** 고른 주소 — 도로명주소(참고항목 뺌)를 먼저, 못 찾으면 지번주소로 좌표를 묻는다. 둘 중 하나는 있어야 한다. */
export class AddressCoordinateQueryDto {
  /** 검색 결과의 roadAddressBase */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  roadAddress?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  jibunAddress?: string;
}

export class AddressItemDto {
  zipCode: string;
  /** 도로명주소(참고항목 포함) — 화면에 보인다 */
  roadAddress: string;
  /** 도로명주소(참고항목 뺌) — 좌표를 물을 때 roadAddress 로 넘긴다. 비면 지번으로만 묻는다 */
  roadAddressBase: string;
  jibunAddress: string;
  /** 건물명. 없으면 빈 글자 */
  buildingName: string;
}

export class AddressSearchResponseDto {
  items: AddressItemDto[];
  /** 전체 결과 수 — 다음 쪽이 있는지 앱이 센다 */
  total: number;
}

export class AddressCoordinateResponseDto {
  latitude: number;
  longitude: number;
}
