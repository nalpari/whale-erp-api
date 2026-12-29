import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AdminSessionService } from '../admin-session/admin-session.service';
import { AuthSessionService } from '../auth-session/auth-session.service';
import { ALLOW_PASSWORD_CHANGE_PENDING, USER_TYPES } from './auth.decorators';
import {
  ACCESS_DENIED_MESSAGE,
  PASSWORD_CHANGE_REQUIRED_MESSAGE,
} from './access-messages';
import { PosSessionService } from '../pos/session/pos-session.service';
import { CustomerSessionService } from '../pickup/customers/customer-session.service';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let jwt: { verifyAsync: jest.Mock };
  let sessions: { isActive: jest.Mock };
  let customerSessions: { isActive: jest.Mock };
  let adminSessions: { findActive: jest.Mock };
  let posJwt: { verifyAsync: jest.Mock };
  let posSessions: { findActive: jest.Mock };
  let reflector: Reflector;
  let request: { headers: Record<string, string>; user?: unknown };
  let metadata: Record<string, unknown>;

  const context = () =>
    ({
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => 'handler',
      getClass: () => 'class',
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    request = { headers: { authorization: 'Bearer 토큰' } };
    metadata = {};
    jwt = {
      verifyAsync: jest.fn().mockResolvedValue({
        sub: 7,
        type: 'account',
        email: 'account@whale.test',
        typ: 'access',
        sid: 11,
      }),
    };
    sessions = { isActive: jest.fn().mockResolvedValue(true) };
    customerSessions = { isActive: jest.fn().mockResolvedValue(true) };
    adminSessions = {
      findActive: jest
        .fn()
        .mockResolvedValue({ isPasswordChangeRequired: false }),
    };
    posJwt = {
      verifyAsync: jest.fn().mockRejectedValue(new Error('invalid signature')),
    };
    posSessions = {
      findActive: jest.fn().mockResolvedValue({
        accountKind: 'ERP',
        adminAccountId: 3,
        tossMerchantId: null,
      }),
    };
    reflector = {
      getAllAndOverride: jest.fn((key: string) => metadata[key]),
    } as unknown as Reflector;
    guard = new JwtAuthGuard(
      jwt as unknown as JwtService,
      reflector,
      sessions as unknown as AuthSessionService,
      adminSessions as unknown as AdminSessionService,
      posJwt as unknown as JwtService,
      posSessions as unknown as PosSessionService,
      customerSessions as unknown as CustomerSessionService,
    );
  });

  it('액세스 토큰을 통과시키고 요청에 사용자를 싣는다', async () => {
    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(request.user).toEqual({
      id: 7,
      type: 'account',
      email: 'account@whale.test',
      sid: 11,
    });
  });

  it.each(['admin', 'account', 'store'] as const)(
    '%s 토큰은 고객 경로에서 403 이다',
    async (type) => {
      const payload = {
        sub: 3,
        type,
        loginId: 'a',
        email: 'a@b.c',
        typ: 'access',
        sid: 21,
      };
      if (type === 'store') {
        jwt.verifyAsync.mockRejectedValue(new Error('invalid signature'));
        posJwt.verifyAsync.mockResolvedValue(payload);
      } else jwt.verifyAsync.mockResolvedValue(payload);
      metadata[USER_TYPES] = ['customer'];
      await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );

  describe('고객 토큰', () => {
    beforeEach(() =>
      jwt.verifyAsync.mockResolvedValue({
        sub: 3,
        type: 'customer',
        typ: 'access',
        sid: 21,
      }),
    );

    it("@UserTypes('customer') 인 경로만 통과한다", async () => {
      metadata[USER_TYPES] = ['customer'];
      await expect(guard.canActivate(context())).resolves.toBe(true);
      expect(request.user).toEqual({ type: 'customer', id: 3, sid: 21 });
      expect(customerSessions.isActive).toHaveBeenCalledWith(21, 3);
    });

    it.each([
      undefined,
      [],
      ['admin'],
      ['account'],
      ['store'],
      ['admin', 'account'],
    ])('허용 목록이 %j 면 403 이다', async (allowed) => {
      metadata[USER_TYPES] = allowed;
      await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('종료된 접속이면 401 이다', async () => {
      metadata[USER_TYPES] = ['customer'];
      customerSessions.isActive.mockResolvedValue(false);
      await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  it('@Public 이면 토큰 없이 통과시킨다', async () => {
    metadata.isPublic = true;
    request.headers = {};
    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('스킴 대소문자는 가리지 않는다', async () => {
    // RFC 7235 의 auth-scheme 은 대소문자를 구분하지 않는다. 중간 프록시가
    // 헤더를 정규화하면 소문자로 오기도 한다.
    for (const authorization of ['bearer 토큰', 'BEARER 토큰']) {
      request.headers = { authorization };
      await expect(guard.canActivate(context())).resolves.toBe(true);
    }
  });

  it('@UserTypes() 를 빈 목록으로 붙이면 아무도 통과하지 못한다', async () => {
    // 제한을 거는 것처럼 보이는 데코레이터가 조용히 전체 허용이 되면 안 된다.
    metadata.userTypes = [];
    await expect(guard.canActivate(context())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('Authorization 헤더가 없거나 형식이 다르면 401', async () => {
    for (const authorization of [undefined, '', '토큰', 'Basic 토큰']) {
      request.headers = authorization === undefined ? {} : { authorization };
      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
    }
  });

  it('서명이 깨졌거나 만료된 토큰은 401', async () => {
    jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
    await expect(guard.canActivate(context())).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('리프레시 토큰으로는 API 를 호출할 수 없다', async () => {
    jwt.verifyAsync.mockResolvedValue({
      sub: 7,
      type: 'account',
      email: 'account@whale.test',
      typ: 'refresh',
    });
    await expect(guard.canActivate(context())).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('@UserTypes 에 없는 종류면 403', async () => {
    metadata.userTypes = ['admin'];
    await expect(guard.canActivate(context())).rejects.toThrow(
      new ForbiddenException(ACCESS_DENIED_MESSAGE),
    );

    metadata.userTypes = ['account', 'admin'];
    await expect(guard.canActivate(context())).resolves.toBe(true);
  });

  describe('접속 상태 확인', () => {
    it('account 토큰은 그 접속 상태가 살아 있는지 확인하고 통과시킨다', async () => {
      await expect(guard.canActivate(context())).resolves.toBe(true);

      expect(sessions.isActive).toHaveBeenCalledWith(11, 7);
    });

    it('로그아웃·재설정으로 종료됐거나 만료된 접속의 토큰은 남은 유효시간과 상관없이 401', async () => {
      sessions.isActive.mockResolvedValue(false);

      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
      expect(request.user).toBeUndefined();
    });

    it('접속 상태 id 가 없는 account 토큰은 확인할 수 없으므로 401', async () => {
      jwt.verifyAsync.mockResolvedValue({
        sub: 7,
        type: 'account',
        email: 'account@whale.test',
        typ: 'access',
      });

      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
      expect(sessions.isActive).not.toHaveBeenCalled();
    });

    describe('admin', () => {
      const adminPayload = {
        sub: 3,
        type: 'admin',
        loginId: 'whaleadmin',
        typ: 'access',
        sid: 21,
      };

      it('관리자 세션이 살아 있는지 확인하고 로그인ID · sid 를 싣는다', async () => {
        jwt.verifyAsync.mockResolvedValue(adminPayload);

        await expect(guard.canActivate(context())).resolves.toBe(true);
        expect(adminSessions.findActive).toHaveBeenCalledWith(21, 3);
        expect(sessions.isActive).not.toHaveBeenCalled();
        expect(request.user).toEqual({
          id: 3,
          type: 'admin',
          loginId: 'whaleadmin',
          sid: 21,
        });
      });

      it('종료 · 만료된 관리자 세션의 토큰은 401', async () => {
        jwt.verifyAsync.mockResolvedValue(adminPayload);
        adminSessions.findActive.mockResolvedValue(null);

        await expect(guard.canActivate(context())).rejects.toThrow(
          UnauthorizedException,
        );
        expect(request.user).toBeUndefined();
      });

      describe('강제 비밀번호 변경 대상', () => {
        beforeEach(() => {
          jwt.verifyAsync.mockResolvedValue(adminPayload);
          adminSessions.findActive.mockResolvedValue({
            isPasswordChangeRequired: true,
          });
        });

        it('표시하지 않은 경로는 403 — 팝업을 건너뛰고 API 를 부르지 못하게', async () => {
          await expect(guard.canActivate(context())).rejects.toThrow(
            new ForbiddenException(PASSWORD_CHANGE_REQUIRED_MESSAGE),
          );
        });

        it('@AllowPasswordChangePending() 경로(로그아웃 · 로그인 정보 · 변경)는 통과', async () => {
          metadata[ALLOW_PASSWORD_CHANGE_PENDING] = true;
          await expect(guard.canActivate(context())).resolves.toBe(true);
        });
      });

      it('sid 가 없는 admin 토큰은 서명이 맞아도 401', async () => {
        jwt.verifyAsync.mockResolvedValue({ ...adminPayload, sid: undefined });

        await expect(guard.canActivate(context())).rejects.toThrow(
          UnauthorizedException,
        );
        expect(adminSessions.findActive).not.toHaveBeenCalled();
      });
    });

    it('인증이 먼저다 — 종료된 접속은 허용 종류가 아니어도 403 이 아니라 401', async () => {
      sessions.isActive.mockResolvedValue(false);
      metadata.userTypes = ['admin'];

      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('@Public 경로는 접속 상태를 확인하지 않는다', async () => {
      metadata.isPublic = true;
      request.headers = {};

      await guard.canActivate(context());

      expect(sessions.isActive).not.toHaveBeenCalled();
    });
  });

  describe('toss 토큰', () => {
    const payload = { sub: 5, type: 'toss', typ: 'access', sid: 41 };

    beforeEach(() => {
      jwt.verifyAsync.mockRejectedValue(new Error('invalid signature'));
      posJwt.verifyAsync.mockResolvedValue(payload);
      posSessions.findActive.mockResolvedValue({
        accountKind: 'ERP',
        adminAccountId: 3,
        tossMerchantId: '12345',
      });
      metadata.userTypes = ['toss'];
    });

    it("@UserTypes('toss') 경로를 통과하고 점포 · 계정 · 가맹점을 싣는다", async () => {
      await expect(guard.canActivate(context())).resolves.toBe(true);
      expect(posSessions.findActive).toHaveBeenCalledWith(41, 5);
      expect(request.user).toEqual({
        type: 'toss',
        storeId: 5,
        sid: 41,
        adminAccountId: 3,
        tossMerchantId: '12345',
      });
    });

    it('@UserTypes 가 없는 경로는 403', async () => {
      delete metadata.userTypes;
      await expect(guard.canActivate(context())).rejects.toThrow(
        new ForbiddenException(ACCESS_DENIED_MESSAGE),
      );
    });

    it('가맹점이 없는 접속(매장 프로그램)을 toss 토큰으로 보내면 401', async () => {
      posSessions.findActive.mockResolvedValue({
        accountKind: 'ERP',
        adminAccountId: 3,
        tossMerchantId: null,
      });
      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('관리자 · 직원 키로 서명한 toss 토큰은 401', async () => {
      jwt.verifyAsync.mockResolvedValue(payload);
      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('store 토큰', () => {
    const payload = { sub: 5, type: 'store', typ: 'access', sid: 31 };

    beforeEach(() => {
      jwt.verifyAsync.mockRejectedValue(new Error('invalid signature'));
      posJwt.verifyAsync.mockResolvedValue(payload);
      metadata.userTypes = ['store'];
    });

    it("@UserTypes('store') 경로를 통과하고 세션의 점포 · 계정을 싣는다", async () => {
      await expect(guard.canActivate(context())).resolves.toBe(true);
      expect(posSessions.findActive).toHaveBeenCalledWith(31, 5);
      expect(request.user).toEqual({
        type: 'store',
        storeId: 5,
        sid: 31,
        accountKind: 'ERP',
        adminAccountId: 3,
      });
    });

    it('토스 플러그인 접속을 store 토큰으로 보내면 401 — 접속과 토큰 종류가 같아야 한다', async () => {
      posSessions.findActive.mockResolvedValue({
        accountKind: 'ERP',
        adminAccountId: 3,
        tossMerchantId: '12345',
      });
      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it("toss 토큰은 @UserTypes('store') 경로에서 403", async () => {
      posJwt.verifyAsync.mockResolvedValue({ ...payload, type: 'toss' });
      posSessions.findActive.mockResolvedValue({
        accountKind: 'ERP',
        adminAccountId: 3,
        tossMerchantId: '12345',
      });
      await expect(guard.canActivate(context())).rejects.toThrow(
        new ForbiddenException(ACCESS_DENIED_MESSAGE),
      );
      expect(request.user).toBeUndefined();
    });

    it('@UserTypes 가 없는 기존 경로는 403', async () => {
      delete metadata.userTypes;
      await expect(guard.canActivate(context())).rejects.toThrow(
        new ForbiddenException(ACCESS_DENIED_MESSAGE),
      );
    });

    it('관리자 · 직원 경로는 403', async () => {
      metadata.userTypes = ['admin', 'account'];
      await expect(guard.canActivate(context())).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('sid 가 있어도 typ 이 access 가 아니면 401', async () => {
      posJwt.verifyAsync.mockResolvedValue({ ...payload, typ: 'refresh' });
      await expect(guard.canActivate(context())).rejects.toThrow(
        new UnauthorizedException('액세스 토큰이 아닙니다.'),
      );
      expect(posSessions.findActive).not.toHaveBeenCalled();
    });

    it('종료 · 만료된 점포 세션은 401', async () => {
      posSessions.findActive.mockResolvedValue(null);
      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
      expect(request.user).toBeUndefined();
    });

    it('관리자 · 직원 키로 서명한 store 토큰은 401', async () => {
      jwt.verifyAsync.mockResolvedValue(payload);
      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
      expect(posSessions.findActive).not.toHaveBeenCalled();
    });

    it('POS 키로 서명한 admin 토큰은 401', async () => {
      posJwt.verifyAsync.mockResolvedValue({
        ...payload,
        type: 'admin',
        loginId: 'whaleadmin',
      });
      await expect(guard.canActivate(context())).rejects.toThrow(
        UnauthorizedException,
      );
      expect(adminSessions.findActive).not.toHaveBeenCalled();
    });
  });
});
