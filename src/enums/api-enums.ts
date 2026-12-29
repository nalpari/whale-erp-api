import type { EnumSource } from './enums.service';
import { ANSWER_STATUS_LABELS } from '../common/answer-status';
import { ROLE_GROUP_LOCK_REASON_LABELS } from '../platform-role-groups/platform-role-group-format';
import { MENU_BLOCK_REASON_LABELS } from '../platform-role-groups/role-menu-rules';
import { LOCATION_CONSENT_STATE_LABELS } from '../my-profile/location-consent-state';
import { PERIOD_STATE_LABELS } from '../bp-holidays/store-periods';
import { ATTENDANCE_DAY_STATUS_LABELS } from '../attendance/attendance-day-status';
import { STAFF_JOIN_STATE_LABELS } from '../staff-members/join-state';
import {
  STAFF_SEND_KIND_LABELS,
  STAFF_SEND_RESULT_LABELS,
} from '../staff-members/send-logs';
import { HQ_SHARING_CONSENT_STATE_LABELS } from '../admin-scope/hq-sharing';
import {
  IDENTITY_FIELD_LABELS,
  IDENTITY_FIELDS,
} from '../contracts/identity-match';
import {
  BUSINESS_VERIFICATION_RESULT_LABELS,
  OPERATION_REQUIREMENT_LABELS,
} from '../stores/store-format';
import { PRICE_KIND_LABELS, SALES_SERVICE_LABELS } from '../prices/price-rules';
import { PROMOTION_STATUS_LABELS } from '../products/product-rules';
import { HIDDEN_REASON_LABELS } from '../base-info/store-visibility';
import { STORE_SCOPE_TYPE_LABELS } from '../stores/store-scope-type';
import { TERMS_VERSION_STATE_LABELS } from '../terms-versions/terms-version-rules';

/**
 * DB 에 없는 API 전용 enum 의 한글. DB enum 은 db-enums.generated.ts(enum 타입 설명에서 생성)에 있고,
 * 같은 이름을 여기 두면 EnumsService 가 띄울 때 막는다.
 *
 * 값은 코드에 이미 있는 상수에서 가져온다. 값 목록을 여기 따로 적으면 둘이 어긋난다.
 */
export const API_ENUMS: EnumSource = {
  /** 프로모션 가격 리스트의 상태 — 저장하지 않고 기간으로 셈한다 */
  PromotionStatus: Object.entries(PROMOTION_STATUS_LABELS),
  /** 부가서비스별 가격의 칸 — 공통코드 SERVICE 가운데 판매하는 것만 */
  SalesService: Object.entries(SALES_SERVICE_LABELS),
  /** 점포 상품 관리 상품 줄이 점포에 보이지 않는 이유 — GET /store-products/{storeId}/products 의 hiddenReasons */
  StoreProductHiddenReason: Object.entries(HIDDEN_REASON_LABELS),
  /** 가격 변경 이력의 가격 종류 */
  PriceKind: Object.entries(PRICE_KIND_LABELS),
  /** 이용약관 관리의 버전 상태 — 시행일과 사용 여부로 가른다(적용 중 · 시행 예정 · 지난 버전) */
  TermsVersionState: Object.entries(TERMS_VERSION_STATE_LABELS),
  /** 직원 목록의 가입·인증 상태 (WHALEERP-329) */
  StaffJoinState: Object.entries(STAFF_JOIN_STATE_LABELS),
  /** 직원 상세의 본사 제공 동의 상태 — 가맹 점포 직원만 (WHALEERP-184) */
  HqSharingConsentState: Object.entries(HQ_SHARING_CONSENT_STATE_LABELS),
  /** 직원 상세 발송 이력의 종류 · 결과 (WHALEERP-136) */
  StaffSendKind: Object.entries(STAFF_SEND_KIND_LABELS),
  StaffSendResult: Object.entries(STAFF_SEND_RESULT_LABELS),
  /** 커뮤니티 관리 문의사항 · 도입문의 목록의 답변 상태 거르기 (WHALEERP-332) */
  InquiryAnswerStatus: Object.entries(ANSWER_STATUS_LABELS),
  /** 상단 점포 범위의 유형 — 3팀 목록(직원 · 근로계약 · 급여명세서 · TO-DO · 출퇴근)의 storeTypes(직영은 본사 아닌 직영, 2026-11-17) */
  StoreScopeType: Object.entries(STORE_SCOPE_TYPE_LABELS),
  /** 점포를 운영으로 바꾸는 데 모자란 것 — 점포 상세 · 전환 확인의 missingForOperation (MN000002) */
  StoreOperationRequirement: Object.entries(OPERATION_REQUIREMENT_LABELS),
  /** 저장 전 사업자 인증 결과 — POST /stores/business-verifications (MN000002) */
  StoreBusinessVerificationResult: Object.entries(
    BUSINESS_VERIFICATION_RESULT_LABELS,
  ),
  /** 메뉴 등록 팝업에서 칸을 바꿀 수 없는 이유 — GET /platform-role-groups/{id}/menus (MN000214) */
  PlatformRoleMenuBlockReason: Object.entries(MENU_BLOCK_REASON_LABELS),
  /** 플랫폼 권한 상세의 수정 · 삭제가 막힌 이유 — GET /platform-role-groups/{id} (MN000214) */
  PlatformRoleGroupLockReason: Object.entries(ROLE_GROUP_LOCK_REASON_LABELS),
  /** 직원 앱 내 정보의 위치정보 동의 상태 — GET /me/profile (WHALEERP-188) */
  LocationConsentState: Object.entries(LOCATION_CONSENT_STATE_LABELS),
  /** BP 휴일 상세의 대상 · 예외 점포 기간 상태 — GET /bp-holidays/{id} 의 stores[].periodState (MN000015) */
  BpHolidayPeriodState: Object.entries(PERIOD_STATE_LABELS),
  /** 관리자 웹 일별 출퇴근의 상태 — GET /attendance-records/daily (WHALEERP-217 · 219) */
  AttendanceDayStatus: Object.entries(ATTENDANCE_DAY_STATUS_LABELS),
  /** 날인 전 본인 대조에서 다른 항목 — GET /me/contracts/{id} 의 mismatches · 날인 409 IDENTITY_MISMATCH (WHALEERP-147) */
  // 순서는 IDENTITY_FIELDS(mismatches 순서) 하나에서 정한다
  IdentityField: IDENTITY_FIELDS.map((f) => [f, IDENTITY_FIELD_LABELS[f]]),
};
