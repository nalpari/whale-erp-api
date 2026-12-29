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
    bpCodeId: 3,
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
        tossMerchantId: null,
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

    it('교착 · 시간 초과가 아닌 HTTP 오류는 LOGIN_BUSY 로 바꾸지 않는다', async () => {
      prisma.$transaction.mockRejectedValue(
        new HttpException({ statusCode: 403, code: 'X' }, 403),
      );
      await expect(body(service.erpLogin(DTO, null))).resolves.toMatchObject({
        statusCode: 403,
        code: 'X',
      });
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

    it('토스 플러그인 접속은 PC 를 건드리지 않고 접속만 끝낸다 — 기기 ID 가 매장 PC 와 겹쳐도', async () => {
      await service.logout({
        type: 'toss',
        storeId: 5,
        sid: 9,
        adminAccountId: 7,
        tossMerchantId: '12345',
      });

      expect(device.findMany).not.toHaveBeenCalled();
      expect(device.update).not.toHaveBeenCalled();
      expect(setting.update).not.toHaveBeenCalled();
      expect(sessions.revoke).toHaveBeenCalledWith(9, 'LOGOUT');
    });

    it('더 나중 접속을 볼 때 토스 플러그인 접속은 세지 않는다', async () => {
      await service.logout(user);
      const [[args]] = session.findFirst.mock.calls as [
        [{ where: Record<string, unknown> }],
      ];
      expect(args.where).toMatchObject({ tossMerchantId: null });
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
      expect(sessions.extend).toHaveBeenCalledWith(9, {
        accountKind: 'ERP',
        tossMerchantId: null,
      });
      expect(result).toMatchObject({
        accessToken: 'access',
        refreshToken: null,
        refreshTokenExpiresAt: '2026-12-23T17:00:00.000+09:00',
        store: { storeId: 5 },
        tossMerchant: null,
      });
    });

    it('토스 플러그인 접속인데 가맹점이 다른 점포로 옮겨졌으면 접속을 끝내고 401', async () => {
      sessions.find.mockResolvedValue({
        posSessionId: 9,
        storeId: 5,
        accountKind: 'ERP',
        adminAccountId: 7,
        tossMerchantId: '12345',
      });
      Object.assign(prisma, {
        posTossMerchant: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ storeId: 8, firstSaleAt: null }),
        },
      });
      await expect(body(service.refresh('9.secret'))).resolves.toMatchObject({
        statusCode: 401,
        code: 'SESSION_EXPIRED',
      });
      expect(sessions.revoke).toHaveBeenCalledWith(9, 'TOSS_MERCHANT_RELINKED');
      expect(sessions.extend).not.toHaveBeenCalled();
    });

    it('토스 플러그인 접속이면 그 가맹점의 매출 여부를 싣는다', async () => {
      sessions.find.mockResolvedValue({
        posSessionId: 9,
        storeId: 5,
        accountKind: 'ERP',
        adminAccountId: 7,
        tossMerchantId: '12345',
      });
      Object.assign(prisma, {
        posTossMerchant: {
          findUnique: jest.fn().mockResolvedValue({
            storeId: 5,
            firstSaleAt: new Date('2026-12-29T01:00:00Z'),
          }),
        },
      });
      const result = await service.refresh('9.secret');
      expect(result.tossMerchant).toEqual({
        tossMerchantId: '12345',
        hasSales: true,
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

  describe('tossLogin', () => {
    const TOSS = {
      loginId: 'bpmaster1',
      password: 'pw',
      deviceUid: '0f8fad5b-d9cb-469f-a165-70867728950e',
      tossMerchantId: '12345',
      tossBusinessNumber: '123-45-67890',
      tossMerchantName: '힘이나커피 강남점',
    };
    let toss: {
      findUnique: jest.Mock;
      createMany: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      updateMany: jest.Mock;
    };
    let full: typeof prisma & {
      posTossMerchant: typeof toss;
      posSession: { updateMany: jest.Mock };
      store: typeof prisma.store & { findMany: jest.Mock };
      storeBusinessProfile: { findUnique: jest.Mock };
    };
    let manageable: jest.Mock;
    /** 접속을 만드는 트랜잭션에서 FOR UPDATE 로 다시 읽는 연결 행 */
    let locked: { storeId: number; firstSaleAt: Date | null };

    beforeEach(() => {
      locked = { storeId: 5, firstSaleAt: null };
      prisma.$queryRaw.mockImplementation((sql: TemplateStringsArray) =>
        Promise.resolve(
          sql.join('?').includes('pos_toss_merchants')
            ? [locked]
            : [{ storeStatusCode: 'OPEN', isDeleted: false }],
        ),
      );
      toss = {
        findUnique: jest.fn().mockResolvedValue(null),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ storeId: 5, firstSaleAt: null }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      };
      full = Object.assign(prisma, {
        posTossMerchant: toss,
        posSession: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        store: {
          ...prisma.store,
          findMany: jest.fn().mockResolvedValue([store]),
        },
        storeBusinessProfile: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ bizRegistrationNumber: '1234567890' }),
        },
      });
      manageable = jest.fn().mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [
          { storeId: 5, storeStatusCode: 'OPEN' },
          { storeId: 6, storeStatusCode: 'CLOSED' },
        ],
      });
      Object.assign(scope, { getManageableStores: manageable });
    });

    it('사업자등록번호가 같은 관리 점포가 하나면 그 점포로 로그인하고 연결을 기록한다', async () => {
      const result = await service.tossLogin(TOSS, '1.1.1.1');

      // 폐점 점포는 후보에서 뺀다
      expect(full.store.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            storeId: { in: [5] },
            isDeleted: false,
            businessProfile: { bizRegistrationNumber: '1234567890' },
          },
        }),
      );
      expect(toss.createMany).toHaveBeenCalledWith({
        data: [
          {
            tossMerchantId: '12345',
            storeId: 5,
            businessNumber: '1234567890',
            merchantName: '힘이나커피 강남점',
            linkedBy: 7,
          },
        ],
        skipDuplicates: true,
      });
      // 토스 플러그인 접속은 가맹점을 기록한다 — 마지막 사용 + 30일, 매출 보고의 대상
      expect(sessions.issue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          accountKind: 'ERP',
          tossMerchantId: '12345',
        }),
      );
      expect(result.store).toEqual({
        storeId: 5,
        storeCode: 'ST000123',
        storeName: '강남점',
      });
      // 화면이 점포 변경을 보일지 정하는 값
      expect(result.tossMerchant).toEqual({
        tossMerchantId: '12345',
        hasSales: false,
      });
    });

    it('매출이 기록된 가맹점이면 응답의 hasSales 가 true 다', async () => {
      toss.findUnique
        .mockResolvedValueOnce({
          storeId: 5,
          firstSaleAt: new Date('2026-12-29T01:00:00Z'),
        })
        .mockResolvedValueOnce({
          firstSaleAt: new Date('2026-12-29T01:00:00Z'),
        });
      const result = await service.tossLogin(TOSS, null);
      expect(result.tossMerchant).toEqual({
        tossMerchantId: '12345',
        hasSales: true,
      });
    });

    it('같은 번호 점포가 여럿이면 409 STORE_SELECTION_REQUIRED 와 후보를 준다', async () => {
      full.store.findMany.mockResolvedValue([
        store,
        { ...store, storeId: 8, storeCode: 'ST000124', name: '역삼점' },
      ]);
      expect(await body(service.tossLogin(TOSS, null))).toMatchObject({
        statusCode: 409,
        code: 'STORE_SELECTION_REQUIRED',
        stores: [
          { storeCode: 'ST000123', storeName: '강남점' },
          { storeCode: 'ST000124', storeName: '역삼점' },
        ],
      });
      expect(sessions.issue).not.toHaveBeenCalled();
    });

    it('같은 번호 관리 점포가 없으면 403 BUSINESS_NUMBER_MISMATCH', async () => {
      full.store.findMany.mockResolvedValue([]);
      expect(await body(service.tossLogin(TOSS, null))).toMatchObject({
        statusCode: 403,
        code: 'BUSINESS_NUMBER_MISMATCH',
      });
    });

    it('점포코드를 주면 그 점포의 사업자등록번호가 같아야 한다', async () => {
      full.storeBusinessProfile.findUnique.mockResolvedValue({
        bizRegistrationNumber: '9999999999',
      });
      expect(
        await body(service.tossLogin({ ...TOSS, storeCode: 'st000123' }, null)),
      ).toMatchObject({ statusCode: 403, code: 'BUSINESS_NUMBER_MISMATCH' });
      expect(sessions.issue).not.toHaveBeenCalled();
    });

    it('이미 연결된 가맹점은 그 점포로 로그인하고 사업자등록번호를 다시 보지 않는다', async () => {
      toss.findUnique.mockResolvedValue({ storeId: 5, firstSaleAt: null });
      full.storeBusinessProfile.findUnique.mockResolvedValue({
        bizRegistrationNumber: '9999999999',
      });
      const result = await service.tossLogin(TOSS, null);
      // 삭제된 점포도 읽어 BP 를 비교한다 — 로그인은 assertManaged 가 막는다
      expect(prisma.store.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { storeId: 5 } }),
      );
      expect(full.store.findMany).not.toHaveBeenCalled();
      expect(result.store.storeId).toBe(5);
    });

    describe('연결된 점포와 다른 점포코드', () => {
      const other = {
        ...store,
        storeId: 8,
        storeCode: 'ST000124',
        name: '역삼점',
      };
      const LINK = {
        storeId: 5,
        firstSaleAt: null,
        businessNumber: '1234567890',
      };

      beforeEach(() => {
        toss.findUnique.mockResolvedValue(LINK);
        prisma.store.findUnique.mockResolvedValue(store);
        prisma.store.findFirst.mockResolvedValue(other);
      });

      it('매출이 없으면 새 점포로 옮기고 그 가맹점의 다른 접속을 끝낸다', async () => {
        const result = await service.tossLogin(
          { ...TOSS, storeCode: 'ST000124' },
          null,
        );
        expect(full.storeBusinessProfile.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({ where: { storeId: 8 } }),
        );
        expect(toss.updateMany).toHaveBeenCalledWith({
          where: { tossMerchantId: '12345', storeId: 5, firstSaleAt: null },
          data: expect.objectContaining({
            storeId: 8,
            merchantName: '힘이나커피 강남점',
            linkedBy: 7,
          }) as unknown,
        });
        expect(full.posSession.updateMany).toHaveBeenCalledWith({
          where: { tossMerchantId: '12345', revokedAt: null },
          data: {
            revokedAt: expect.any(Date) as unknown,
            revokeReason: 'TOSS_MERCHANT_RELINKED',
          },
        });
        expect(result.store.storeId).toBe(8);
      });

      it('연결 때와 다른 사업자등록번호로는 옮기지 않는다 — 403 BUSINESS_NUMBER_MISMATCH', async () => {
        // 다른 BP 가 자기 점포 번호를 보내 남의 가맹점을 가져가지 못하게 한다
        full.storeBusinessProfile.findUnique.mockResolvedValue({
          bizRegistrationNumber: '9999999999',
        });
        expect(
          await body(
            service.tossLogin(
              {
                ...TOSS,
                tossBusinessNumber: '999-99-99999',
                storeCode: 'ST000124',
              },
              null,
            ),
          ),
        ).toMatchObject({ statusCode: 403, code: 'BUSINESS_NUMBER_MISMATCH' });
        expect(toss.updateMany).not.toHaveBeenCalled();
        expect(sessions.issue).not.toHaveBeenCalled();
      });

      it('다른 BP 의 점포로는 옮기지 않는다 — 409 TOSS_MERCHANT_LINKED', async () => {
        prisma.store.findFirst.mockResolvedValue({ ...other, bpCodeId: 4 });
        expect(
          await body(
            service.tossLogin({ ...TOSS, storeCode: 'ST000124' }, null),
          ),
        ).toMatchObject({ statusCode: 409, code: 'TOSS_MERCHANT_LINKED' });
        expect(toss.updateMany).not.toHaveBeenCalled();
      });

      it('연결된 점포가 삭제됐어도 다른 BP 의 점포로는 옮기지 않는다', async () => {
        prisma.store.findUnique.mockResolvedValue({
          ...store,
          isDeleted: true,
        });
        prisma.store.findFirst.mockResolvedValue({ ...other, bpCodeId: 4 });
        expect(
          await body(
            service.tossLogin({ ...TOSS, storeCode: 'ST000124' }, null),
          ),
        ).toMatchObject({ statusCode: 409, code: 'TOSS_MERCHANT_LINKED' });
        expect(toss.updateMany).not.toHaveBeenCalled();
      });

      it('상호명을 보내지 않으면 저장된 상호를 그대로 둔다', async () => {
        const noName = { ...TOSS, tossMerchantName: undefined };
        await service.tossLogin({ ...noName, storeCode: 'ST000124' }, null);
        const [[args]] = toss.updateMany.mock.calls as [
          [{ data: Record<string, unknown> }],
        ];
        expect(args.data).not.toHaveProperty('merchantName');
      });

      it('옛 점포를 관리하지 않으면 옮기지 않는다 — 같은 BP 라도 남의 점포 접속을 끊지 못하게', async () => {
        scope.canManageStore.mockImplementation((_: number, storeId: number) =>
          Promise.resolve(storeId !== 5),
        );
        expect(
          await body(
            service.tossLogin({ ...TOSS, storeCode: 'ST000124' }, null),
          ),
        ).toMatchObject({ statusCode: 409, code: 'TOSS_MERCHANT_LINKED' });
        expect(toss.updateMany).not.toHaveBeenCalled();
      });

      it('옛 점포가 삭제됐으면 관리 여부를 보지 않고 같은 BP 점포로 옮긴다', async () => {
        prisma.store.findUnique.mockResolvedValue({
          ...store,
          isDeleted: true,
        });
        scope.canManageStore.mockImplementation((_: number, storeId: number) =>
          Promise.resolve(storeId !== 5),
        );
        const result = await service.tossLogin(
          { ...TOSS, storeCode: 'ST000124' },
          null,
        );
        expect(result.store.storeId).toBe(8);
      });

      it('상호명 null 은 보내지 않은 것과 같다 — 저장된 상호를 유지한다', async () => {
        await service.tossLogin(
          {
            ...TOSS,
            storeCode: 'ST000124',
            tossMerchantName: null as unknown as string,
          },
          null,
        );
        const [[args]] = toss.updateMany.mock.calls as [
          [{ data: Record<string, unknown> }],
        ];
        expect(args.data).not.toHaveProperty('merchantName');
      });

      it('매출이 있으면 409 TOSS_MERCHANT_HAS_SALES', async () => {
        toss.findUnique.mockResolvedValue({
          ...LINK,
          firstSaleAt: new Date('2026-12-29T01:00:00Z'),
        });
        expect(
          await body(
            service.tossLogin({ ...TOSS, storeCode: 'ST000124' }, null),
          ),
        ).toMatchObject({ statusCode: 409, code: 'TOSS_MERCHANT_HAS_SALES' });
        expect(toss.updateMany).not.toHaveBeenCalled();
        expect(sessions.issue).not.toHaveBeenCalled();
      });

      it('잠그고 다시 읽은 연결에 매출이 있으면 옮기지 않고 409 TOSS_MERCHANT_HAS_SALES', async () => {
        locked = { storeId: 5, firstSaleAt: new Date('2026-12-29T01:00:00Z') };
        expect(
          await body(
            service.tossLogin({ ...TOSS, storeCode: 'ST000124' }, null),
          ),
        ).toMatchObject({ statusCode: 409, code: 'TOSS_MERCHANT_HAS_SALES' });
        expect(toss.updateMany).not.toHaveBeenCalled();
        expect(full.posSession.updateMany).not.toHaveBeenCalled();
        expect(sessions.issue).not.toHaveBeenCalled();
      });
    });

    it('확인하는 사이 다른 점포에 먼저 연결됐으면 접속을 만들지 않고 409', async () => {
      locked = { storeId: 99, firstSaleAt: null };
      expect(await body(service.tossLogin(TOSS, null))).toMatchObject({
        statusCode: 409,
        code: 'TOSS_MERCHANT_LINKED',
      });
      expect(sessions.issue).not.toHaveBeenCalled();
    });

    it('연결이 없던 가맹점이 잠그는 사이 다른 점포에 연결됐으면 점포코드가 있어도 옮기지 않는다', async () => {
      // 처음 연결하려던 요청이 점포 변경 검사(저장 번호 · 같은 BP)를 건너뛰고 남의 연결을 가져가지 못하게
      locked = { storeId: 99, firstSaleAt: null };
      expect(
        await body(service.tossLogin({ ...TOSS, storeCode: 'ST000123' }, null)),
      ).toMatchObject({ statusCode: 409, code: 'TOSS_MERCHANT_LINKED' });
      expect(toss.updateMany).not.toHaveBeenCalled();
      expect(full.posSession.updateMany).not.toHaveBeenCalled();
      expect(sessions.issue).not.toHaveBeenCalled();
    });

    it('연결된 점포로 로그인하는 사이 연결이 옮겨졌으면 되돌리지 않고 409', async () => {
      toss.findUnique.mockResolvedValue({
        storeId: 5,
        firstSaleAt: null,
        businessNumber: '1234567890',
      });
      locked = { storeId: 8, firstSaleAt: null };
      expect(
        await body(service.tossLogin({ ...TOSS, storeCode: 'ST000123' }, null)),
      ).toMatchObject({ statusCode: 409, code: 'TOSS_MERCHANT_LINKED' });
      expect(toss.updateMany).not.toHaveBeenCalled();
    });

    it('잠그는 사이 연결 행이 삭제됐으면 409', async () => {
      prisma.$queryRaw.mockImplementation((sql: TemplateStringsArray) =>
        Promise.resolve(
          sql.join('?').includes('pos_toss_merchants')
            ? []
            : [{ storeStatusCode: 'OPEN', isDeleted: false }],
        ),
      );
      expect(await body(service.tossLogin(TOSS, null))).toMatchObject({
        statusCode: 409,
        code: 'TOSS_MERCHANT_LINKED',
      });
      expect(sessions.issue).not.toHaveBeenCalled();
    });

    it('접근 토큰 종류는 toss 다 — 매장 프로그램 경로를 열지 않게', async () => {
      await service.tossLogin(TOSS, null);
      expect(jwt.signAsync).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'toss', sub: 5 }),
      );
    });

    it('매장 PC 로 등록하지 않는다 — 로그아웃이 점포의 주문받기를 끄지 않게', async () => {
      await service.tossLogin(TOSS, null);
      expect(prisma.posDevice.upsert).not.toHaveBeenCalled();
      expect(sessions.issue).toHaveBeenCalled();
    });

    it('점포코드 null 은 보내지 않은 것과 같다', async () => {
      const result = await service.tossLogin(
        { ...TOSS, storeCode: null as unknown as string },
        null,
      );
      expect(result.store.storeId).toBe(5);
    });

    it('비밀번호가 틀리면 점포 · 연결을 보기 전에 401', async () => {
      adminAuth.verifyCredentials.mockResolvedValue({ kind: 'invalid' });
      expect(await body(service.tossLogin(TOSS, null))).toMatchObject({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
      });
      expect(toss.findUnique).not.toHaveBeenCalled();
    });
  });
});
