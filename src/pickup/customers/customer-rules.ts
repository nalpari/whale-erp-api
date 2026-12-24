import { createHmac, randomInt } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';

/** 앱이 문구를 가르는 값(`code`)과 응답 상태 · 기본 문구. 앱은 `code` 로만 판단한다. */
const ERRORS = {
  LOGIN_FAILED: [
    HttpStatus.UNAUTHORIZED,
    '이메일 또는 비밀번호가 일치하지 않습니다.',
  ],
  LOGIN_LOCKED: [
    HttpStatus.TOO_MANY_REQUESTS,
    '로그인을 5회 실패해 5분 동안 로그인할 수 없습니다.',
  ],
  EMAIL_TAKEN: [HttpStatus.CONFLICT, '이미 사용 중인 이메일입니다.'],
  TERMS_CHANGED: [
    HttpStatus.CONFLICT,
    '약관이 변경되었습니다. 변경된 약관에 다시 동의해야 합니다.',
  ],
  MEMBER_NOT_FOUND: [HttpStatus.NOT_FOUND, '일치하는 회원정보가 없습니다.'],
  FIND_LOCKED: [
    HttpStatus.TOO_MANY_REQUESTS,
    '5회 일치하지 않아 5분 동안 아이디를 찾을 수 없습니다.',
  ],
  CODE_MISMATCH: [HttpStatus.BAD_REQUEST, '인증번호가 일치하지 않습니다.'],
  CODE_EXPIRED: [
    HttpStatus.BAD_REQUEST,
    '인증번호 유효 시간이 지났습니다. 인증번호를 다시 발송해야 합니다.',
  ],
  CODE_LOCKED: [
    HttpStatus.BAD_REQUEST,
    '인증번호가 5회 일치하지 않았습니다. 인증번호를 다시 발송해야 합니다.',
  ],
  CODE_TOO_SOON: [
    HttpStatus.TOO_MANY_REQUESTS,
    '인증번호는 1분 뒤에 다시 발송할 수 있습니다.',
  ],
  CODE_DAILY_LIMIT: [
    HttpStatus.TOO_MANY_REQUESTS,
    '인증번호는 하루 10회까지 발송할 수 있습니다.',
  ],
  PASSWORD_MISMATCH: [
    HttpStatus.BAD_REQUEST,
    '현재 비밀번호가 일치하지 않습니다.',
  ],
  ORDER_IN_PROGRESS: [
    HttpStatus.CONFLICT,
    '진행 중인 주문이나 환불이 있어 탈퇴할 수 없습니다.',
  ],
} as const satisfies Record<string, readonly [HttpStatus, string]>;

export type CustomerErrorCode = keyof typeof ERRORS;
export const CUSTOMER_ERROR_CODES = Object.keys(ERRORS) as CustomerErrorCode[];

export class CustomerError extends HttpException {
  constructor(readonly code: CustomerErrorCode) {
    const [statusCode, message] = ERRORS[code];
    super({ statusCode, code, message }, statusCode);
  }
}

/** 영문 · 숫자 · 특수문자를 모두 섞은 8~20자(MBR-14). 직원 · 관리자 계정의 규칙과 다르다. */
export const CUSTOMER_PASSWORD =
  /^(?=.*[A-Za-z])(?=.*\d)(?=.*[!-/:-@[-`{-~])[!-~]{8,20}$/;
export const CUSTOMER_PASSWORD_MESSAGE =
  '비밀번호는 영문, 숫자, 특수문자를 모두 포함해 8~20자여야 합니다.';
export const CUSTOMER_PHONE = /^01[016789]\d{7,8}$/;

/** 이메일 인증번호는 숫자 6자리다(MBR-28). */
export const generateResetCode = (): string =>
  String(randomInt(1_000_000)).padStart(6, '0');

/** 가린 이메일. 원문 길이를 알 수 없게 별은 항상 세 개다(MBR-24, 예: kj***@naver.com). */
export function maskCustomerEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return `${email.slice(0, at < 3 ? 1 : 2)}***${email.slice(at)}`;
}

/** 이메일 · 휴대폰번호를 세는 표에 원문 대신 넣는 값. 용도를 섞어 두 표의 값이 같아지지 않게 한다. */
export const customerKeyOf = (
  secret: string,
  purpose: 'reset-code' | 'email-find',
  value: string,
): string =>
  createHmac('sha256', secret)
    .update(`pickup-customer:${purpose}:${value}`)
    .digest('hex');
