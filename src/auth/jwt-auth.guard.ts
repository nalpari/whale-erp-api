import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AdminSessionService } from '../admin-session/admin-session.service';
import { AuthSessionService } from '../auth-session/auth-session.service';
import { PosJwtService } from '../pos/session/pos-jwt.service';
import { PosSessionService } from '../pos/session/pos-session.service';
import {
  ALLOW_PASSWORD_CHANGE_PENDING,
  ALLOW_TOSS_SESSION,
  IS_PUBLIC,
  USER_TYPES,
} from './auth.decorators';
import { JwtPayload, RequestUser, UserType } from './auth.types';
import { CustomerSessionService } from '../pickup/customers/customer-session.service';
import {
  ACCESS_DENIED_MESSAGE,
  PASSWORD_CHANGE_REQUIRED_MESSAGE,
} from './access-messages';

// Passport 를 들이지 않는다. 전략이 하나뿐이라 얻는 것은 없고,
// @nestjs/passport + passport + passport-jwt 세 패키지가 늘어난다.
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly sessions: AuthSessionService,
    private readonly adminSessions: AdminSessionService,
    private readonly posJwt: PosJwtService,
    private readonly posSessions: PosSessionService,
    private readonly customerSessions: CustomerSessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets))
      return true;

    const request = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string>; user?: unknown }>();

    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    // RFC 7235 §2.1 의 auth-scheme 은 대소문자를 구분하지 않는다.
    if (scheme?.toLowerCase() !== 'bearer' || !token)
      throw new UnauthorizedException('인증 토큰이 필요합니다.');

    const { payload, isPosKey } = await this.verify(token);
    // 서명 키와 종류가 어긋나면 거부한다 — store 는 POS 키로만, admin · account 는 그 밖의 키로만.
    if ((payload.type === 'store') !== isPosKey)
      throw new UnauthorizedException('토큰이 유효하지 않습니다.');
    // 리프레시 토큰은 갱신에만 쓴다. 수명이 길어 탈취 시 피해가 크다.
    if (payload.typ !== 'access')
      throw new UnauthorizedException('액세스 토큰이 아닙니다.');

    // 어느 종류든 토큰이 살아 있어도 그 접속이 종료됐거나 만료됐으면 거부한다. 서명만 보면
    // 로그아웃하거나 비밀번호를 재설정한 뒤에도 남은 유효시간(account 15분, admin 1시간) 동안
    // 통과한다. 인증을 끝낸 뒤에 허용 종류를 따진다.
    const { sid } = payload;
    if (typeof sid !== 'number')
      throw new UnauthorizedException('만료되었거나 종료된 접속입니다.');
    let user: RequestUser;
    if (payload.type === 'account') {
      if (
        typeof payload.email !== 'string' ||
        !(await this.sessions.isActive(sid, payload.sub))
      )
        throw new UnauthorizedException('만료되었거나 종료된 접속입니다.');
      user = { type: 'account', id: payload.sub, email: payload.email, sid };
    } else if (payload.type === 'store') {
      const session = await this.posSessions.findActive(sid, payload.sub);
      if (!session)
        throw new UnauthorizedException('만료되었거나 종료된 접속입니다.');
      user = { type: 'store', storeId: payload.sub, sid, ...session };
    } else if (payload.type === 'customer') {
      if (!(await this.customerSessions.isActive(sid, payload.sub)))
        throw new UnauthorizedException('만료되었거나 종료된 접속입니다.');
      user = { type: 'customer', id: payload.sub, sid };
    } else {
      const { loginId } = payload;
      const session =
        typeof loginId === 'string'
          ? await this.adminSessions.findActive(sid, payload.sub)
          : null;
      if (!session || typeof loginId !== 'string')
        throw new UnauthorizedException('만료되었거나 종료된 접속입니다.');
      // 초기 · 임시 비밀번호로 들어와 아직 바꾸지 않았으면 팝업 경로만 연다(1팀 S-VFGQLI).
      if (
        session.isPasswordChangeRequired &&
        !this.reflector.getAllAndOverride<boolean>(
          ALLOW_PASSWORD_CHANGE_PENDING,
          targets,
        )
      )
        throw new ForbiddenException(PASSWORD_CHANGE_REQUIRED_MESSAGE);
      user = { type: 'admin', id: payload.sub, loginId, sid };
    }

    const allowed = this.reflector.getAllAndOverride<UserType[]>(
      USER_TYPES,
      targets,
    );
    // 길이를 보지 않는다. 빈 목록(@UserTypes() 처럼 인자를 빠뜨린 경우)을
    // "전체 허용"으로 읽으면, 제한을 거는 모양의 데코레이터가 조용히
    // 아무것도 하지 않는 상태가 된다. 허용 목록이 있으면 그 목록이 전부다.
    // store · customer 는 반대다 — 허용 목록에 그 종류가 있는 경로만 연다. 목록이 없는 경로를 열면 매장 PC 토큰이나 누구나 가입하는 고객 토큰으로
    // @UserTypes 를 빠뜨린 관리자 · 직원 경로가 열린다.
    const denied = allowed
      ? !allowed.includes(payload.type)
      : payload.type === 'store' || payload.type === 'customer';
    if (denied) throw new ForbiddenException(ACCESS_DENIED_MESSAGE);
    // 토스 POS 플러그인 접속(30일)은 허용한 경로만 — 픽업 주문 처리 · 주문 설정 같은 매장 프로그램 경로를 열지 않는다.
    if (
      user.type === 'store' &&
      user.tossMerchantId !== null &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_TOSS_SESSION, targets)
    )
      throw new ForbiddenException(ACCESS_DENIED_MESSAGE);

    request.user = user;
    return true;
  }

  private async verify(
    token: string,
  ): Promise<{ payload: JwtPayload; isPosKey: boolean }> {
    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(token);
      return { payload, isPosKey: false };
    } catch {
      try {
        const payload = await this.posJwt.verifyAsync<JwtPayload>(token);
        return { payload, isPosKey: true };
      } catch {
        throw new UnauthorizedException('토큰이 유효하지 않습니다.');
      }
    }
  }
}
