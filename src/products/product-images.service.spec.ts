import { BadRequestException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { ProductImagesService } from './product-images.service';

describe('ProductImagesService.put — 실패했을 때 올린 파일', () => {
  const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(16),
  ]);
  const storage = { put: jest.fn(), delete: jest.fn() };
  const prisma = {
    adminAccount: { findFirst: jest.fn() },
    product: { findFirst: jest.fn() },
    productImageFile: { count: jest.fn() },
    $transaction: jest.fn(),
  };
  const service = new ProductImagesService(
    prisma as unknown as PrismaService,
    storage as unknown as StorageService,
  );
  const put = () =>
    service.put(1, { bpCodeId: 7, isPlatformCaller: false }, 3, {
      buffer: PNG,
      size: PNG.length,
      originalname: 'a.png',
    });

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    prisma.adminAccount.findFirst.mockResolvedValue({
      bpCodeId: 7,
      roleTypeCode: 'BM',
      bpCode: { isPlatform: false },
    });
    prisma.product.findFirst.mockResolvedValue({ updatedAt: new Date() });
  });

  it.each([
    ['행이 없으면 지운다', 0, 1],
    ['COMMIT 뒤에 끊겨 행이 남았으면 두고', 1, 0],
  ])('%s 원래 오류를 던진다', async (_name, rows, deleted) => {
    const failure = new Error('연결 끊김');
    prisma.$transaction.mockRejectedValue(failure);
    prisma.productImageFile.count.mockResolvedValue(rows);
    await expect(put()).rejects.toBe(failure);
    expect(storage.delete).toHaveBeenCalledTimes(deleted);
  });

  it('저장소 오류는 503, 깨진 이미지의 400 은 그대로 — 행은 만들지 않는다', async () => {
    storage.put.mockRejectedValueOnce(new Error('S3'));
    await expect(put()).rejects.toMatchObject({ status: 503 });
    const broken = new BadRequestException('깨진 이미지');
    storage.put.mockRejectedValueOnce(broken);
    await expect(put()).rejects.toBe(broken);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
