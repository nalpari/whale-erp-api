import { Module } from '@nestjs/common';
import { StoreCatalogService } from './catalog/store-catalog.service';
import { OrdersService } from './orders/orders.service';
import { StoreOrdersService } from './store-orders/store-orders.service';

// 경로(controller)는 매장 프로그램 · 고객 인증이 정해지면 붙인다 — 지금은 서비스까지다.
@Module({ providers: [StoreCatalogService, OrdersService, StoreOrdersService] })
export class PickupModule {}
