// scripts/build-enum-labels.mjs 가 enum 타입 설명(COMMENT ON TYPE)에서 만든다. 손으로 고치지 말 것.
import type { EnumSource } from './enums.service';

export const DB_ENUMS: EnumSource = {
  AccountChangeChannel: [
    ['SELF', '본인'],
    ['PIN_RESET', '핀 재설정'],
    ['ADMIN_RESET', '관리자 초기화'],
    ['ADMIN_CORRECTION', '관리자 정정'],
  ],
  AccountChangeField: [
    ['PHONE', '휴대전화번호'],
    ['EMAIL', '이메일'],
    ['ADDRESS', '주소'],
    ['PASSWORD', '비밀번호'],
    ['BIRTH_DATE', '생년월일'],
  ],
  AccountLoginFailureReason: [
    ['PASSWORD_MISMATCH', '불일치'],
    ['ACCOUNT_NOT_FOUND', '없는 계정'],
    ['LOCKED', '잠금'],
  ],
  AccountStatus: [
    ['JOINED', '가입 완료'],
    ['LINK_HOLD', '연결 보류'],
    ['WITHDRAWN', '탈퇴'],
  ],
  AttachmentFileType: [
    ['JPG', 'JPG'],
    ['PNG', 'PNG'],
    ['PDF', 'PDF'],
  ],
  AttendanceEntryMethod: [
    ['SELF', '직원 등록'],
    ['PROXY', '대신 등록'],
  ],
  AttendanceKind: [
    ['CHECK_IN', '출근'],
    ['CHECK_OUT', '퇴근'],
  ],
  AttendanceReviewReason: [
    ['ACCURACY_EXCEEDED', '위치 오차 초과'],
    ['OUT_OF_RADIUS_CHECKIN', '반경 밖 출근'],
    ['OUT_OF_RADIUS_CHECKOUT', '반경 밖 퇴근'],
    ['MOCK_LOCATION', '위치 조작 감지'],
    ['LONG_SHIFT', '근무 12시간 초과'],
  ],
  BulkExportStatus: [
    ['PENDING', '대기'],
    ['PROCESSING', '만드는 중'],
    ['SUCCEEDED', '완료'],
    ['FAILED', '실패'],
  ],
  ContractDocumentKind: [
    ['SENT_ORIGINAL', '서명 요청본'],
    ['SIGNED_COPY', '서명 완료본'],
    ['PAPER_EMPLOYMENT_CONTRACT', '종이 계약 근로계약서'],
    ['WAGE_CONTRACT', '임금계약서'],
    ['SIGNATURE', '서명 이미지'],
  ],
  ContractDraftAction: [
    ['SIGNUP_INVITE', '가입 초대'],
    ['AFFILIATION_CONFIRM', '소속 추가 확인'],
    ['RETURN_CONFIRM', '복귀 확인'],
    ['IMMEDIATE_SEND', '즉시 발송'],
  ],
  ContractEndReason: [['REPLACED', '새 계약으로 대체']],
  ContractMethod: [
    ['ELECTRONIC', '전자계약'],
    ['PAPER', '종이 계약'],
  ],
  ContractStatus: [
    ['DRAFT', '작성 중'],
    ['PENDING_SEND', '서명 요청 전'],
    ['PENDING_SIGNATURE', '직원 서명 대기'],
    ['CORRECTION_REQUESTED', '직원 수정 요청'],
    ['SIGNED', '서명 완료'],
    ['REJECTED', '서명 거절'],
    ['EXPIRED', '계약 기간 만료'],
    ['ENDED', '계약 종료'],
  ],
  DispatchResult: [
    ['SUCCEEDED', '성공'],
    ['FAILED', '실패'],
  ],
  EmploymentStatus: [
    ['EMPLOYED', '재직'],
    ['RETIRED', '퇴직'],
  ],
  EmploymentType: [
    ['FULL_TIME', '정직원'],
    ['PART_TIME', '파트타이머'],
  ],
  ExcelDeliveryMethod: [
    ['DIRECT', '바로 받기'],
    ['SCHEDULED', '예약 생성'],
  ],
  ExcelDownloadStatus: [
    ['PENDING', '대기'],
    ['PROCESSING', '생성 중'],
    ['SUCCEEDED', '완료'],
    ['FAILED', '실패'],
  ],
  Gender: [
    ['MALE', '남'],
    ['FEMALE', '여'],
  ],
  IdentityVerificationPurpose: [
    ['SIGNUP', '가입'],
    ['PHONE_CHANGE', '휴대전화번호 변경'],
  ],
  IdentityVerificationResult: [
    ['SUCCEEDED', '성공'],
    ['FAILED', '실패'],
  ],
  InquiryStatus: [
    ['RECEIVED', '접수'],
    ['IN_PROGRESS', '처리중'],
    ['ANSWERED', '답변완료'],
  ],
  InvitationChannel: [
    ['SMS', 'SMS'],
    ['ALIMTALK', '알림톡'],
    ['PUSH', '앱 푸시'],
  ],
  InvitationStatus: [
    ['SENT', '발송'],
    ['ACCEPTED', '수락'],
    ['EXPIRED', '만료'],
    ['REJECTED', '거절'],
    ['REJECTED_UNDER_AGE', '가입 불가(만 19세 미만)'],
  ],
  InvitationType: [
    ['SIGNUP', '가입 초대'],
    ['REINVITE', '재초대'],
    ['AFFILIATION_CONFIRM', '소속 추가 확인'],
    ['RETURN_CONFIRM', '복귀 확인'],
  ],
  LeadInterest: [
    ['STORE_OPERATION', '매장운영'],
    ['FINANCE', '재무관리'],
    ['FRANCHISE', '프랜차이즈'],
    ['OTHER', '기타'],
  ],
  LinkHoldMismatchReason: [
    ['PHONE_MISMATCH', '번호 불일치'],
    ['NAME_MISMATCH', '이름 불일치'],
  ],
  LinkHoldResolution: [
    ['APPROVED', '승인'],
    ['REINVITED', '번호 수정 후 재초대'],
  ],
  LocationAccessAction: [
    ['COLLECT', '수집'],
    ['USE', '이용'],
    ['PROVIDE', '제공'],
  ],
  LocationConsentAction: [
    ['AGREE', '동의'],
    ['WITHDRAW', '철회'],
    ['PAUSE', '잠시 멈춤'],
    ['RESUME', '다시 켜기'],
  ],
  LoginFailureReason: [
    ['PASSWORD_MISMATCH', '불일치'],
    ['LOCKED', '잠금'],
    ['INACTIVE', '미사용'],
    ['WITHDRAWN', '탈퇴'],
  ],
  NoticeType: [
    ['MAINTENANCE', '점검'],
    ['FEATURE', '기능'],
    ['TERMS', '약관'],
    ['GENERAL', '안내'],
  ],
  NotificationChannel: [
    ['PUSH', '앱 푸시'],
    ['ALIMTALK', '알림톡'],
    ['EMAIL', '이메일'],
  ],
  NotificationTarget: [
    ['ADMIN', '운영 알림'],
    ['STAFF', '직원 알림'],
  ],
  NotificationTemplateChannel: [
    ['NOTIFICATION', '운영 알림'],
    ['PUSH', '앱 푸시'],
    ['EMAIL', '메일'],
    ['ALIMTALK', '알림톡'],
  ],
  PayMethod: [
    ['ACCOUNT', '계좌'],
    ['CASH', '현금'],
  ],
  PayMonth: [
    ['CURRENT_MONTH', '당월'],
    ['NEXT_MONTH', '익월'],
  ],
  PayslipDispatchChannel: [
    ['EMAIL', '이메일'],
    ['PUSH', '앱 푸시'],
  ],
  PayslipItemCategory: [
    ['EARNING', '지급'],
    ['BASIC', '기본 공제'],
    ['ADDITIONAL', '추가 공제'],
    ['WITHHOLDING', '원천징수'],
  ],
  PayslipLogType: [
    ['DRAFT', '초안 생성'],
    ['EDIT', '수정'],
    ['CONFIRM', '확정'],
    ['CANCEL_CONFIRMATION', '확정 취소'],
    ['SEND', '발송'],
  ],
  PayslipReviewReason: [
    ['MISSING_ATTENDANCE', '출퇴근 누락'],
    ['AFTER_CONTRACT_END', '계약 만료 후 기록'],
    ['CONTRACT_CHANGED', '기간 중 계약 변경'],
    ['DEDUCTION_MISSING', '금액 미입력'],
    ['ATTENDANCE_NEEDS_REVIEW', '확인 필요 기록 포함'],
  ],
  PayslipStatus: [
    ['DRAFTING', '작성 중'],
    ['REVIEWING', '검토 중'],
    ['CONFIRMED', '확정'],
    ['SENT', '발송 완료'],
  ],
  PayslipWeeklyHolidayStatus: [
    ['PAID', '지급'],
    ['UNDER_15_HOURS', '소정 주 15시간 미만'],
    ['ABSENT', '소정근로일 결근'],
    ['OUTSIDE_CONTRACT', '근로계약 기간 밖 날 포함'],
    ['PAID_IN_PREVIOUS_MONTH', '앞 달 명세서에서 지급'],
    ['COUNTED_IN_NEXT_MONTH', '다음 달 명세서에서 셈'],
  ],
  PostAudienceType: [
    ['GUEST', '비회원'],
    ['MEMBER', '회원'],
    ['BP', 'BP'],
    ['STORE', '점포'],
    ['ADDON', '부가서비스'],
  ],
  PostContentType: [
    ['NOTICE', '공지사항'],
    ['FAQ', 'FAQ'],
  ],
  PostStatus: [
    ['DRAFT', '임시저장'],
    ['PUBLISHED', '게시'],
    ['PRIVATE', '비공개'],
  ],
  PreferenceCategory: [
    ['CONTRACT', '근로계약서'],
    ['SCHEDULE', '근무스케줄'],
    ['TODO', 'TO-DO'],
    ['PAYSLIP', '급여명세서'],
  ],
  PriceListType: [
    ['GENERAL', '일반'],
    ['PROMOTION', '프로모션'],
  ],
  ProcessResult: [
    ['SUCCEEDED', '성공'],
    ['FAILED', '실패'],
  ],
  ProductBadgeClass: [
    ['MARKETING', '마케팅'],
    ['ATTRIBUTE', '속성'],
  ],
  ProductImageFileType: [
    ['JPG', 'JPG'],
    ['PNG', 'PNG'],
  ],
  ProductListRole: [
    ['DEFAULT', '기본'],
    ['PERIOD', '기간'],
  ],
  ProductTaxType: [
    ['TAXABLE', '과세'],
    ['EXEMPT', '면세'],
    ['NON_TAXABLE', '비과세'],
  ],
  ProductType: [
    ['SINGLE', '단일 상품'],
    ['SET', '세트 상품'],
  ],
  PublicHolidaySource: [
    ['RULE', '규칙 계산'],
    ['PUBLIC_API', '공식 API'],
  ],
  RepeatEndType: [
    ['NONE', '없음'],
    ['UNTIL_DATE', '날짜'],
    ['COUNT', '횟수'],
  ],
  ReplyMailResult: [
    ['SUCCEEDED', '성공'],
    ['FAILED', '실패'],
  ],
  RetirementAction: [
    ['RETIRE', '처리'],
    ['CANCEL', '취소'],
  ],
  StaffMemberJoinStatus: [
    ['DRAFT', '초안'],
    ['INVITED', '가입 대기'],
    ['JOINED', '가입 완료'],
  ],
  StaffTaxProfileField: [
    ['RRN', '주민등록번호'],
    ['PAYROLL_ACCOUNT', '급여 계좌'],
  ],
  StatusChangeActor: [
    ['ADMIN', '관리자'],
    ['STAFF', '직원'],
    ['SYSTEM', '시스템'],
  ],
  StoreAmenity: [
    ['PARKING', '주차'],
    ['VALET_PARKING', '발렛파킹'],
    ['WIFI', '무선 인터넷'],
    ['RESTROOM', '화장실'],
    ['SEPARATE_RESTROOMS', '남녀 화장실 구분'],
    ['POWER_OUTLET', '콘센트'],
    ['GROUP_SEATING', '단체석'],
    ['OUTDOOR_SEATING', '야외 좌석'],
    ['HIGH_CHAIR', '유아의자'],
    ['PET_FRIENDLY', '반려동물 동반'],
    ['NO_KIDS_ZONE', '노키즈존'],
    ['WHEELCHAIR_ACCESSIBLE', '휠체어 이용'],
    ['DELIVERY', '배달'],
    ['DRIVE_THROUGH', '드라이브스루'],
    ['RESERVATION', '예약'],
    ['CORKAGE', '콜키지'],
    ['PRIVATE_ROOM_RENTAL', '대관'],
  ],
  StoreImageFileType: [
    ['JPG', 'JPG'],
    ['PNG', 'PNG'],
  ],
  StoreImageKind: [
    ['MAIN', '대표'],
    ['SUB', '서브'],
  ],
  TemporaryPasswordPurpose: [
    ['TEMPORARY', '임시비밀번호'],
    ['INITIAL', '초기비밀번호'],
    ['RESET', '비밀번호초기화'],
  ],
  TermsAgreementChannel: [
    ['SIGNUP', '회원가입'],
    ['FIRST_LOGIN', '최초 로그인'],
    ['REAGREEMENT', '재동의'],
    ['TERMS_CHANGED', '약관변경'],
  ],
  TodoAssigneeType: [
    ['INDIVIDUAL', '개인'],
    ['ALL', '근무지 전체'],
  ],
  TodoExecutionMode: [
    ['EACH', '각자 수행'],
    ['ANY_ONE', '한 명 수행'],
  ],
  TodoStatus: [
    ['PENDING', '대기'],
    ['IN_PROGRESS', '진행 중'],
    ['DONE', '완료'],
  ],
  UseStatus: [
    ['ACTIVE', '사용'],
    ['INACTIVE', '사용중지'],
  ],
  Weekday: [
    ['MON', '월'],
    ['TUE', '화'],
    ['WED', '수'],
    ['THU', '목'],
    ['FRI', '금'],
    ['SAT', '토'],
    ['SUN', '일'],
  ],
  WorkScheduleChangeType: [
    ['CREATED', '등록'],
    ['UPDATED', '수정'],
    ['DELETED', '삭제'],
  ],
};
