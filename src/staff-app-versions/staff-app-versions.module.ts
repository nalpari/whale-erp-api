import { Module } from '@nestjs/common';
import { StaffAppVersionsController } from './staff-app-versions.controller';
import { StaffAppVersionsService } from './staff-app-versions.service';

@Module({
  controllers: [StaffAppVersionsController],
  providers: [StaffAppVersionsService],
})
export class StaffAppVersionsModule {}
