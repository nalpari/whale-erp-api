import type { PrismaService } from '../prisma/prisma.service';
import { BP_NOT_CHOSEN, baseInfoBpId } from './base-info-caller';

const prismaWith = (admin: unknown) =>
  ({
    adminAccount: { findFirst: jest.fn().mockResolvedValue(admin) },
  }) as unknown as PrismaService;
const admin = (roleTypeCode: string, bpCodeId: number, isPlatform = false) => ({
  roleTypeCode,
  bpCodeId,
  bpCode: { isPlatform },
});

describe('baseInfoBpId', () => {
  it('BP 계정은 소속 BP 다', async () => {
    await expect(
      baseInfoBpId(prismaWith(admin('BM', 7)), 1, {
        bpCodeId: 7,
        isPlatformCaller: false,
      }),
    ).resolves.toBe(7);
  });

  it('플랫폼 계정은 고른 BP 다', async () => {
    await expect(
      baseInfoBpId(prismaWith(admin('PM', 1, true)), 1, {
        bpCodeId: 7,
        isPlatformCaller: true,
      }),
    ).resolves.toBe(7);
  });

  it('플랫폼 계정이 BP 를 고르지 않으면 400', async () => {
    await expect(
      baseInfoBpId(prismaWith(admin('PA', 1, true)), 1, {
        bpCodeId: 1,
        isPlatformCaller: true,
      }),
    ).rejects.toMatchObject({ status: 400, message: BP_NOT_CHOSEN });
  });

  it('사용 중인 계정이 아니면 403', async () => {
    await expect(
      baseInfoBpId(prismaWith(null), 1, {
        bpCodeId: 7,
        isPlatformCaller: false,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
