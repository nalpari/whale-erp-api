import { HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { AdminScopeService } from '../../admin-scope/admin-scope.service';
import { AdminAuthService } from '../../auth/admin-auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PosSessionService } from '../session/pos-session.service';
import { PosAuthService } from './pos-auth.service';

const DTO = {
  loginId: 'bpmaster1',
  password: 'pw',
  storeCode: ' st000123 ',
  deviceUid: '0f8fad5b-d9cb-469f-a165-70867728950e',
};

async function body(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error('실패해야 한다');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HttpException);
  return (error as HttpException).getResponse() as Record<string, unknown>;
}

describe('PosAuthService', () => {
  const account = {
    adminAccountId: 7,
    name: '홍길동',
    roleTypeCode: 'BM',
    isPasswordChangeRequired: false,
  };
  const current = {
    ...account,
    failedLoginCount: 0,
    lockExpiresAt: null,
    updatedAt: new Date('2026-10-01T00:00:00Z'),
  };
  const store = {
    storeId: 5,
    storeCode: 'ST000123',
    name: '강남점',
    isDeleted: false,
    storeStatusCode: 'OPEN',
  };
  let prisma: {
    store: { findFirst: jest.Mock; findUnique: jest.Mock };
    adminAccount: { update: jest.Mock; findFirst: jest.Mock };
    posDevice: { upsert: jest.Mock };
    $executeRaw: jest.Mock;
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };
  let adminAuth: {
    verifyCredentials: jest.Mock;
    confirmUnderLock: jest.Mock;
    record: jest.Mock;
  };
  let scope: { canManageStore: jest.Mock };
  let sessions: {
    issue: jest.Mock;
    find: jest.Mock;
    extend: jest.Mock;
    revoke: jest.Mock;
  };
  let jwt: { signAsync: jest.Mock };
  let service: PosAuthService;

  beforeEach(() => {
    prisma = {
      store: {
        findFirst: jest.fn().mockResolvedValue(store),
        findUnique: jest.fn().mockResolvedValue(store),
      },
      adminAccount: {
        update: jest.fn(),
        findFirst: jest.fn().mockResolvedValue({
          name: '홍길동',
          roleTypeCode: 'BM',
        }),
      },
      posDevice: { upsert: jest.fn() },
      $executeRaw: jest.fn(),
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ storeStatusCode: 'OPEN', isDeleted: false }]),
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    adminAuth = {
      verifyCredentials: jest.fn().mockResolvedValue({
        kind: 'ok',
        account,
        verified: { kind: 'own' },
      }),
      confirmUnderLock: jest.fn().mockResolvedValue({ kind: 'ok', current }),
      record: jest.fn(),
    };
    scope = { canManageStore: jest.fn().mockResolvedValue(true) };
    sessions = {
      issue: jest.fn().mockResolvedValue({
        sessionId: 9,
        refreshToken: '9.secret',
        expiresAt: new Date('2026-12-23T07:00:00.000Z'),
      }),
      find: jest.fn().mockResolvedValue({
        posSessionId: 9,
        storeId: 5,
        accountKind: 'ERP',
        adminAccountId: 7,
      }),
      extend: jest.fn().mockResolvedValue(new Date('2026-12-23T08:00:00.000Z')),
      revoke: jest.fn(),
    };
    jwt = { signAsync: jest.fn().mockResolvedValue('access') };
    service = new PosAuthService(
      prisma as unknown as PrismaService,
      adminAuth as unknown as AdminAuthService,
      scope as unknown as AdminScopeService,
      sessions as unknown as PosSessionService,
      jwt as unknown as JwtService,
    );
  });

  describe('erpLogin', () => {
    it('관리하는 점포로 로그인하면 세션 · PC 행 · 로그인 이력을 남긴다', async () => {
      const result = await service.erpLogin(DTO, '1.1.1.1');

      expect(prisma.store.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { storeCode: 'ST000123', isDeleted: false },
        }),
      );
      expect(result).toMatchObject({
        accountKind: 'ERP',
        store: { storeId: 5, storeCode: 'ST000123', storeName: '강남점' },
        account: { adminAccountId: 7, name: '홍길동', roleTypeCode: 'BM' },
        accessToken: 'access',
        refreshToken: '9.secret',
        refreshTokenExpiresAt: '2026-12-23T16:00:00.000+09:00',
        subscription: {
          endDate: null,
          lastUsableAt: null,
          renewalNoticeDays: null,
        },
      });
      expect(result.accessTokenExpiresAt).toMatch(/\.\d{3}\+09:00$/);
      expect(prisma.posDevice.upsert).toHaveBeenCalled();
      expect(adminAuth.record).toHaveBeenCalledWith(7, '1.1.1.1', null, prisma);
      // 실패 횟수가 없으면 계정 행을 쓰지 않는다
      expect(prisma.adminAccount.update).not.toHaveBeenCalled();
    });

    it('성공하면 쌓인 실패 횟수를 지우고 수정 일시는 바꾸지 않는다', async () => {
      adminAuth.confirmUnderLock.mockResolvedValue({
        kind: 'ok',
        current: { ...current, failedLoginCount: 3 },
      });
      await service.erpLogin(DTO, null);
      expect(prisma.adminAccount.update).toHaveBeenCalledWith({
        where: { adminAccountId: 7 },
        data: {
          failedLoginCount: 0,
          lockExpiresAt: null,
          updatedAt: current.updatedAt,
        },
      });
    });

    it.each([
      ['invalid', 401, 'INVALID_CREDENTIALS'],
      ['inactive', 403, 'ACCOUNT_UNAVAILABLE'],
    ])('계정 확인이 %s 이면 %i %s', async (kind, statusCode, code) => {
      adminAuth.verifyCredentials.mockResolvedValue({ kind });
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        statusCode,
        code,
      });
      expect(sessions.issue).not.toHaveBeenCalled();
    });

    it('잠겨 있으면 429 LOGIN_LOCKED 와 풀리는 시각', async () => {
      const lockExpiresAt = new Date('2026-12-23T05:10:00.000Z');
      adminAuth.verifyCredentials.mockResolvedValue({
        kind: 'locked',
        lockExpiresAt,
      });
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        statusCode: 429,
        code: 'LOGIN_LOCKED',
        lockExpiresAt,
      });
    });

    it.each([
      ['임시 비밀번호로 맞았으면', { kind: 'temporary' }, false],
      ['강제 변경 대상이면', { kind: 'own' }, true],
    ])(
      '%s 403 PASSWORD_CHANGE_REQUIRED',
      async (_, verified, isPasswordChangeRequired) => {
        adminAuth.verifyCredentials.mockResolvedValue({
          kind: 'ok',
          account: { ...account, isPasswordChangeRequired },
          verified,
        });
        await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
          statusCode: 403,
          code: 'PASSWORD_CHANGE_REQUIRED',
        });
        expect(sessions.issue).not.toHaveBeenCalled();
      },
    );

    it('관리하지 않는 점포는 403 STORE_NOT_MANAGED', async () => {
      scope.canManageStore.mockResolvedValue(false);
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        statusCode: 403,
        code: 'STORE_NOT_MANAGED',
      });
    });

    it('폐점 점포도 같은 403', async () => {
      prisma.store.findFirst.mockResolvedValue({
        ...store,
        storeStatusCode: 'CLOSED',
      });
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        statusCode: 403,
        code: 'STORE_NOT_MANAGED',
      });
      expect(sessions.issue).not.toHaveBeenCalled();
    });

    it('없는 점포코드도 같은 403', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        code: 'STORE_NOT_MANAGED',
      });
      expect(scope.canManageStore).not.toHaveBeenCalled();
    });

    it('확인하는 사이 잠기면 429', async () => {
      adminAuth.confirmUnderLock.mockResolvedValue({
        kind: 'locked',
        lockExpiresAt: new Date(),
      });
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        code: 'LOGIN_LOCKED',
      });
      expect(sessions.issue).not.toHaveBeenCalled();
    });
  });

  describe('erpLogin — 잠금 뒤 재확인', () => {
    it.each([
      [{ kind: 'locked', lockExpiresAt: new Date() }, 'LOGIN_LOCKED', 'LOCKED'],
      [{ kind: 'inactive' }, 'ACCOUNT_UNAVAILABLE', 'INACTIVE'],
      [{ kind: 'gone' }, 'INVALID_CREDENTIALS', 'WITHDRAWN'],
      [{ kind: 'stale' }, 'INVALID_CREDENTIALS', 'PASSWORD_MISMATCH'],
    ])(
      '%j 이면 %s, 로그인 이력에 %s 를 트랜잭션 밖에서 남긴다',
      async (confirmed, code, reason) => {
        adminAuth.confirmUnderLock.mockResolvedValue(confirmed);
        await expect(
          body(service.erpLogin(DTO, '1.1.1.1')),
        ).resolves.toMatchObject({ code });
        expect(adminAuth.record.mock.calls).toEqual([[7, '1.1.1.1', reason]]);
        expect(sessions.issue).not.toHaveBeenCalled();
      },
    );

    it('그 사이 강제 변경 대상이 되면 403 — 로그인 이력은 남기지 않는다', async () => {
      adminAuth.confirmUnderLock.mockResolvedValue({
        kind: 'ok',
        current: { ...current, isPasswordChangeRequired: true },
      });
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        statusCode: 403,
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
      expect(sessions.issue).not.toHaveBeenCalled();
      expect(adminAuth.record).not.toHaveBeenCalled();
    });
  });

  describe('erpLogin — 점포 행 잠금 뒤 재확인', () => {
    it('관리자 행을 잠근 뒤에 점포 행을 잠근다', async () => {
      await service.erpLogin(DTO, null);
      expect(
        adminAuth.confirmUnderLock.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.$queryRaw.mock.invocationCallOrder[0]);
      const [[sql, storeId]] = prisma.$queryRaw.mock.calls as [
        [TemplateStringsArray, number],
      ];
      expect(sql.join('?')).toContain('FOR SHARE');
      expect(storeId).toBe(5);
    });

    it.each([
      ['폐점', [{ storeStatusCode: 'CLOSED', isDeleted: false }]],
      ['삭제', [{ storeStatusCode: 'OPEN', isDeleted: true }]],
    ])('그 사이 %s 되면 403 이고 접속을 만들지 않는다', async (_, rows) => {
      prisma.$queryRaw.mockResolvedValue(rows);
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        statusCode: 403,
        code: 'STORE_NOT_MANAGED',
      });
      expect(sessions.issue).not.toHaveBeenCalled();
      expect(prisma.posDevice.upsert).not.toHaveBeenCalled();
      expect(adminAuth.record).not.toHaveBeenCalled();
    });
  });

  it.each([
    [undefined, undefined, ''],
    ['POS-1', 'POS-1', 'POS-1'],
  ])(
    'PC 이름 %s — 보냈을 때만 고친다',
    async (deviceName, updated, created) => {
      await service.erpLogin({ ...DTO, deviceName }, null);
      const [[args]] = prisma.posDevice.upsert.mock.calls as [
        { create: { deviceName: string }; update: { deviceName?: string } },
      ][];
      expect(args.update.deviceName).toBe(updated);
      expect(args.create.deviceName).toBe(created);
    },
  );

  describe('erpLogin — 교착', () => {
    const deadlock = () =>
      new Prisma.PrismaClientKnownRequestError(
        'Raw query failed. Code: `40P01`. Message: `deadlock detected`',
        { code: 'P2010', clientVersion: '7' },
      );

    it('로그인 트랜잭션이 교착으로 되돌려지면 판정부터 한 번 다시 한다', async () => {
      prisma.$transaction.mockRejectedValueOnce(deadlock());
      adminAuth.confirmUnderLock.mockResolvedValue({ kind: 'inactive' });
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        code: 'ACCOUNT_UNAVAILABLE',
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(adminAuth.record.mock.calls).toEqual([[7, null, 'INACTIVE']]);
    });

    it.each([
      ['두 번 다 교착', deadlock()],
      [
        '트랜잭션 시간 초과',
        new Prisma.PrismaClientKnownRequestError('timeout', {
          code: 'P2028',
          clientVersion: '7',
        }),
      ],
    ])('%s이면 로그인 문구의 409 LOGIN_BUSY', async (_, error) => {
      prisma.$transaction.mockRejectedValue(error);
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        statusCode: 409,
        code: 'LOGIN_BUSY',
        message:
          '다른 처리와 겹쳐 로그인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
      });
      expect(adminAuth.record).not.toHaveBeenCalled();
    });
  });

  it('로그인 IP 를 계정 판정에 넘긴다', async () => {
    await service.erpLogin(DTO, '1.1.1.1');
    expect(adminAuth.verifyCredentials).toHaveBeenCalledWith(
      DTO.loginId,
      DTO.password,
      '1.1.1.1',
    );
  });

  it('지난 잠금 시각은 성공하면 비운다', async () => {
    adminAuth.confirmUnderLock.mockResolvedValue({
      kind: 'ok',
      current: { ...current, lockExpiresAt: new Date(Date.now() - 1) },
    });
    await service.erpLogin(DTO, null);
    expect(prisma.adminAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          failedLoginCount: 0,
          lockExpiresAt: null,
          updatedAt: current.updatedAt,
        },
      }),
    );
  });

  describe('logout', () => {
    const user = {
      type: 'store' as const,
      storeId: 5,
      sid: 9,
      accountKind: 'ERP' as const,
      adminAccountId: 7,
    };
    const pc = {
      storeId: 5,
      deviceUid: DTO.deviceUid,
      closedAt: null,
      lastHeartbeatAt: null,
    };
    const table = () => ({
      createMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    });
    let setting: ReturnType<typeof table>;
    let device: ReturnType<typeof table>;
    let session: ReturnType<typeof table>;

    beforeEach(() => {
      setting = table();
      device = table();
      session = table();
      setting.findUniqueOrThrow.mockResolvedValue({
        storeId: 5,
        updatedAt: current.updatedAt,
      });
      session.findUniqueOrThrow.mockResolvedValue({
        deviceUid: DTO.deviceUid,
      });
      device.findMany.mockResolvedValue([pc]);
      Object.assign(prisma, {
        pickupStoreSetting: setting,
        posDevice: device,
        posSession: session,
      });
    });

    it('PC 를 닫고 같은 트랜잭션에서 접속을 LOGOUT 사유로 끝낸다', async () => {
      await service.logout(user);

      expect(device.update).toHaveBeenCalled();
      expect(setting.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            isAcceptingOrders: false,
            lastHeartbeatAt: null,
            updatedAt: current.updatedAt,
          },
        }),
      );
      expect(sessions.revoke).toHaveBeenCalledWith(9, 'LOGOUT', prisma);
    });

    it('PC 종료 처리가 실패해도 접속은 따로 끝낸다', async () => {
      setting.findUniqueOrThrow.mockRejectedValue(new Error('timeout'));

      await expect(service.logout(user)).resolves.toBeUndefined();

      expect(sessions.revoke.mock.calls).toEqual([[9, 'LOGOUT']]);
    });

    it('PC 종료 실패는 오류 종류와 호출 위치를 기록하고 오류 문장은 넣지 않는다', async () => {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      setting.findUniqueOrThrow.mockRejectedValue(new Error('secret value'));

      await service.logout(user);

      const [message, stack] = logged.mock.calls[0] as [string, string];
      expect(message).toBe(
        '로그아웃의 PC 종료 실패 store=5 session=9 error=Error code=undefined',
      );
      expect(stack).toMatch(/^\s+at /);
      expect(`${message}${stack}`).not.toContain('secret value');
      logged.mockRestore();
    });

    it('접속만 끝내는 것도 실패하면 오류다', async () => {
      setting.findUniqueOrThrow.mockRejectedValue(new Error('timeout'));
      sessions.revoke.mockRejectedValue(new Error('db down'));

      await expect(service.logout(user)).rejects.toThrow('db down');
    });

    it('그 PC 에 더 나중의 살아 있는 접속이 있으면 PC 를 닫지 않는다', async () => {
      session.findFirst.mockResolvedValue({ posSessionId: 10 });

      await service.logout(user);

      expect(device.update).not.toHaveBeenCalled();
      expect(setting.update).not.toHaveBeenCalled();
      expect(sessions.revoke).toHaveBeenCalledWith(9, 'LOGOUT', prisma);
    });
  });

  describe('refresh', () => {
    it('계정은 삭제 · 미사용 · 탈퇴 BP 를 뺀 조건으로 읽는다', async () => {
      await service.refresh('9.secret');
      expect(prisma.adminAccount.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            adminAccountId: 7,
            isDeleted: false,
            accountStatusCode: 'ACTIVE',
            bpCode: { accountStatusCode: { not: 'WITHDRAWN' } },
          },
        }),
      );
    });

    it('만료를 밀고 새 접근 토큰을 준다 — 재발급 토큰은 null', async () => {
      const result = await service.refresh('9.secret');
      expect(sessions.extend).toHaveBeenCalledWith(9, 'ERP');
      expect(result).toMatchObject({
        accessToken: 'access',
        refreshToken: null,
        refreshTokenExpiresAt: '2026-12-23T17:00:00.000+09:00',
        store: { storeId: 5 },
      });
    });

    it.each([
      ['폐점한', { ...store, storeStatusCode: 'CLOSED' }],
      ['삭제한', { ...store, isDeleted: true }],
    ])('%s 점포면 세션을 끝내고 401', async (_, found) => {
      prisma.store.findUnique.mockResolvedValue(found);
      await expect(body(service.refresh('9.secret'))).resolves.toMatchObject({
        statusCode: 401,
        code: 'SESSION_EXPIRED',
      });
      expect(sessions.revoke).toHaveBeenCalledWith(9, 'STORE_CLOSED');
      expect(sessions.extend).not.toHaveBeenCalled();
    });

    it.each([
      [
        '미사용 · 탈퇴 계정',
        () => prisma.adminAccount.findFirst,
        null,
        'ACCOUNT_UNAVAILABLE',
      ],
      [
        '비밀번호 변경 대상',
        () => prisma.adminAccount.findFirst,
        { name: '홍길동', roleTypeCode: 'BM', isPasswordChangeRequired: true },
        'PASSWORD_CHANGED',
      ],
      [
        '관리 점포에서 제외',
        () => scope.canManageStore,
        false,
        'STORE_NOT_MANAGED',
      ],
    ])('ERP 세션은 %s 면 끝내고 401', async (_, mock, value, reason) => {
      mock().mockResolvedValue(value);
      await expect(body(service.refresh('9.secret'))).resolves.toMatchObject({
        code: 'SESSION_EXPIRED',
      });
      expect(sessions.revoke).toHaveBeenCalledWith(9, reason);
    });
  });
});
