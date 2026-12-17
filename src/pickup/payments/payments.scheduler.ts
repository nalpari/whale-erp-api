import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InicisClient } from './inicis.client';
import { PaymentsService } from './payments.service';

@Injectable()
export class PaymentsScheduler {
  private readonly logger = new Logger(PaymentsScheduler.name);

  constructor(
    private readonly payments: PaymentsService,
    @Inject(InicisClient) private readonly inicis: InicisClient | null,
  ) {}

  // 여러 서버가 함께 돌아도 된다 — settleUnconfirmed 가 건마다 먼저 잡은 쪽만 처리한다.
  @Cron('0 10 * * * *', { name: 'pickup-payment-settle' })
  async settle(): Promise<void> {
    if (!this.inicis) return;
    const settled = await this.payments.settleUnconfirmed();
    if (settled) this.logger.log(`pickup-payment-settle settled=${settled}`);
  }
}
