import { CronExpression } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { BatchLockService } from '../batch/batch-lock.service';
import { TermsVersionActivationScheduler } from './terms-version-activation.scheduler';
import { TermsVersionActivationService } from './terms-version-activation.service';

describe('TermsVersionActivationScheduler', () => {
  it('배치 잠금 안에서 적용 버전 전환을 부르고, 커밋된 뒤에 결과를 로그한다', async () => {
    const tx = {};
    const lock = {
      runExclusive: jest.fn(
        (_name: string, work: (t: object) => Promise<number>) =>
          work(tx).then((processed) => ({ ran: true, processed })),
      ),
    };
    const result = { changed: 2, applied: [], failed: [] };
    const order: string[] = [];
    lock.runExclusive.mockImplementation(
      async (_name: string, work: (t: object) => Promise<number>) => {
        const processed = await work(tx);
        order.push('commit');
        return { ran: true, processed };
      },
    );
    const activation = {
      run: jest.fn().mockResolvedValue(result),
      report: jest.fn(() => order.push('report')),
    };
    const module = await Test.createTestingModule({
      providers: [
        TermsVersionActivationScheduler,
        { provide: BatchLockService, useValue: lock },
        { provide: TermsVersionActivationService, useValue: activation },
      ],
    }).compile();

    await module.get(TermsVersionActivationScheduler).activate();

    expect(lock.runExclusive).toHaveBeenCalledWith(
      'terms-version-activate',
      expect.any(Function),
    );
    expect(activation.run).toHaveBeenCalledWith(tx);
    expect(activation.report).toHaveBeenCalledWith(result);
    expect(order).toEqual(['commit', 'report']);
  });

  it('다른 인스턴스가 돌고 있어 건너뛰면 로그할 결과가 없다', async () => {
    const lock = {
      runExclusive: jest.fn().mockResolvedValue({ ran: false, processed: 0 }),
    };
    const activation = { run: jest.fn(), report: jest.fn() };
    const scheduler = new TermsVersionActivationScheduler(
      lock as never,
      activation as never,
    );
    await scheduler.activate();
    expect(activation.report).not.toHaveBeenCalled();
  });

  it('서울 시각 매시 정각에 terms-version-activate 이름으로 돈다 — 0시를 놓쳐도 한 시간 안에 따라잡는다', () => {
    // 키는 @nestjs/schedule 내부 상수(SCHEDULE_CRON_OPTIONS)다. 패키지가 export 하지 않는다.
    const handler = Object.getOwnPropertyDescriptor(
      TermsVersionActivationScheduler.prototype,
      'activate',
    )?.value as object;
    expect(Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', handler)).toMatchObject(
      {
        cronTime: CronExpression.EVERY_HOUR,
        timeZone: 'Asia/Seoul',
        name: 'terms-version-activate',
      },
    );
  });
});
