import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { RefundsService } from './refunds.service';

@Injectable()
export class RefundsScheduler {
  private readonly logger = new Logger(RefundsScheduler.name);
  private isRunning = false;

  constructor(private readonly refunds: RefundsService) {}

  // 취소하면 지체 없이 환불을 요청해야 한다(S-RFREQS). 여러 서버가 함께 돌아도 건마다 하나만 처리한다.
  @Cron('*/10 * * * * *', { name: 'pickup-refund' })
  async run(): Promise<void> {
    // 이니시스가 느려 앞 차례가 안 끝났으면 쌓지 않는다
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      const completed = await this.refunds.processDue();
      if (completed) this.logger.log(`pickup-refund completed=${completed}`);
    } finally {
      this.isRunning = false;
    }
  }
}
