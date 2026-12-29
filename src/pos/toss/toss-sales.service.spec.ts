import type { PrismaService } from '../../prisma/prisma.service';
import { PosTossSalesService } from './toss-sales.service';

/** 토스 POS 매출 보고 — 첫 매출 시각이 기록된 가맹점은 점포를 바꿀 수 없다. */
describe('PosTossSalesService', () => {
  let prisma: {
    posSession: { findUnique: jest.Mock };
    posTossMerchant: { updateMany: jest.Mock; findUnique: jest.Mock };
  };
  let service: PosTossSalesService;

  beforeEach(() => {
    prisma = {
      posSession: {
        findUnique: jest.fn().mockResolvedValue({ tossMerchantId: '12345' }),
      },
      posTossMerchant: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn(),
      },
    };
    service = new PosTossSalesService(prisma as unknown as PrismaService);
  });

  it('접속의 가맹점이 이 점포에 연결돼 있으면 첫 매출 시각을 한 번만 기록한다', async () => {
    await service.record({ sessionId: 9, storeId: 5 });
    expect(prisma.posSession.findUnique).toHaveBeenCalledWith({
      where: { posSessionId: 9 },
      select: { tossMerchantId: true },
    });
    expect(prisma.posTossMerchant.updateMany).toHaveBeenCalledWith({
      where: { tossMerchantId: '12345', storeId: 5, firstSaleAt: null },
      data: { firstSaleAt: expect.any(Date) as unknown },
    });
  });

  it('이미 기록됐으면 그대로 성공이다', async () => {
    prisma.posTossMerchant.updateMany.mockResolvedValue({ count: 0 });
    prisma.posTossMerchant.findUnique.mockResolvedValue({ storeId: 5 });
    await expect(
      service.record({ sessionId: 9, storeId: 5 }),
    ).resolves.toBeUndefined();
  });

  it('그 사이 가맹점이 다른 점포로 옮겨졌으면 401 — 플러그인이 다시 로그인해 다시 보고한다', async () => {
    prisma.posTossMerchant.updateMany.mockResolvedValue({ count: 0 });
    prisma.posTossMerchant.findUnique.mockResolvedValue({ storeId: 8 });
    await expect(
      service.record({ sessionId: 9, storeId: 5 }),
    ).rejects.toMatchObject({
      status: 401,
      response: { code: 'SESSION_EXPIRED' },
    });
  });

  it('토스 플러그인 접속이 아니면 403 TOSS_SESSION_REQUIRED', async () => {
    prisma.posSession.findUnique.mockResolvedValue({ tossMerchantId: null });
    await expect(
      service.record({ sessionId: 9, storeId: 5 }),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'TOSS_SESSION_REQUIRED' },
    });
    expect(prisma.posTossMerchant.updateMany).not.toHaveBeenCalled();
  });
});
