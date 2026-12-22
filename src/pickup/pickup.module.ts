import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { StoreCatalogService } from './catalog/store-catalog.service';
import { AutoCancelService } from './orders/auto-cancel.service';
import { OrdersService } from './orders/orders.service';
import { InicisClient } from './payments/inicis.client';
import { readInicisConfig } from './payments/inicis.config';
import { PaymentsScheduler } from './payments/payments.scheduler';
import { PaymentsService } from './payments/payments.service';
import { PickupScheduler } from './pickup.scheduler';
import { RefundsScheduler } from './refunds/refunds.scheduler';
import { RefundsService } from './refunds/refunds.service';
import { StoreAcceptanceService } from './store-acceptance/store-acceptance.service';
import { StoreOrdersService } from './store-orders/store-orders.service';

// 경로(controller)는 매장 프로그램 · 고객 인증이 정해지면 붙인다 — 지금은 서비스까지다.
@Module({
  providers: [
    StoreCatalogService,
    OrdersService,
    AutoCancelService,
    StoreAcceptanceService,
    StoreOrdersService,
    PickupScheduler,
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
  ],
})
export class PickupModule {}
