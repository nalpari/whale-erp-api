import { Module } from '@nestjs/common';
import { AdminScopeModule } from '../admin-scope/admin-scope.module';
import { AuthModule } from '../auth/auth.module';
import { PosAuthController } from './auth/pos-auth.controller';
import { PosAuthService } from './auth/pos-auth.service';
import { PosSessionModule } from './session/pos-session.module';

// 매장 프로그램(POS) API. 경로는 /pickup/pos 아래라 픽업 운영 스위치(PICKUP_API_ENABLED)를 지난다.
@Module({
  imports: [AuthModule, AdminScopeModule, PosSessionModule],
  controllers: [PosAuthController],
  providers: [PosAuthService],
})
export class PosModule {}
