import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { PickupStoreSetting, Prisma } from '@prisma/client';
import { INVALID_SESSION_MESSAGE } from '../../auth-session/auth-session.service';
import { rememberRequestNote } from '../request-notes/recent-request-notes';
import { PrismaService } from '../../prisma/prisma.service';
import { kstToday } from '../../staff-members/kst-date';
import {
  type CatalogStore,
  StoreCatalogService,
} from '../catalog/store-catalog.service';
import { RefundsService } from '../refunds/refunds.service';
import type {
  CanceledOrderDto,
  CreatedOrderDto,
  OrderCheckDto,
  PaidOrderDto,
} from './dto/order.response.dto';
import { cancelWaitingOrder } from './cancel-order';
import {
  amountsOf,
  checkLine,
  isPickupMinutesAllowed,
  isTakingOrders,
  MAX_CART_LINES,
  orderNumberOf,
  pickupNumberRangeOf,
  type OrderLine,
  type PricedLine,
  nextUpdatedAt,
} from './order-rules';

/** 점포 설정 행이 없을 때의 도착 최소 시간 — 0(「지금」)으로 본다. 설정이 없으면 어차피 주문을 받지 않는 점포다. */
const DEFAULT_MIN_PICKUP_MINUTES = 0;
/** 이니시스 결제창의 최소 결제 금액(원). */
const MIN_PAYMENT_AMOUNT = 1000;
/** 이니시스 결제 금액(`P_AMT`)은 9자리까지다. */
const MAX_PAYMENT_AMOUNT = 999_999_999;

/** 고객 취소는 사유를 받지 않는다 (S-ODCNCL). */
const CUSTOMER_CANCEL_REASON = '고객 요청';

export type OrderRequest = {
  storeId: number;
  pickupMinutes: number;
  requestNote: string | null;
  lines: OrderLine[];
};

const notFound = () =>
  new HttpException(
    {
      statusCode: HttpStatus.NOT_FOUND,
      error: 'Not Found',
      code: 'ORDER_NOT_FOUND',
      message: '주문을 찾을 수 없습니다.',
    },
    HttpStatus.NOT_FOUND,
  );
const conflict = (code: string, message: string, extra: object = {}) =>
  new HttpException(
    {
      statusCode: HttpStatus.CONFLICT,
      error: 'Conflict',
      code,
      message,
      ...extra,
    },
    HttpStatus.CONFLICT,
  );
const abandoned = () =>
  conflict(
    'ORDER_ABANDONED',
    '다른 곳에서 결제를 다시 시작해 이 결제는 진행하지 않았습니다.',
  );
const alreadyPaid = () =>
  conflict('ORDER_ALREADY_PAID', '이미 결제된 주문입니다.');

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: StoreCatalogService,
    private readonly refunds: RefundsService,
  ) {}

  /** 결제 전 확인 — 점포 · 픽업시간 · 메뉴 · 가격을 지금 값으로 보고 걸린 것을 모두 준다 (S-PYCHCK). */
  async check(request: OrderRequest): Promise<OrderCheckDto> {
    return (await this.inspect(request, new Date())).check;
  }

  /**
   * [동의하고 결제] — 다시 확인하고 주문을 결제 대기로 만든다 (S-PYCHCK · S-OCAPPR).
   * 이 요청을 받은 시각을 취소 제한 안내에 동의한 시각으로 남긴다 (ORD-03). 주문자 이름 · 휴대전화번호는 회원 정보에서 복사한다 (ORD-20).
   */
  async create(
    customerId: number,
    request: OrderRequest,
  ): Promise<CreatedOrderDto> {
    const { check, store, lines } = await this.inspect(request, new Date());
    if (!check.isOrderable || !store)
      throw conflict(
        'ORDER_CHECK_FAILED',
        '주문할 수 없습니다. 장바구니를 확인해 주세요.',
        { check },
      );

    const amounts = amountsOf(lines);
    const orderId = await this.prisma.$transaction(async (tx) => {
      // 회원마다 결제 대기 주문은 하나다 — 여러 기기가 함께 만들어도 차례로 버리고 만든다 (ORD-02)
      await this.lockCustomer(tx, customerId);
      // 가드가 확인한 뒤 탈퇴했을 수 있다. 탈퇴도 이 잠금을 먼저 잡으므로, 잠금 뒤에 보면 탈퇴한 회원의 주문이 생기지 않는다
      const customer = await tx.customer.findFirst({
        where: { customerId, status: 'ACTIVE' },
        select: { name: true, phone: true },
      });
      if (!customer?.name || !customer.phone)
        throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
      // 잠금을 얻은 뒤의 시각이라야 앞 기기가 만든 주문보다 늦다
      const now = new Date();
      await this.abandonPending(tx, { customerId }, now);
      const order = await tx.pickupOrder.create({
        data: {
          bpCodeId: store.bpCodeId,
          storeId: store.storeId,
          customerId,
          pickupMinutes: request.pickupMinutes,
          requestNote: request.requestNote?.trim() || null,
          customerName: customer.name,
          customerPhone: customer.phone,
          storeName: store.name,
          storePhone: store.phone,
          storeAddress: store.address,
          bizRegistrationNumber: store.bizRegistrationNumber,
          bizCeoName: store.bizCeoName,
          ...amounts,
          consentedAt: now,
          createdAt: now,
          updatedAt: now,
          items: {
            create: lines.map(({ options, ...line }) => ({
              ...line,
              options: { create: options },
            })),
          },
          statusHistories: {
            create: {
              toStatus: 'PAYMENT_PENDING',
              actor: 'CUSTOMER',
              changedAt: now,
            },
          },
        },
      });
      return order.pickupOrderId;
    });
    return { orderId, paymentAmount: amounts.paymentAmount };
  }

  /** 탈퇴하는 회원의 결제 대기 주문을 모두 버린다. 주문 생성과 같은 잠금을 써서 동시에 만든 주문도 버린다. */
  async abandonAllPending(
    tx: Prisma.TransactionClient,
    customerId: number,
  ): Promise<void> {
    await this.lockCustomer(tx, customerId);
    await this.abandonPending(tx, { customerId }, new Date());
  }

  /** 결제 실패 화면의 [주문 취소] — 결제 대기 주문을 결제 실패로 남긴다 (S-PYFAIL). 이미 버렸으면 그대로 둔다. */
  async abandon(customerId: number, orderId: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const where = { customerId, pickupOrderId: orderId };
      if (await this.abandonPending(tx, where, new Date())) return;
      const order = await tx.pickupOrder.findFirst({ where });
      if (!order) throw notFound();
      if (order.status !== 'PAYMENT_FAILED') throw alreadyPaid();
    });
  }

  /**
   * PG 승인 요청 직전 확인 — 결제 대기인지, 점포가 주문을 받는지, 품절 · 숨김이 없는지 본다 (S-PYAPPR).
   * 가격은 주문을 만들 때 고정했으므로 보지 않는다.
   *
   * 확인한 뒤 PG 승인을 기다리는 사이에 다른 기기가 새 주문을 만들면 이 주문은 버려진다. PG 호출 동안 행을 잠그지 않으므로
   * 여기서 막을 수 없고, completePayment 가 PAID_ORDER_ABANDONED 로 알린다.
   */
  async assertPayable(customerId: number, orderId: number): Promise<void> {
    const order = await this.prisma.pickupOrder.findFirst({
      where: { pickupOrderId: orderId, customerId },
      include: { items: { include: { options: true } } },
    });
    if (!order) throw notFound();
    if (order.status === 'PAYMENT_FAILED') throw abandoned();
    if (order.status !== 'PAYMENT_PENDING') throw alreadyPaid();

    const { check } = await this.inspect(
      {
        storeId: order.storeId,
        pickupMinutes: order.pickupMinutes,
        requestNote: null,
        lines: order.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          options: item.options,
          shownLineAmount: item.lineAmount,
        })),
      },
      new Date(),
    );
    if (check.issues.includes('STORE_NOT_ACCEPTING'))
      throw conflict(
        'STORE_NOT_ACCEPTING',
        '지금은 주문을 받지 않는 점포입니다.',
      );
    const isBlocked = check.lines.some(({ issues }) =>
      issues.some((i) => i !== 'PRICE_CHANGED' && i !== 'OPTION_INVALID'),
    );
    if (isBlocked) throw conflict('SOLD_OUT', '품절된 메뉴가 있습니다.');
  }

  /**
   * PG 승인 요청 직전 — 탈퇴와 같은 잠금을 잡은 뒤 회원이 이용중인지, 주문이 아직 결제 대기인지 본다. 주문 행은 부르는 쪽의
   * 트랜잭션이 끝날 때까지 잠근다. 승인을 요청하지 말아야 하면 그 까닭(code · message)을, 아니면 null 을 준다.
   *
   * 잠금 순서는 주문 생성 · 탈퇴와 같다(회원 잠금 → 주문 행). 탈퇴가 먼저면 탈퇴가 이 주문을 버렸거나 회원이 탈퇴로 보이고,
   * 나중이면 탈퇴가 승인 중인 결제를 보고 ORDER_IN_PROGRESS 로 거절된다. 지금은 탈퇴가 늘 주문도 버리므로 주문 상태만 봐도
   * 결과가 같다 — 회원 상태 확인은 정지처럼 주문을 버리지 않는 회원 상태가 생길 때를 위한 것이다.
   */
  async refusalBeforeApproval(
    tx: Prisma.TransactionClient,
    customerId: number,
    orderId: number,
  ): Promise<{ code: string; message: string } | null> {
    await this.lockCustomer(tx, customerId);
    const isActive = await tx.customer.count({
      where: { customerId, status: 'ACTIVE' },
    });
    if (!isActive)
      return {
        code: 'CUSTOMER_INACTIVE',
        message: '탈퇴했거나 이용할 수 없는 회원입니다.',
      };
    const [order] = await tx.$queryRaw<
      { status: string }[]
    >`SELECT status FROM pickup_orders WHERE pickup_order_id = ${orderId} AND customer_id = ${customerId} FOR UPDATE`;
    if (order?.status === 'PAYMENT_PENDING') return null;
    const { code, message } = (
      order?.status === 'PAYMENT_FAILED' ? abandoned() : alreadyPaid()
    ).getResponse() as { code: string; message: string };
    return { code, message };
  }

  /**
   * 결제가 승인된 주문을 접수대기로 넘긴다 (S-OCAPPR) — 번호 발급 · 이력 · 새 주문 이벤트 · 장바구니 비우기를 부르는 쪽의
   * 트랜잭션에 남긴다.
   * 승인된 뒤라 점포 · 품절은 다시 보지 않는다. 같은 주문으로 다시 부르면 처음 결과를 준다.
   *
   * 승인 요청 사이에 버려진 주문이면 409 PAID_ORDER_ABANDONED 다 — 돈은 빠져나갔으므로 부르는 쪽이 반드시 망취소한다.
   * 한 주문이 두 번 승인됐는지는 여기서 가르지 않는다 — 부르는 쪽이 결제 기록으로 보고 나중 것을 망취소한다.
   * 이 함수는 승인을 확인하지 않으므로 고객 요청에서 바로 부르면 안 된다.
   *
   * @param paidAt 고객이 PG 인증을 마친 결과가 서버에 도착한 시각 — 영업일 · 도착 예정 시각의 기준이다
   */
  async completePayment(
    tx: Prisma.TransactionClient,
    customerId: number,
    orderId: number,
    paidAt: Date,
  ): Promise<PaidOrderDto> {
    const locked = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM pickup_orders WHERE pickup_order_id = ${orderId} AND customer_id = ${customerId} FOR UPDATE`;
    if (!locked.length) throw notFound();
    const order = await tx.pickupOrder.findUniqueOrThrow({
      where: { pickupOrderId: orderId },
    });
    if (order.status === 'PAYMENT_FAILED')
      throw conflict(
        'PAID_ORDER_ABANDONED',
        '다른 곳에서 결제를 다시 시작해 이 결제는 취소됩니다.',
      );
    if (order.status !== 'PAYMENT_PENDING') return toPaidOrder(order);

    const { storeId } = order;
    const setting = await tx.pickupStoreSetting.findUniqueOrThrow({
      where: { storeId },
    });
    const numbers = await this.issueNumbers(tx, setting, paidAt);
    const now = new Date();
    const status = 'WAITING_ACCEPTANCE';
    await tx.pickupOrderStatusHistory.create({
      data: {
        pickupOrderId: orderId,
        fromStatus: order.status,
        toStatus: status,
        actor: 'SYSTEM',
        changedAt: now,
      },
    });
    await tx.pickupOrderEvent.create({
      data: {
        pickupOrderId: orderId,
        storeId,
        kind: 'ORDER_CREATED',
        status,
        createdAt: now,
      },
    });
    // 승인과 같은 트랜잭션에서 회원 장바구니를 통째로 비운다 — 앱이 결과를 못 받거나 대사가 승인을 확정해도 남지 않고,
    // 결제하는 사이 다른 기기에서 담은 메뉴도 함께 지운다 (F-CRTEDT). 줄 · 옵션은 외래키로 함께 지워진다.
    await tx.pickupCart.deleteMany({ where: { customerId } });
    // 요청사항은 승인될 때 최근 요청사항에 넣는다 — 그 주문이 나중에 취소되어도 빼지 않는다 (S-PRNOTE)
    if (order.requestNote)
      await rememberRequestNote(tx, customerId, order.requestNote, now);
    const after = (from: Date, minutes: number) =>
      new Date(from.getTime() + minutes * 60_000);
    return toPaidOrder(
      await tx.pickupOrder.update({
        where: { pickupOrderId: orderId },
        data: {
          status,
          ...numbers,
          paidAt,
          arrivalAt: after(paidAt, order.pickupMinutes),
          autoCancelAt: after(now, setting.autoCancelMinutes),
          updatedAt: nextUpdatedAt(order.updatedAt, now),
        },
      }),
    );
  }

  /**
   * 고객이 접수대기 주문을 취소한다 (S-ODCNCL). 이미 고객이 취소했으면 처음 결과를 준다 — 응답을 놓쳐 다시 보내도 한 번만 취소된다.
   */
  async cancel(customerId: number, orderId: number): Promise<CanceledOrderDto> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        unknown[]
      >`SELECT 1 FROM pickup_orders WHERE pickup_order_id = ${orderId} AND customer_id = ${customerId} FOR UPDATE`;
      if (!locked.length) throw notFound();
      const order = await tx.pickupOrder.findUniqueOrThrow({
        where: { pickupOrderId: orderId },
      });
      const { status } = order;
      if (status === 'PAYMENT_PENDING' || status === 'PAYMENT_FAILED')
        throw notFound();
      if (status === 'CUSTOMER_CANCELED') return toCanceledOrder(order);
      if (status === 'STORE_CANCELED')
        throw conflict('ORDER_ALREADY_CANCELED', '이미 취소된 주문입니다.', {
          status,
        });
      if (status !== 'WAITING_ACCEPTANCE')
        throw conflict(
          'STORE_ALREADY_ACCEPTED',
          '매장이 이미 접수해 취소할 수 없습니다.',
          { status },
        );

      return toCanceledOrder(
        await cancelWaitingOrder(tx, this.refunds, order, {
          toStatus: 'CUSTOMER_CANCELED',
          actor: 'CUSTOMER',
          claimType: 'CUSTOMER_CANCEL',
          reason: CUSTOMER_CANCEL_REASON,
        }),
      );
    });
  }

  private async inspect(
    request: OrderRequest,
    now: Date,
  ): Promise<{
    check: OrderCheckDto;
    store: CatalogStore | null;
    lines: PricedLine[];
  }> {
    const { storeId } = request;
    const [store, setting] = await Promise.all([
      this.catalog.findStore(storeId),
      this.prisma.pickupStoreSetting.findUnique({ where: { storeId } }),
    ]);
    const products = store
      ? await this.catalog.findProducts(
          store,
          request.lines.map((line) => line.productId),
          now,
        )
      : null;
    // 점포가 없으면 메뉴를 볼 수 없다 — 줄마다 지워진 메뉴라고 하지 않고 점포 문제만 알린다
    const checked = products
      ? request.lines.map((line) =>
          checkLine(line, products.get(line.productId)),
        )
      : [];
    const lines = checked.flatMap(({ priced }) => (priced ? [priced] : []));
    const paymentAmount =
      lines.length === request.lines.length
        ? amountsOf(lines).paymentAmount
        : null;

    const minPickupMinutes =
      setting?.minPickupMinutes ?? DEFAULT_MIN_PICKUP_MINUTES;

    const issues: OrderCheckDto['issues'] = [];
    if (!store || !isTakingOrders(setting, now))
      issues.push('STORE_NOT_ACCEPTING');
    if (!isPickupMinutesAllowed(request.pickupMinutes, minPickupMinutes))
      issues.push('PICKUP_MINUTES_UNAVAILABLE');
    if (request.lines.length > MAX_CART_LINES) issues.push('CART_FULL');
    if (paymentAmount === 0) issues.push('ZERO_AMOUNT');
    else if (paymentAmount !== null && paymentAmount < MIN_PAYMENT_AMOUNT)
      issues.push('BELOW_MINIMUM_AMOUNT');
    else if (paymentAmount !== null && paymentAmount > MAX_PAYMENT_AMOUNT)
      issues.push('ABOVE_MAXIMUM_AMOUNT');

    return {
      store,
      lines,
      check: {
        isOrderable:
          issues.length === 0 && checked.every((c) => c.issues.length === 0),
        issues,
        minPickupMinutes,
        paymentAmount,
        lines: checked.map(({ issues: lineIssues, priced }, i) => ({
          productId: request.lines[i].productId,
          issues: lineIssues,
          lineAmount: priced?.lineAmount ?? null,
        })),
      },
    };
  }

  /** 같은 회원의 주문 생성과 탈퇴를 차례로 처리한다. 탈퇴(CustomerProfileService.withdraw)도 회원 행보다 먼저 잡는다. */
  private async lockCustomer(
    tx: Prisma.TransactionClient,
    customerId: number,
  ): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pickup_orders:customer:${customerId}`}, 0))`;
  }

  /** 조건에 맞는 결제 대기 주문을 결제 실패로 바꾸고, 바꾼 것이 있는지 돌려준다. */
  private async abandonPending(
    tx: Prisma.TransactionClient,
    where: Prisma.PickupOrderWhereInput,
    now: Date,
  ): Promise<boolean> {
    const dropped = await tx.pickupOrder.updateManyAndReturn({
      where: { ...where, status: 'PAYMENT_PENDING' },
      data: { status: 'PAYMENT_FAILED', updatedAt: now },
      select: { pickupOrderId: true },
    });
    await tx.pickupOrderStatusHistory.createMany({
      data: dropped.map(({ pickupOrderId }) => ({
        pickupOrderId,
        fromStatus: 'PAYMENT_PENDING',
        toStatus: 'PAYMENT_FAILED',
        actor: 'CUSTOMER',
        changedAt: now,
      })),
    });
    return dropped.length > 0;
  }

  /** 점포 · 영업일의 다음 주문번호와 픽업번호 (S-OCNUMB). 발급 기록 행의 잠금이 커밋까지 이어져 차례로 매긴다. */
  private async issueNumbers(
    tx: Prisma.TransactionClient,
    setting: PickupStoreSetting,
    paidAt: Date,
  ): Promise<{ orderNumber: string; pickupNumber: number }> {
    const { storeId } = setting;
    const businessDate = kstToday(paidAt);
    const [start, end] = pickupNumberRangeOf(setting, businessDate);
    const storeCode = await this.catalog.getStoreCode(tx, storeId);
    const [issued] = await tx.$queryRaw<
      { sequence: number; pickupNumber: number }[]
    >`
      INSERT INTO pickup_number_counters AS c (store_id, business_date, last_order_sequence, last_pickup_number)
      VALUES (${storeId}, ${businessDate.toISOString().slice(0, 10)}::date, 1, ${start})
      ON CONFLICT (store_id, business_date) DO UPDATE
        SET last_order_sequence = c.last_order_sequence + 1,
            last_pickup_number = CASE WHEN c.last_pickup_number < ${start} OR c.last_pickup_number >= ${end} THEN ${start} ELSE c.last_pickup_number + 1 END
      RETURNING last_order_sequence AS "sequence", last_pickup_number AS "pickupNumber"`;
    return {
      orderNumber: orderNumberOf(businessDate, storeCode, issued.sequence),
      pickupNumber: issued.pickupNumber,
    };
  }
}

/** 결제가 끝난 주문에는 번호 · 도착 예정 시각이 늘 있다(CHECK pickup_orders_paid_check). */
export function toPaidOrder(order: {
  pickupOrderId: number;
  orderNumber: string | null;
  pickupNumber: number | null;
  arrivalAt: Date | null;
}): PaidOrderDto {
  return {
    orderId: order.pickupOrderId,
    orderNumber: order.orderNumber!,
    pickupNumber: order.pickupNumber!,
    arrivalAt: order.arrivalAt!.toISOString(),
  };
}

const toCanceledOrder = (order: {
  pickupOrderId: number;
  canceledAt: Date | null;
}): CanceledOrderDto => ({
  orderId: order.pickupOrderId,
  canceledAt: order.canceledAt!.toISOString(),
});
