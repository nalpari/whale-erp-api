import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { JwtPayload } from '../../auth/auth.types';
import { CustomerSessionService } from './customer-session.service';

type OptionalCustomerRequest = {
  headers: Record<string, string | undefined>;
  customerId?: number;
};

const INVALID_TOKEN = '만료되었거나 종료된 접속입니다.';

/**
 * 비회원도 여는 공개 경로(@Public())에서 고객 토큰이 있을 때만 고객을 읽는다 — 점포 메인의 내 찜 여부(픽업 API 4).
 * 전역 가드는 @Public() 경로에서 토큰을 읽지 않는다. 토큰이 없으면 비회원이고, 있는데 맞지 않으면 401 이라 앱이 토큰을 갱신해 다시 부른다.
 * 확인하는 것은 전역 가드(jwt-auth.guard.ts)의 고객 분기와 같다.
 */
@Injectable()
export class OptionalCustomerGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly sessions: CustomerSessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<OptionalCustomerRequest>();
    const header = request.headers.authorization;
    if (!header) return true;
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token)
      throw new UnauthorizedException(INVALID_TOKEN);
    const payload = await this.jwt
      .verifyAsync<JwtPayload>(token)
      .catch(() => null);
    if (
      payload?.type !== 'customer' ||
      payload.typ !== 'access' ||
      typeof payload.sid !== 'number' ||
      !(await this.sessions.isActive(payload.sid, payload.sub))
    )
      throw new UnauthorizedException(INVALID_TOKEN);
    request.customerId = payload.sub;
    return true;
  }
}

/** OptionalCustomerGuard 가 읽은 고객 번호. 비회원이면 null */
export const OptionalCustomer = createParamDecorator(
  (_: unknown, context: ExecutionContext): number | null =>
    context.switchToHttp().getRequest<OptionalCustomerRequest>().customerId ??
    null,
);
