import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { ProductBadgeClass } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  ValidateIf,
} from 'class-validator';
import { IsName, ListBaseInfoQueryDto } from '../../base-info/base-info.dto';
import { IsUpdatedAt } from '../../common/updated-at';
import { BADGE_COLORS } from '../badge-colors';

export const BADGE_NAME_MAX = 10;

const lowerText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** 색판의 값인지 — DTO 에 @IsIn 을 직접 쓰면 Swagger 플러그인이 256개를 enum 으로 펼치므로 감싸고 모양만 적는다. */
const IsBadgeColor = (): PropertyDecorator =>
  applyDecorators(
    ApiProperty({ pattern: '^#[0-9a-f]{6}$' }),
    IsIn(BADGE_COLORS, { message: '색상을 선택해 주세요.' }),
  );

/** 상품 뱃지 목록 검색. keyword 는 명칭에서 찾는다. */
export class ListProductBadgesQueryDto extends ListBaseInfoQueryDto {
  /** 분류 — 주지 않으면 전체 */
  @IsOptional()
  @IsEnum(ProductBadgeClass)
  @ApiProperty({
    enum: ProductBadgeClass,
    enumName: 'ProductBadgeClass',
    required: false,
  })
  badgeClass?: ProductBadgeClass;
}

class SaveProductBadgeDto {
  /** 분류 — 마케팅 · 속성 */
  @IsEnum(ProductBadgeClass, { message: '분류를 선택해 주세요.' })
  @ApiProperty({ enum: ProductBadgeClass, enumName: 'ProductBadgeClass' })
  badgeClass: ProductBadgeClass;

  /** 명칭 — 앞뒤 공백을 뗀 1~10자. 공백 · 대소문자를 뺀 이름이 분류와 상관없이 BP 안에서 겹치면 409 */
  @IsName(BADGE_NAME_MAX, '명칭을 입력해 주세요.', '명칭은 10자까지입니다.')
  name: string;

  /** 색상 — 화면 색판(xterm 256색)의 값 `#rrggbb`. 대문자로 보내도 소문자로 저장한다 @example #00875f */
  @Transform(lowerText)
  @IsBadgeColor()
  color: string;
}

export class CreateProductBadgeDto extends SaveProductBadgeDto {
  /** 활성 여부 — 빼면 활성 */
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsBoolean()
  @ApiProperty({ required: false })
  isActive: boolean = true;
}

/** 수정 — 모든 칸을 보낸다(updatedAt 포함). 분류도 바꿀 수 있다. */
export class UpdateProductBadgeDto extends SaveProductBadgeDto {
  /** 활성 여부 */
  @IsBoolean()
  isActive: boolean;

  /** 상세에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}
