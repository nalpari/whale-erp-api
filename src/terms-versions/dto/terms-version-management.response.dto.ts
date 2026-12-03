import { ApiProperty } from '@nestjs/swagger';
import { TermsAgreementChannel } from '@prisma/client';
import {
  TERMS_VERSION_STATE_LABELS,
  type TermsVersionState,
} from '../terms-version-rules';

const STATES = Object.keys(TERMS_VERSION_STATE_LABELS);

/** 유형 줄의 버전 요약 */
export class TermsVersionBriefResponseDto {
  termsVersionId: number;
  /** @example v1.1 */
  version: string;
  /** 시행일 `YYYY-MM-DD`. @example 2026-12-15 */
  effectiveDate: string;
}

/** 왼쪽 약관 유형 한 줄 */
export class TermsTypeSummaryResponseDto {
  /** 공통코드 `TERMS_TYPE` 상세 코드. @example TERMS_SERVICE */
  termsTypeCode: string;
  /** 그 상세 코드의 이름. @example 이용약관(BP 사업자 회원가입용) */
  label: string;
  /** 지금 적용 중인 버전 — 없으면 null */
  activeVersion: TermsVersionBriefResponseDto | null;
  /** 시행 예정 버전 가운데 시행일이 가장 이른 것 — 없으면 null */
  scheduledVersion: TermsVersionBriefResponseDto | null;
  /** 지우지 않은 버전 수 — 0 이면 「등록된 약관 없음」 */
  versionCount: number;
  /**
   * 등록 창에 미리 채울 다음 번호 — 지운 버전까지 포함한 가장 높은 번호의 다음(없으면 v1.0). 목록은 지운 버전을 주지 않으므로 화면이
   * 셈하지 말고 이 값을 쓴다. 「더 높게」 검사의 하한이 이 값이다 — 이 값 이상이면 받는다. 이보다 낮은데 이미 있는(지운 것 포함) 번호면
   * 409, 없는 번호면 400. @example v1.2
   */
  nextVersion: string;
}

export class TermsTypeListResponseDto {
  items: TermsTypeSummaryResponseDto[];
  total: number;
}

/** 버전 목록 한 줄 */
export class ManagedTermsVersionResponseDto {
  termsVersionId: number;
  /** @example TERMS_SERVICE */
  termsTypeCode: string;
  /** @example v1.1 */
  version: string;
  /** @example 웨일ERP 서비스 이용약관 */
  title: string;
  /** 시행일 `YYYY-MM-DD`. @example 2026-12-15 */
  effectiveDate: string;
  /** 적용 중 · 시행 예정 · 지난 버전 — 한글은 `GET /enums/TermsVersionState`. 시행 예정만 고치고 지울 수 있다 */
  @ApiProperty({ enum: STATES, enumName: 'TermsVersionState' })
  state: TermsVersionState;
  /** 재동의 여부 */
  isReagreementRequired: boolean;
  /** 등록 일시(ISO 8601) */
  createdAt: string;
  /** 등록자 이름 — 마이그레이션으로 넣은 버전은 null */
  createdByName: string | null;
  /** 최종수정 일시(ISO 8601) — 등록 뒤 고친 적이 없으면 null */
  updatedAt: string | null;
  /** 최종수정자 이름 — 고친 적이 없으면 null */
  updatedByName: string | null;
}

export class ManagedTermsVersionListResponseDto {
  items: ManagedTermsVersionResponseDto[];
  total: number;
}

/** 버전 상세 — 목록 한 줄 + 본문 */
export class ManagedTermsVersionDetailResponseDto extends ManagedTermsVersionResponseDto {
  /** 본문(Markdown) */
  content: string;
}

/** 동의 이력 한 줄 */
export class TermsAgreementResponseDto {
  /** 이력 줄 ID — 관리자 · 직원 · 위치정보 동의 표가 달라 같은 값이 다른 유형에서 다시 나올 수 있다 */
  agreementId: number;
  /** 관리자 아이디, 직원은 로그인 이메일 */
  loginId: string | null;
  /** 이름 */
  name: string | null;
  /** 관리자 권한 유형(BP 마스터 등) — 직원은 null */
  roleName: string | null;
  /** 직원의 근무지(점포) 이름들 — 관리자는 빈 목록 */
  workplaceNames: string[];
  /** BP 상호명들 — 관리자는 하나, 직원은 근무지의 BP */
  bpNames: string[];
  /** 동의 일시(ISO 8601) */
  agreedAt: string;
  /** 동의 경로 — 한글은 `GET /enums/TermsAgreementChannel`. 위치정보 동의는 경로를 남기지 않아 null */
  @ApiProperty({
    enum: TermsAgreementChannel,
    enumName: 'TermsAgreementChannel',
    nullable: true,
  })
  channel: TermsAgreementChannel | null;
  /** 접속 IP — 남기지 않은 경로(약관변경 · 위치정보)는 null */
  clientAddress: string | null;
}

export class TermsAgreementListResponseDto {
  items: TermsAgreementResponseDto[];
  total: number;
}

/** 등록 결과 */
export class CreateTermsVersionResponseDto {
  termsVersionId: number;
}
