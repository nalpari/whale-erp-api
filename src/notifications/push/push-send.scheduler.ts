import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BATCH_JOB } from '../../batch/batch-job-names';
import { PushSendService } from './push-send.service';

@Injectable()
export class PushSendScheduler {
  constructor(private readonly push: PushSendService) {}

  // 직원 알림은 곧바로 보낸다(NTF-11). 업무 저장은 발송 대기 줄만 만들고, 커밋된 줄을 여기서 10초마다 가져간다 — Firebase 가 느리거나
  // 실패해도 저장이 막히지 않는다. 여러 서버가 함께 돌아도 줄마다 하나만 보낸다.
  @Cron('*/10 * * * * *', {
    name: BATCH_JOB.PUSH_SEND,
    waitForCompletion: true,
  })
  async run(): Promise<void> {
    await this.push.processDue();
  }
}
