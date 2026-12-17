import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { InicisClient } from '../payments/inicis.client';
import { nextUpdatedAt } from '../store-orders/store-order-rules';
import { nextAttemptOf } from './refund-rules';

/** 한 번에 가져오는 건수. 남은 것은 다음 차례가 가져간다. */
const BATCH_SIZE = 50;
/** 이니시스를 함께 부르는 수. */
const CONCURRENCY = 5;
/** 잡은 쪽이 꺼졌을 때 다시 잡히기까지의 시간 — 조회와 취소가 각각 30초 안에 끝난다. */
const LEASE_MS = 5 * 60_000;

type RefundRow = Prisma.PickupRefundGetPayload<{
  include: { payment: true; order: true; claim: true };
}>;

/** 이니시스가 분명히 거절했다 — 환불되지 않았다. 그 밖의 오류는 환불됐는지 모른다. */
class RefundRejected extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * 취소된 주문의 환불 — 모두 전액 결제 취소다 (PL ORD-10 · ORD-19, S-RFREQS · S-RFRTRY).
 *
 * 취소와 같은 트랜잭션에 환불을 남기고(request), 이니시스는 잠금 밖에서 부른다(processDue). 이니시스 취소 API 에는 중복 방지 키가
 * 없어, 두 번째부터는 이미 취소됐는지 먼저 조회한다 — 앞 시도가 응답만 잃고 성공했을 수 있다.
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    /** INICIS_* 가 비어 있으면 null — 환불은 남고, 설정하면 그때 처리한다 */
    private readonly inicis: InicisClient | null,
  ) {}

  /** 취소한 주문의 환불을 남긴다. 주문 행을 잠근 트랜잭션에서 부른다. */
  async request(
    tx: Prisma.TransactionClient,
    order: { pickupOrderId: number; storeId: number },
    pickupClaimId: number,
    now: Date,
  ): Promise<void> {
    const { pickupOrderId, storeId } = order;
    // 승인된 결제가 없으면 취소도 되돌린다 — 환불 없이 취소만 남으면 아무도 모른 채 돈이 묶인다
    const payment = await tx.pickupPayment.findFirstOrThrow({
      where: { pickupOrderId, status: 'APPROVED' },
    });
    await tx.pickupRefund.create({
      data: {
        pickupOrderId,
        pickupClaimId,
        pickupPaymentId: payment.pickupPaymentId,
        storeId,
        amount: payment.amount,
        nextAttemptAt: now,
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  /** 때가 된 환불을 이니시스에 보낸다. 끝낸 건수를 돌려준다. 여러 서버가 함께 불러도 건마다 하나만 처리한다. */
  async processDue(): Promise<number> {
    if (!this.inicis) return 0;
    const refunds = await this.prisma.pickupRefund.findMany({
      where: { status: 'REQUESTED', nextAttemptAt: { lte: new Date() } },
      include: { payment: true, order: true, claim: true },
      orderBy: { nextAttemptAt: 'asc' },
      take: BATCH_SIZE,
    });
    // 이니시스가 느려도 뒤의 환불이 오래 밀리지 않게 몇 건씩 함께 처리한다
    let completed = 0;
    const work = async () => {
      for (let refund = refunds.shift(); refund; refund = refunds.shift())
        if (await this.process(this.inicis!, refund)) completed += 1;
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, work));
    return completed;
  }

  /** 환불 한 건을 잡아 처리하고, 끝냈으면 true 다. */
  private async process(
    client: InicisClient,
    refund: RefundRow,
  ): Promise<boolean> {
    const { pickupRefundId, nextAttemptAt } = refund;
    const now = new Date();
    const { count } = await this.prisma.pickupRefund.updateMany({
      where: { pickupRefundId, nextAttemptAt, status: 'REQUESTED' },
      data: {
        nextAttemptAt: new Date(now.getTime() + LEASE_MS),
        attemptCount: { increment: 1 },
        updatedAt: now,
      },
    });
    if (count === 0) return false;

    let canceledAt: Date;
    try {
      canceledAt = await this.cancel(client, refund);
    } catch (error) {
      await this.postpone(refund, error);
      return false;
    }
    try {
      await this.complete(refund, canceledAt);
      return true;
    } catch (error) {
      // 돈은 이미 돌려줬다. 실패로 남기지 않고 두면 5분 뒤 다시 잡혀 조회로 끝난다(그 조회도 실패하면 postpone)
      this.logger.error(
        `환불 ${pickupRefundId} 은 취소됐지만 저장하지 못했다 — 다시 맞춘다: ${describeError(error)}`,
      );
      return false;
    }
  }

  /** 이니시스의 결제를 취소하고 취소 시각을 준다. 취소되지 않았거나 모르면 던진다. */
  private async cancel(
    client: InicisClient,
    { attemptCount, payment, claim }: RefundRow,
  ): Promise<Date> {
    const tid = payment.tid!;
    if (attemptCount > 0) {
      const { status } = await client.inquire({ tid });
      if (status === 'CANCELED') return new Date();
      // 앞 시도의 결과를 모르는 채라 「환불되지 않았다」고 할 수 없다
      if (status === 'NOT_FOUND')
        throw new Error('이니시스 거래조회에 거래가 없다');
    }
    const result = await client.refund(tid, claim.reason);
    if (!result.ok) throw new RefundRejected(result.code, result.message);
    return result.canceledAt;
  }

  /** 환불 완료 — 매장 프로그램이 「환불」로 바꾸도록 주문 변경 이벤트를 남긴다 (ORD-01). 행의 status 는 취소 그대로다. */
  private async complete(
    { pickupRefundId, pickupOrderId, storeId }: RefundRow,
    completedAt: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pickup_orders WHERE pickup_order_id = ${pickupOrderId} FOR UPDATE`;
      const now = new Date();
      const { count } = await tx.pickupRefund.updateMany({
        where: { pickupRefundId, status: 'REQUESTED' },
        data: {
          status: 'COMPLETED',
          completedAt,
          nextAttemptAt: null,
          updatedAt: now,
        },
      });
      if (count === 0) return;
      const order = await tx.pickupOrder.findUniqueOrThrow({
        where: { pickupOrderId },
      });
      await tx.pickupOrderEvent.create({
        data: {
          pickupOrderId,
          storeId,
          kind: 'ORDER_UPDATED',
          status: order.status,
          createdAt: now,
        },
      });
      await tx.pickupOrder.update({
        where: { pickupOrderId },
        data: { updatedAt: nextUpdatedAt(order.updatedAt, now) },
      });
    });
  }

  /** 실패를 남기고 다음 시도를 정한다. 처음 실패한 때부터 24시간이 지났으면 끝내 실패다 (ORD-19). */
  private async postpone(refund: RefundRow, error: unknown): Promise<void> {
    const { pickupRefundId, order, storeId, amount } = refund;
    const now = new Date();
    const attempt = refund.attemptCount + 1;
    const firstFailedAt = refund.firstFailedAt ?? now;
    const nextAttemptAt = nextAttemptOf(attempt, firstFailedAt, now);
    const isRejected = error instanceof RefundRejected;
    const code = isRejected ? error.code : 'UNKNOWN';
    const message = isRejected ? error.message : describeError(error);
    const { count } = await this.prisma.pickupRefund.updateMany({
      // 이니시스를 부르다 5분 넘게 멈췄으면 다른 서버가 이어받았다 — 그 시도를 덮어쓰지 않는다
      where: { pickupRefundId, status: 'REQUESTED', attemptCount: attempt },
      data: {
        status: nextAttemptAt ? 'REQUESTED' : 'FAILED',
        nextAttemptAt,
        firstFailedAt,
        failureCode: code,
        failureMessage: message,
        updatedAt: now,
      },
    });
    if (count === 0) return;
    // 고객 이름 · 연락처는 넣지 않는다 (S-RFRTRY). 운영 알림을 보낼 곳이 생기면 끝내 실패 때 보낸다
    const text = `환불 ${pickupRefundId} ${attempt}번째 실패 — 주문번호 ${order.orderNumber} · 점포 ${storeId} · ${amount}원 · ${code} ${message}`;
    if (nextAttemptAt) this.logger.warn(text);
    else
      this.logger.error(
        isRejected
          ? `${text} — 끝내 실패, 사람이 처리해야 한다`
          : `${text} — 끝내 실패. 이미 환불됐을 수 있으니 이니시스 가맹점관리자에서 먼저 확인한다`,
      );
  }
}

/** 이니시스 오류는 실제 원인(시간 초과 · 인증서 · HTTP 상태)이 cause 에 있다. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { cause } = error;
  return cause instanceof Error
    ? `${error.message} (${cause.message})`
    : error.message;
}
