import { STATUS_CODES } from 'node:http';
import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { toKstIso } from './to-kst-iso';

/** 매장 프로그램이 문구 대신 갈라 보는 값. */
export const POS_ERROR_CODES = [
  'INVALID_CREDENTIALS',
  'ACCOUNT_UNAVAILABLE',
  'PASSWORD_CHANGE_REQUIRED',
  'STORE_NOT_MANAGED',
  'LOGIN_LOCKED',
  'SESSION_EXPIRED',
  'LOGIN_BUSY',
  'RUN_ENDED',
  'STORE_NOT_FOUND',
  'MENU_NOT_FOUND',
  'TOSS_MERCHANT_LINKED',
  'BUSINESS_NUMBER_MISMATCH',
  'STORE_SELECTION_REQUIRED',
  'TOSS_MERCHANT_HAS_SALES',
  'TOSS_SESSION_REQUIRED',
  'ORDER_NOT_FOUND',
] as const;
export type PosErrorCode = (typeof POS_ERROR_CODES)[number];

/** Nest 기본 `{ statusCode, message, error }` 에 `code` 를 더한 POS 오류. */
export function posError(
  status: HttpStatus,
  code: PosErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): HttpException {
  return new HttpException(
    {
      statusCode: status,
      message,
      error: STATUS_CODES[status],
      code,
      ...extra,
    },
    status,
  );
}

export const sessionExpired = () =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    message: '만료되었거나 종료된 접속입니다.',
    error: STATUS_CODES[HttpStatus.UNAUTHORIZED],
    code: 'SESSION_EXPIRED' satisfies PosErrorCode,
  });

/** 오류 본문의 시각(`lockExpiresAt` 등)도 +09:00 으로 쓴다. POS 컨트롤러에 건다. */
@Catch(HttpException)
export class PosExceptionFilter extends BaseExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const body = exception.getResponse();
    super.catch(
      typeof body === 'string'
        ? exception
        : new HttpException(
            Object.fromEntries(
              Object.entries(body).map(([key, value]) => [
                key,
                value instanceof Date ? toKstIso(value) : value,
              ]),
            ),
            exception.getStatus(),
          ),
      host,
    );
  }
}
