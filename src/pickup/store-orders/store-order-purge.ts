import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

/** 주문 이벤트 · 매장 요청 결과는 만든 때부터 30일 보관한다 (S-SYEVNT). 주문 상태 이력은 주문과 함께 따로 남는다. */
export const STORE_ORDER_RECORD_RETENTION_MS = 30 * 24 * 60 * 60_000;
/** 한 번에 지우는 행 수 */
const PURGE_BATCH = 5_000;

/** 30일이 지난 주문 이벤트와 매장 요청 결과(중복 방지 키)를 지우고 지운 수를 돌려준다. */
export async function purgeOldStoreOrderRecords(
  prisma: Pick<PrismaService, 'pickupOrderEvent' | 'pickupStoreRequest'>,
  now: Date,
): Promise<{ events: number; requests: number }> {
  const before = new Date(now.getTime() - STORE_ORDER_RECORD_RETENTION_MS);
  // 한 번에 지우지 않고 나눠 지운다 — 쌓인 양이 많을 때 큰 트랜잭션 하나가 표를 오래 쥐지 않게
  let events = 0;
  for (;;) {
    const ids = await prisma.pickupOrderEvent.findMany({
      where: { createdAt: { lt: before } },
      select: { pickupOrderEventId: true },
      take: PURGE_BATCH,
    });
    if (!ids.length) break;
    events += (
      await prisma.pickupOrderEvent.deleteMany({
        where: {
          pickupOrderEventId: { in: ids.map((i) => i.pickupOrderEventId) },
        },
      })
    ).count;
  }
  let requests = 0;
  for (;;) {
    const ids = await prisma.pickupStoreRequest.findMany({
      where: { createdAt: { lt: before } },
      select: { pickupStoreRequestId: true },
      take: PURGE_BATCH,
    });
    if (!ids.length) break;
    requests += (
      await prisma.pickupStoreRequest.deleteMany({
        where: {
          pickupStoreRequestId: { in: ids.map((i) => i.pickupStoreRequestId) },
        },
      })
    ).count;
  }
  return { events, requests };
}

@Injectable()
export class StoreOrderPurgeScheduler {
  private readonly logger = new Logger(StoreOrderPurgeScheduler.name);

  constructor(private readonly prisma: PrismaService) {}

  // 하루 한 번이면 된다. 여러 서버가 함께 돌아도 지울 것을 지울 뿐이라 잠그지 않는다.
  @Cron('0 40 4 * * *', {
    name: 'pickup-store-order-purge',
    timeZone: 'Asia/Seoul',
  })
  async purge(): Promise<void> {
    const { events, requests } = await purgeOldStoreOrderRecords(
      this.prisma,
      new Date(),
    );
    if (events || requests)
      this.logger.log(
        `pickup-store-order-purge events=${events} requests=${requests}`,
      );
  }
}
