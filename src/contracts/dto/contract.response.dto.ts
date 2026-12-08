import { ApiProperty } from '@nestjs/swagger';
import {
  Gender,
  ContractDocumentKind,
  ContractDraftAction,
  ContractEndReason,
  ContractMethod,
  ContractStatus,
  EmploymentType,
  PayMethod,
  PayMonth,
  StatusChangeActor,
  Weekday,
} from '@prisma/client';
import {
  STAFF_JOIN_STATES,
  type StaffJoinState,
} from '../../staff-members/join-state';

/** 근로계약 목록의 한 줄 */
export class ContractListItemDto {
  contractId: number;
  staffMemberId: number;
  /** 직원 레코드의 이름(초안 입력값) */
  staffMemberName: string;
  storeId: number;
  /** 점포가 지워졌어도 이름은 보인다 */
  storeName: string | null;
  /** 본사 점포(stores.is_hq) — 화면은 「[본사] 상호」로 보인다(WHALEERP-726 · 750). 점포 행이 없으면 false */
  storeIsHq: boolean;
  // 임시저장한 계약은 아래 칸이 비어 있을 수 있다(근로계약은 키만 NOT NULL).
  @ApiProperty({
    enum: EmploymentType,
    enumName: 'EmploymentType',
    nullable: true,
  })
  employmentType: EmploymentType | null;
  @ApiProperty({
    enum: ContractMethod,
    enumName: 'ContractMethod',
    nullable: true,
  })
  contractMethod: ContractMethod | null;
  /** YYYY-MM-DD */
  @ApiProperty({ example: '2026-09-01', nullable: true, type: String })
  startDate: string | null;
  /** YYYY-MM-DD. 비어 있으면 기간의 정함이 없는 계약 */
  @ApiProperty({ example: null, nullable: true, type: String })
  endDate: string | null;
  /** 원. 시급 — 고용 형태와 상관없이 시급이다(2026-10-12) */
  @ApiProperty({ nullable: true, type: Number })
  wageAmount: number | null;
  @ApiProperty({
    enum: ContractStatus,
    enumName: 'ContractStatus',
    nullable: true,
  })
  status: ContractStatus | null;
  /** 초대 유형 판별 결과(초안 저장 때). 임시저장이면 null */
  @ApiProperty({
    enum: ContractDraftAction,
    enumName: 'ContractDraftAction',
    nullable: true,
  })
  draftAction: ContractDraftAction | null;
  /** 발송 일시 (ISO 8601). 발송 전이면 null */
  @ApiProperty({ nullable: true, type: String })
  sentAt: string | null;
  /** 서명 기한 (ISO 8601) */
  @ApiProperty({ nullable: true, type: String })
  signDeadlineAt: string | null;
  /**
   * 직원의 지금 가입 · 초대 상태(직원 목록 joinState 와 같은 규칙, WHALEERP-133). draftAction 은 저장 때 판별한 값이라 초대가
   * 만료 · 거절돼도 남는다 — 상태 칸의 「가입 대기 중」 · 「소속 확인 중」은 이 값으로 정한다
   */
  @ApiProperty({ enum: STAFF_JOIN_STATES, enumName: 'StaffJoinState' })
  staffJoinState: StaffJoinState;
  /** 직원이 퇴직했는가(재직 상태 퇴직) — 상태 칸에 「퇴직」을 붙인다. 퇴직 예정(퇴직일 전)은 false */
  staffRetired: boolean;
  /**
   * 갱신 예정일 YYYY-MM-DD — 서명 완료이고 종료일이 오늘 이후면 종료일 30일 전(직원 상세 요약과 같은 규칙, WHALEERP-156).
   * 종료일이 30일 안이면 이미 지난 날짜다. 이미 재계약했으면(진행 중이거나 체결을 거친 재계약이 있음) null, 그 밖에도 null
   */
  @ApiProperty({ example: '2026-11-01', nullable: true, type: String })
  renewalDate: string | null;
  /** 재계약이면 직전 계약 ID(WHALEERP-156) — 상태 칸에 「재계약」을 붙인다. 아니면 null */
  @ApiProperty({ nullable: true, type: Number })
  previousContractId: number | null;
  /**
   * 종료 이유(WHALEERP-786) — 계약 종료(ENDED)일 때 마지막 종료 이력의 이유. 새 계약으로 대체되면 REPLACED(상태 칸 「계약 종료 · 새 계약으로
   * 대체」). 그 밖의 종료(퇴직 · 관리자 종료 · 재계약 시작 등) · 옛 종료 · 종료가 아닌 계약은 null. 한글은 `GET /enums/ContractEndReason`
   */
  @ApiProperty({
    enum: ContractEndReason,
    enumName: 'ContractEndReason',
    nullable: true,
  })
  endReason: ContractEndReason | null;
}

/** 상태별 계약 수 */
export class ContractStatusCountsDto {
  DRAFT: number;
  PENDING_SEND: number;
  PENDING_SIGNATURE: number;
  CORRECTION_REQUESTED: number;
  SIGNED: number;
  REJECTED: number;
  EXPIRED: number;
  ENDED: number;
}

export class ContractListResponseDto {
  items: ContractListItemDto[];
  /** 거른 결과 전체 건수 */
  total: number;
  /**
   * 상태별 계약 수(WHALEERP-133). 목록과 같은 조건에서 상태 필터만 뺀 개수 — 점포 · 점포명 · 직원명 필터를 따르고, 본사 역할에게
   * 가려지는 가맹 점포의 본사 제공 동의 안 한 직원 계약은 세지 않는다(점포 하나로 좁혀 그 사람의 계약 상태가 드러나지 않게, api #146
   * 리뷰 — ATT-30 이 점포 단위 개수를 허용하는지는 기획 확인 대기). 상태가 빈 옛 계약은 세지 않아 개수의 합이 total 과 다를 수 있다
   */
  statusCounts: ContractStatusCountsDto;
}

/** 상태 변경 이력 한 줄 */
export class ContractStatusHistoryDto {
  /** 처음 만든 줄은 null */
  @ApiProperty({
    enum: ContractStatus,
    enumName: 'ContractStatus',
    nullable: true,
  })
  fromStatus: ContractStatus | null;
  @ApiProperty({ enum: ContractStatus, enumName: 'ContractStatus' })
  toStatus: ContractStatus;
  @ApiProperty({ enum: StatusChangeActor, enumName: 'StatusChangeActor' })
  actor: StatusChangeActor;
  /** ISO 8601 */
  changedAt: string;
  /**
   * 종료 이유(WHALEERP-786) — 종료(ENDED)로 바꾼 줄에만. 새 계약으로 대체되면 REPLACED(「계약 종료(새 계약으로 대체)」). 그 밖의 줄 ·
   * 대체가 아닌 종료 · 옛 이력은 null
   */
  @ApiProperty({
    enum: ContractEndReason,
    enumName: 'ContractEndReason',
    nullable: true,
  })
  endReason: ContractEndReason | null;
  /** 대체한 새 계약 ID(WHALEERP-786) — 종료 이유가 대체일 때. 그 계약이 지워졌으면(임시저장 삭제 · 파기) null — 화면은 「새 계약 보기」를 두지 않는다 */
  @ApiProperty({ nullable: true, type: Number })
  replacedByContractId: number | null;
}

/** 근무 요일 한 줄. 시각은 HH:mm */
export class ContractDetailWorkDayDto {
  @ApiProperty({ enum: Weekday, enumName: 'Weekday' })
  weekday: Weekday;
  startTime: string;
  endTime: string;
  @ApiProperty({ nullable: true, type: String })
  breakStartTime: string | null;
  @ApiProperty({ nullable: true, type: String })
  breakEndTime: string | null;
}

/**
 * 계약서에 그리는 근무 조건(contract-terms.ts) — 관리자 상세와 직원 앱 상세(WHALEERP-610)가 같이 쓴다.
 */
export class ContractTermsDto {
  @ApiProperty({ nullable: true, type: String })
  startDate: string | null;
  @ApiProperty({ nullable: true, type: String })
  endDate: string | null;
  @ApiProperty({ nullable: true, type: String })
  workLocation: string | null;
  @ApiProperty({ enum: Weekday, enumName: 'Weekday', nullable: true })
  weeklyHoliday: Weekday | null;
  /** 원. 시급 — 고용 형태와 상관없이 시급이다(2026-10-12) */
  @ApiProperty({ nullable: true, type: Number })
  wageAmount: number | null;
  /** 식대 — 원 */
  @ApiProperty({ nullable: true, type: Number })
  mealAllowanceAmount: number | null;
  /** 자가운전보조금 — 원 */
  @ApiProperty({ nullable: true, type: Number })
  carAllowanceAmount: number | null;
  /** 육아수당 — 원 */
  @ApiProperty({ nullable: true, type: Number })
  childcareAllowanceAmount: number | null;
  /** 월 기본시간 — 시간(0.5 단위) */
  @ApiProperty({ nullable: true, type: Number })
  baseHours: number | null;
  /** 월 고정 연장근로 — 시간. 정직원 월급에 미리 넣는 연장근로 시간 — 급여명세서 연장근로수당은 실제 연장에서 이 시간을 뺀 만큼만 준다 — 달 중간 입 · 퇴사나 계약 변경이면 그 계약이 효력인 재직 날만큼 일할한 시간을 뺀다(PAY-04) */
  @ApiProperty({ nullable: true, type: Number })
  monthlyOvertimeHours: number | null;
  /** 기본시간 중 야간근로 — 시간 */
  @ApiProperty({ nullable: true, type: Number })
  baseNightHours: number | null;
  /** 기본시간 중 휴일근무 — 시간. 화면(front #15)에서는 받지 않는다. 칸은 남아 있다 */
  @ApiProperty({ nullable: true, type: Number })
  baseHolidayHours: number | null;
  /** 월간 추가 휴일근무 — 시간. 화면(front #15)에서는 받지 않는다. 칸은 남아 있다 */
  @ApiProperty({ nullable: true, type: Number })
  monthlyExtraHolidayHours: number | null;
  /** 연차휴가 조항 문구 */
  @ApiProperty({ nullable: true, type: String })
  annualLeaveTerms: string | null;
  /** 퇴직금 조항 문구 */
  @ApiProperty({ nullable: true, type: String })
  severancePayTerms: string | null;
  @ApiProperty({ enum: PayMonth, enumName: 'PayMonth', nullable: true })
  payMonth: PayMonth | null;
  @ApiProperty({ nullable: true, type: Number })
  payDay: number | null;
  /** 급여 지급 방식 — 계좌 · 현금 */
  @ApiProperty({ enum: PayMethod, enumName: 'PayMethod', nullable: true })
  payMethod: PayMethod | null;
  /** 수습 기간 — 개월(1~3). 수습이 없으면 null */
  @ApiProperty({ nullable: true, type: Number })
  probationMonths: number | null;
  /** 수습 중 임금 감액률 — %(0~10). 수습이 없으면 null */
  @ApiProperty({ nullable: true, type: Number })
  probationWageReductionRate: number | null;
  @ApiProperty({ nullable: true, type: Boolean })
  isHealthPensionInsured: boolean | null;
  @ApiProperty({ nullable: true, type: Boolean })
  isEmploymentInjuryInsured: boolean | null;
  @ApiProperty({ type: [ContractDetailWorkDayDto] })
  workDays: ContractDetailWorkDayDto[];
}

/**
 * 계약서 파일 한 개 — 종이 계약 서명본 · 임금계약서, 전자계약의 보낸 원본(발송마다) · 처리 완료본(서명 합성, WHALEERP-131).
 * 직원 필기 서명은 싣지 않는다. 내려받기는 GET /contracts/:contractId/documents/:contractDocumentId/download-url
 */
export class ContractDocumentDto {
  contractDocumentId: number;
  /** 종이 계약 근로계약서 · 임금계약서 · 보낸 원본 · 처리 완료본 */
  @ApiProperty({ enum: ContractDocumentKind, enumName: 'ContractDocumentKind' })
  kind: ContractDocumentKind;
  /** 올린 파일의 원래 이름 */
  fileName: string;
}

/**
 * 근로계약 상세의 신고 정보 상태(WHALEERP-155) — OK: 보임, NONE: 직원이 입력하지 않음, HIDDEN: 본사 역할이 가맹 점포 직원을 봄
 * (읽지 않음), UNAVAILABLE: 키가 없거나 풀 수 없음. 화면은 NONE · HIDDEN 을 같은 「-」로 보인다
 */
export const CONTRACT_TAX_PROFILE_STATES = [
  'OK',
  'NONE',
  'HIDDEN',
  'UNAVAILABLE',
] as const;
export type ContractTaxProfileState =
  (typeof CONTRACT_TAX_PROFILE_STATES)[number];

/**
 * 근로계약 상세의 신고 정보(WHALEERP-155) — 계약이 아니라 직원 레코드에 하나라 옛 계약에서도 그 직원의 지금 값이다. 값 칸은
 * status 가 OK 일 때만 있고 그 밖은 모두 null
 */
export class ContractTaxProfileDto {
  @ApiProperty({
    enum: CONTRACT_TAX_PROFILE_STATES,
    enumName: 'ContractTaxProfileState',
  })
  status: ContractTaxProfileState;
  /** 가린 주민등록번호 — 앞 6자리 + 뒷자리 첫 자(예 900101-1******). 원문은 API 밖으로 나가지 않는다 */
  @ApiProperty({ nullable: true, type: String })
  rrnMasked: string | null;
  /** 은행 이름(BANK 공통코드 이름, 예 KB국민은행). 공통코드에 없으면 은행 코드 그대로 */
  @ApiProperty({ nullable: true, type: String })
  bankName: string | null;
  /** 계좌번호 전체 — 하이픈 없음, 가리지 않음(직원 상세 급여 계좌와 같다) */
  @ApiProperty({ nullable: true, type: String })
  accountNumber: string | null;
}

/** 근로계약서 작성 화면을 다시 채울 값 (GET /contracts/:contractId). 칸 이름은 저장 본문과 같다 */
export class ContractDetailDto extends ContractTermsDto {
  contractId: number;
  staffMemberId: number;
  @ApiProperty({
    enum: ContractStatus,
    enumName: 'ContractStatus',
    nullable: true,
  })
  status: ContractStatus | null;
  name: string;
  phone: string;
  jobTitle: string;
  @ApiProperty({ enum: EmploymentType, enumName: 'EmploymentType' })
  employmentType: EmploymentType;
  storeId: number;
  /** 점포가 지워졌어도 이름은 보인다. 점포 행이 없으면 null */
  @ApiProperty({ nullable: true, type: String })
  storeName: string | null;
  /** 본사 점포(stores.is_hq) — 화면은 「[본사] 상호」로 보인다(WHALEERP-726 · 750). 점포 행이 없으면 false */
  storeIsHq: boolean;
  /** YYYY-MM-DD */
  @ApiProperty({ nullable: true, type: String })
  birthDate: string | null;
  @ApiProperty({ enum: Gender, enumName: 'Gender', nullable: true })
  gender: Gender | null;
  /** 외국인 여부 — 체크하지 않았으면 false */
  isForeigner: boolean;
  @ApiProperty({
    enum: ContractMethod,
    enumName: 'ContractMethod',
    nullable: true,
  })
  contractMethod: ContractMethod | null;
  /** 초대 유형 판별 결과(초안 저장 때). 임시저장이면 null */
  @ApiProperty({
    enum: ContractDraftAction,
    enumName: 'ContractDraftAction',
    nullable: true,
  })
  draftAction: ContractDraftAction | null;
  /** 상태 변경 이력. 최근 것부터 */
  @ApiProperty({ type: [ContractStatusHistoryDto] })
  histories: ContractStatusHistoryDto[];
  /** 종이 계약 서명본(근로계약서 · 임금계약서). 전자계약 · 작성 중이면 빈 배열 */
  @ApiProperty({ type: [ContractDocumentDto] })
  documents: ContractDocumentDto[];
  /**
   * 처음 보낸 때(ISO 8601) — 상태 이력에서 서명 요청 전 · 서명 대기로 처음 간 때(WHALEERP-328). 보낸 적 없는 작성 중 · 종이
   * 계약이면 null
   */
  @ApiProperty({ nullable: true, type: String })
  firstSentAt: string | null;
  /** 마지막으로 보낸 때(ISO 8601) — 재발송 · 고쳐 다시 보내면 바뀐다. 보낸 적 없으면 null */
  @ApiProperty({ nullable: true, type: String })
  lastSentAt: string | null;
  /** 서명 기한(ISO 8601) — 마지막으로 보낸 때부터 30일. 보낸 적 없으면 null */
  @ApiProperty({ nullable: true, type: String })
  signDeadlineAt: string | null;
  /** 최종 처리일(ISO 8601) — 가장 최근 상태 변경 일시. 이력이 없으면 null */
  @ApiProperty({ nullable: true, type: String })
  lastProcessedAt: string | null;
  /**
   * 직원이 남긴 수정 요청 사유(1~100자, WHALEERP-635) — 수정 요청된 계약에만, 그 밖은 null. 사유를 받기 전의 수정 요청도 null.
   * 고쳐 다시 보내도 행에는 남지만 다른 상태에서는 주지 않는다(지난 사유가 지금 사유처럼 읽히지 않게)
   */
  @ApiProperty({ nullable: true, type: String })
  correctionReason: string | null;
  /**
   * 재발송 횟수 — 처음 발송 뒤 다시 보낸 횟수(재발송 · 고쳐 다시 보냄). 알림 없이 서명 기한만 새로 잡은 것도 센다. 알림톡이 나가지
   * 않으면 되돌려 빼지만, 드물게 다른 요청과 겹친 실패 · 그사이 다른 요청이 초대를 무효로 해 보내지 않은 재발송은 빼지 못해 실제보다
   * 클 수 있다. 이 칸이 생기기 전의 재발송은 세지 않았다.
   * 재발송 여부는 이 값으로 본다(firstSentAt · lastSentAt 은 시각 출처가 달라 첫 발송에도 ms 가 다를 수 있다)
   */
  resendCount: number;
  /** 재계약으로 만든 계약이면 직전 계약 ID. 재계약(WHALEERP-156) 전이라 지금은 늘 null */
  @ApiProperty({ nullable: true, type: Number })
  previousContractId: number | null;
  /** 종이 계약 등록일(ISO 8601) — 서명 완료가 된 때. 종이 계약만 — 전자계약 · 등록 전 작성 중 계약(등록 전에 종료된 것 포함)은 null */
  @ApiProperty({ nullable: true, type: String })
  registeredAt: string | null;
  /**
   * 종이 계약을 작성한 관리자 — 등록한 종이 계약만(registeredAt 이 있을 때), 그 밖은 null. 이름이 없으면 로그인 아이디. 작성 중 계약을 다른 관리자가 이어 써 등록했어도
   * 처음 작성한 관리자다(상태 이력은 관리자를 남기지 않는다)
   */
  @ApiProperty({ nullable: true, type: String })
  registeredBy: string | null;
  /**
   * 최종수정 일시(ISO 8601) — 관리자가 마지막으로 고치거나 보낸 때(WHALEERP-699). 등록 · 임시저장 이어 쓰기 · 종이 계약 등록 ·
   * 근로자 정보 수정 · 발송 · 재발송 · 발송 대기 종료만 바꾼다 — 직원의 날인 · 거부 · 수정 요청 · 소속 확인 응답과 배치(만료 · 종료 ·
   * 갱신 알림 · 퇴직 처리), 다른 계약 저장에 따른 대체 · 종료는 바꾸지 않는다(그 상태 변경은 lastProcessedAt). 재발송이
   * 나가지 않아 되돌리면 보내기 전 값이다. 전자계약 · 종이 계약 모두. 이 칸 전에 만든 계약은 등록 · 발송 일시 · 관리자 상태 이력으로
   * 근사한 값이다(상태를 바꾸지 않은 저장은 빠져 실제보다 이를 수 있다)
   */
  @ApiProperty({ nullable: true, type: String })
  modifiedAt: string | null;
  /**
   * 최종수정 관리자 — modifiedAt 의 관리자 이름, 이름이 없으면 로그인 아이디(registeredBy 와 같은 규칙). 이 칸 전에 만든 계약이 등록
   * 뒤에 고쳐졌으면 어느 관리자인지 몰라 null
   */
  @ApiProperty({ nullable: true, type: String })
  modifiedBy: string | null;
  /**
   * 재발송(POST …/send)을 정책상 할 수 있는가 — 서명 요청 전 · 서명 대기 · 서명 거절 · 계약 기간 만료(WHALEERP-153). 가입한 직원은 앱 알림, 가입 전
   * 직원은 가입 초대이거나 그 번호에 계정이 있으면 소속 추가 확인 요청이다(WHALEERP-130). 서명 거절 · 계약 기간 만료는 되살릴 수 없으면
   * (REOPEN_BLOCKED) false. 상세 화면이 재발송 버튼을 이 값으로 보인다. 정책만
   * 본다 — 유선번호(409 SEND_PHONE_NOT_MOBILE) · 발송 설정 없음(503) · 그 계정이 이 점포에 재직 중(409)은 true 여도 보낼 때 막힌다
   */
  canResend: boolean;
  /**
   * 이 계약을 직전 계약으로 둔 체결을 거친 재계약 ID(WHALEERP-156) — 있으면 상세가 「새 계약」을 띄우지 않는다. 진행 중 재계약은 치지
   * 않는다(새 재계약을 저장할 때 대체를 묻는다). 없으면 null
   */
  @ApiProperty({ nullable: true, type: Number })
  renewedBy: number | null;
  /** 직원이 가입을 마쳤는가 — 서명 거절 · 계약 기간 만료 재발송이 앱(서명 대기)으로 가는지 가입 초대(서명 요청 전)로 가는지 확인창 문구를 가른다 */
  staffJoined: boolean;
  /**
   * 가입 초대를 다시 보낼 수 있는가(POST …/invitation, WHALEERP-803) — 종이 계약 · 서명 완료이고 직원이 아직 가입하지 않았고 재직
   * 중(퇴직일 없음)이다. 상세 화면이 [가입 초대 재발송] 버튼을 이 값으로 보인다. 정책만 본다 — 유선번호 · 발송 설정 없음 · 그 계정이
   * 이 점포에 재직 중은 true 여도 보낼 때 막힌다(재발송과 같다)
   */
  canResendInvitation: boolean;
  /** 직원의 신고 정보(주민등록번호 · 급여 계좌) — 읽기만. 풀 수 없어도 상세는 열리고 이 칸만 UNAVAILABLE 이다 */
  taxProfile: ContractTaxProfileDto;
}
