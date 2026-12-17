import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RefundsService } from '../refunds/refunds.service';
import { StoreAcceptanceService } from '../store-acceptance/store-acceptance.service';
import { cancelWaitingOrder } from './cancel-order';

/** 서버 기록용 사유 — 고객에게 사유 줄로 보이지 않는다 (S-AUCNCL). */
const REASON = '미접수';

/** 점포가 정한 시간 안에 접수하지 않은 주문을 취소하고 환불한다 (S-AUCNCL, PL ORD-06). 매장 프로그램이 꺼져 있어도 한다. */
@Injectable()
export class AutoCancelService {
  private readonly logger = new Logger(AutoCancelService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly refunds: RefundsService,
    private readonly acceptance: StoreAcceptanceService,
  ) {}

  /** 예정 시각이 지난 접수대기 주문을 모두 취소하고 건수를 돌려준다. 서버가 멈췄다 떠도 밀린 것을 함께 처리한다. */
  async cancelExpired(): Promise<number> {
    const orders = await this.prisma.pickupOrder.findMany({
      where: {
        status: 'WAITING_ACCEPTANCE',
        autoCancelAt: { lte: new Date() },
      },
      select: { pickupOrderId: true },
      orderBy: [{ autoCancelAt: 'asc' }, { pickupOrderId: 'asc' }],
    });
    let canceled = 0;
    for (const { pickupOrderId } of orders)
      try {
        if (await this.cancelOne(pickupOrderId)) canceled += 1;
      } catch (error) {
        // 한 건이 실패해도 나머지는 취소한다. 남은 주문은 다음 차례에 다시 한다
        this.logger.error(
          `주문 ${pickupOrderId} 자동 취소 실패: ${error instanceof Error ? error.stack : String(error)}`,
        );
      }
    return canceled;
  }

  private cancelOne(pickupOrderId: number): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pickup_orders WHERE pickup_order_id = ${pickupOrderId} FOR UPDATE`;
      const order = await tx.pickupOrder.findUniqueOrThrow({
        where: { pickupOrderId },
      });
      // 그 사이 점포가 접수 · 거부했거나 고객이 취소했다 (ORD-12)
      if (order.status !== 'WAITING_ACCEPTANCE') return false;
      await cancelWaitingOrder(tx, this.refunds, order, {
        toStatus: 'STORE_CANCELED',
        actor: 'SYSTEM',
        claimType: 'AUTO_CANCEL',
        reason: REASON,
      });
      await this.acceptance.countUnaccepted(tx, order.storeId);
      return true;
    });
  }
}
