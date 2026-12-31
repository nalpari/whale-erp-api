import { BadRequestException, HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { PosOrderListQueryDto } from './dto/order-list.query.dto';
import { OrderHistoryService } from './order-history.service';

const at = (kst: string) => new Date(`${kst}+09:00`);
const row = (over: object = {}) => ({
  pickupOrderId: 1,
  storeId: 7,
  customerId: 3,
  orderNumber: '2612310000010001',
  pickupNumber: 901,
  status: 'PREPARING',
  paidAt: at('2026-12-31T10:00:00'),
  arrivalAt: at('2026-12-31T10:10:00'),
  autoCancelAt: null,
  acceptedAt: at('2026-12-31T10:01:00'),
  readyAt: null,
  pickedUpAt: null,
  canceledAt: null,
  cancelActor: null,
  cancelReason: null,
  updatedAt: at('2026-12-31T10:01:00'),
  requestNote: null,
  customerName: '박민준',
  customerPhone: '01012345678',
  storeName: '1호점',
  storePhone: '0212345678',
  storeAddress: '서울',
  bizRegistrationNumber: '1234567890',
  bizCeoName: '대표',
  itemsAmount: 10000,
  discountAmount: 0,
  paymentAmount: 10000,
  taxableAmount: 9091,
  vatAmount: 909,
  taxFreeAmount: 0,
  items: [
    {
      pickupOrderItemId: 11,
      productName: '아메리카노',
      unitPriceAmount: 4000,
      optionsAmount: 1000,
      quantity: 2,
      lineAmount: 10000,
      isTaxFree: false,
      options: [
        {
          optionSetName: '샷',
          optionName: '샷 추가',
          extraPriceAmount: 500,
          addedAmount: 1000,
          quantity: 2,
        },
      ],
    },
  ],
  claims: [],
  payments: [
    {
      method: 'CARD',
      approvalNumber: '123',
      approvedAt: at('2026-12-31T10:00:01'),
      tid: 'TID',
      cardName: '신한',
      cardNumber: '1234-****',
      installmentMonths: 0,
      acquirerName: '신한카드',
    },
  ],
  refund: null,
  ...over,
});

describe('OrderHistoryService', () => {
  const order = {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    groupBy: jest.fn(),
    count: jest.fn(),
  };
  const prisma = {
    pickupOrder: order,
    $transaction: jest.fn(
      (run: (tx: { pickupOrder: typeof order }) => unknown) =>
        run({ pickupOrder: order }),
    ),
  };
  let service: OrderHistoryService;

  const query = (over: Partial<PosOrderListQueryDto> = {}) =>
    Object.assign(new PosOrderListQueryDto(), {
      from: '2026-12-31',
      to: '2026-12-31',
      ...over,
    });
  const where = () =>
    (order.groupBy.mock.calls[0] as [{ where: Record<string, unknown> }])[0]
      .where;
  const group = (status: string, count: number, amount: number) => ({
    status,
    _count: { _all: count },
    _sum: { paymentAmount: amount },
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    // 한국 2026-12-31 00:00:00.000 — UTC 로는 아직 30일이다
    jest.useFakeTimers({ now: at('2026-12-31T00:00:00') });
    order.findMany.mockResolvedValue([]);
    order.groupBy.mockResolvedValue([]);
    const module = await Test.createTestingModule({
      providers: [
        OrderHistoryService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(OrderHistoryService);
  });
  afterEach(() => jest.useRealTimers());

  describe('기간', () => {
    it('한 달 전 같은 날부터 오늘까지 받고, 한국 0시로 자른다', async () => {
      await service.list(7, query({ from: '2026-11-30', to: '2026-12-31' }));

      expect(where()).toEqual({
        storeId: 7,
        status: {
          in: [
            'WAITING_ACCEPTANCE',
            'PREPARING',
            'READY',
            'PICKED_UP',
            'STORE_CANCELED',
            'CUSTOMER_CANCELED',
          ],
        },
        paidAt: {
          gte: at('2026-11-30T00:00:00'),
          lt: at('2027-01-01T00:00:00'),
        },
      });
    });

    it.each([
      ['한 달 전의 전날', '2026-11-29', '2026-12-31'],
      ['내일', '2026-12-31', '2027-01-01'],
      ['from 이 to 보다 뒤', '2026-12-31', '2026-12-30'],
    ])('%s 은 400', async (_, from, to) => {
      const error = await service
        .list(7, query({ from, to }))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        message: ['조회 기간은 한 달 전부터 오늘까지입니다.'],
      });
      expect(order.groupBy).not.toHaveBeenCalled();
    });

    // 매장 프로그램 sameDayLastMonth 와 같은 답
    it.each([
      ['2027-03-31', '2027-02-28', '2027-02-27'],
      ['2028-03-31', '2028-02-29', '2028-02-28'],
      ['2027-01-15', '2026-12-15', '2026-12-14'],
      ['2027-03-15', '2027-02-15', '2027-02-14'],
    ])('%s 의 한 달 전은 %s', async (today, first, before) => {
      jest.setSystemTime(at(`${today}T12:00:00`));

      await service.list(7, query({ from: first, to: today }));
      await expect(
        service.list(7, query({ from: before, to: today })),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('조회 조건', () => {
    const parse = (value: object) =>
      plainToInstance(PosOrderListQueryDto, {
        from: '2026-12-31',
        to: '2026-12-31',
        ...value,
      });

    it('pageSize 를 안 보내면 50', async () => {
      await service.list(7, query());

      expect(order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 50 }),
      );
    });

    it('q 는 앞뒤 공백을 떼고, 빈 값은 없는 것으로 본다', () => {
      expect(parse({ q: '  #901 ' }).q).toBe('#901');
      expect(parse({ q: '   ' }).q).toBeUndefined();
    });

    it('page 는 1천만까지', () => {
      expect(validateSync(parse({ page: '10000000' }))).toEqual([]);
      expect(validateSync(parse({ page: '10000001' }))).toMatchObject([
        { property: 'page' },
      ]);
    });
  });

  describe('검색', () => {
    const month = {
      gte: at('2026-11-30T00:00:00'),
      lt: at('2027-01-01T00:00:00'),
    };

    it.each([
      ['2612310000010001', { orderNumber: '2612310000010001' }],
      ['#901', { pickupNumber: 901 }],
      [
        '5678',
        {
          OR: [{ customerPhone: { endsWith: '5678' } }, { pickupNumber: 5678 }],
        },
      ],
      ['12345', { pickupNumber: 12345 }],
    ])('%s — 기간을 무시하고 최근 한 달에서 찾는다', async (q, match) => {
      await service.list(7, query({ q }));

      expect(where()).toMatchObject({ storeId: 7, paidAt: month, ...match });
    });

    it.each(['박민준', '#', '12a', '2147483648', '12345678901234567'])(
      '%s 는 DB 에 묻지 않고 빈 결과',
      async (q) => {
        await expect(service.list(7, query({ q }))).resolves.toEqual({
          items: [],
          total: 0,
          counts: {
            ALL: 0,
            WAITING_ACCEPTANCE: 0,
            PREPARING: 0,
            READY: 0,
            PICKED_UP: 0,
            CANCELED: 0,
          },
          summary: { amount: 0, excludedCancelCount: 0 },
        });
        expect(order.groupBy).not.toHaveBeenCalled();
        expect(order.findMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('건수 · 합계', () => {
    beforeEach(() =>
      order.groupBy.mockResolvedValue([
        group('PREPARING', 2, 3000),
        group('PICKED_UP', 1, 5000),
        group('STORE_CANCELED', 1, 700),
        group('CUSTOMER_CANCELED', 2, 900),
        group('WAITING_ACCEPTANCE', 4, 400),
        group('READY', 5, 50),
      ]),
    );

    it.each([
      ['ALL', 15, 8450, 3],
      ['WAITING_ACCEPTANCE', 4, 400, 0],
      ['PREPARING', 2, 3000, 0],
      ['READY', 5, 50, 0],
      ['PICKED_UP', 1, 5000, 0],
      ['CANCELED', 3, 1600, 0],
    ] as const)(
      '%s 탭 — total %i, 합계 %i, 제외 %i',
      async (tab, total, amount, excludedCancelCount) => {
        const result = await service.list(7, query({ tab }));

        expect(result.total).toBe(total);
        expect(result.summary).toEqual({ amount, excludedCancelCount });
        expect(result.counts).toEqual({
          ALL: 15,
          WAITING_ACCEPTANCE: 4,
          PREPARING: 2,
          READY: 5,
          PICKED_UP: 1,
          CANCELED: 3,
        });
      },
    );

    it('탭 · 쪽을 findMany 에만 걸고 같은 스냅숏으로 읽는다', async () => {
      await service.list(7, query({ tab: 'CANCELED', page: 3, pageSize: 20 }));

      expect(order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            ...where(),
            status: { in: ['STORE_CANCELED', 'CUSTOMER_CANCELED'] },
          },
          orderBy: [{ paidAt: 'desc' }, { pickupOrderId: 'desc' }],
          skip: 40,
          take: 20,
        }),
      );
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'RepeatableRead',
      });
    });
  });

  it.each([
    ['COMPLETED', 'REFUNDED'],
    ['FAILED', 'STORE_CANCELED'],
  ])('환불 %s 인 매장취소는 %s', async (refund, status) => {
    order.findMany.mockResolvedValue([
      row({
        status: 'STORE_CANCELED',
        canceledAt: at('2026-12-31T10:05:00'),
        cancelActor: 'STORE',
        cancelReason: '재료 소진',
        refund: { status: refund, completedAt: null },
      }),
    ]);

    const result = await service.list(7, query());

    expect(result.items).toEqual([
      {
        orderId: 1,
        orderNumber: '2612310000010001',
        pickupNumber: 901,
        status,
        maskedCustomerName: '박*준',
        menuNames: ['아메리카노'],
        paymentAmount: 10000,
        paidAt: '2026-12-31T10:00:00.000+09:00',
      },
    ]);
  });

  describe('상세', () => {
    beforeEach(() => order.count.mockResolvedValue(4));

    it('공용 주문 모양에 누적 주문 수 · 옵션 금액 · 결제 · 영수증 점포를 더한다', async () => {
      order.findFirst.mockResolvedValue(row());

      const result = await service.detail(7, 1);

      expect(result.customer).toEqual({
        maskedName: '박*준',
        phoneLast4: '5678',
        orderCount: 4,
      });
      expect(result.items[0]).toMatchObject({
        unitPriceAmount: 5000,
        optionsAmount: 1000,
        options: [
          {
            optionName: '샷 추가',
            priceAmount: 500,
            addedAmount: 1000,
            optionSetName: '샷',
          },
        ],
      });
      expect(result.payment).toEqual({
        method: 'CARD',
        approvalNumber: '123',
        approvedAt: '2026-12-31T10:00:01.000+09:00',
        tid: 'TID',
        card: {
          cardName: '신한',
          maskedNumber: '1234-****',
          installmentMonths: 0,
          acquirerName: '신한카드',
        },
      });
      expect(result.receiptStore).toEqual({
        storeName: '1호점',
        storePhone: '0212345678',
        storeAddress: '서울',
        bizRegistrationNumber: '1234567890',
        bizCeoName: '대표',
      });
      expect(JSON.stringify(result)).not.toMatch(/박민준|01012345678/);
      expect(order.count).toHaveBeenCalledWith({
        where: {
          storeId: 7,
          customerId: 3,
          status: {
            in: ['WAITING_ACCEPTANCE', 'PREPARING', 'READY', 'PICKED_UP'],
          },
          paidAt: { lte: at('2026-12-31T10:00:00') },
        },
      });
    });

    it('메뉴 줄 · 옵션마다 자기 값을 더한다', async () => {
      const line = (id: number, base: number) => ({
        ...row().items[0],
        pickupOrderItemId: id,
        optionsAmount: base,
        options: [1, 2].map((k) => ({
          ...row().items[0].options[0],
          optionSetName: `SET${base + k}`,
          optionName: `옵션${base + k}`,
          addedAmount: base + k,
        })),
      });
      order.findFirst.mockResolvedValue(
        row({ items: [line(11, 100), line(12, 200)] }),
      );

      const result = await service.detail(7, 1);

      expect(
        result.items.map((item) => [
          item.orderItemId,
          item.optionsAmount,
          item.options.map((o) => [
            o.optionName,
            o.optionSetName,
            o.addedAmount,
          ]),
        ]),
      ).toEqual([
        [
          11,
          100,
          [
            ['옵션101', 'SET101', 101],
            ['옵션102', 'SET102', 102],
          ],
        ],
        [
          12,
          200,
          [
            ['옵션201', 'SET201', 201],
            ['옵션202', 'SET202', 202],
          ],
        ],
      ]);
    });

    it('카드가 아니면 card 는 null', async () => {
      order.findFirst.mockResolvedValue(
        row({ payments: [{ ...row().payments[0], method: 'KAKAO_PAY' }] }),
      );

      const result = await service.detail(7, 1);

      expect(result.payment.card).toBeNull();
    });

    it('이 점포의 결제된 최근 한 달 주문이 아니면 404 ORDER_NOT_FOUND', async () => {
      order.findFirst.mockResolvedValue(null);

      const error = await service.detail(7, 1).catch((e: unknown) => e);

      expect((error as HttpException).getResponse()).toMatchObject({
        statusCode: 404,
        code: 'ORDER_NOT_FOUND',
      });
      expect(order.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            pickupOrderId: 1,
            storeId: 7,
            paidAt: { gte: at('2026-11-30T00:00:00') },
          }) as object,
        }),
      );
      expect(order.count).not.toHaveBeenCalled();
    });
  });
});
