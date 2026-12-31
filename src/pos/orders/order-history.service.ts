import { BadRequestException, HttpStatus, Injectable } from '@nestjs/common';
import type { PickupOrderStatus, Prisma } from '@prisma/client';
import {
  STORE_ORDER_INCLUDE,
  toStoreOrder,
} from '../../pickup/store-orders/store-order-view';
import { PrismaService } from '../../prisma/prisma.service';
import {
  addDays,
  addMonths,
  kstDayStart,
  kstToday,
  parseDateOnly,
} from '../../staff-members/kst-date';
import { posError } from '../pos-error';
import { toKstIso } from '../to-kst-iso';
import type { PosOrderDetailDto } from './dto/order-detail.response.dto';
import {
  POS_ORDER_TABS,
  type PosOrderListQueryDto,
  type PosOrderTab,
} from './dto/order-list.query.dto';
import type { PosOrderListResponseDto } from './dto/order-list.response.dto';

/** 취소되지 않은 주문 */
const KEPT: PickupOrderStatus[] = [
  'WAITING_ACCEPTANCE',
  'PREPARING',
  'READY',
  'PICKED_UP',
];
// 환불은 취소 주문에만 생겨, 환불(REFUNDED)도 여기에 든다.
const CANCELED: PickupOrderStatus[] = ['STORE_CANCELED', 'CUSTOMER_CANCELED'];
/** 결제된 주문의 상태. 결제 대기 · 결제 실패는 주문내역에 없다. */
const PAID = [...KEPT, ...CANCELED];

const TAB_STATUSES: Record<PosOrderTab, PickupOrderStatus[]> = {
  ALL: PAID,
  WAITING_ACCEPTANCE: ['WAITING_ACCEPTANCE'],
  PREPARING: ['PREPARING'],
  READY: ['READY'],
  PICKED_UP: ['PICKED_UP'],
  CANCELED,
};

const INT_MAX = 2_147_483_647;

/** 검색어를 조건으로 바꾼다. 어떤 주문도 맞을 수 없는 값이면 null (검색 범위 HST-05, 검색어 종류 S-HLLIST). 검색어는 로그에 남기지 않는다. */
function searchOf(q: string): Prisma.PickupOrderWhereInput | null {
  const digits = q.replace(/^#/, '');
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length === 16) return { orderNumber: digits };
  const pickupNumber = Number(digits);
  if (pickupNumber > INT_MAX) return null;
  return digits.length === 4
    ? { OR: [{ customerPhone: { endsWith: digits } }, { pickupNumber }] }
    : { pickupNumber };
}

/** 주문내역의 범위 — 한국 날짜로 한 달 전 같은 날(없으면 그 달 말일)부터 오늘까지 (HST-01). */
function historyDays(): { first: Date; today: Date } {
  const today = kstToday();
  return { first: addMonths(today, -1), today };
}

const paidBetween = (from: Date, to: Date) => ({
  gte: kstDayStart(from),
  lt: kstDayStart(addDays(to, 1)),
});

@Injectable()
export class OrderHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    storeId: number,
    query: PosOrderListQueryDto,
  ): Promise<PosOrderListResponseDto> {
    const { q, tab = 'ALL', page = 1, pageSize = 50 } = query;
    const { first, today } = historyDays();
    const from = parseDateOnly(query.from)!;
    const to = parseDateOnly(query.to)!;
    // 검색은 기간을 무시한다 — 열려 있는 화면의 지난 기간 때문에 막지 않는다.
    if (!q && (from < first || to > today || from > to))
      // 입력 검사 400 과 같은 모양(message 목록, code 없음)
      throw new BadRequestException([
        '조회 기간은 한 달 전부터 오늘까지입니다.',
      ]);

    const search = q ? searchOf(q) : {};
    if (!search) return this.pageOf(tab, [], []);

    const where: Prisma.PickupOrderWhereInput = {
      storeId,
      status: { in: PAID },
      paidAt: q ? paidBetween(first, today) : paidBetween(from, to),
      ...search,
    };
    // 건수 · 합계 · 목록이 같은 주문을 보게 한 스냅숏으로 읽는다.
    return this.prisma.$transaction(
      async (tx) => {
        const groups = await tx.pickupOrder.groupBy({
          by: ['status'],
          where,
          _count: { _all: true },
          _sum: { paymentAmount: true },
        });
        const rows = await tx.pickupOrder.findMany({
          where: { ...where, status: { in: TAB_STATUSES[tab] } },
          include: STORE_ORDER_INCLUDE,
          orderBy: [{ paidAt: 'desc' }, { pickupOrderId: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        });
        return this.pageOf(
          tab,
          groups.map((g) => ({
            status: g.status,
            count: g._count._all,
            amount: g._sum.paymentAmount ?? 0,
          })),
          rows.map(toStoreOrder).map((order) => ({
            orderId: order.orderId,
            orderNumber: order.orderNumber,
            pickupNumber: order.pickupNumber,
            status: order.status,
            maskedCustomerName: order.customer.maskedName,
            menuNames: order.items.map((item) => item.menuName),
            paymentAmount: order.amounts.paymentAmount,
            paidAt: order.paidAt,
          })),
        );
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  private pageOf(
    tab: PosOrderTab,
    groups: { status: PickupOrderStatus; count: number; amount: number }[],
    items: PosOrderListResponseDto['items'],
  ): PosOrderListResponseDto {
    const sum = (statuses: PickupOrderStatus[], key: 'count' | 'amount') =>
      groups
        .filter((g) => statuses.includes(g.status))
        .reduce((total, g) => total + g[key], 0);
    const counts = Object.fromEntries(
      POS_ORDER_TABS.map((t) => [t, sum(TAB_STATUSES[t], 'count')]),
    ) as Record<PosOrderTab, number>;
    // 취소 · 환불 금액은 CANCELED 탭에서만 더한다 (HST-06).
    const summed =
      tab === 'CANCELED'
        ? CANCELED
        : TAB_STATUSES[tab].filter((s) => KEPT.includes(s));
    return {
      items,
      total: counts[tab],
      counts,
      summary: {
        amount: sum(summed, 'amount'),
        excludedCancelCount: tab === 'ALL' ? counts.CANCELED : 0,
      },
    };
  }

  async detail(storeId: number, orderId: number): Promise<PosOrderDetailDto> {
    const order = await this.prisma.pickupOrder.findFirst({
      where: {
        pickupOrderId: orderId,
        storeId,
        status: { in: PAID },
        paidAt: { gte: kstDayStart(historyDays().first) },
      },
      include: STORE_ORDER_INCLUDE,
    });
    if (!order) throw orderNotFound();

    const orderCount = await this.prisma.pickupOrder.count({
      where: {
        storeId,
        customerId: order.customerId,
        status: { in: KEPT },
        paidAt: { lte: order.paidAt! },
      },
    });
    const view = toStoreOrder(order);
    const payment = order.payments[0];
    return {
      ...view,
      customer: { ...view.customer, orderCount },
      items: view.items.map((item) => {
        const line = order.items.find(
          (i) => i.pickupOrderItemId === item.orderItemId,
        )!;
        return {
          ...item,
          optionsAmount: line.optionsAmount,
          // 공용 모양의 옵션에는 ID 가 없다 — order 의 것을 같은 순서로 옮긴 것이다.
          options: item.options.map((option, j) => ({
            ...option,
            optionSetName: line.options[j].optionSetName,
            addedAmount: line.options[j].addedAmount,
          })),
        };
      }),
      payment: {
        ...view.payment,
        approvalNumber: payment.approvalNumber,
        approvedAt: payment.approvedAt && toKstIso(payment.approvedAt),
        tid: payment.tid,
        card:
          payment.method === 'CARD'
            ? {
                cardName: payment.cardName,
                maskedNumber: payment.cardNumber,
                installmentMonths: payment.installmentMonths,
                acquirerName: payment.acquirerName,
              }
            : null,
      },
      receiptStore: {
        storeName: order.storeName,
        storePhone: order.storePhone,
        storeAddress: order.storeAddress,
        bizRegistrationNumber: order.bizRegistrationNumber,
        bizCeoName: order.bizCeoName,
      },
    };
  }
}

/** 없는 · 다른 점포 · 결제되지 않은 · 한 달보다 오래된 · 잘못된 번호를 가리지 않는다. */
export function orderNotFound() {
  return posError(
    HttpStatus.NOT_FOUND,
    'ORDER_NOT_FOUND',
    '주문을 찾을 수 없습니다.',
  );
}
