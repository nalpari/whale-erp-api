import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import { CodeValueDto } from '../../codes/dto/code-items.response.dto';

export class AdminLoginInfoBpDto {
  bpCodeId: number;
  /** BP+6자리. 플랫폼 BP 는 BP000000. */
  bpCode: string;
  tradeName: string;
  /** true 면 플랫폼 관리 사이트 계정(PM · PA). */
  isPlatform: boolean;
}

export class AdminLoginInfoAccountDto {
  adminAccountId: number;
  loginId: string;
  name: string | null;
  email: string | null;
  /** 권한 유형 — 공통코드 `ROLE_TYPE`(PM · PA · BM · BA · FM · FA). */
  roleTypeCode: string;
  bp: AdminLoginInfoBpDto;
  /** true 면 닫을 수 없는 강제 비밀번호 변경 팝업을 띄운다. */
  isPasswordChangeRequired: boolean;
  /** 임시 비밀번호로 들어왔으면 그 만료 시각. 이때 세션도 끝난다. 아니면 null. */
  temporaryPasswordExpiresAt: Date | null;
  /** true 면 강제 변경 팝업 아래에 약관 동의를 붙인다(플랫폼등록 계정의 첫 로그인). */
  isTermsAgreementRequired: boolean;
  /**
   * 다시 동의할 약관(이용약관 · 개인정보 수집·이용 순) — 동의한 버전이 지금 적용 중인 버전과 다른 것. 재동의 버전이 시행됐거나, 미사용
   * 이던 계정이 그사이 약관이 바뀐 채 다시 쓰게 된 경우다. 비어 있지 않으면 재동의 팝업을 띄우고 `POST /auth/admin/me/terms-reagreements`
   * 에 이 `termsVersionId` 들을 보낸다. 첫 로그인 동의 대상(`isTermsAgreementRequired`)이면 늘 비어 있다.
   */
  reagreementTerms: AdminReagreementTermsDto[];
}

/** 다시 동의할 약관 한 건 — 본문은 공개 약관 API(`GET /public-terms-versions/{termsTypeCode}`)로 읽는다 */
export class AdminReagreementTermsDto {
  termsVersionId: number;
  /** @example TERMS_SERVICE */
  termsTypeCode: string;
  /** @example v1.1 */
  version: string;
  /** @example 웨일ERP 서비스 이용약관 */
  title: string;
}

export class MenuPermissionDto {
  read: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
}

export class AdminMenuDto {
  /** MN+6자리. 업무 API 의 메뉴 권한 판정도 이 코드로 한다. */
  menuCode: string;
  /** 이 메뉴가 속한 서비스 — 공통코드 `SERVICE`(예 `WHALE_ERP`). 사용 중인 서비스의 메뉴만 온다. */
  serviceCode: string;
  name: string;
  url: string | null;
  /** 1~3 */
  depth: number;
  /** 이 메뉴에서 할 수 있는 것. 하위 메뉴로 가는 길로만 들어간 상위 메뉴는 모두 false. */
  permission: MenuPermissionDto;
  @ApiProperty({ type: () => [AdminMenuDto] })
  children: AdminMenuDto[];
}

export class AdminStoreDto {
  storeId: number;
  storeCode: string;
  name: string;
  /** 공통코드 `STORE_TYPE` */
  storeTypeCode: string;
  /** 본사 점포인가(2026-11-17) — 본사는 storeTypeCode 가 늘 DIRECT 다. 가맹 마스터 · 가맹 관리자에게는 나오지 않고, 그 밖의 계정에게는 다른 점포처럼 업무 범위(전체 점포 · 매핑)대로 나온다 */
  isHq: boolean;
  /** 공통코드 `STORE_STATUS` */
  storeStatusCode: string;
}

@ApiExtraModels(CodeValueDto)
export class AdminLoginInfoResponseDto {
  account: AdminLoginInfoAccountDto;
  /** 조회 권한이 있는 메뉴 트리(최대 3단계). 표시 순서대로. */
  menus: AdminMenuDto[];
  /** 관리 점포 — 점포 선택 목록. 플랫폼 계정은 빈 목록이다(BP 를 골라 일한다). */
  stores: AdminStoreDto[];
  /** 그룹 코드 → 이 계정 BP 의 공통코드 */
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'array',
      items: { $ref: getSchemaPath(CodeValueDto) },
    },
    example: { STORE_TYPE: [{ value: 'DIRECT', label: '직영점포', order: 1 }] },
  })
  codes: Record<string, CodeValueDto[]>;
}
