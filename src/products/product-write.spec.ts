import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { productWrite } from './product-parts';

describe('productWrite', () => {
  const setup = (failure?: Error) => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const $transaction = jest.fn((work: (t: unknown) => unknown) =>
      failure ? Promise.reject(failure) : work(tx),
    );
    return { tx, prisma: { $transaction } as unknown as PrismaService };
  };
  const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '7' });

  it('products 잠금 → BP 행 공유 잠금 → 할 일 순서다 — 탈퇴가 BP 행부터 잠근다', async () => {
    const { tx, prisma } = setup();
    const work = jest.fn().mockResolvedValue('끝');
    await expect(productWrite(prisma, 7, work)).resolves.toBe('끝');
    const order = [tx.$executeRaw, tx.$queryRaw, work].map(
      (f) => f.mock.invocationCallOrder[0],
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('시간을 넘기면 503, 다른 오류는 그대로', async () => {
    await expect(
      productWrite(setup(prismaError('P2028')).prisma, 7, jest.fn()),
    ).rejects.toMatchObject({ status: 503 });
    const other = prismaError('P2003');
    await expect(productWrite(setup(other).prisma, 7, jest.fn())).rejects.toBe(
      other,
    );
  });
});
