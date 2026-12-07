import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { TermsAgreementChannel } from '@prisma/client';
import { NO_NUL } from '../../common/no-nul';
import { trimText } from '../../platform-admins/platform-admin-format';

/** 버전 목록 — 한 유형의 버전 모두(쪽 나눔 없이, 버전 번호가 높은 것부터) */
export class ListManagedTermsVersionsQueryDto {
  /** 약관 유형. @example TERMS_SERVICE */
  @IsString({ message: '약관 유형을 골라 주세요.' })
  @IsNotEmpty({ message: '약관 유형을 골라 주세요.' })
  @MaxLength(20, { message: '약관 유형을 골라 주세요.' })
  termsTypeCode: string;
}

/** 동의 이력 — 그 버전에 동의한 줄, 늦게 동의한 것부터 */
export class ListTermsAgreementsQueryDto {
  /** 쪽 번호(1부터). @example 1 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  /** 한 쪽 건수(기본 20, 최대 200 — 화면은 20 · 50). @example 20 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize: number = 20;

  /** 관리자는 아이디 · 이름, 직원은 로그인 이메일 · 이름에 들어 있으면 나온다. @example kim */
  @IsOptional()
  @IsString()
  @Transform(trimText)
  @MaxLength(50)
  @Matches(NO_NUL, { message: '쓸 수 없는 문자가 있습니다.' })
  keyword?: string;

  /** 동의 경로 — 위치정보 동의는 경로가 없어 이 조건을 주면 비어 있다 */
  @IsOptional()
  @IsEnum(TermsAgreementChannel)
  channel?: TermsAgreementChannel;
}
