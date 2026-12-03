import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { IsDateOnly } from '../../common/is-date-only';
import { NO_NUL } from '../../common/no-nul';
import { trimText } from '../../platform-admins/platform-admin-format';

const NUL = '쓸 수 없는 문자가 있습니다.';

/** 본문 최대 길이 — 약관 v1.0 여섯 건이 모두 합쳐 5.5KB 다. 표 · 부칙이 붙어도 넉넉하게 */
export const TERMS_CONTENT_MAX = 100_000;

/** 시행 예정 버전 수정(PUT) — 버전 번호 · 유형은 바꾸지 않는다 */
export class UpdateTermsVersionDto {
  /** 제목(본문 머리). 1~100자. @example 웨일ERP 서비스 이용약관 */
  @IsString({ message: '제목을 입력해 주세요.' })
  @Transform(trimText)
  @IsNotEmpty({ message: '제목을 입력해 주세요.' })
  @MaxLength(100, { message: '제목은 100자까지 입력할 수 있습니다.' })
  @Matches(NO_NUL, { message: NUL })
  title: string;

  /** 시행일 — 내일(한국) 이후, 그 유형의 다른 버전 시행일보다 뒤. @example 2026-12-15 */
  @IsDateOnly('시행일을 선택해 주세요.')
  effectiveDate: string;

  /** 본문(Markdown — `## 조 제목` · `1. 항` · `- 목록` · `| 표 |`). */
  @IsString({ message: '본문을 입력해 주세요.' })
  @Transform(trimText)
  @IsNotEmpty({ message: '본문을 입력해 주세요.' })
  @MaxLength(TERMS_CONTENT_MAX, {
    message: `본문은 ${TERMS_CONTENT_MAX.toLocaleString()}자까지 입력할 수 있습니다.`,
  })
  @Matches(NO_NUL, { message: NUL })
  content: string;

  /**
   * 재동의 여부 — 켜면 시행 뒤 다시 동의받고(관리자 웹은 다음 login-info 의 재동의 팝업, 직원 앱은 아직 없음), 끄면 시행일에 전환
   * 배치가 이전 버전에 동의해 있던 계정(관리자는 사용 계정, 직원은 탈퇴 제외)을 동의로 본다(간주 동의, 동의 경로 「약관변경」).
   * 배치가 밀려 건너뛴 버전 가운데 재동의 버전이 있으면 끈 버전도 재동의로 시행된다. 위치정보 약관은 켜야 한다(끄면 400).
   */
  @IsBoolean({ message: '재동의 여부를 보내 주세요.' })
  isReagreementRequired: boolean;
}

/** 새 버전 등록(POST) */
export class CreateTermsVersionDto extends UpdateTermsVersionDto {
  /** 약관 유형 — 플랫폼 공통코드 `TERMS_TYPE` 의 사용 중 상세 코드. @example TERMS_SERVICE */
  @IsString({ message: '약관 유형을 골라 주세요.' })
  @IsNotEmpty({ message: '약관 유형을 골라 주세요.' })
  @MaxLength(20, { message: '약관 유형을 골라 주세요.' })
  termsTypeCode: string;

  /** 버전 — `v` + 숫자 `.` 숫자(v1.1). 그 유형에서 고유하고, 지운 버전의 번호도 다시 쓰지 않는다. @example v1.1 */
  @IsString({ message: '버전을 입력해 주세요.' })
  @Transform(trimText)
  @IsNotEmpty({ message: '버전을 입력해 주세요.' })
  @Matches(/^v\d{1,4}\.\d{1,4}$/, { message: 'v1.1 처럼 입력해 주세요.' })
  version: string;
}
