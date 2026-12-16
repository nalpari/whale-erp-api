import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  IsName,
  ListBaseInfoQueryDto,
  toBoolean,
} from '../../base-info/base-info.dto';
import { IsUpdatedAt } from '../../common/updated-at';
import { INT4_MAX } from '../../platform-admins/platform-admin-format';
import {
  EXTRA_PRICE_MAX,
  FAVORITE_MAX,
  OPTION_NAME_MAX,
} from '../option-product-rules';

const PRICE_MESSAGE = '추가 가격은 0 이상 999,999,999 이하의 정수입니다.';
const IsOptionName = () =>
  IsName(
    OPTION_NAME_MAX,
    '옵션 상품명을 입력해 주세요.',
    '옵션 상품명은 30자까지입니다.',
  );
/** 빼고 보내면 기본값, null 은 검사해 400(@IsOptional 은 null 도 건너뛴다). */
const notOmitted = (_: object, value: unknown) => value !== undefined;

/** 옵션 상품 목록 검색. keyword 는 옵션 상품명 · 옵션 코드에서 찾는다. */
export class ListOptionProductsQueryDto extends ListBaseInfoQueryDto {
  /** true 면 어느 단위 상품에도 쓰지 않는 옵션만 — 단위 상품 API 가 아직 없어 지금은 거르지 않는다 */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  unusedOnly?: boolean;

  /** true 면 즐겨찾기에 넣은 옵션만 */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  favoriteOnly?: boolean;
}

/** 이름 중복 확인 — 등록 팝업이 입력하는 동안 부른다 */
export class OptionProductNameQueryDto {
  /** 옵션 상품명 — 1~30자 */
  @IsOptionName()
  name: string;
}

export class CreateOptionProductDto {
  /** 옵션 상품명 — 앞뒤 공백을 뗀 1~30자. 공백 · 대소문자를 뺀 이름이 BP 안에서 겹치면 409 */
  @IsOptionName()
  name: string;

  /** 추가 가격(원) — 빼면 0 */
  @ValidateIf(notOmitted)
  @IsInt({ message: PRICE_MESSAGE })
  @Min(0, { message: PRICE_MESSAGE })
  @Max(EXTRA_PRICE_MAX, { message: PRICE_MESSAGE })
  @ApiProperty({ required: false })
  extraPriceAmount: number = 0;

  /** 활성 여부 — 빼면 활성 */
  @ValidateIf(notOmitted)
  @IsBoolean()
  @ApiProperty({ required: false })
  isActive: boolean = true;

  /** 즐겨찾기에도 넣기 — 빼면 false. 비활성이면 400, 10개가 찼으면 409(등록도 하지 않는다) */
  @ValidateIf(notOmitted)
  @IsBoolean()
  @ApiProperty({ required: false })
  isFavorite: boolean = false;
}

/** 수정 — 모든 칸을 보낸다(updatedAt 포함). 즐겨찾기는 별(★) 경로로 따로 바꾼다. */
export class UpdateOptionProductDto {
  /** 옵션 상품명 — 앞뒤 공백을 뗀 1~30자 */
  @IsOptionName()
  name: string;

  /** 추가 가격(원) */
  @IsInt({ message: PRICE_MESSAGE })
  @Min(0, { message: PRICE_MESSAGE })
  @Max(EXTRA_PRICE_MAX, { message: PRICE_MESSAGE })
  extraPriceAmount: number;

  /** 활성 여부 — 비활성으로 바꾸면 즐겨찾기에서도 빠진다 */
  @IsBoolean()
  isActive: boolean;

  /** 상세에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

export class ReorderFavoritesDto {
  /** 지금 즐겨찾기에 있는 옵션 상품 ID 전부를 새 순서로 — 구성이 다르면 409, 10개를 넘거나 같은 ID 가 두 번이면 400 */
  @IsArray()
  @ArrayMaxSize(FAVORITE_MAX)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(INT4_MAX, { each: true })
  optionProductIds: number[];
}
