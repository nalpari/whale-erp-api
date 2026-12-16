import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
} from 'class-validator';
import { NO_NUL } from '../common/no-nul';

export const PAGE_SIZES = [50, 100] as const;

/** 이름은 앞뒤 공백을 떼고 NFC 로 모은다 — 자모가 나뉘어 온 한글(맥)이 글자 수를 넘기거나 중복 확인을 비켜 가지 않게. */
export const toName = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().normalize('NFC') : value;

/**
 * 이름 칸 — 앞뒤 공백을 뗀 1~max자. 글자 수는 DB CHECK(char_length)처럼 코드 포인트로 센다: class-validator 의 @Length 는
 * 이형 선택자(U+FE0F)를 빼고 세서, ❤️ 가 든 이름이 검사를 지나 CHECK 에 걸려 500 이 된다.
 */
export const IsName = (
  max: number,
  emptyMessage: string,
  tooLongMessage: string,
): PropertyDecorator =>
  applyDecorators(
    ApiProperty({ minLength: 1, maxLength: max }),
    Transform(toName),
    ValidateBy(
      {
        name: 'isName',
        validator: {
          validate: (value: unknown) =>
            typeof value === 'string' &&
            value !== '' &&
            [...value].length <= max &&
            NO_NUL.test(value),
        },
      },
      {
        message: ({ value }: { value: unknown }) =>
          typeof value !== 'string' || value === ''
            ? emptyMessage
            : NO_NUL.test(value)
              ? tooLongMessage
              : '쓸 수 없는 문자가 있습니다.',
      },
    ),
  );

/** 쿼리의 'true' · 'false' 만 참 · 거짓으로 — 그 밖의 값은 그대로 두어 400 이 된다. */
export const toBoolean = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

/** 옵션 상품 · 상품 뱃지 목록이 같이 쓰는 조건. 조건은 모두 AND. BP 는 X-Bp-Code-Id 헤더로 받는다(가드가 정한다). */
export class ListBaseInfoQueryDto {
  /** 찾는 글자 — 공백 · 대소문자를 무시하고 들어 있으면 나온다 */
  @IsOptional()
  @IsString()
  @Transform(toName)
  @MaxLength(50)
  @Matches(NO_NUL, { message: '쓸 수 없는 문자가 있습니다.' })
  keyword?: string;

  /** 상태 — true 활성 · false 비활성, 주지 않으면 전체 */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;

  /** 쪽 번호 — 1부터 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  page: number = 1;

  /** 한 쪽 건수 — 50 · 100, 기본 50 */
  @IsOptional()
  @Type(() => Number)
  @IsIn(PAGE_SIZES)
  pageSize: (typeof PAGE_SIZES)[number] = 50;
}

/** 목록 줄 스위치의 상태 변경 */
export class ChangeActiveDto {
  /** true 활성 · false 비활성 */
  @IsBoolean()
  isActive: boolean;
}
