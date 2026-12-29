import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  type PickupPayment,
  type PickupPaymentMethod,
  type PickupPaymentStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { PaidOrderDto } from '../orders/dto/order.response.dto';
import { OrdersService, toPaidOrder } from '../orders/orders.service';
import {
  type InicisApproval,
  type InicisAuth,
  InicisClient,
  InicisError,
} from './inicis.client';

/** 승인 중인 결제를 대사가 건드리기까지 기다리는 시간 — 승인 · 망취소 요청이 각각 30초 안에 끝난다. */
const SETTLE_AFTER_MS = 5 * 60_000;
/** 조회가 이만큼 연달아 실패하면 운영자가 알아야 한다 (S-OCRECN). */
const ALERT_AFTER_FAILURES = 3;

const UNCONFIRMED_MESSAGE = '결제를 처리하지 못해 결제를 취소했습니다.';

/** 결제창이 P_NEXT_URL 로 돌려준 인증 결과. 고객 브라우저를 거쳐 오므로 믿지 않고 우리 기록과 맞춰 본다. */
export type InicisAuthResult = {
  P_STATUS?: string;
  P_RMESG?: string;
  P_OID?: string;
  P_AMT?: string;
  P_AUTH_TID?: string;
  P_IDCNAME?: string;
};

export type PaymentOutcome =
  | { status: 'PAID'; order: PaidOrderDto }
  | { status: 'FAILED'; code: string; message: string }
  /** 아직 결제창에 있거나 승인 결과를 모른다 — 앱은 다시 물어본다 */
  | { status: 'CONFIRMING' };

type PaymentWithOrder = Prisma.PickupPaymentGetPayload<{
  include: { order: true };
}>;
type Failure = { code: string; message: string };

/** 이니시스의 결과를 모르는 상태 — 대사가 맞춘다. */
const UNCONFIRMED: PickupPaymentStatus[] = ['APPROVING', 'NET_CANCELING'];
/**
 * 결제의 상태를 바꿀 조건. 대사는 자기가 잡은 시각(updatedAt)도 그대로여야 한다 — 이니시스에 묻는 사이 다른 쪽이 되돌리기
 * 시작했으면 조회 결과는 이미 낡았다.
 */
type Guard = { status: { in: PickupPaymentStatus[] }; updatedAt?: Date };
const when = (...statuses: PickupPaymentStatus[]): Guard => ({
  status: { in: statuses },
});

/** 승인됐어도 이 주문에 쓸 수 없어 돌려줘야 하는 까닭. */
const UNUSABLE = new Set([
  'PAID_ORDER_ABANDONED',
  'ORDER_PAID_BY_ANOTHER',
  'PAID_AMOUNT_MISMATCH',
  'ARRIVAL_PASSED',
  'CANCEL_REQUESTED',
  // assertPayable — 그 사이 버려졌거나, 점포가 주문을 받지 않거나, 품절됐다
  'ORDER_ABANDONED',
  'ORDER_ALREADY_PAID',
  'STORE_NOT_ACCEPTING',
  'SOLD_OUT',
]);
/** 승인 뒤 DB 가 잠깐 끊겼을 때 망취소 준비를 다시 해 보는 간격. 망취소는 인증 뒤 10분까지 된다. */
const CANCEL_RETRY_DELAYS_MS = [500, 2_000, 5_000];

/**
 * 픽업 주문의 결제 — 시도마다 한 줄이고 실패도 남긴다 (PL ORD-08).
 *
 * READY(결제창) → APPROVING(승인 요청) → APPROVED · FAILED, 결과를 모르면 → NET_CANCELING(되돌리는 중) → NET_CANCELED.
 * 이니시스를 부르기 전에 상태를 커밋하므로 서버가 도중에 꺼져도 결과를 모르는 결제가 남고, settleUnconfirmed 가 이니시스에 물어 맞춘다
 * (S-OCRECN). 되돌리기 전에는 반드시 NET_CANCELING 으로 옮긴다 — 그래야 늦게 끝난 저장이 되돌린 결제를 승인으로 남기지 못한다.
 * NET_CANCELING 이 된 결제는 취소로만 끝난다.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    /** INICIS_* 가 비어 있으면 null — 결제만 503 이다 */
    private readonly inicis: InicisClient | null,
  ) {}

  /** 결제 시도를 만들고 결제창에 넘길 값을 준다. 같은 주문으로 다시 결제할 때도 새 시도다. */
  async start(
    customerId: number,
    orderId: number,
    method: PickupPaymentMethod,
    nextUrl: string,
  ): Promise<Record<string, string>> {
    const client = this.client();
    const order = await this.prisma.pickupOrder.findFirst({
      where: { pickupOrderId: orderId, customerId },
      include: { items: { orderBy: { pickupOrderItemId: 'asc' } } },
    });
    if (!order) throw new NotFoundException('주문을 찾을 수 없습니다.');
    if (order.status !== 'PAYMENT_PENDING')
      throw new ConflictException('결제할 수 있는 주문이 아닙니다.');
    // 앞 결제가 승인됐는지 모르는 채로 다시 결제하면 두 번 빠져나갈 수 있다
    const unconfirmed = await this.prisma.pickupPayment.count({
      where: { pickupOrderId: orderId, status: { in: UNCONFIRMED } },
    });
    if (unconfirmed > 0)
      throw new ConflictException('결제를 확인하고 있습니다.');

    const { pgOrderId } = await this.prisma.pickupPayment.create({
      data: {
        pickupOrderId: orderId,
        storeId: order.storeId,
        method,
        // 주문번호와 따로 두고 시도마다 새로 만든다 (ORD-08). 이니시스 P_OID 는 40바이트까지다
        pgOrderId: `PK${randomUUID().replaceAll('-', '')}`,
        amount: order.paymentAmount,
      },
    });
    const [first, ...rest] = order.items;
    return client.windowFields({
      oid: pgOrderId,
      amount: order.paymentAmount,
      goodsName:
        first.productName + (rest.length ? ` 외 ${rest.length}건` : ''),
      buyerName: order.customerName,
      nextUrl,
      isCardOnly: method === 'CARD',
    });
  }

  /** 고객이 결제창을 마치고 돌아왔다 — 우리 기록과 맞춰 본 뒤 승인한다 (S-PYAPPR · S-OCAPPR). */
  async handleAuthResult(result: InicisAuthResult): Promise<PaymentOutcome> {
    const client = this.client();
    // 영업일 · 도착 예정 시각의 기준이다 (ORD-14)
    const authenticatedAt = new Date();
    const payment = await this.prisma.pickupPayment.findUnique({
      where: { pgOrderId: result.P_OID ?? '' },
      include: { order: true },
    });
    if (!payment) throw new NotFoundException('결제를 찾을 수 없습니다.');
    // 새로고침 · 중복 전송이면 처음 결과를 준다
    if (payment.status !== 'READY') return toOutcome(payment);

    const refusal = await this.refusalOf(client, payment, result);
    if (refusal) return this.close(payment, when('READY'), 'FAILED', refusal);

    const auth: InicisAuth = {
      idcName: result.P_IDCNAME!,
      authTid: result.P_AUTH_TID!,
      oid: payment.pgOrderId,
      amount: payment.amount,
    };
    try {
      const claim = await this.claim(payment, auth.authTid, authenticatedAt);
      if (typeof claim === 'object')
        return await this.close(payment, when('READY'), 'FAILED', claim);
      if (claim === 'BLOCKED')
        return await this.close(payment, when('READY'), 'FAILED', {
          code: 'ANOTHER_PAYMENT',
          message: '이 주문의 다른 결제를 처리하고 있습니다.',
        });
      if (claim === 'TAKEN') return await this.reload(payment);
    } catch (error) {
      // 다른 결제에 쓴 인증 거래번호다 — 승인이나 망취소를 보내면 그 결제가 바뀔 수 있다
      if (!isUniqueViolation(error)) throw error;
      return this.close(payment, when('READY'), 'FAILED', {
        code: 'INVALID_AUTH_RESULT',
        message: '결제 인증 결과가 올바르지 않습니다.',
      });
    }
    return this.approve(client, payment, auth, authenticatedAt);
  }

  /**
   * 승인을 요청하겠다고 남긴다. 같은 주문의 다른 결제가 승인됐거나 결과를 모르면 BLOCKED 다 — 미리 열어 둔 결제창으로 두 번
   * 빠져나가지 않게, 주문 행을 잠그고 확인한다. 회원이 그 사이 탈퇴했거나 주문이 결제 대기가 아니면 그 까닭을 준다 — 승인을
   * 요청하지 않는다.
   */
  private claim(
    { pickupPaymentId, pickupOrderId, order }: PaymentWithOrder,
    authTid: string,
    authenticatedAt: Date,
  ): Promise<'CLAIMED' | 'BLOCKED' | 'TAKEN' | Failure> {
    return this.prisma.$transaction(async (tx) => {
      const refusal = await this.orders.refusalBeforeApproval(
        tx,
        order.customerId,
        pickupOrderId,
      );
      if (refusal) return refusal;
      const others = await tx.pickupPayment.count({
        where: {
          pickupOrderId,
          pickupPaymentId: { not: pickupPaymentId },
          ...when('APPROVED', ...UNCONFIRMED),
        },
      });
      if (others > 0) return 'BLOCKED';
      const { count } = await tx.pickupPayment.updateMany({
        where: { pickupPaymentId, status: 'READY' },
        data: {
          status: 'APPROVING',
          authTid,
          authenticatedAt,
          // 대사의 5분은 결제창을 연 때가 아니라 승인을 요청한 때부터 센다
          updatedAt: new Date(),
        },
      });
      return count > 0 ? 'CLAIMED' : 'TAKEN';
    });
  }

  /** 앱이 결과를 기다리며 묻는 값 — 승인된 결제, 결과를 모르는 결제, 마지막 시도 순서로 고른다 (F-PAYMNT 승인 결과 대기). */
  async findOutcome(
    customerId: number,
    orderId: number,
  ): Promise<PaymentOutcome> {
    const payments = await this.prisma.pickupPayment.findMany({
      where: { pickupOrderId: orderId, order: { customerId } },
      orderBy: { pickupPaymentId: 'desc' },
      include: { order: true },
    });
    // 결제창을 여럿 열었으면 나중 시도를 닫아도 앞 결제가 승인됐거나 아직 모를 수 있다 — 그때 실패라고 하면 또 결제한다
    const payment =
      payments.find(({ status }) => status === 'APPROVED') ??
      payments.find(({ status }) => UNCONFIRMED.includes(status)) ??
      payments[0];
    if (!payment) throw new NotFoundException('결제를 찾을 수 없습니다.');
    return toOutcome(payment);
  }

  /**
   * 승인 결과를 모르는 결제를 이니시스에 물어 맞춘다 (S-OCRECN 대사). 맞춘 건수를 돌려준다.
   * 이니시스를 부르는 동안 트랜잭션을 쥐지 않는다 — updated_at 을 밀어 다른 서버가 같은 건을 잡지 못하게 한다.
   */
  async settleUnconfirmed(): Promise<number> {
    const client = this.client();
    const payments = await this.prisma.pickupPayment.findMany({
      where: {
        status: { in: UNCONFIRMED },
        updatedAt: { lt: new Date(Date.now() - SETTLE_AFTER_MS) },
      },
      include: { order: true },
      orderBy: { pickupPaymentId: 'asc' },
    });
    let settled = 0;
    for (const payment of payments) {
      const { pickupPaymentId, updatedAt } = payment;
      const claimedAt = new Date();
      // 목록을 읽은 뒤 누가 손댔으면 건너뛴다. 앞 건이 오래 걸려도 다시 잡히지 않게 건마다 지금 시각으로 민다
      const { count } = await this.prisma.pickupPayment.updateMany({
        where: { pickupPaymentId, updatedAt, status: { in: UNCONFIRMED } },
        data: { updatedAt: claimedAt },
      });
      if (count === 0) continue;
      try {
        await this.settle(client, payment, {
          ...when(...UNCONFIRMED),
          updatedAt: claimedAt,
        });
        settled += 1;
      } catch (error) {
        const [failed] = await this.prisma.pickupPayment.updateManyAndReturn({
          where: { pickupPaymentId, ...when(...UNCONFIRMED) },
          data: {
            inquiryFailureCount: { increment: 1 },
            updatedAt: new Date(),
          },
          select: { inquiryFailureCount: true },
        });
        // 그 사이 다른 쪽이 끝낸 결제면 실패가 아니다
        if (!failed) continue;
        const { inquiryFailureCount } = failed;
        // 운영 알림을 보낼 곳이 생기면 ALERT_AFTER_FAILURES 번째에 보낸다
        this.logger[
          inquiryFailureCount >= ALERT_AFTER_FAILURES ? 'error' : 'warn'
        ](
          `결제 ${pickupPaymentId} 대사 실패 ${inquiryFailureCount}번째: ${describe(error)}`,
        );
      }
    }
    return settled;
  }

  private async settle(
    client: InicisClient,
    payment: PaymentWithOrder,
    guard: Guard,
  ): Promise<void> {
    const found = await client.inquire(
      payment.tid ? { tid: payment.tid } : { oid: payment.pgOrderId },
    );
    if (found.status !== 'APPROVED') {
      await this.close(
        payment,
        guard,
        found.status === 'CANCELED' ? 'NET_CANCELED' : 'FAILED',
        { code: found.status, message: UNCONFIRMED_MESSAGE },
      );
      return;
    }
    const tid = found.tid ?? payment.tid;
    if (!tid) throw new Error('승인됐는데 거래번호가 없다');
    try {
      // 이미 망취소 · 취소를 보냈고 그 결과만 모른다 — 뒤늦게 취소될 수 있으므로 주문으로 되살리지 않는다
      if (payment.status === 'NET_CANCELING')
        throw new ConflictException({
          code: 'CANCEL_REQUESTED',
          message: '취소를 요청한 결제입니다.',
        });
      if (found.amount === null) throw new Error('조회 응답에 거래금액이 없다');
      if (found.amount !== payment.amount)
        throw new ConflictException({
          code: 'PAID_AMOUNT_MISMATCH',
          message: '승인된 금액이 주문과 다릅니다.',
        });
      // 손님이 이미 왔을 시각이 지났거나 점포가 더는 받지 않는 주문을 새 주문으로 보내지 않는다
      const arrivalAt =
        payment.authenticatedAt!.getTime() +
        payment.order.pickupMinutes * 60_000;
      if (Date.now() >= arrivalAt)
        throw new ConflictException({
          code: 'ARRIVAL_PASSED',
          message: '도착 예정 시각이 지났습니다.',
        });
      await this.orders.assertPayable(
        payment.order.customerId,
        payment.pickupOrderId,
      );
      await this.save(payment, guard, payment.authenticatedAt!, {
        tid,
        approvedAt: payment.authenticatedAt!,
      });
    } catch (error) {
      if (!isUnusable(error)) throw error;
      // 망취소 시간(10분)이 지났으므로 보통 취소로 돌려준다
      if (!(await this.beginCancel(payment, guard, tid))) return;
      const refund = await client.refund(tid, '주문을 이어갈 수 없음');
      if (!refund.ok) throw new Error(`${refund.code} ${refund.message}`);
      await this.close(payment, when('NET_CANCELING'), 'NET_CANCELED', {
        code: 'ORDER_NOT_PAYABLE',
        message: UNCONFIRMED_MESSAGE,
      });
    }
  }

  /** 승인을 요청하지 않을 까닭. 없으면 null. */
  private async refusalOf(
    client: InicisClient,
    payment: PaymentWithOrder,
    result: InicisAuthResult,
  ): Promise<Failure | null> {
    if (result.P_STATUS !== '00')
      return {
        code: result.P_STATUS || 'NO_STATUS',
        message: result.P_RMESG || '결제를 마치지 못했습니다.',
      };
    if (Number(result.P_AMT) !== payment.amount)
      return {
        code: 'AMOUNT_MISMATCH',
        message: '결제 금액이 주문과 다릅니다.',
      };
    if (!result.P_AUTH_TID || !client.isKnownCenter(result.P_IDCNAME))
      return {
        code: 'INVALID_AUTH_RESULT',
        message: '결제 인증 결과가 올바르지 않습니다.',
      };
    try {
      await this.orders.assertPayable(
        payment.order.customerId,
        payment.pickupOrderId,
      );
      return null;
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      return error.getResponse() as Failure;
    }
  }

  private async approve(
    client: InicisClient,
    payment: PaymentWithOrder,
    auth: InicisAuth,
    paidAt: Date,
  ): Promise<PaymentOutcome> {
    let approval: Awaited<ReturnType<InicisClient['approve']>>;
    try {
      approval = await client.approve(auth);
    } catch (error) {
      const tid = error instanceof InicisError ? error.tid : null;
      return this.netCancel(client, payment, auth, tid, error);
    }
    if (!approval.ok)
      return this.close(payment, when('APPROVING'), 'FAILED', approval);
    try {
      const order = await this.save(
        payment,
        when('APPROVING'),
        paidAt,
        approval,
      );
      return { status: 'PAID', order };
    } catch (error) {
      return this.netCancel(client, payment, auth, approval.tid, error);
    }
  }

  /**
   * 주문을 접수대기로 넘기는 것과 결제 승인 기록을 한 트랜잭션에 남긴다. 이 결제가 이미 승인으로 남았으면 그 결과를 준다.
   * 이 주문에 쓸 수 없는 승인이면 UNUSABLE 의 코드로 던진다.
   */
  private save(
    payment: PaymentWithOrder,
    guard: Guard,
    paidAt: Date,
    approval: Pick<InicisApproval, 'tid' | 'approvedAt'> &
      Partial<InicisApproval>,
  ): Promise<PaidOrderDto> {
    const { pickupPaymentId, pickupOrderId } = payment;
    return this.prisma.$transaction(async (tx) => {
      // 주문 행을 잠근다 — 같은 주문의 저장은 여기서부터 차례로 된다
      const order = await this.orders.completePayment(
        tx,
        payment.order.customerId,
        pickupOrderId,
        paidAt,
      );
      const paid = await tx.pickupPayment.findFirst({
        where: { pickupOrderId, status: 'APPROVED' },
      });
      if (paid?.pickupPaymentId === pickupPaymentId) return order;
      if (paid)
        throw new ConflictException({
          code: 'ORDER_PAID_BY_ANOTHER',
          message: '다른 결제로 이미 결제된 주문입니다.',
        });
      const { count } = await tx.pickupPayment.updateMany({
        where: { pickupPaymentId, ...guard },
        data: {
          status: 'APPROVED',
          tid: approval.tid,
          approvedAt: approval.approvedAt,
          approvalNumber: approval.approvalNumber,
          cardName: approval.cardName,
          cardNumber: approval.cardNumber,
          installmentMonths: approval.installmentMonths,
          acquirerName: approval.acquirerName,
          easyPayCode: approval.easyPayCode,
          updatedAt: new Date(),
        },
      });
      if (count === 0) throw new Error('이미 끝났거나 되돌리는 중인 결제다');
      return order;
    });
  }

  /**
   * 승인 응답을 놓쳤거나 저장하지 못한 결제를 되돌린다 (ORD-09). 되돌렸는지도 모르면 NET_CANCELING 으로 남아 대사가 맞춘다.
   */
  private async netCancel(
    client: InicisClient,
    payment: PaymentWithOrder,
    auth: InicisAuth,
    tid: string | null,
    cause: unknown,
  ): Promise<PaymentOutcome> {
    const { pickupPaymentId } = payment;
    // DB 에 못 적어도 사람이 가맹점관리자에서 찾을 수 있게 거래번호를 로그에 남긴다
    const label = `결제 ${pickupPaymentId}(주문번호 ${auth.oid} · 승인 거래번호 ${tid ?? '모름'})`;
    this.logger.error(`${label} 망취소: ${describe(cause)}`);
    try {
      // 대사가 먼저 실패로 닫았어도 승인됐을 수 있으므로 되돌린다
      const begun = await withRetry(() =>
        this.beginCancel(payment, when('APPROVING', 'FAILED'), tid),
      );
      if (!begun) return await this.reload(payment);
      await client.netCancel(auth, '결제 결과 확인 실패');
      return await this.close(payment, when('NET_CANCELING'), 'NET_CANCELED', {
        code: 'NET_CANCELED',
        message: UNCONFIRMED_MESSAGE,
      });
    } catch (error) {
      this.logger.error(
        `${label} 망취소 실패 — 대사에서 다시 본다: ${describe(error)}`,
      );
      return { status: 'CONFIRMING' };
    }
  }

  /**
   * 되돌리기 시작했다고 남긴다. 커밋 중인 저장이 있으면 행 잠금이 풀릴 때까지 기다리므로, 저장이 끝난 결제를 되돌리지 않는다.
   * 다른 쪽이 이미 끝냈으면 false 다.
   */
  private async beginCancel(
    { pickupPaymentId }: PickupPayment,
    guard: Guard,
    tid: string | null,
  ): Promise<boolean> {
    const { count } = await this.prisma.pickupPayment.updateMany({
      where: { pickupPaymentId, ...guard },
      data: {
        status: 'NET_CANCELING',
        failureCode: null,
        failureMessage: null,
        updatedAt: new Date(),
        ...(tid && { tid }),
      },
    });
    return count > 0;
  }

  /** 결제 시도를 끝낸다. 주문은 결제 대기로 두어 다시 결제할 수 있다 (ORD-02). */
  private async close(
    payment: PickupPayment,
    guard: Guard,
    to: 'FAILED' | 'NET_CANCELED',
    { code, message }: Failure,
  ): Promise<PaymentOutcome> {
    const { count } = await this.prisma.pickupPayment.updateMany({
      where: {
        pickupPaymentId: payment.pickupPaymentId,
        ...guard,
      },
      data: {
        status: to,
        failureCode: code,
        failureMessage: message,
        updatedAt: new Date(),
      },
    });
    return count === 0
      ? this.reload(payment)
      : { status: 'FAILED', code, message };
  }

  private async reload({
    pickupPaymentId,
  }: PickupPayment): Promise<PaymentOutcome> {
    return toOutcome(
      await this.prisma.pickupPayment.findUniqueOrThrow({
        where: { pickupPaymentId },
        include: { order: true },
      }),
    );
  }

  private client(): InicisClient {
    if (!this.inicis)
      throw new ServiceUnavailableException('결제를 사용할 수 없습니다.');
    return this.inicis;
  }
}

const isUnusable = (error: unknown) =>
  error instanceof HttpException &&
  UNUSABLE.has((error.getResponse() as Failure).code);

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/** 일시 오류면 잠시 뒤 다시 한다. 마지막까지 안 되면 그 오류를 던진다. */
async function withRetry<T>(work: () => Promise<T>): Promise<T> {
  for (const delay of CANCEL_RETRY_DELAYS_MS)
    try {
      return await work();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  return work();
}

/** 로그용 — stack 에는 cause(시간 초과 · 인증서 오류 등)가 나오지 않아 함께 적는다. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause
    ? ` — 원인: ${inspect(error.cause, { breakLength: Infinity })}`
    : '';
  return `${error.stack ?? error.message}${cause}`;
}

function toOutcome(payment: PaymentWithOrder): PaymentOutcome {
  switch (payment.status) {
    case 'READY':
    case 'APPROVING':
    case 'NET_CANCELING':
      return { status: 'CONFIRMING' };
    case 'APPROVED':
      return { status: 'PAID', order: toPaidOrder(payment.order) };
    case 'FAILED':
    case 'NET_CANCELED':
      return {
        status: 'FAILED',
        code: payment.failureCode!,
        message: payment.failureMessage!,
      };
  }
}
