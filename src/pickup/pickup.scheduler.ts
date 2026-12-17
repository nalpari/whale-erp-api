import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AutoCancelService } from './orders/auto-cancel.service';
import { StoreAcceptanceService } from './store-acceptance/store-acceptance.service';

/** 매장이 꺼져 있어도 도는 일. 여러 서버가 함께 돌아도 된다 — 주문 · 설정 행의 잠금과 조건부 변경으로 한 번만 된다. */
@Injectable()
export class PickupScheduler {
  private readonly logger = new Logger(PickupScheduler.name);

  constructor(
    private readonly autoCancel: AutoCancelService,
    private readonly acceptance: StoreAcceptanceService,
  ) {}

  @Cron('0 * * * * *', { name: 'pickup-auto-cancel' })
  async cancelExpired(): Promise<void> {
    const canceled = await this.autoCancel.cancelExpired();
    if (canceled) this.logger.log(`pickup-auto-cancel canceled=${canceled}`);
  }

  // 신호가 1분 끊기면 끈다 — 늦어도 10초 안에 반영한다
  @Cron('*/10 * * * * *', { name: 'pickup-disconnect' })
  async turnOffDisconnected(): Promise<void> {
    const stores = await this.acceptance.turnOffDisconnected();
    if (stores) this.logger.log(`pickup-disconnect stores=${stores}`);
  }
}
