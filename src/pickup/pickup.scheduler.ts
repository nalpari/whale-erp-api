import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AutoCancelService } from './orders/auto-cancel.service';

/** 매장이 꺼져 있어도 도는 일. 여러 서버가 함께 돌아도 된다 — 주문 행의 잠금과 상태 확인으로 한 번만 된다. */
@Injectable()
export class PickupScheduler {
  private readonly logger = new Logger(PickupScheduler.name);
  private isRunning = false;

  constructor(private readonly autoCancel: AutoCancelService) {}

  @Cron('0 * * * * *', { name: 'pickup-auto-cancel' })
  async cancelExpired(): Promise<void> {
    // 밀린 주문이 많아 1분을 넘기면 다음 차례를 쌓지 않는다 — 같은 주문의 잠금을 두 차례가 기다리며 연결을 쥐지 않게
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      const canceled = await this.autoCancel.cancelExpired();
      if (canceled) this.logger.log(`pickup-auto-cancel canceled=${canceled}`);
    } finally {
      this.isRunning = false;
    }
  }
}
