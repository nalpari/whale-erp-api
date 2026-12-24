import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { parseRouteId } from '../../common/route-id';
import { isProduction } from '../../config/profile';

/**
 * 임시 고객 인증 — 고객 표 · 고객 인증이 생기기 전까지만 쓴다(계획서 「기대는 것」 3). 고객 인증이 들어오면 바로 뗀다 — 즐겨찾기는 @Public() 을 떼어 고객 인증으로, 점포 메인은 토큰이 있을 때만 읽는 장치로 바꾼다.
 * APP_ENV 가 local · dev · test 로 분명히 적혀 있을 때만 헤더의 번호를 고객 번호로 받는다. 비었거나 모르는 값, 운영이면 읽지 않는다.
 */
export const DEV_CUSTOMER_HEADER = 'x-pickup-dev-customer';
const DEV_ENVS = new Set(['local', 'dev', 'test']);
const CUSTOMER_REQUIRED = '로그인이 필요합니다.';

/** 받을 수 있는 고객 번호, 없으면 null */
export function devCustomerIdOf(req: Request): number | null {
  if (!DEV_ENVS.has(process.env.APP_ENV ?? '') || isProduction()) return null;
  const raw = req.headers[DEV_CUSTOMER_HEADER];
  return typeof raw === 'string' ? parseRouteId(raw) : null;
}

/** 고객만 — 번호를 받을 수 없으면 401 */
@Injectable()
export class DevCustomerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (devCustomerIdOf(context.switchToHttp().getRequest<Request>()) === null)
      throw new UnauthorizedException(CUSTOMER_REQUIRED);
    return true;
  }
}

/** DevCustomerGuard 를 지난 고객 번호. 가드가 없는 공개 경로에서는 비회원이면 null */
export const PickupCustomer = createParamDecorator(
  (_: unknown, context: ExecutionContext): number | null =>
    devCustomerIdOf(context.switchToHttp().getRequest<Request>()),
);
