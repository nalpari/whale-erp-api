import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { PickupRemakeFaultType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { kstDayStart, kstToday } from '../../staff-members/kst-date';
import { RefundsService } from '../refunds/refunds.service';
import { StoreAcceptanceService } from '../store-acceptance/store-acceptance.service';
import type {
  ActiveStoreOrderListDto,
  StoreOrderDto,
} from './dto/store-order.response.dto';
import {
  judgeStoreAction,
  nextUpdatedAt,
  STORE_ACTIONS,
  type StoreAction,
  type StoreOrderRejectionCode,
} from './store-order-rules';
import {
  STORE_ORDER_INCLUDE,
  type StoreOrderRow,
  toStoreOrder,
} from './store-order-view';

type RemakeItem = { orderItemId: number; quantity: number };
type RemakeCommand = {
  action: 'REMAKE';
  reason: string;
  faultType: PickupRemakeFaultType;
  items: RemakeItem[];
};
export type StoreCommand =
  | { action: Exclude<StoreAction, 'REJECT' | 'CANCEL' | 'REMAKE'> }
  | { action: 'REJECT' | 'CANCEL'; reason: string }
  | RemakeCommand;

/** 처리를 끝낸 응답 — 중복 방지 키에 그대로 남긴다. */
type Outcome = { status: number; body: object };

const REJECTION_MESSAGES: Record<StoreOrderRejectionCode, string> = {
  CUSTOMER_ALREADY_CANCELED: '고객이 이미 취소한 주문입니다.',
  ORDER_ALREADY_CANCELED: '이미 취소된 주문입니다.',
  ORDER_ALREADY_PROCESSED: '다른 PC에서 이미 처리한 주문입니다.',
  PICKUP_UNDO_EXPIRED: '완료 취소할 수 있는 시간이 지났습니다.',
  CLAIM_DEADLINE_PASSED: '취소하거나 재제조할 수 있는 시간이 지났습니다.',
};

const failure = (
  status: number,
  error: string,
  code: string,
  message: string,
  extra: object = {},
): Outcome => ({
  status,
  body: { statusCode: status, error, code, message, ...extra },
});

@Injectable()
export class StoreOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refunds: RefundsService,
    private readonly acceptance: StoreAcceptanceService,
  ) {}

  /** 처리할 주문 — 남은 주문 전체(날짜 무관)와 오늘 결제한 픽업완료, 결제 오래된순 (S-SYEVNT). */
  async listActive(storeId: number): Promise<ActiveStoreOrderListDto> {
    const now = new Date();
    const orders = await this.prisma.pickupOrder.findMany({
      where: {
        storeId,
        OR: [
          { status: { in: ['WAITING_ACCEPTANCE', 'PREPARING', 'READY'] } },
          { status: 'PICKED_UP', paidAt: { gte: kstDayStart(kstToday(now)) } },
        ],
      },
      include: STORE_ORDER_INCLUDE,
      orderBy: [{ paidAt: 'asc' }, { pickupOrderId: 'asc' }],
    });
    return {
      items: orders.map(toStoreOrder),
      total: orders.length,
      serverTime: now.toISOString(),
    };
  }

  /**
   * 매장 요청 하나를 한 번만 처리한다 (S-SYCHNG · ORD-11 · ORD-12).
   *
   * 키는 트랜잭션이 끝날 때까지 쥐는 advisory lock 으로 잡는다. 주문 변경과 처음 결과를 한 트랜잭션으로 남기므로
   * 롤백되면 잠금 · 결과 · 변경이 함께 사라져 같은 키로 다시 처리할 수 있다.
   */
  async act(
    storeId: number,
    orderId: number,
    idempotencyKey: string,
    command: StoreCommand,
  ): Promise<StoreOrderDto> {
    const key = idempotencyKey.toLowerCase();
    const requestHash = hashRequest(orderId, command);

    const outcome = await this.prisma.$transaction(
      async (tx): Promise<Outcome> => {
        const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${`pickup_store_requests:${storeId}:${key}`}, 0)) AS locked`;
        if (!locked)
          return failure(
            HttpStatus.CONFLICT,
            'Conflict',
            'IDEMPOTENCY_KEY_IN_USE',
            '같은 요청을 처리하고 있습니다. 잠시 뒤 다시 보내 주세요.',
          );

        const done = await tx.pickupStoreRequest.findUnique({
          where: { storeId_idempotencyKey: { storeId, idempotencyKey: key } },
        });
        if (done)
          return done.requestHash === requestHash
            ? { status: done.responseStatus, body: done.responseBody as object }
            : failure(
                HttpStatus.UNPROCESSABLE_ENTITY,
                'Unprocessable Entity',
                'IDEMPOTENCY_KEY_MISMATCH',
                '같은 중복 방지 키로 다른 요청을 보냈습니다.',
              );

        const result = await this.process(tx, storeId, orderId, key, command);
        await tx.pickupStoreRequest.create({
          data: {
            storeId,
            idempotencyKey: key,
            requestHash,
            responseStatus: result.status,
            responseBody: result.body,
          },
        });
        return result;
      },
    );

    // 거절도 커밋해야 키에 남으므로 트랜잭션 밖에서 던진다
    if (outcome.status >= 400)
      throw new HttpException(outcome.body, outcome.status);
    return outcome.body as StoreOrderDto;
  }

  private async process(
    tx: Prisma.TransactionClient,
    storeId: number,
    orderId: number,
    idempotencyKey: string,
    command: StoreCommand,
  ): Promise<Outcome> {
    const locked = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM pickup_orders WHERE pickup_order_id = ${orderId} AND store_id = ${storeId} FOR UPDATE`;
    const order = await tx.pickupOrder.findFirst({
      where: {
        pickupOrderId: orderId,
        storeId,
        status: { notIn: ['PAYMENT_PENDING', 'PAYMENT_FAILED'] },
      },
      include: STORE_ORDER_INCLUDE,
    });
    // 잠근 행이 없으면 그 사이 생긴 주문이 보여도 잠금 없이 처리하지 않는다
    if (!locked.length || !order)
      return failure(
        HttpStatus.NOT_FOUND,
        'Not Found',
        'ORDER_NOT_FOUND',
        '주문을 찾을 수 없습니다.',
      );

    // 잠금을 얻은 뒤의 시각으로 기한을 본다
    const now = new Date();
    const code = judgeStoreAction(command.action, order, now);
    if (code)
      return failure(
        HttpStatus.CONFLICT,
        'Conflict',
        code,
        REJECTION_MESSAGES[code],
        { order: toStoreOrder(order) },
      );
    if (command.action === 'REMAKE' && !isRemakable(order, command.items))
      return failure(
        HttpStatus.BAD_REQUEST,
        'Bad Request',
        'INVALID_REMAKE_ITEMS',
        '다시 만들 메뉴와 수량을 확인해 주세요.',
      );

    const updated = await this.apply(tx, order, command, idempotencyKey, now);
    return {
      status: command.action === 'REMAKE' ? HttpStatus.CREATED : HttpStatus.OK,
      body: toStoreOrder(updated),
    };
  }

  private async apply(
    tx: Prisma.TransactionClient,
    order: StoreOrderRow,
    command: StoreCommand,
    idempotencyKey: string,
    now: Date,
  ): Promise<StoreOrderRow> {
    const { pickupOrderId, storeId } = order;
    const to = STORE_ACTIONS[command.action].to;
    const reason = 'reason' in command ? command.reason : null;

    if (reason !== null) {
      const { pickupClaimId } = await tx.pickupClaim.create({
        data: {
          pickupOrderId,
          claimType:
            command.action === 'REMAKE'
              ? 'REMAKE'
              : command.action === 'REJECT'
                ? 'STORE_REJECT'
                : 'STORE_CANCEL',
          actor: 'STORE',
          reason,
          createdAt: now,
          ...(command.action === 'REMAKE' && {
            faultType: command.faultType,
            items: {
              create: command.items.map((item) => ({
                pickupOrderItemId: item.orderItemId,
                quantity: item.quantity,
              })),
            },
          }),
        },
      });
      if (to === 'STORE_CANCELED')
        await this.refunds.request(tx, order, pickupClaimId, now);
    }
    if (to)
      await tx.pickupOrderStatusHistory.create({
        data: {
          pickupOrderId,
          fromStatus: order.status,
          toStatus: to,
          actor: 'STORE',
          reason,
          idempotencyKey,
          changedAt: now,
        },
      });
    if (command.action === 'ACCEPT')
      await this.acceptance.resetStreak(tx, storeId);
    await tx.pickupOrderEvent.create({
      data: {
        pickupOrderId,
        storeId,
        kind: 'ORDER_UPDATED',
        status: to ?? order.status,
        createdAt: now,
      },
    });
    return tx.pickupOrder.update({
      where: { pickupOrderId },
      data: {
        ...(to && { status: to }),
        ...stamps(command.action, reason, now),
        updatedAt: nextUpdatedAt(order.updatedAt, now),
      },
      include: STORE_ORDER_INCLUDE,
    });
  }
}

function stamps(
  action: StoreAction,
  reason: string | null,
  now: Date,
): Prisma.PickupOrderUpdateInput {
  switch (action) {
    case 'ACCEPT':
      return { acceptedAt: now };
    case 'READY':
      return { readyAt: now };
    case 'PICKUP':
      return { pickedUpAt: now };
    case 'UNDO_PICKUP':
      return { pickedUpAt: null };
    case 'REJECT':
    case 'CANCEL':
      return { canceledAt: now, cancelActor: 'STORE', cancelReason: reason };
    case 'REMAKE':
      return {};
  }
}

/** 한 줄 이상, 같은 줄은 한 번, 수량은 1 ~ 그 줄의 주문 수량. */
function isRemakable(order: StoreOrderRow, items: RemakeItem[]): boolean {
  const ordered = new Map(
    order.items.map((item) => [item.pickupOrderItemId, item.quantity]),
  );
  return (
    items.length > 0 &&
    new Set(items.map((item) => item.orderItemId)).size === items.length &&
    items.every(
      ({ orderItemId, quantity }) =>
        Number.isInteger(quantity) &&
        quantity >= 1 &&
        quantity <= (ordered.get(orderItemId) ?? 0),
    )
  );
}

/** 키 순서에 흔들리지 않게 칸을 정해 해시한다. */
function hashRequest(orderId: number, command: StoreCommand): string {
  const parts = [
    orderId,
    command.action,
    'reason' in command ? command.reason : null,
    ...(command.action === 'REMAKE'
      ? [
          command.faultType,
          command.items.map((item) => [item.orderItemId, item.quantity]),
        ]
      : []),
  ];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
