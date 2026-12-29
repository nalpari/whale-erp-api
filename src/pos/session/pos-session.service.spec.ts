import { createHash } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PosSessionService } from './pos-session.service';

const HOUR = 3_600_000;
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

describe('PosSessionService', () => {
  let prisma: {
    posSession: {
      create: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      updateMany: jest.Mock;
    };
  };
  let service: PosSessionService;

  const row = (over: Record<string, unknown> = {}) => ({
    posSessionId: 9,
    storeId: 5,
    deviceUid: 'uid',
    accountKind: 'ERP',
    adminAccountId: 3,
    refreshTokenHash: sha('secret'),
    revokedAt: null,
    expiresAt: new Date(Date.now() + HOUR),
    ...over,
  });

  beforeEach(() => {
    prisma = {
      posSession: {
        create: jest.fn().mockResolvedValue({ posSessionId: 9 }),
        findUnique: jest.fn().mockResolvedValue(row()),
        findFirst: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    service = new PosSessionService(prisma as unknown as PrismaService);
  });

  it.each([
    ['ERP', null, HOUR],
    ['ERP', '12345', 30 * 24 * HOUR],
    ['STORE', null, 30 * 24 * HOUR],
  ] as const)(
    '%s 세션(토스 가맹점 %s)은 마지막 사용부터 정해진 시간 뒤에 끝난다',
    async (accountKind, tossMerchantId, lifetime) => {
      const before = Date.now();
      const issued = await service.issue(prisma as never, {
        storeId: 5,
        deviceUid: 'uid',
        accountKind,
        adminAccountId: accountKind === 'ERP' ? 3 : null,
        tossMerchantId,
      });
      expect(prisma.posSession.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ tossMerchantId }) as unknown,
        }),
      );
      expect(issued.expiresAt.getTime() - before).toBeGreaterThanOrEqual(
        lifetime,
      );
      expect(issued.expiresAt.getTime() - before).toBeLessThan(lifetime + 5000);

      const extended = await service.extend(9, { accountKind, tossMerchantId });
      expect(extended.getTime() - before).toBeGreaterThanOrEqual(lifetime);
      expect(extended.getTime() - before).toBeLessThan(lifetime + 5000);
    },
  );

  it('갱신 토큰은 <세션 id>.<무작위> 이고 DB 에는 해시만 저장한다', async () => {
    const { refreshToken } = await service.issue(prisma as never, {
      storeId: 5,
      deviceUid: 'uid',
      accountKind: 'ERP',
      adminAccountId: 3,
    });
    const [id, secret] = refreshToken.split('.');
    expect(id).toBe('9');
    expect(secret).toHaveLength(43);
    const calls = prisma.posSession.create.mock.calls as [
      { data: { refreshTokenHash: string } },
    ][];
    expect(calls[0][0].data.refreshTokenHash).toBe(sha(secret));
  });

  it('살아 있는 토큰의 세션을 찾는다', async () => {
    await expect(service.find('9.secret')).resolves.toMatchObject({
      posSessionId: 9,
      storeId: 5,
    });
  });

  it.each([
    ['비밀 값이 다르면', '9.other', {}],
    ['종료됐으면', '9.secret', { revokedAt: new Date() }],
    ['만료됐으면', '9.secret', { expiresAt: new Date(Date.now() - 1) }],
    ['뒤에 조각이 더 있으면', '9.secret.x', {}],
    ['id 가 숫자가 아니면', 'x.secret', {}],
    ['id 가 범위 밖이면', '99999999999.secret', {}],
  ])('%s 401', async (_, token, over) => {
    prisma.posSession.findUnique.mockResolvedValue(row(over));
    await expect(service.find(token)).rejects.toThrow(UnauthorizedException);
  });

  it('연장은 종료 · 만료된 접속을 되살리지 않는다', async () => {
    await service.extend(9, { accountKind: 'ERP', tossMerchantId: null });
    expect(prisma.posSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          posSessionId: 9,
          revokedAt: null,
          expiresAt: { gt: expect.any(Date) as Date },
        },
      }),
    );
  });

  it('종료는 이미 종료된 접속의 시각 · 사유를 덮지 않는다', async () => {
    await service.revoke(9, 'LOGOUT');
    expect(prisma.posSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { posSessionId: 9, revokedAt: null },
      }),
    );
  });

  it('가드의 접속 확인은 점포 · 종료 · 만료를 함께 본다', async () => {
    await service.findActive(9, 5);
    expect(prisma.posSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          posSessionId: 9,
          storeId: 5,
          revokedAt: null,
          expiresAt: { gt: expect.any(Date) as Date },
        },
      }),
    );
  });

  it('갱신하는 사이 종료된 세션은 401', async () => {
    prisma.posSession.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.extend(9, { accountKind: 'ERP', tossMerchantId: null }),
    ).rejects.toThrow(UnauthorizedException);
  });
});
