import { Injectable } from '@nestjs/common';
import { StaffAppPlatform } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StaffAppVersionsResponseDto } from './dto/staff-app-versions.response.dto';

@Injectable()
export class StaffAppVersionsService {
  constructor(private readonly prisma: PrismaService) {}

  async find(): Promise<StaffAppVersionsResponseDto> {
    const rows = await this.prisma.staffAppVersion.findMany({
      select: { platform: true, minVersion: true, latestVersion: true },
    });
    const of = (platform: StaffAppPlatform) => {
      const row = rows.find((r) => r.platform === platform);
      return row
        ? { minVersion: row.minVersion, latestVersion: row.latestVersion }
        : null;
    };
    return { android: of('ANDROID'), ios: of('IOS') };
  }
}
