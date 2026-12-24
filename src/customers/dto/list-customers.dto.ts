import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsDateOnly } from '../../common/is-date-only';
import { trimText } from '../../platform-admins/platform-admin-format';

export const CUSTOMER_STATUSES = ['ACTIVE', 'WITHDRAWN'] as const;
export type CustomerStatusValue = (typeof CUSTOMER_STATUSES)[number];

export const CUSTOMER_SEARCH_TYPES = [
  'CODE',
  'NAME',
  'EMAIL',
  'PHONE',
] as const;
export type CustomerSearchType = (typeof CUSTOMER_SEARCH_TYPES)[number];

/** 목록 한 쪽 건수 — 20 · 50 · 100. */
export const CUSTOMER_PAGE_SIZES = [20, 50, 100] as const;

/** 회원 목록 검색. 조건은 모두 AND, 주지 않으면 전체. */
export class ListCustomersDto {
  /** 쪽 번호. 1부터, 최대 10,000,000 — 건너뛸 행 수가 integer 범위를 넘지 않게. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  page: number = 1;

  /** 한 쪽 건수. 20 · 50 · 100, 기본 20. */
  @IsOptional()
  @Type(() => Number)
  @IsIn(CUSTOMER_PAGE_SIZES)
  pageSize: number = 20;

  /** 회원 상태. 이용중 · 탈퇴, 주지 않으면 둘 다. */
  @IsOptional()
  @IsIn(CUSTOMER_STATUSES)
  status?: CustomerStatusValue;

  /**
   * 검색 기준. 검색어와 함께 줘야 검색한다 — 하나만 주면 검색하지 않는다. 회원코드는 일치, 이름 · 이메일 · 휴대폰번호는
   * 포함(휴대폰번호는 숫자만 견준다). 이름 · 이메일 · 휴대폰번호는 이용중 회원에서만 찾는다(탈퇴 회원의 개인정보는 삭제됐다).
   */
  @IsOptional()
  @IsIn(CUSTOMER_SEARCH_TYPES)
  searchType?: CustomerSearchType;

  /** 검색어. 대소문자 구분 없음. @example kim */
  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(100)
  keyword?: string;

  /** 가입일 시작(한국 날짜, 그날 포함). @example 2026-12-01 */
  @IsOptional()
  @IsDateOnly('joinedFrom 은 YYYY-MM-DD 형식이어야 합니다')
  joinedFrom?: string;

  /** 가입일 끝(한국 날짜, 그날 포함). @example 2026-12-31 */
  @IsOptional()
  @IsDateOnly('joinedTo 는 YYYY-MM-DD 형식이어야 합니다')
  joinedTo?: string;
}
