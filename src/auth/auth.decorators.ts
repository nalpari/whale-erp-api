import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { AuthUser, PosUser, RequestUser, UserType } from './auth.types';

export const IS_PUBLIC = 'isPublic';
export const USER_TYPES = 'userTypes';
export const ALLOW_PASSWORD_CHANGE_PENDING = 'allowPasswordChangePending';

/** 전역 가드에서 이 핸들러(또는 컨트롤러 전체)를 제외한다. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** 지정한 종류의 토큰만 통과시킨다. 없으면 인증만 되면 통과한다(고객 · 매장 프로그램 토큰은 거부한다). */
export const UserTypes = (...types: UserType[]) =>
  SetMetadata(USER_TYPES, types);

/**
 * 강제 비밀번호 변경을 마치지 않은 관리자도 부를 수 있는 경로. 가드는 그 밖의 관리자 경로를 403 으로 막는다
 * (1팀 S-VFGQLI — 변경 전에는 팝업과 로그아웃만). 로그아웃 · 로그인 정보 · 강제 변경에만 붙인다.
 */
export const AllowPasswordChangePending = () =>
  SetMetadata(ALLOW_PASSWORD_CHANGE_PENDING, true);

/**
 * 매장 프로그램 · 토스 POS 플러그인 토큰의 점포. store · toss 가 아니면 500 — `@UserTypes('store')` 를 빠뜨린 경로를 개발 중에
 * 드러낸다. 어느 쪽을 받을지는 경로의 `@UserTypes` 가 정한다.
 */
export const CurrentStore = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): PosUser => {
    const { user } = ctx.switchToHttp().getRequest<{ user?: RequestUser }>();
    if (user?.type !== 'store' && user?.type !== 'toss')
      throw new Error('@CurrentStore() 는 store · toss 토큰 경로에서만 쓴다');
    return user;
  },
);

/** 가드가 검증해 실어 둔 관리자 · 직원. store · toss · customer 면 500 — 그 경로는 `@CurrentStore()` · `@CurrentCustomer()` 를 쓴다. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => {
    const { user } = ctx.switchToHttp().getRequest<{ user: RequestUser }>();
    if (
      user?.type === 'store' ||
      user?.type === 'toss' ||
      user?.type === 'customer'
    )
      throw new Error(
        '@CurrentUser() 는 store · toss · customer 토큰 경로에서 쓰지 않는다',
      );
    return user;
  },
);
