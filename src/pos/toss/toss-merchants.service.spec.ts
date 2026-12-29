import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminScopeService } from '../../admin-scope/admin-scope.service';
import {
  ACCESS_DENIED_MESSAGE,
  ACCOUNT_UNAVAILABLE_MESSAGE,
} from '../../auth/access-messages';
import { PrismaService } from '../../prisma/prisma.service';
import { PosTossMerchantsService } from './toss-merchants.service';

describe('PosTossMerchantsService', () => {
  let service: PosTossMerchantsService;
  let scope: { platformAdminAccess: jest.Mock };
  let tx: {
    $queryRaw: jest.Mock;
    posSession: { updateMany: jest.Mock };
    posTossMerchant: { delete: jest.Mock };
  };

  beforeEach(async () => {
    scope = { platformAdminAccess: jest.fn().mockResolvedValue('allowed') };
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ storeId: 5 }]),
      posSession: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      posTossMerchant: { delete: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn((run: (t: typeof tx) => Promise<unknown>) =>
        run(tx),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        PosTossMerchantsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminScopeService, useValue: scope },
      ],
    }).compile();
    service = moduleRef.get(PosTossMerchantsService);
  });

  it('연결을 삭제하고 그 가맹점의 살아 있는 접속을 TOSS_MERCHANT_UNLINKED 로 끝낸다', async () => {
    await service.unlink(1, '12345');
    expect(tx.posSession.updateMany).toHaveBeenCalledWith({
      where: { tossMerchantId: '12345', revokedAt: null },
      data: {
        revokedAt: expect.any(Date) as unknown,
        revokeReason: 'TOSS_MERCHANT_UNLINKED',
      },
    });
    expect(tx.posTossMerchant.delete).toHaveBeenCalledWith({
      where: { tossMerchantId: '12345' },
    });
    // 접속을 먼저 끝낸다 — 행을 지우면 외래키가 toss_merchant_id 를 NULL 로 만들어 찾을 수 없다
    expect(tx.posSession.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.posTossMerchant.delete.mock.invocationCallOrder[0],
    );
  });

  it('연결이 없으면 404', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.unlink(1, '12345')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.posTossMerchant.delete).not.toHaveBeenCalled();
  });

  it.each(['abc', '', '1'.repeat(21), '12 3'])(
    '가맹점 ID 모양이 아니면(%s) 조회 없이 404',
    async (id) => {
      await expect(service.unlink(1, id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    },
  );

  it('플랫폼 관리자가 아니면 403 접근 권한 문구', async () => {
    scope.platformAdminAccess.mockResolvedValue('denied');
    await expect(service.unlink(1, '12345')).rejects.toEqual(
      new ForbiddenException(ACCESS_DENIED_MESSAGE),
    );
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('사용할 수 없는 계정이면 403 계정 문구', async () => {
    scope.platformAdminAccess.mockResolvedValue('unavailable');
    await expect(service.unlink(1, '12345')).rejects.toEqual(
      new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE),
    );
  });
});
