import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { StaffAppVersionsService } from './staff-app-versions.service';

describe('StaffAppVersionsService', () => {
  const findMany = jest.fn();
  let service: StaffAppVersionsService;

  beforeEach(async () => {
    findMany.mockReset();
    const module = await Test.createTestingModule({
      providers: [
        StaffAppVersionsService,
        {
          provide: PrismaService,
          useValue: { staffAppVersion: { findMany } },
        },
      ],
    }).compile();
    service = module.get(StaffAppVersionsService);
  });

  it('안드로이드와 아이폰 값을 따로 준다', async () => {
    findMany.mockResolvedValue([
      { platform: 'IOS', minVersion: '1.0.0', latestVersion: '1.2.0' },
      { platform: 'ANDROID', minVersion: '1.1.0', latestVersion: '1.3.0' },
    ]);
    await expect(service.find()).resolves.toEqual({
      android: { minVersion: '1.1.0', latestVersion: '1.3.0' },
      ios: { minVersion: '1.0.0', latestVersion: '1.2.0' },
    });
  });

  // 앱은 null 을 「확인하지 못함」으로 보고 연다. 한 줄이 없다고 다른 플랫폼까지 오류가 되면 안 된다.
  it('행이 없는 플랫폼은 null 이다', async () => {
    findMany.mockResolvedValue([
      { platform: 'ANDROID', minVersion: '1.0.0', latestVersion: '1.0.0' },
    ]);
    await expect(service.find()).resolves.toEqual({
      android: { minVersion: '1.0.0', latestVersion: '1.0.0' },
      ios: null,
    });
  });
});
