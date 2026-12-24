import { createHmac, randomBytes, randomInt } from 'node:crypto';
import {
  BadGatewayException,
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContractStatus, EmploymentType, Prisma } from '@prisma/client';
import { AlimtalkService, isMobilePhone } from '../alimtalk/alimtalk.service';
import { BizppurioError } from '../alimtalk/bizppurio.client';
import { hashToken } from '../auth/password';
import { invitationCodePhoneKeyOf } from '../auth/phone-key';
import {
  affiliationLinkOf,
  inviteLinkOf,
  readStaffAppUrl,
} from '../auth/staff-app-url';
import { errorKind } from '../common/error-kind';
import { employmentTypeLabel } from '../enums/employment-type-label';
import { isProduction } from '../config/profile';
import {
  OPTIONAL_MAIL_SERVICE,
  type OptionalMailService,
} from '../mail/mail.module';
import { sameName } from './identity-match';
import {
  alimtalkButtonProblem,
  isButtonLinkUrl,
} from '../alimtalk/alimtalk-buttons';
import { findSendableTemplate } from '../notification-templates/find-template';
import { noticeStaff } from '../notifications/staff-notice';
import {
  storeNotOperatingConflict,
  storeOperating,
} from './contract-store-open';
import { PrismaService } from '../prisma/prisma.service';
import {
  lockContract,
  lockStaffMember,
  pendingTermsOf,
} from './contract-status';
import {
  AFFILIATION_MAIL_TEMPLATE,
  AFFILIATION_TEMPLATE,
  CONTRACT_RELATED_TYPE,
  CONTRACT_SENT_TEMPLATE,
  INVITATION_TEMPLATE,
  sendFailureKindOf,
  type SendFailureKind,
} from './contract-send-log';

/** 발송을 막을 때 관리자에게 보이는 문장 — 근무지 점포가 운영 중이 아니다(미운영 · 폐점 · 사업주 정보 없음) */
export const STORE_NOT_OPERATING_FOR_ADMIN =
  '근무지 점포가 운영 중이 아니거나 사업자 정보(대표자 · 사업자등록번호)가 없어 근로계약서를 보낼 수 없습니다. 점포의 운영 상태와 사업자 인증을 확인해 주세요(본사는 마이페이지 사업자정보 · 위치).';

// 템플릿 이름 · 관련 업무 유형 · 실패 판정은 발송 이력과 같이 쓰는 contract-send-log.ts 에 둔다
export {
  AFFILIATION_MAIL_TEMPLATE,
  AFFILIATION_TEMPLATE,
  INVITATION_TEMPLATE,
} from './contract-send-log';
/** 초대 코드 · 서명 기한 — 보낸 날로부터 30일(WHALEERP-136, 물리 ERD sign_deadline_at) */
export const SEND_VALID_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 초대 코드 — 대문자 영문 · 숫자 8자리, 헷갈리는 0 · O · 1 · I 는 뺀다(JOIN-7, 2026-10-19 재영 — 진입 · 가입 화면 가이드).
 * 앱을 직접 연 직원이 휴대전화번호와 함께 넣어 가입을 시작한다(WHALEERP-141). 관리자에게도 보이지 않아 DB 에는 되돌릴 수
 * 없는 값만 둔다.
 */
export const INVITATION_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const INVITATION_CODE_LENGTH = 8;

export function newInvitationCode(): string {
  let code = '';
  for (let i = 0; i < INVITATION_CODE_LENGTH; i++)
    code += INVITATION_CODE_CHARS[randomInt(INVITATION_CODE_CHARS.length)];
  return code;
}

/**
 * DB(invitations.invitation_code_hash)에 두는 값. 8자리는 경우의 수(32⁸ ≈ 1조)가 작아 그냥 해시면 행이 새는 순간 모두
 * 대입해 풀린다 — 서버 비밀값(JWT_SECRET)을 섞은 HMAC-SHA256 으로 둔다. 입력은 대문자로 맞춰 본다.
 */
export const hashInvitationCode = (code: string, secret: string) =>
  createHmac('sha256', secret)
    .update(`invitation-code:${code.trim().toUpperCase()}`)
    .digest('hex');

/**
 * 초대 링크의 토큰(32바이트, base64url 43자). DB(invitations.invitation_token)에는 sha256 만 둔다 — 행이 새어도 링크를
 * 만들 수 없게. 토큰은 무작위 바이트라 대입 대상이 아니어서 비밀값을 섞지 않는다(갱신 토큰 · 재설정 링크와 같다).
 */
export function newInvitationToken(): { token: string; stored: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, stored: hashToken(token) };
}

type DraftAction = Prisma.ContractUpdateManyMutationInput['draftAction'];

/**
 * 근로계약을 받을 길. 가입하지 않았고 그 번호로 계정도 없으면 가입 초대 알림톡(INVITE), 계정은 있고 이 점포 레코드에 아직 잇지
 * 않은 번호(소속 추가 확인 · 복귀 확인)면 소속 추가 확인 요청 알림톡 · 메일(AFFILIATION, WHALEERP-130 · 2026-10-26 재영), 가입한
 * 직원이면 앱 알림(APP — 직원 알림 근로계약서 발송, #259)이다. 판별값이 없는 옛 계약의 가입 전 직원도 APP 이지만 받을 계정이
 * 없어 아무것도 나가지 않는다.
 */
export const channelOf = (
  joined: boolean,
  draftAction: DraftAction,
): 'INVITE' | 'AFFILIATION' | 'APP' => {
  if (joined) return 'APP';
  if (draftAction === 'SIGNUP_INVITE') return 'INVITE';
  if (draftAction === 'AFFILIATION_CONFIRM' || draftAction === 'RETURN_CONFIRM')
    return 'AFFILIATION';
  return 'APP';
};

/**
 * 보낸 뒤의 상태(2026-10-19 재영 정정). 가입 초대 · 소속 추가 확인 요청은 발송 대기(요청은 나갔고 직원의 가입 · 수락을 기다림 —
 * 수락하면 서명 대기, 2026-10-26 재영), 앱으로 받는 직원은 곧바로 서명 대기다.
 */
export const deliveredStatusOf = (
  joined: boolean,
  draftAction: DraftAction,
): ContractStatus =>
  channelOf(joined, draftAction) === 'APP'
    ? 'PENDING_SIGNATURE'
    : 'PENDING_SEND';

/** 보내기 직전의 계약 · 직원 값. 알림톡이 확실히 나가지 않았을 때 이 값으로 되돌린다. */
export type DeliveryBefore = {
  /** 새로 만든 계약이면 null */
  status: ContractStatus | null;
  sentAt: Date | null;
  signDeadlineAt: Date | null;
  draftAction: DraftAction;
  staffMemberId: number;
  staffMember: { joinStatus: string; candidateAccountId: number | null };
  /**
   * 재발송(ContractSendService.send)만 — 보내기 전 최종수정(WHALEERP-699). 알림톡이 나가지 않았으면 이 값으로 되돌린다 —
   * 나가지 않은 재발송은 관리자 수정이 아니다. 저장(등록 · 이어 쓰기 · 근로자 정보 수정)은 고친 것이 남아 넣지 않는다.
   */
  modified?: { modifiedAt: Date | null; modifiedBy: number | null };
};

export type DeliveryInput = {
  contractId: number;
  storeId: number;
  phone: string;
  joined: boolean;
  draftAction: DraftAction;
  before: DeliveryBefore;
  /** 이 저장이 상태를 바꿔 이력을 한 줄 썼는가(되돌릴 때 그 줄을 지운다) */
  statusChanged: boolean;
  /** 번호가 바뀌었는가 — 옛 번호로 나간 초대 · 옛 번호의 초대 유형 · 후보 계정은 되살리지 않는다 */
  phoneChanged: boolean;
  /** 이 저장이 진행 중 계약을 대체(종료)했는가 — 무효로 한 앞 초대에 그 계약 때 나간 것이 섞여 되살리지 않는다 */
  replacedContracts: boolean;
  /**
   * 서명 완료 종이 계약의 가입 초대(WHALEERP-803, CTR-23) — 초대(가입 초대 · 소속 추가 확인 요청)만 만들고 계약 칸(발송 일시 ·
   * 서명 기한 · 상태 · 초대 유형 · 재발송 횟수)은 손대지 않는다. 나가지 않아 되돌려도 계약은 서명 완료 그대로이고 초대 · 직원 가입
   * 상태만 돌린다. 가입한 직원(앱으로 받는 길)에게는 부르지 않는다.
   */
  paper?: boolean;
};

/**
 * dispatch 결과 — true 보냈거나 보낼 것이 없음, false 그사이 다른 요청이 초대를 무효로 해 보내지 않음(지금 상태를 다시 읽는다),
 * 'ANSWERED' 그사이 직원이 답해 보내지 않음(답으로 바뀐 상태 · 기한을 다시 읽는다)
 */
export type DispatchResult = boolean | 'ANSWERED';

/**
 * 커밋 뒤 보낼 근로계약서 발송 알림톡(WHALEERP-619) — 가입한 직원이 앱으로 받을 때(APP). 직원 알림함 줄과 앱 푸시 발송 대기를
 * 만들었을 때만 있다(수신 설정에서 근로계약서 묶음을 끈 직원 · 받을 계정이 없거나 탈퇴 · 알림함 템플릿을 쓸 수 없음은 없다).
 */
export type PendingContractNotice = {
  kind: 'CONTRACT_SENT';
  contractId: number;
  /** 받을 번호 — 수신 설정을 본 그 계정의 번호 */
  phone: string;
  /** 이 발송이 잡은 서명 기한 — 보내기 직전에 계약이 아직 이 발송 그대로인지 본다 */
  signDeadlineAt: Date;
  variables: { 근무지: string; 날인기한: string };
};

/** 커밋 뒤 보낼 것 — 가입 초대 · 소속 추가 확인 요청, 또는 가입한 직원의 근로계약서 발송 알림톡. 보낼 것이 없으면 null 이다. */
export type PendingDelivery = PendingInvite | PendingContractNotice;

/** 커밋 뒤 보낼 가입 초대 · 소속 추가 확인 요청 */
export type PendingInvite = DeliveryInput & {
  kind: 'INVITE' | 'AFFILIATION';
  /** 알림톡에 싣는 초대 코드 원문 — DB 에는 hashInvitationCode 값만. 소속 추가 확인 요청은 코드가 없어 null */
  code: string | null;
  /** 초대 링크의 토큰 원문 — DB 에는 sha256 만. 소속 추가 확인 요청은 null */
  token: string | null;
  invitationId: number;
  /** 이 발송이 쌓은 초대 코드 입력 잠금 해제 행 — 되돌릴 때 지운다. 소속 추가 확인 요청은 null */
  unlockAttemptId: number | null;
  /**
   * 소속 추가 확인 요청에만 — 알림톡 · 메일 변수와 받을 이메일(계정에 없으면 null). nameMismatch 면 그 계정 실명이 입력한 이름과
   * 달라 메일을 보내지 않는다
   */
  affiliation: {
    employmentType: string;
    email: string | null;
    nameMismatch: boolean;
  } | null;
  historyId: number | null;
  expired: number[];
  storeName: string;
  now: Date;
};

/**
 * 알림톡 실패의 갈래와 비즈뿌리오 코드(contract-send-log.ts) — 비즈뿌리오 오류가 아니면 알림톡을 부르기 전 검사(번호 · 템플릿)라 보내기 전
 * 실패다. 발송 이력은 클라이언트를 부른 뒤의 행만 보므로 그런 예외를 접수 여부 모름으로 읽는다(sendFailureKindOfReason).
 */
const failureOf = (e: unknown): { kind: SendFailureKind; code?: number } =>
  e instanceof BizppurioError
    ? { kind: sendFailureKindOf(e), code: e.code }
    : { kind: 'NOT_SENT' };

/**
 * 근로계약 보내기(WHALEERP-136, 2026-10-19 재영 정정 — 저장하면 곧바로 보낸다). 초안 저장 · 수정 요청 계약 고침 · 날인
 * 전 당사자 정보 수정 · 재발송이 모두 같은 길로 보낸다.
 *
 * - `prepare` 는 저장 트랜잭션 안에서 쓴다 — 서명 기한(30일) · 발송 일시를 잡고, 앞서 나간 초대는 모두 무효(EXPIRED)로
 *   한다(번호를 고치거나 다시 보내면 옛 코드 · 링크는 쓸 수 없다). 가입 초대면 새 초대(코드 · 링크 토큰은 해시로만)를 만들고 직원을
 *   가입 대기(INVITED)로 둔다. 상태는 호출부가 `deliveredStatusOf` 로 정해 바꾼다.
 * - `dispatch` 는 커밋 뒤에 가입 초대 알림톡을 보낸다 — 알림톡은 롤백이 없어서다(공통 모듈 규칙). 확실히 나가지
 *   않았으면 보내기 직전으로 되돌려 502 SEND_FAILED, 메시지 요청 뒤 응답이 끊겼으면 되돌리지 않고 502 SEND_UNCONFIRMED.
 *   본문 delivery(INVITE 가입 초대 · AFFILIATION 소속 추가 확인 요청)와 SEND_FAILED 의 failure(REJECTED 비즈뿌리오 거절 ·
 *   NOT_SENT 보내기 전 실패)로 화면이 무엇을 왜 못 보냈는지 가린다(WHALEERP-735).
 *   가입한 직원의 근로계약서 발송 알림톡(WHALEERP-619)도 커밋 뒤에 보내지만, 되돌리지 않고 실패해도 저장은 그대로다.
 *
 * 초대 코드는 알림톡 본문에 싣는다. 초대 링크(STAFF_APP_URL 의 `/invite#token=…`)는 버튼 변수라 알림톡 버튼과 대체 문자
 * 끝에 함께 실린다(WHALEERP-636). 소속 추가 확인 요청 알림톡도 카카오 재등록본에 [요청 확인하기] 버튼이 있어(WHALEERP-738) 직원 앱
 * 요청 화면 링크(`/affiliations`, 메일과 같다)를 싣는다. 등록한 버튼 링크가 `https://#{변수}` 라 직원 앱 주소가 없거나 https 가
 * 아니면 두 초대 모두 쓰기 전에 막는다 — 버튼 없이 보내면 등록본과 달라 대체 문자로 간다.
 * 소속 추가 확인 요청은 실제 발송에서 알림톡으로 닿고 버튼이 열리는 것을 확인했지만(2026-11-24), 가입 초대는 아직 확인 전이라
 * 두 초대 모두 대체 문자 발신번호가 없으면 쓰기 전에 막는다(api #74 리뷰) — 그러지 않으면 직원에게 닿을 길이 없는데 화면은 보낸
 * 상태가 된다. 가입 초대까지 확인되면 다시 본다.
 */
@Injectable()
export class ContractDeliveryService {
  private readonly logger = new Logger(ContractDeliveryService.name);
  private readonly appUrl: string | null;
  private readonly codeSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly alimtalk: AlimtalkService,
    config: ConfigService,
    // 소속 추가 확인 요청 메일 — MAIL_* 가 없으면 null 이고 메일만 건너뛴다(알림톡은 나간다)
    @Optional()
    @Inject(OPTIONAL_MAIL_SERVICE)
    private readonly mail: OptionalMailService = null,
  ) {
    this.appUrl = readStaffAppUrl(
      config.get<string>('STAFF_APP_URL'),
      isProduction(),
    );
    // AuthModule 이 길이까지 검사하는 값이라 비어 있으면 api 가 뜨지 않는다 — 여기서는 비었을 때만 막는다
    const secret = config.get<string>('JWT_SECRET');
    if (!secret)
      throw new Error('JWT_SECRET 이 없어 초대 코드를 저장할 수 없습니다');
    this.codeSecret = secret;
  }

  /**
   * 가입 초대 · 소속 추가 확인 요청을 보낼 수 있는가 — 직원 앱 주소(알림톡 버튼 링크) · 대체 문자 발신번호(503), 휴대폰 번호(409
   * SEND_PHONE_NOT_MOBILE), 켜진 템플릿(503). 저장 트랜잭션 안에서 부른다 — 던지면 저장째 되돌아가 「보내지 않았는데 보낸 상태」가
   * 남지 않는다.
   */
  private async assertCanInvite(
    tx: Prisma.TransactionClient,
    phone: string,
    kind: 'INVITE' | 'AFFILIATION',
  ): Promise<void> {
    const what = kind === 'INVITE' ? '가입 초대' : '소속 추가 확인 요청';
    // 두 알림톡 모두 직원 앱 링크를 버튼에 싣는다 — 가입 초대 [가입하기] · 소속 추가 확인 요청 [요청 확인하기](WHALEERP-738)
    if (!this.appUrl)
      throw new ServiceUnavailableException(
        `직원 앱 주소(STAFF_APP_URL)가 없어 ${what} 링크를 보낼 수 없습니다.`,
      );
    // 링크는 알림톡 버튼 변수이고, 카카오에 등록한 버튼 링크가 `https://#{변수}` 라 https 주소만 실을 수 있다(2026-11-02) — http 면
    // 커밋 뒤 발송이 늘 던지므로 쓰기 전에 막는다. 발송과 같은 판단이 되게 원문이 아니라 실제로 만들 링크와 같은 origin 을 본다.
    // 운영은 기동 검사(readStaffAppUrl)가 이미 https 만 받는다.
    if (!isButtonLinkUrl(affiliationLinkOf(this.appUrl)))
      throw new ServiceUnavailableException(
        `직원 앱 주소(STAFF_APP_URL)가 https 가 아니라 ${what} 알림톡 버튼 링크를 보낼 수 없습니다.`,
      );
    // 소속 추가 확인 요청(재등록 WHALEERP-738)은 실제 발송에서 알림톡으로 닿고 버튼 전체 주소가 열리는 것을 확인했다(2026-11-24).
    // 가입 초대(2026-10-30 등록)는 아직 확인 전이다 — 대체 문자가 없으면 직원에게 닿을 길이 없는데 화면은 보낸 상태가 된다(api #59
    // · #74 리뷰). 가입 초대까지 확인되면 다시 본다.
    if (!this.alimtalk.hasSmsFallback())
      throw new ServiceUnavailableException(
        `대체 문자 발신번호(BIZPPURIO_SMS_FROM)가 없어 ${what}를 보낼 수 없습니다.`,
      );
    // 유선번호는 계약서에는 저장되지만 알림톡이 받지 않는다
    if (!isMobilePhone(phone))
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        code: 'SEND_PHONE_NOT_MOBILE',
        message: `휴대폰 번호가 아니라 ${what} 알림톡을 보낼 수 없습니다. 휴대전화번호를 고쳐 주세요.`,
      });
    const template =
      kind === 'INVITE' ? INVITATION_TEMPLATE : AFFILIATION_TEMPLATE;
    const found = await findSendableTemplate(tx, template, 'ALIMTALK').catch(
      (e: unknown) => {
        this.logger.error(`${what} 템플릿을 쓸 수 없음: ${String(e)}`);
        throw new ServiceUnavailableException(
          `${what} 알림톡 템플릿이 없거나 꺼져 있어 보낼 수 없습니다.`,
        );
      },
    );
    // 버튼 설정(정해진 링크 변수 하나 · 버튼 이름)이 맞지 않으면 커밋 뒤 발송이 늘 던진다 — 쓰기 전에 막는다(api #219)
    const buttonProblem = alimtalkButtonProblem(template, found.variables);
    if (buttonProblem) {
      this.logger.error(
        `${what} 템플릿 버튼 설정이 맞지 않음: ${buttonProblem.kind} 버튼 링크 표시=[${buttonProblem.marked.join(', ')}]${buttonProblem.kind === 'LINK_MISMATCH' ? ` 기대=${buttonProblem.link}` : ''}`,
      );
      throw new ServiceUnavailableException(
        `${what} 알림톡 버튼 설정이 맞지 않아 보낼 수 없습니다.`,
      );
    }
  }

  /**
   * 저장 트랜잭션 안에서 보낼 준비를 한다(계약 행을 잠근 뒤 · 상태를 바꾼 뒤에 부른다). 커밋 뒤 보낼 것을 돌려준다 — 가입 초대 ·
   * 소속 추가 확인 요청, 가입한 직원이면 근로계약서 발송 알림톡(알림함 줄과 함께, 수신 설정을 따른다). 보낼 것이 없으면 null 이다.
   */
  async prepare(
    tx: Prisma.TransactionClient,
    input: DeliveryInput,
    now: Date,
  ): Promise<PendingDelivery | null> {
    // 운영 중이 아닌 근무지에서는 보내지 않는다 — 처음 보내기 · 재발송 · 고쳐 다시 보내기가 모두 여기를 지난다
    if (!(await storeOperating(tx, input.storeId)))
      throw storeNotOperatingConflict(STORE_NOT_OPERATING_FOR_ADMIN);
    const channel = channelOf(input.joined, input.draftAction);
    // 종이 계약은 초대만 보낸다 — 앱으로 받는 길(가입한 직원)이면 보낼 것이 없다. 앞 초대를 무효로 하기 전에 돌아간다(리뷰)
    if (input.paper && channel === 'APP') return null;
    if (channel !== 'APP') await this.assertCanInvite(tx, input.phone, channel);
    const { staffMemberId } = input.before;
    const deadline = new Date(now.getTime() + SEND_VALID_MS);

    // 앞서 나간 초대는 모두 무효 — 링크는 마지막 것 하나만 쓴다(번호를 고치면 옛 번호로 나간 초대도 무효, 2026-10-19 재영)
    const previous = await tx.invitation.findMany({
      where: { staffMemberId, status: 'SENT' },
      select: { invitationId: true },
    });
    if (previous.length)
      await tx.invitation.updateMany({
        where: { invitationId: { in: previous.map((p) => p.invitationId) } },
        data: { status: 'EXPIRED' },
      });
    // 소속 추가 확인 요청이 알릴 고용 형태 · 직무 — 이 계약의 것(pendingTermsOf). 종이 계약 초대는 계약을 쓰지 않고 읽기만 한다
    const terms = { employmentType: true, jobTitle: true } as const;
    const sent = input.paper
      ? await tx.contract.findUniqueOrThrow({
          where: { contractId: input.contractId },
          select: terms,
        })
      : await tx.contract.update({
          where: { contractId: input.contractId },
          select: terms,
          data: {
            sentAt: now,
            // 소속 추가 확인 요청은 날인 기한을 아직 세지 않는다 — 직원이 수락한 때부터 30일이다(2026-10-26 재영). 발송 대기라 만료
            // 배치(서명 대기만 본다)에도 걸리지 않고, 요청(초대)만 30일 뒤 만료된다
            signDeadlineAt: channel === 'AFFILIATION' ? null : deadline,
            draftAction: input.draftAction,
            // 앞서 보낸 적이 있으면 재발송이다(재발송 · 고쳐 다시 보냄, WHALEERP-328) — 나가지 않아 되돌리면 함께 뺀다(undo)
            ...(input.before.sentAt !== null && {
              resendCount: { increment: 1 },
            }),
          },
        });
    if (channel === 'APP')
      return input.joined ? this.noticeSent(tx, input, deadline) : null;
    if (channel === 'AFFILIATION')
      return this.prepareAffiliation(tx, input, now, deadline, previous, sent);

    const hadAny = await tx.invitation.count({ where: { staffMemberId } });
    const code = newInvitationCode();
    const link = newInvitationToken();
    const invitation = await tx.invitation.create({
      data: {
        staffMemberId,
        invitationType: hadAny ? 'REINVITE' : 'SIGNUP',
        invitationToken: link.stored,
        invitationCodeHash: hashInvitationCode(code, this.codeSecret),
        channel: 'ALIMTALK',
        sentAt: now,
        expiresAt: deadline,
        status: 'SENT',
      },
      select: { invitationId: true },
    });
    // 그 번호의 초대 코드 입력 잠금을 푼다 — 실패 0 행을 쌓는다(JOIN-7, 2026-10-20 김민식: 재발송하면 그 번호 잠금 해제).
    // 입력 쪽(StaffSignupService.guardCode)과 같은 번호 키로 줄을 서 그 사이에 실패가 끼지 않게 한다(api #81 리뷰)
    const phoneKey = invitationCodePhoneKeyOf(this.codeSecret, input.phone);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${phoneKey}))`;
    const unlock = await tx.invitationCodeAttempt.create({
      // isSucceeded 로 「여기서부터 0」인 행(입력 성공과 같다)임을 표시한다 — 끝난 초대가 맞아 직전 상태를 옮겨 적은 (0, 없음)
      // 행과 구별해, 되돌리기가 다른 재발송의 해제 · 성공에서만 멈추게 한다(api #81 4차 리뷰). 잠금 판정은 이 칸을 보지 않는다
      data: {
        phoneKey,
        isSucceeded: true,
        failedCount: 0,
        lockExpiresAt: null,
        attemptedAt: now,
      },
      select: { invitationCodeAttemptId: true },
    });
    if (input.before.staffMember.joinStatus === 'DRAFT')
      await tx.staffMember.update({
        where: { staffMemberId },
        data: { joinStatus: 'INVITED', candidateAccountId: null },
      });
    // 되돌릴 때 이 저장이 쓴 상태 이력 한 줄을 지운다 — 일어나지 않은 발송이 이력에 남지 않게
    const historyId = input.statusChanged
      ? ((
          await tx.contractStatusHistory.findFirst({
            where: { contractId: input.contractId },
            orderBy: { contractStatusHistoryId: 'desc' },
            select: { contractStatusHistoryId: true },
          })
        )?.contractStatusHistoryId ?? null)
      : null;
    const store = await tx.store.findUnique({
      where: { storeId: input.storeId },
      select: { name: true },
    });
    return {
      ...input,
      kind: 'INVITE',
      code,
      token: link.token,
      invitationId: invitation.invitationId,
      unlockAttemptId: unlock.invitationCodeAttemptId,
      affiliation: null,
      historyId,
      expired: previous.map((p) => p.invitationId),
      storeName: store?.name ?? '',
      now,
    };
  }

  /**
   * 소속 추가 확인 요청(WHALEERP-130, 2026-10-26 재영). 계정은 있고 이 점포 레코드에 아직 잇지 않은 번호다 — 소속 추가 확인 ·
   * 복귀 확인 초대 한 줄(30일)을 만들고 직원의 join_status 를 INVITED 로 둔다(목록 가입 상태는 소속 승인 대기 · 복귀 확인). 코드 · 링크 토큰은 없다 — 요청은 후보 계정(candidate_account_id,
   * 저장 · 재발송의 판별이 남긴다)에 걸려 직원이 로그인하면 앱이 찾는다. 후보 계정은 그대로 둔다. 알림톡 · 메일은 커밋 뒤
   * dispatch 가 보낸다.
   */
  private async prepareAffiliation(
    tx: Prisma.TransactionClient,
    input: DeliveryInput,
    now: Date,
    expiresAt: Date,
    previous: { invitationId: number }[],
    contract: {
      employmentType: EmploymentType | null;
      jobTitle: string | null;
    },
  ): Promise<PendingInvite> {
    const { staffMemberId } = input.before;
    const invitation = await tx.invitation.create({
      data: {
        staffMemberId,
        invitationType:
          input.draftAction === 'RETURN_CONFIRM'
            ? 'RETURN_CONFIRM'
            : 'AFFILIATION_CONFIRM',
        channel: 'ALIMTALK',
        sentAt: now,
        expiresAt,
        status: 'SENT',
      },
      select: { invitationId: true },
    });
    const staff = await tx.staffMember.update({
      where: { staffMemberId },
      data: { joinStatus: 'INVITED' },
      select: {
        name: true,
        employmentType: true,
        jobTitle: true,
        candidateAccountId: true,
      },
    });
    // 알리는 고용 형태는 이 계약의 것 — 직원 레코드는 계약이 시작할 때 옮긴다(applyStartedTerms, WHALEERP-156)
    const { employmentType } = pendingTermsOf(staff, contract);
    const account =
      staff.candidateAccountId === null
        ? null
        : await tx.account.findUnique({
            where: { accountId: staff.candidateAccountId },
            select: { email: true, realName: true },
          });
    // 메일은 입력한 번호가 아니라 그 번호로 찾은 계정의 이메일로 간다 — 입력한 이름이 그 계정 실명과 다르면(번호를 넘겨받은
    // 다른 사람일 수 있다) 채용 정보(근무지 · 고용 형태)가 남에게 가지 않게 보내지 않는다. 알림톡은 입력한 번호로 그대로 간다 —
    // 받지 못한 직원은 관리자가 유선으로 확인한다(WHALEERP-140, 2026-10-29 김민식). 본인 대조와 같은 이름 규칙(nameKey)
    // 탈퇴한 계정이면(후보 계정은 탈퇴 때 비우지만 그 사이 탈퇴한 경우) 실명도 이메일도 비어 있다 — 이름이 다른 것과 같다
    const nameMismatch =
      account !== null &&
      (account.realName === null || !sameName(staff.name, account.realName));
    const historyId = input.statusChanged
      ? ((
          await tx.contractStatusHistory.findFirst({
            where: { contractId: input.contractId },
            orderBy: { contractStatusHistoryId: 'desc' },
            select: { contractStatusHistoryId: true },
          })
        )?.contractStatusHistoryId ?? null)
      : null;
    const store = await tx.store.findUnique({
      where: { storeId: input.storeId },
      select: { name: true },
    });
    return {
      ...input,
      kind: 'AFFILIATION',
      code: null,
      token: null,
      invitationId: invitation.invitationId,
      unlockAttemptId: null,
      affiliation: {
        // 알림톡 · 메일 변수는 빈 문자열이어도 렌더된다
        employmentType: employmentTypeLabel(employmentType) ?? '',
        email: account?.email ?? null,
        nameMismatch,
      },
      historyId,
      expired: previous.map((p) => p.invitationId),
      storeName: store?.name ?? '',
      now,
    };
  }

  /**
   * 근로계약서 발송 직원 알림(PUSH_CONTRACT_SENT, #259) — 가입한 직원이 앱으로 받을 때. 저장 · 재발송 · 수정 요청 계약 고침이
   * 모두 이 길로 와 보낼 때마다 하나다. 받을 계정이 없거나(데이터 손상 — error) 탈퇴했으면(warn) 만들지 않고 남긴다(NTF-25).
   * 템플릿 문제로 만들지 못해도 저장은 그대로다(noticeStaff).
   *
   * 앱 푸시 발송 대기까지 만들었으면(수신 설정에서 근로계약서 묶음을 끄지 않음) 같은 변수의 근로계약서 발송 알림톡을 돌려준다
   * (WHALEERP-619 — 앱 푸시와 겹쳐도 정할 때까지 함께 보낸다, NTF-18 2026-12-24 재영). 알림톡은 되돌릴 수 없어 커밋 뒤 dispatch 가
   * 보낸다. 묶음을 끈 직원은 알림함 줄만 남고 알림톡은 없다.
   */
  private async noticeSent(
    tx: Prisma.TransactionClient,
    input: DeliveryInput,
    deadline: Date,
  ): Promise<PendingContractNotice | null> {
    const staff = await tx.staffMember.findUnique({
      where: { staffMemberId: input.before.staffMemberId },
      select: {
        accountId: true,
        account: { select: { status: true, phone: true } },
      },
    });
    // 가입한 직원인데 계정이 없으면 데이터가 깨진 것이라 error(가입이 계정 연결 · 가입 완료를 한 번에 쓴다), 탈퇴는 있을 수
    // 있는 일이라 warn — 둘 다 알림 없이 기한만 새로 잡는다
    if (!staff?.accountId) {
      this.logger.error(
        `contract notice SKIPPED contract=${input.contractId}: no account on a joined staff member`,
      );
      return null;
    }
    if (staff.account?.status === 'WITHDRAWN') {
      this.logger.warn(
        `contract notice SKIPPED contract=${input.contractId}: withdrawn account`,
      );
      return null;
    }
    const store = await tx.store.findUnique({
      where: { storeId: input.storeId },
      select: { name: true },
    });
    // 날인 기한은 한국 날짜로 — 템플릿 예시 「10월 30일」
    const day = new Date(deadline.getTime() + 9 * 60 * 60 * 1000);
    const variables = {
      근무지: store?.name ?? '',
      날인기한: `${day.getUTCMonth() + 1}월 ${day.getUTCDate()}일`,
    };
    const notice = await noticeStaff(tx, this.logger, {
      templateCode: 'PUSH_CONTRACT_SENT',
      accountId: staff.accountId,
      relatedType: 'CONTRACT',
      relatedId: input.contractId,
      variables,
    });
    // 탈퇴한 계정은 번호가 비어 있어 알림톡을 보내지 않는다
    if (notice !== 'QUEUED' || !staff.account?.phone) return null;
    return {
      kind: 'CONTRACT_SENT',
      contractId: input.contractId,
      // 레코드 번호가 아니라 계정 번호 — 수신 설정을 본 그 사람에게 간다(계정 번호가 바뀌어도 옛 번호로 새지 않게)
      phone: staff.account.phone,
      signDeadlineAt: deadline,
      variables,
    };
  }

  /**
   * 커밋 뒤 근로계약서 발송 알림톡을 보낸다(WHALEERP-619). 저장 · 알림함 줄은 이미 끝났으므로 실패해도 던지지 않는다 — 결과는
   * 알림톡 발송 이력(alimtalk_send_logs, 관련 업무 = 계약)에 남고, 보내기 전 실패(템플릿 꺼짐 · 번호 등)는 로그로 남긴다(NTF-25).
   * 버튼이 없는 템플릿이라 링크도 없다 — 대체 문자도 본문만 간다. 유선번호는 알림톡이 받지 않아 보내지 않는다.
   * 보내기 직전에 계약이 아직 이 발송 그대로인지(서명 대기 · 이 발송이 잡은 기한) 다시 본다 — 커밋 뒤 다른 요청이 다시 보냈거나
   * (그 요청이 새 기한으로 보낸다) 대체 · 종료 · 날인했으면 옛 기한의 「서명해 주세요」는 보내지 않는다. 동시 재발송은 뒤 요청이
   * 앞 요청의 잠금이 풀린 뒤에 쓰므로 앞 요청의 재조회가 대개 먼저 끝나 둘 다 나갈 수 있다 — 두 탭 재발송은 expectedSentAt 검사(409)가
   * 막는다. 읽은 뒤 보내기 전의 짧은 틈은 남는다(가입 초대와 같다). 재조회가 실패해도(연결 끊김 등) 던지지 않고 로그만 남긴다.
   */
  private async sendContractNotice(
    pending: PendingContractNotice,
    sentBy: number,
  ): Promise<void> {
    const { contractId } = pending;
    try {
      const now = await this.prisma.contract.findUnique({
        where: { contractId },
        select: { status: true, signDeadlineAt: true },
      });
      if (
        now?.status !== 'PENDING_SIGNATURE' ||
        now.signDeadlineAt?.getTime() !== pending.signDeadlineAt.getTime()
      ) {
        this.logger.warn(
          `근로계약서 발송 알림톡을 보내지 않음: 계약 ${contractId} 를 그사이 다른 요청이 바꿨다(status=${now?.status})`,
        );
        return;
      }
      if (!isMobilePhone(pending.phone)) {
        this.logger.warn(
          `근로계약서 발송 알림톡을 보내지 않음: 계약 ${contractId} 의 번호가 휴대폰 번호가 아니다`,
        );
        return;
      }
      await this.alimtalk.send({
        templateCode: CONTRACT_SENT_TEMPLATE,
        to: pending.phone,
        variables: pending.variables,
        related: { type: CONTRACT_RELATED_TYPE, id: contractId },
        sentBy,
      });
    } catch (e) {
      // 비즈뿌리오 오류는 AlimtalkService 가 이력 · 로그로 남긴다 — 그 밖(재조회 · 보내기 전 검사)만 여기서 남긴다
      if (!(e instanceof BizppurioError))
        this.logger.error(
          `근로계약서 발송 알림톡을 보내기 전에 실패 contract=${contractId}`,
          e instanceof Error ? e.stack : String(e),
        );
    }
  }

  /**
   * 커밋 뒤 가입 초대 알림톡을 보낸다(없으면 아무것도 하지 않는다). 실패하면 502 — 본문에 계약 ID 와 되돌린 뒤의 상태를
   * 싣는다(저장은 이미 끝나 화면이 그 계약으로 가야 한다).
   * 보내기 직전에 이 초대가 아직 「보냄」인지 다시 본다 — 커밋과 발송 사이에 발송 대기 종료(WHALEERP-327) · 다른 재발송이
   * 초대를 무효로 했으면 쓸 수 없는 코드 · 링크라 보내지 않고 false 를 돌려준다(그 요청이 상태를 정했다 — 재발송은 409 로 알린다).
   * 건너뛸 때도 나가지 않은 내 초대 · 잠금 해제 행은 undo 로 지운다 — 남겨 두면 뒤이은 다른 요청의 되돌리기가 「앞 초대」로
   * 되살려, 한 번도 나가지 않은 코드가 살아 있는 초대가 된다(api #144 ip-code-review). 읽은 뒤 보내기 전의 짧은 틈은 남는다.
   * 그사이 직원이 답했으면(수락 · 거절 — 소속 추가 확인 요청은 커밋 직후 직원 앱 목록에 보여 알림톡 전에 답할 수 있다) 처리가
   * 끝난 것이라 보내지 않고 'ANSWERED' 다. 발송이 실패한 뒤 되돌리다 답한 것을 알아도 같다 — 답한 요청 · 그 계약은 건드리지
   * 않는다. 계약은 그 답으로 서명 대기 · 거부가 됐으니 호출부는 미리 계산한 상태가 아니라 지금 값을 다시 읽어 답한다.
   * 보냈거나 보낼 것이 없으면 true. 가입한 직원의 근로계약서 발송 알림톡은 실패해도 true 다(sendContractNotice).
   */
  async dispatch(
    pending: PendingDelivery | null,
    sentBy: number,
  ): Promise<DispatchResult> {
    if (!pending) return true;
    if (pending.kind === 'CONTRACT_SENT') {
      await this.sendContractNotice(pending, sentBy);
      return true;
    }
    const { contractId } = pending;
    const mine = await this.prisma.invitation.findUnique({
      where: { invitationId: pending.invitationId },
      select: { status: true },
    });
    if (answered(mine?.status)) {
      this.logger.warn(
        `알림톡을 보내지 않음: 계약 ${contractId} 의 초대에 직원이 이미 답했다`,
      );
      return 'ANSWERED';
    }
    if (mine?.status !== 'SENT') {
      this.logger.warn(
        `${pending.kind === 'INVITE' ? '가입 초대' : '소속 추가 확인 요청'} 알림톡을 보내지 않음: 계약 ${contractId} 의 초대를 그사이 다른 요청이 무효로 했다`,
      );
      await this.undo(pending).catch((u: unknown) =>
        this.logger.error(
          `보내지 않은 초대 정리 실패 contract=${contractId}`,
          u instanceof Error ? u.stack : String(u),
        ),
      );
      return false;
    }
    const what =
      pending.kind === 'INVITE' ? '가입 초대' : '소속 추가 확인 요청';
    try {
      if (pending.kind === 'INVITE')
        await this.alimtalk.send({
          templateCode: INVITATION_TEMPLATE,
          to: pending.phone,
          variables: {
            근무지: pending.storeName,
            초대코드: pending.code as string,
            링크: inviteLinkOf(this.appUrl as string, pending.token as string),
          },
          // 코드 · 링크 모두 가입 열쇠라 발송 이력에서 가린다
          maskedVariables: ['초대코드', '링크'],
          related: { type: CONTRACT_RELATED_TYPE, id: contractId },
          sentBy,
        });
      else
        await this.alimtalk.send({
          templateCode: AFFILIATION_TEMPLATE,
          to: pending.phone,
          // [요청 확인하기] 버튼 링크(WHALEERP-738) — 직원 앱 주소는 쓰기 전에 확인했다(assertCanInvite)
          variables: {
            ...this.affiliationVariables(pending),
            링크: affiliationLinkOf(this.appUrl as string),
          },
          related: { type: CONTRACT_RELATED_TYPE, id: contractId },
          sentBy,
        });
    } catch (e) {
      const failure = failureOf(e);
      if (failure.kind !== 'UNCONFIRMED') {
        if (!(e instanceof BizppurioError))
          this.logger.error(
            `알림톡을 보내기 전에 실패 contract=${contractId}`,
            e instanceof Error ? e.stack : String(e),
          );
        // 되돌리기가 실패하면 DB 는 「보낸 상태」라 접수 여부 모름과 같게 답한다(화면이 상세를 다시 읽게)
        const undone = await this.undo(pending).catch((u: unknown) => {
          this.logger.error(
            `발송 실패 뒤 되돌리기 실패 contract=${contractId}`,
            u instanceof Error ? u.stack : String(u),
          );
          return null;
        });
        if (undone === 'ANSWERED') return undone;
        const status = undone;
        if (status === null)
          throw new BadGatewayException({
            statusCode: HttpStatus.BAD_GATEWAY,
            error: 'Bad Gateway',
            code: 'SEND_UNCONFIRMED',
            retryable: false,
            contractId,
            delivery: pending.kind,
            message: `${what} 알림톡을 보내지 못했는데 되돌리지 못했습니다. 상세를 다시 열어 상태를 확인한 뒤 재발송해 주세요.`,
          });
        throw new BadGatewayException({
          statusCode: HttpStatus.BAD_GATEWAY,
          error: 'Bad Gateway',
          code: 'SEND_FAILED',
          retryable: true,
          contractId,
          status,
          delivery: pending.kind,
          failure: failure.kind,
          message: `${
            failure.kind === 'REJECTED'
              ? `${what} 알림톡을 보내지 못했습니다(비즈뿌리오 ${failure.code}). 번호를 확인하고`
              : `${what} 알림톡을 보내지 못했습니다. 잠시 뒤`
          } 다시 보내 주세요${pending.paper ? (pending.before.status === 'SIGNED' ? ' — 근로계약서는 서명 완료 그대로입니다' : ' — 종이 계약은 등록했습니다') : status === 'DRAFT' && pending.before.status !== 'DRAFT' ? ' — 근로계약서는 작성 중 상태로 두었습니다' : ''}.`,
        });
      }
      this.logger.error(
        `알림톡 접수 여부를 알 수 없음 contract=${contractId}`,
        e instanceof Error ? e.stack : String(e),
      );
      throw new BadGatewayException({
        statusCode: HttpStatus.BAD_GATEWAY,
        error: 'Bad Gateway',
        code: 'SEND_UNCONFIRMED',
        retryable: false,
        contractId,
        delivery: pending.kind,
        message: `${what} 알림톡이 접수됐는지 알 수 없습니다. 직원에게 받았는지 확인한 뒤 다시 보내 주세요 — 다시 보내면 두 번 갈 수 있습니다.`,
      });
    }

    // 소속 추가 확인 요청은 계정의 이메일로도 알린다 — 알림톡과 따로라 실패해도 저장 · 응답은 그대로다(로그만)
    if (pending.kind === 'AFFILIATION') await this.mailAffiliation(pending);
    return true;
  }

  /**
   * 소속 추가 확인 요청 알림톡 · 메일 변수. 둘 다 링크(직원 앱 요청 화면)를 더한다. 첫 줄은 근무지(점포 이름)만이다 — 상호를 앞에
   * 붙이면 「도레미커피 도레미커피 신촌점」처럼 겹쳤다(WHALEERP-745)
   */
  private affiliationVariables(p: PendingInvite): Record<string, string> {
    return {
      근무지: p.storeName,
      고용형태: p.affiliation?.employmentType ?? '',
    };
  }

  private async mailAffiliation(p: PendingInvite): Promise<void> {
    const email = p.affiliation?.email;
    // 이름이 다른 계정에는 메일을 보내지 않는다 — 그 사유는 메일 설정이 없는 환경에서도 남긴다(유선 확인 때 근거)
    const nameMismatch = p.affiliation?.nameMismatch === true;
    // 메일의 링크(직원 앱 요청 화면)는 직원 앱 주소로 만든다. 주소가 없으면 쓰기 전에 막혀(assertCanInvite) 여기 오지 않는다
    const appUrl = this.appUrl;
    if (nameMismatch || !this.mail || !email || !appUrl) {
      const why = nameMismatch
        ? 'name differs from the account'
        : !this.mail
          ? 'no MAIL_*'
          : !email
            ? 'no email'
            : 'no STAFF_APP_URL';
      this.logger.warn(
        `affiliation request mail SKIPPED contract=${p.contractId}: ${why}`,
      );
      return;
    }
    await this.mail
      .send({
        templateCode: AFFILIATION_MAIL_TEMPLATE,
        to: email,
        variables: {
          ...this.affiliationVariables(p),
          // 로그인하면 그 계정의 요청을 찾는다
          링크: affiliationLinkOf(appUrl),
        },
      })
      // 메시지는 남기지 않는다 — SMTP 오류에는 받는 주소가 섞인다(근로계약 알림 메일과 같다)
      .catch((e: unknown) =>
        this.logger.error(
          `affiliation request mail FAILED contract=${p.contractId} ${errorKind(e)}`,
        ),
      );
  }

  /**
   * 나가지 않은 가입 초대를 되돌리고 되돌린 뒤의 상태를 돌려준다. 새 초대와 이 저장의 상태 이력을 지우고, 번호가 그대로면
   * 무효로 했던 앞 초대를 되살리고, 계약 · 직원을 보내기 직전으로 돌린다. 고친 내용(이름 · 번호 · 계약 칸)은 그대로다.
   * - 돌아갈 상태에 살아 있는 받을 길이 없으면(새 계약 · 임시저장에서 넘김 · 번호를 바꿈 · 앞 초대가 없음) 임시저장으로 둔다
   *   — 발송 대기 · 서명 대기는 「초대가 나갔다」는 뜻이라, 나간 것이 없으면 남기지 않는다(api #59 재리뷰 A).
   * - 그사이 다른 요청이 다시 보냈거나 계약을 바꿨으면(내 초대가 이미 「보냄」이 아니거나 발송 일시가 이 요청의 것이
   *   아님) 나가지 않은 내 초대만 지우고 나머지는 그 요청에 맡긴다.
   */
  private async undo(
    p: PendingInvite,
  ): Promise<ContractStatus | 'ANSWERED' | null> {
    return this.prisma.$transaction(async (tx) => {
      const { contractId, before } = p;
      // 직원 행 → 계약 행 — 되돌리기가 직원 행(가입 상태)을 쓴다. 계약 행부터 잡으면 이어 쓰기와 고리가 생긴다(api #104)
      await lockStaffMember(tx, before.staffMemberId, 'write');
      await lockContract(tx, contractId);
      const mine = await tx.invitation.findUnique({
        where: { invitationId: p.invitationId },
        select: { status: true },
      });
      const c = await tx.contract.findUnique({
        where: { contractId },
        select: { status: true, sentAt: true, modifiedAt: true },
      });
      // 직원이 이미 답한 요청은 지우지도 되돌리지도 않는다 — 수락으로 이어진 레코드 · 서명 대기 계약, 거절로 닫힌 계약이 그 답의 것이다
      if (answered(mine?.status)) return 'ANSWERED';
      if (mine)
        await tx.invitation.delete({ where: { invitationId: p.invitationId } });
      // 초대가 나가지 않았으니 이 발송이 푼 잠금도 되돌린다 — 입력 쪽과 같은 번호 키로 줄을 서서, 해제 행과 그 뒤에 쌓인
      // 시도를 함께 지워 앞 상태(잠금 포함)를 다시 판정 기준으로 둔다. 해제 행만 지우면 그사이 실패가 0 에서 센 행이
      // 기준이 돼 잠금이 풀린 채 남는다(api #81 재리뷰). 그 뒤 첫 해제 · 성공 행(isSucceeded — 다른 재발송의 해제나 맞는
      // 코드) 앞에서 멈춘다 — 그 행부터는 그 요청이 푼 잠금이라, 지우면 그 요청으로 받은 코드가 막힌다(api #81 3차 리뷰).
      // 「실패 0 · 잠금 없음」으로 가리면 끝난 초대가 맞아 옮겨 적은 행에서도 멈춰 잠금이 풀린 채 남았다(api #81 4차 리뷰)
      // 소속 추가 확인 요청은 코드가 없어 푼 잠금도 없다
      if (p.unlockAttemptId !== null) {
        const phoneKey = invitationCodePhoneKeyOf(this.codeSecret, p.phone);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${phoneKey}))`;
        const nextReset = await tx.invitationCodeAttempt.findFirst({
          where: {
            phoneKey,
            invitationCodeAttemptId: { gt: p.unlockAttemptId },
            isSucceeded: true,
          },
          orderBy: { invitationCodeAttemptId: 'asc' },
          select: { invitationCodeAttemptId: true },
        });
        await tx.invitationCodeAttempt.deleteMany({
          where: {
            phoneKey,
            invitationCodeAttemptId: {
              gte: p.unlockAttemptId,
              ...(nextReset && { lt: nextReset.invitationCodeAttemptId }),
            },
          },
        });
      }
      // 종이 계약 초대는 계약을 쓰지 않았다 — 무효로 한 앞 초대(번호 그대로일 때)와 직원 가입 상태만 돌린다. 계약은 서명 완료 그대로다
      if (p.paper) {
        if (mine?.status === 'SENT') {
          // 앞 초대는 번호도 받을 길(가입 초대 / 소속 추가 확인 · 복귀 확인)도 그대로일 때만 되살린다 — 재발송은 번호를 다시 판별해
          // 후보 계정까지 새 판별로 바꾼다. 옛 판별의 초대가 살아나면 초대 유형 · 후보 계정 · 되살린 초대가 서로 다른 판별을
          // 가리킨다(비종이 경로의 rejudgedOf 와 같은 까닭, 리뷰)
          const earlier = p.expired.length
            ? await tx.invitation.findMany({
                where: { invitationId: { in: p.expired } },
                select: { invitationType: true },
              })
            : [];
          const sameJudgement = earlier.every((e) =>
            p.kind === 'INVITE'
              ? e.invitationType === 'SIGNUP' || e.invitationType === 'REINVITE'
              : e.invitationType === p.draftAction,
          );
          // 다른 계약을 대체한 등록이면 되살리지 않는다 — 대체(종료)는 되돌리지 않아 그 계약 때 나간 초대가 섞여 있다(PR-Agent, 비종이와 같다)
          if (
            !p.phoneChanged &&
            !p.replacedContracts &&
            sameJudgement &&
            p.expired.length
          )
            await tx.invitation.updateMany({
              where: { invitationId: { in: p.expired }, status: 'EXPIRED' },
              data: { status: 'SENT' },
            });
          // 보내기 전 가입 상태로 — 비종이 경로와 같은 규칙: 가입 전(초안)이었거나 살아 있는 초대가 남지 않았으면 초안으로 돌린다.
          // 가입 초대는 보낼 때 비운 후보 계정을 되살린다 — 판별이 바뀌었으면(재발송이 새 판별로 바꿨다) 되살리지 않는다(리뷰)
          if (
            before.staffMember.joinStatus === 'DRAFT' ||
            !(await this.hasLiveInvitation(tx, before.staffMemberId))
          )
            await tx.staffMember.updateMany({
              where: {
                staffMemberId: before.staffMemberId,
                joinStatus: 'INVITED',
              },
              data: {
                joinStatus: 'DRAFT',
                ...(p.kind === 'INVITE' &&
                  !p.phoneChanged &&
                  sameJudgement && {
                    candidateAccountId: before.staffMember.candidateAccountId,
                  }),
              },
            });
        }
        return c?.status ?? null;
      }
      if (mine?.status !== 'SENT' || c?.sentAt?.getTime() !== p.now.getTime()) {
        this.logger.warn(
          `발송 되돌리기: 계약 ${contractId} 를 그사이 다른 요청이 바꿔 초대만 지웠다`,
        );
        return c?.status ?? null;
      }
      // 번호를 바꿨거나 다시 판별해 받을 길이 바뀌었거나 다른 계약을 대체한 저장이면 앞 초대를 되살리지 않는다 — 옛 번호 ·
      // 옛 판별(예: 그사이 계정이 생긴 번호의 가입 초대) · 종료된 계약 때 나간 링크다(api #65 리뷰 · #164 리뷰)
      const rejudged = rejudgedOf(p);
      if (!rejudged && !p.replacedContracts && p.expired.length)
        await tx.invitation.updateMany({
          where: { invitationId: { in: p.expired }, status: 'EXPIRED' },
          data: { status: 'SENT' },
        });
      const live = await this.hasLiveInvitation(tx, before.staffMemberId);
      const restored = restoredStatusOf(p, live);
      await tx.contract.update({
        where: { contractId },
        data: {
          status: restored,
          sentAt: restored === 'DRAFT' ? null : before.sentAt,
          signDeadlineAt: restored === 'DRAFT' ? null : before.signDeadlineAt,
          // 번호를 바꿨거나 다시 판별해 바뀐 저장은 새로 판별한 값을 남긴다 — 옛 초대 유형이 남으면 다음 저장이 판별을 건너뛰어
          // 알림 없이 서명 대기가 되거나(api #65 리뷰), 후보 계정 · 되살린 초대와 어긋난다(api #164 리뷰)
          draftAction: rejudged ? p.draftAction : before.draftAction,
          // 이 발송이 센 재발송을 뺀다(prepare 와 같은 조건)
          ...(before.sentAt !== null && { resendCount: { decrement: 1 } }),
          // 재발송이면 최종수정도 보내기 전으로(WHALEERP-699) — 이 재발송이 쓴 값 그대로일 때만. 그사이 다른 관리자가 고쳤으면
          // (근로자 정보 수정 등) 그 수정을 덮지 않는다
          ...(c?.modifiedAt?.getTime() === p.now.getTime() && before.modified),
        },
      });
      if (p.historyId !== null) {
        // 새 계약은 처음 이력 한 줄(→ 발송 대기)이 이 저장의 것이라 임시저장으로 고쳐 둔다. 나머지는 지운다.
        if (before.status === null)
          await tx.contractStatusHistory.update({
            where: { contractStatusHistoryId: p.historyId },
            data: { toStatus: 'DRAFT' },
          });
        else
          await tx.contractStatusHistory.delete({
            where: { contractStatusHistoryId: p.historyId },
          });
      }
      // 보내기 전과 다른 상태로 돌아갔다(보낸 상태였는데 받을 길이 없어 임시저장) — 그 일을 이력에 남긴다
      if (before.status !== null && restored !== before.status)
        await tx.contractStatusHistory.create({
          data: {
            contractId,
            fromStatus: before.status,
            toStatus: restored,
            actor: 'SYSTEM',
          },
        });
      if (before.staffMember.joinStatus === 'DRAFT' || !live)
        await tx.staffMember.updateMany({
          where: { staffMemberId: before.staffMemberId, joinStatus: 'INVITED' },
          data: {
            joinStatus: 'DRAFT',
            // 가입 초대(계정 없는 번호)는 보낼 때 후보 계정을 비웠으니 되살린다 — 다시 판별해 바뀌었으면(번호 변경 포함) 새 판별대로
            // 후보 계정이 없다. 소속 추가 확인 요청은 후보 계정을 건드리지 않았다(저장의 판별이 쓴 값을 둔다) — 셋(초대 유형 ·
            // 후보 계정 · 되살린 초대)이 늘 같은 판별을 가리킨다
            ...(p.kind === 'INVITE' && {
              candidateAccountId: rejudged
                ? null
                : before.staffMember.candidateAccountId,
            }),
          },
        });
      return restored;
    });
  }

  private async hasLiveInvitation(
    tx: Prisma.TransactionClient,
    staffMemberId: number,
  ): Promise<boolean> {
    return (
      (await tx.invitation.count({
        where: { staffMemberId, status: 'SENT' },
      })) > 0
    );
  }
}

/** 직원이 답한 초대(수락 · 거절) — 보내기 · 되돌리기가 손대지 않는다 */
const answered = (status: string | undefined) =>
  status === 'ACCEPTED' || status === 'REJECTED';

/**
 * 되돌릴 때 앞 판별을 버리는가 — 번호를 바꿨거나, 보낸 적 있는 계약을 다시 판별해 초대 유형이 바뀌었다(근로자 정보 수정 ·
 * 재발송은 번호가 같아도 다시 판별한다, api #164 리뷰). 임시저장 · 새 계약은 돌아갈 판별이 없어 번호만 본다.
 */
const rejudgedOf = (
  p: Pick<PendingInvite, 'before' | 'phoneChanged' | 'draftAction'>,
) =>
  p.phoneChanged ||
  (p.before.status !== null &&
    p.before.status !== 'DRAFT' &&
    p.draftAction !== p.before.draftAction);

/**
 * 되돌린 뒤의 상태. 임시저장 · 새 계약이면 임시저장, 수정 요청이면 수정 요청(받을 길이 없어도 되는 상태)이다. 발송 대기 ·
 * 서명 대기였으면 판별이 그대로(번호 · 초대 유형)이고 받을 길(살아 있는 초대, 또는 가입 초대가 아닌 서명 대기 — 앱으로 받는
 * 직원, 이 변경 전 요청 없이 서명 대기가 된 소속 확인 계약)이 남아 있을 때만 그 상태로 돌아가고, 아니면 임시저장이다. 옛 소속
 * 확인 계약은 서명 대기 · 기한 그대로 돌아가야 한다 — 임시저장이면 발송 일시 · 기한이 지워진다(api #164 리뷰).
 */
export function restoredStatusOf(
  p: Pick<PendingInvite, 'before' | 'phoneChanged' | 'joined' | 'draftAction'>,
  liveInvitation: boolean,
): ContractStatus {
  const { status, draftAction } = p.before;
  if (status === null || status === 'DRAFT') return 'DRAFT';
  // 수정 요청 · 거부 · 만료는 그대로 돌아간다 — 임시저장으로 되돌리면 끝난 계약이 다시 쓸 수 있는 계약이 된다(WHALEERP-153)
  if (
    status === 'CORRECTION_REQUESTED' ||
    status === 'REJECTED' ||
    status === 'EXPIRED'
  )
    return status;
  const reachable =
    liveInvitation ||
    (status === 'PENDING_SIGNATURE' &&
      channelOf(p.joined, draftAction) !== 'INVITE');
  return !rejudgedOf(p) && reachable ? status : 'DRAFT';
}
