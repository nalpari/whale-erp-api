import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type { RequestUser, CustomerUser } from '../../auth/auth.types';

export type CustomerPrincipal = CustomerUser;

/** 로그인한 고객. `@UserTypes('customer')` 를 붙인 경로에서만 쓴다 — 빠뜨리면 다른 종류의 토큰을 401 로 거부한다. */
export const CurrentCustomer = createParamDecorator(
  (_: unknown, context: ExecutionContext): CustomerUser => {
    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: RequestUser }>();
    if (user?.type !== 'customer') throw new UnauthorizedException();
    return user;
  },
);
