import {
  Logger,
  MiddlewareConsumer,
  Module,
  NestModule,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { PosSessionModule } from '../pos/session/pos-session.module';
import { StorageModule } from '../storage/storage.module';
import { AddressSearchService } from './addresses/address-search';
import { AddressesController } from './addresses/addresses.controller';
import { CartPurgeScheduler } from './carts/cart-purge';
import { CartsController, GuestCartController } from './carts/carts.controller';
import { CartsService } from './carts/carts.service';
import { StoreCatalogService } from './catalog/store-catalog.service';
import { AuthModule } from '../auth/auth.module';
import { BatchModule } from '../batch/batch.module';
import { CustomerAuthController } from './customers/customer-auth.controller';
import { CustomerAuthService } from './customers/customer-auth.service';
import { CustomerPasswordResetService } from './customers/customer-password-reset.service';
import { CustomerProfileController } from './customers/customer-profile.controller';
import { CustomerProfileService } from './customers/customer-profile.service';
import { CustomerPurgeScheduler } from './customers/customer-purge.scheduler';
import { CustomerSessionModule } from './customers/customer-session.module';
import { CustomerTermsService } from './customers/customer-terms.service';
import { PickupTermsController } from './customers/pickup-terms.controller';
import {
  createResetCodeSender,
  RESET_CODE_SENDER,
} from './customers/reset-code.sender';
import { FavoritesController } from './favorites/favorites.controller';
import { FavoritesService } from './favorites/favorites.service';
import { AutoCancelService } from './orders/auto-cancel.service';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { InicisClient } from './payments/inicis.client';
import { InicisReturnController } from './payments/inicis-return.controller';
import { RequestNotesController } from './request-notes/request-notes.controller';
import { readInicisConfig } from './payments/inicis.config';
import { PaymentsScheduler } from './payments/payments.scheduler';
import { PaymentsService } from './payments/payments.service';
import { PickupScheduler } from './pickup.scheduler';
import { RefundsScheduler } from './refunds/refunds.scheduler';
import { RefundsService } from './refunds/refunds.service';
import {
  PickupApiSwitchMiddleware,
  pickupApiSwitchWarning,
} from './pickup-api-switch';
import { StoreMapController } from './stores/store-map.controller';
import { PickupStoresController } from './stores/stores.controller';
import { StoreOrderEventsController } from './store-orders/store-order-events.controller';
import { StoreOrderEventsService } from './store-orders/store-order-events.service';
import { StoreOrderPurgeScheduler } from './store-orders/store-order-purge';
import { StoreOrdersController } from './store-orders/store-orders.controller';
import { StoreOrdersService } from './store-orders/store-orders.service';
import { PosMenusController } from './stores/pos-menus.controller';
import { StoresService } from './stores/stores.service';

// 고객 앱 경로는 /pickup 아래에 둔다. 매장 프로그램 · 고객 인증 경로는 그쪽이 정해지면 붙인다.
@Module({
  imports: [
    StorageModule,
    AuthModule,
    BatchModule,
    CustomerSessionModule,
    PosSessionModule,
  ],
  controllers: [
    PickupStoresController,
    StoreMapController,
    PosMenusController,
    FavoritesController,
    AddressesController,
    CartsController,
    GuestCartController,
    OrdersController,
    CustomerAuthController,
    CustomerProfileController,
    PickupTermsController,
    StoreOrdersController,
    StoreOrderEventsController,
    InicisReturnController,
    RequestNotesController,
  ],
  providers: [
    StoreCatalogService,
    StoresService,
    FavoritesService,
    AddressSearchService,
    OrdersService,
    AutoCancelService,
    StoreOrdersService,
    StoreOrderEventsService,
    StoreOrderPurgeScheduler,
    PickupScheduler,
    CartsService,
    {
      provide: InicisClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const inicis = readInicisConfig((key) => config.get<string>(key));
        return inicis && new InicisClient(inicis);
      },
    },
    {
      provide: PaymentsService,
      inject: [PrismaService, OrdersService, InicisClient],
      useFactory: (
        prisma: PrismaService,
        orders: OrdersService,
        inicis: InicisClient | null,
      ) => new PaymentsService(prisma, orders, inicis),
    },
    PaymentsScheduler,
    {
      provide: RefundsService,
      inject: [PrismaService, InicisClient],
      useFactory: (prisma: PrismaService, inicis: InicisClient | null) =>
        new RefundsService(prisma, inicis),
    },
    RefundsScheduler,
    CartPurgeScheduler,
    CustomerTermsService,
    CustomerAuthService,
    CustomerPasswordResetService,
    CustomerProfileService,
    CustomerPurgeScheduler,
    {
      provide: RESET_CODE_SENDER,
      inject: [ConfigService, PrismaService],
      useFactory: createResetCodeSender,
    },
  ],
})
export class PickupModule implements NestModule, OnModuleInit {
  onModuleInit(): void {
    const warning = pickupApiSwitchWarning();
    if (warning) new Logger(PickupModule.name).warn(warning);
  }

  /**
   * /pickup 아래 모든 경로 — 어느 모듈에 컨트롤러가 생겨도 운영 스위치를 지난다 (pickup-api-switch.ts). 매장 프로그램
   * (/pickup/pos)도 여기에 걸리므로, POS 를 열면 고객 앱 경로(/pickup/stores 등)도 함께 열린다.
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(PickupApiSwitchMiddleware)
      .forRoutes('pickup', 'pickup/*path');
  }
}
