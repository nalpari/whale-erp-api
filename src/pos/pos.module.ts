import { Module } from '@nestjs/common';
import { AdminScopeModule } from '../admin-scope/admin-scope.module';
import { AuthModule } from '../auth/auth.module';
import { PosAuthController } from './auth/pos-auth.controller';
import { PosAuthService } from './auth/pos-auth.service';
import { AcceptanceController } from './devices/acceptance.controller';
import { AcceptanceService } from './devices/acceptance.service';
import { OrderSettingsController } from './order-settings/order-settings.controller';
import { OrderSettingsService } from './order-settings/order-settings.service';
import { OrderHistoryController } from './orders/order-history.controller';
import { OrderHistoryService } from './orders/order-history.service';
import { PosSessionModule } from './session/pos-session.module';
import { PosTossMerchantsController } from './toss/toss-merchants.controller';
import { PosTossMerchantsService } from './toss/toss-merchants.service';
import { PosTossSalesController } from './toss/toss-sales.controller';
import { PosTossSalesService } from './toss/toss-sales.service';

// 매장 프로그램(POS) API. 경로는 /pickup/pos 아래라 픽업 운영 스위치(PICKUP_API_ENABLED)를 지난다.
@Module({
  imports: [AuthModule, AdminScopeModule, PosSessionModule],
  controllers: [
    PosAuthController,
    OrderSettingsController,
    AcceptanceController,
    PosTossSalesController,
    PosTossMerchantsController,
    OrderHistoryController,
  ],
  providers: [
    PosAuthService,
    OrderSettingsService,
    AcceptanceService,
    PosTossSalesService,
    PosTossMerchantsService,
    OrderHistoryService,
  ],
})
export class PosModule {}
