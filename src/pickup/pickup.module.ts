import { Module } from '@nestjs/common';
import { StoreOrdersService } from './store-orders/store-orders.service';

// 매장 요청 · 조회 경로(controller)는 매장 프로그램 인증이 정해지면 붙인다 — 지금은 서비스까지다.
@Module({ providers: [StoreOrdersService] })
export class PickupModule {}
