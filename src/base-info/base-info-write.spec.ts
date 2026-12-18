import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { baseInfoWrite } from './base-info-caller';

describe('baseInfoWrite', () => {
  const setup = (failure?: Error) => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    const $transaction = jest.fn((work: (t: unknown) => unknown) =>
      failure ? Promise.reject(failure) : work(tx),
    );
    return { tx, prisma: { $transaction } as unknown as PrismaService };
  };
  const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '7' });

  it('BP 별 잠금 → BP 행 공유 잠금 → 할 일 순서다 — 탈퇴가 BP 행부터 잠근다', async () => {
    const { tx, prisma } = setup();
    const work = jest.fn().mockResolvedValue('끝');
    await expect(baseInfoWrite(prisma, 'products', 7, work)).resolves.toBe(
      '끝',
    );
    const [advisory, row] = tx.$executeRaw.mock.calls as [
      TemplateStringsArray,
      unknown,
    ][];
    expect(advisory[0].join('?')).toContain('pg_advisory_xact_lock');
    expect(advisory[1]).toBe('products:7');
    expect(row[0].join('?')).toMatch(/"bp_codes".*FOR KEY SHARE/);
    expect(row[1]).toBe(7);
    expect(work.mock.invocationCallOrder[0]).toBeGreaterThan(
      tx.$executeRaw.mock.invocationCallOrder[1],
    );
  });

  it('시간을 넘기면 로그를 남기고 503, 다른 오류는 그대로', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await expect(
      baseInfoWrite(
        setup(prismaError('P2028')).prisma,
        'products',
        7,
        jest.fn(),
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('products:7'),
      expect.any(String),
    );
    const other = prismaError('P2003');
    await expect(
      baseInfoWrite(setup(other).prisma, 'products', 7, jest.fn()),
    ).rejects.toBe(other);
  });
});
