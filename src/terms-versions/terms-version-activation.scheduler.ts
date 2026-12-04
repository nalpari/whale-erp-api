import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BATCH_JOB } from '../batch/batch-job-names';
import { BatchLockService } from '../batch/batch-lock.service';
import {
  type TermsActivationResult,
  TermsVersionActivationService,
} from './terms-version-activation.service';

@Injectable()
export class TermsVersionActivationScheduler {
  constructor(
    private readonly lock: BatchLockService,
    private readonly activation: TermsVersionActivationService,
  ) {}

  /**
   * 약관 전환 — 적용 버전을 바꾸고 간주 동의를 남긴다(TermsVersionActivationService). 시행일 0시 실행이 목적이지만 매시 정각에 돈다: 바꿀
   * 것이 없으면 읽기 한 번으로 끝나고(다시 돌아도 같다), 0시에 서버가 내려가 있었거나 실패해도 한 시간 안에 따라잡는다. 인스턴스가
   * 여럿이어도 한 곳만 돈다. 결과 로그는 커밋된 뒤에 남긴다.
   */
  @Cron(CronExpression.EVERY_HOUR, {
    name: BATCH_JOB.TERMS_VERSION_ACTIVATE,
    timeZone: 'Asia/Seoul',
  })
  async activate(): Promise<void> {
    let result: TermsActivationResult | undefined;
    await this.lock.runExclusive(
      BATCH_JOB.TERMS_VERSION_ACTIVATE,
      async (tx) => {
        result = await this.activation.run(tx);
        return result.changed;
      },
    );
    if (result) this.activation.report(result);
  }
}
