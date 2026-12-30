import { randomInt } from 'node:crypto';
import { HttpException, INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  OrdersService,
  type OrderRequest,
} from '../src/pickup/orders/orders.service';
import { purgeExpiredCarts } from '../src/pickup/carts/cart-purge';
import { CustomerProfileService } from '../src/pickup/customers/customer-profile.service';
import { CustomerSessionService } from '../src/pickup/customers/customer-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays, kstToday } from '../src/staff-members/kst-date';
import { createBp, deleteBaseInfo, deleteBps, freeStoreCode } from './hq-bp';

/** 점포의 기본 줄 상품 리스트 — 품절 · 판매 채널 설정은 상품 리스트별이다 */
const appliedListOf = async (
  prisma: {
    productListSchedule: {
      findFirstOrThrow: (a: object) => Promise<{ productListId: number }>;
    };
  },
  storeId: number,
) =>
  (
    await prisma.productListSchedule.findFirstOrThrow({
      where: { storeId, listRole: 'DEFAULT' },
    })
  ).productListId;

// 노출 조건 · 가격 순서는 1팀 표를 실제로 읽어야, 번호 발급과 결제 대기 하나는 동시에 요청해야 증명된다.
// PGlite 는 연결이 하나뿐이라 진짜 PostgreSQL 로 돌린다.
describe('픽업 주문 생성 (e2e, DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let service: OrdersService;
  let bpCodeId: number;
  let adminId: number;
  let storeId: number;
  let storeCode: string;
  let standardListId: number;
  let categoryId: number;
  let coffee: number;
  let milk: number;
  let shot: number;
  let straw: number;
  const n = randomInt(100_000, 999_999);
  /** 주문하는 회원들(회원 표의 행) — 주문자 이름 · 휴대전화번호를 회원 정보에서 복사한다. me 가 첫째다 */
  const members: number[] = [];
  let me: number;
  const today = kstToday();

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    service = app.get(OrdersService);
    // 동시 결제 시험이 여덟 회원을 쓴다
    for (let i = 0; i < 8; i += 1)
      members.push(
        (
          await prisma.customer.create({
            data: {
              email: `order${n}-${i}@whale.test`,
              passwordHash: '!',
              name: '박민준',
              phone: i === 0 ? '01012345678' : `010${n}${i}`,
            },
          })
        ).customerId,
      );
    me = members[0];
  }, 30_000);

  const newProduct = async (
    name: string,
    standardPriceAmount: number,
    taxType: 'TAXABLE' | 'EXEMPT',
    seq: number,
  ) => {
    const { productId } = await prisma.product.create({
      data: {
        bpCodeId,
        productCode: `PD00000${seq}`,
        name,
        description: name,
        taxType,
        standardPriceAmount,
        isActive: true,
        firstActivatedAt: new Date(),
        createdBy: adminId,
      },
    });
    return productId;
  };
  /** 수량 5까지, 기본 1개가 메뉴 가격에 든 500원 옵션. */
  const newOption = async (productId: number, name: string, seq: number) => {
    const { optionProductId } = await prisma.optionProduct.create({
      data: {
        bpCodeId,
        optionProductCode: `OP00000${seq}`,
        name,
        extraPriceAmount: 500,
        createdBy: adminId,
      },
    });
    const { productOptionSetId } = await prisma.productOptionSet.create({
      data: { productId, name: '추가', displayOrder: 1, createdBy: adminId },
    });
    const { productOptionId } = await prisma.productOption.create({
      data: {
        productOptionSetId,
        optionProductId,
        extraPriceAmount: 500,
        maxQuantity: 5,
        defaultQuantity: 1,
        isDefault: true,
        displayOrder: 1,
        createdBy: adminId,
      },
    });
    return productOptionId;
  };
  const newCategory = async (
    categoryListId: number,
    categoryCode: string,
    productIds: number[],
    parentCategoryId: number | null = null,
  ) => {
    const category = await prisma.category.create({
      data: {
        categoryListId,
        parentCategoryId,
        depth: parentCategoryId ? 2 : 1,
        categoryCode,
        name: categoryCode,
        displayOrder: 1,
        createdBy: adminId,
      },
    });
    await prisma.categoryProduct.createMany({
      data: productIds.map((productId, i) => ({
        categoryId: category.categoryId,
        productId,
        displayOrder: i + 1,
        createdBy: adminId,
      })),
    });
    return category.categoryId;
  };

  beforeEach(async () => {
    // 준비가 도중에 실패해도 정리가 다른 행을 지우지 않게 한다 — 조건 값이 undefined 면 Prisma 가 조건을 뺀다
    bpCodeId = storeId = adminId = 0;
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${randomInt(100_000, 999_999)}`,
        accountStatusCode: 'ACTIVE',
        tradeName: '픽업 BP',
      },
    }));
    const { roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    const loginId = `pk${randomInt(10_000_000, 99_999_999)}`;
    ({ adminAccountId: adminId } = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId,
        name: '픽업 시험',
        email: `${loginId}@test.invalid`,
        passwordHash: '!',
        roleTypeCode: 'BM',
        roleGroupId,
        joinPathCode: 'SIGNUP',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));
    ({ storeId, storeCode } = await prisma.store.create({
      data: {
        storeCode: await freeStoreCode(prisma),
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name: '픽업 1호점',
        phone: '0212345678',
        address: '서울 중구 세종대로 1',
        addressDetail: '1층',
        storeStatusCode: 'OPERATING',
      },
    }));
    await prisma.storeBusinessProfile.create({
      data: { storeId, bizCeoName: '홍길동' },
    });
    await prisma.pickupStoreSetting.create({
      data: { storeId, isAcceptingOrders: true, lastHeartbeatAt: new Date() },
    });
    coffee = await newProduct('아메리카노', 4000, 'TAXABLE', 1);
    milk = await newProduct('우유', 3000, 'EXEMPT', 2);
    shot = await newOption(coffee, '샷 추가', 1);
    straw = await newOption(milk, '빨대', 2);
    ({ productListId: standardListId } = await prisma.productList.create({
      data: { bpCodeId, isStandard: true, name: '표준', isActive: true },
    }));
    const { categoryListId } = await prisma.categoryList.create({
      data: {
        bpCodeId,
        isStandard: true,
        categoryListCode: 'CT000001',
        name: '표준 카테고리',
      },
    });
    categoryId = await newCategory(categoryListId, 'SC0001', [coffee, milk]);
    await prisma.productListSchedule.create({
      data: { storeId, productListId: standardListId, listRole: 'DEFAULT' },
    });
  });

  afterEach(async () => {
    if (!prisma || !bpCodeId) return;
    const ofBp = { bpCodeId };
    const ofStore = { storeId };
    await prisma.pickupCart.deleteMany({ where: ofStore });
    // 고객 취소 경로 시험이 환불 · 클레임을 남긴다
    await prisma.pickupRefund.deleteMany({ where: { order: ofBp } });
    await prisma.pickupPayment.deleteMany({ where: { order: ofBp } });
    await prisma.pickupClaim.deleteMany({ where: { order: ofBp } });
    await prisma.pickupOrderEvent.deleteMany({ where: { order: ofBp } });
    await prisma.pickupOrderStatusHistory.deleteMany({
      where: { order: ofBp },
    });
    await prisma.pickupOrderItemOption.deleteMany({
      where: { orderItem: { order: ofBp } },
    });
    await prisma.pickupOrderItem.deleteMany({ where: { order: ofBp } });
    await prisma.pickupOrder.deleteMany({ where: ofBp });
    await prisma.pickupNumberCounter.deleteMany({ where: ofStore });
    await prisma.pickupStoreSetting.deleteMany({ where: ofStore });
    await deleteBaseInfo(prisma, [bpCodeId]);
    await prisma.optionProduct.deleteMany({ where: ofBp });
    await prisma.storeBusinessProfile.deleteMany({ where: ofStore });
    await prisma.store.deleteMany({ where: ofStore });
    await prisma.adminAccount.deleteMany({
      where: { adminAccountId: adminId },
    });
    await deleteBps(prisma, [bpCodeId]);
  });

  afterAll(async () => {
    if (prisma)
      await prisma.customer.deleteMany({
        where: { customerId: { in: members } },
      });
    await app?.close();
  });

  /** 아메리카노 2잔(샷 3개 — 기본 1개를 넘긴 2개에 +1,000원) · 우유 1개(면세). */
  const request = (data: Partial<OrderRequest> = {}): OrderRequest => ({
    storeId,
    pickupMinutes: 10,
    requestNote: null,
    lines: [
      {
        productId: coffee,
        quantity: 2,
        options: [{ productOptionId: shot, quantity: 3 }],
        shownLineAmount: 10000,
      },
      { productId: milk, quantity: 1, options: [], shownLineAmount: 3000 },
    ],
    ...data,
  });
  /** 옵션 없는 아메리카노 한 잔. */
  const coffeeLine = (shownLineAmount = 4000) => ({
    productId: coffee,
    quantity: 1,
    options: [] as { productOptionId: number; quantity: number }[],
    shownLineAmount,
  });
  const checkCoffee = async () =>
    (await service.check(request({ lines: [coffeeLine()] }))).lines[0];
  const failure = async (promise: Promise<unknown>) => {
    const error: unknown = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    if (!(error instanceof HttpException))
      throw new Error(`거절이 아니다: ${String(error)}`);
    return {
      status: error.getStatus(),
      body: error.getResponse() as Record<string, any>,
    };
  };
  const complete = (customerId: number, orderId: number, paidAt: Date) =>
    prisma.$transaction((tx) =>
      service.completePayment(tx, customerId, orderId, paidAt),
    );
  const pay = async (customerId: number, paidAt = new Date()) => {
    const { orderId } = await service.create(customerId, request());
    return complete(customerId, orderId, paidAt);
  };
  const statusOf = async (pickupOrderId: number) =>
    (await prisma.pickupOrder.findUniqueOrThrow({ where: { pickupOrderId } }))
      .status;
  /** 상품 · 옵션의 점포 설정. onSale 은 [부가서비스 코드, 판매 여부]. */
  const setStoreProduct = async (data: {
    productId: number;
    productOptionId?: number;
    isSoldOut?: boolean;
    onSale?: [string, boolean];
  }) => {
    const { onSale, ...setting } = data;
    const { storeProductSettingId } = await prisma.storeProductSetting.create({
      data: {
        productListId: await appliedListOf(prisma, storeId),
        storeId,
        updatedBy: adminId,
        ...setting,
      },
    });
    if (onSale)
      await prisma.storeProductServiceSetting.create({
        data: {
          storeProductSettingId,
          serviceCode: onSale[0],
          isOnSale: onSale[1],
          updatedBy: adminId,
        },
      });
  };

  describe('주문 만들기', () => {
    it('결제 대기 주문에 주문 시점 값을 복사한다', async () => {
      const before = Date.now();
      const created = await service.create(
        me,
        request({ requestNote: '  얼음 적게  ' }),
      );
      expect(created.paymentAmount).toBe(13000);
      const order = await prisma.pickupOrder.findUniqueOrThrow({
        where: { pickupOrderId: created.orderId },
        include: {
          items: {
            include: { options: true },
            orderBy: { pickupOrderItemId: 'asc' },
          },
          statusHistories: true,
          events: true,
        },
      });
      expect(order).toMatchObject({
        status: 'PAYMENT_PENDING',
        bpCodeId,
        storeId,
        customerId: me,
        orderNumber: null,
        pickupNumber: null,
        pickupMinutes: 10,
        requestNote: '얼음 적게',
        customerName: '박민준',
        customerPhone: '01012345678',
        storeName: '픽업 1호점',
        storePhone: '0212345678',
        storeAddress: '서울 중구 세종대로 1 1층',
        bizCeoName: '홍길동',
        itemsAmount: 13000,
        paymentAmount: 13000,
        vatAmount: 909,
        taxableAmount: 9091,
        taxFreeAmount: 3000,
        items: [
          {
            productId: coffee,
            productName: '아메리카노',
            unitPriceAmount: 4000,
            optionsAmount: 1000,
            quantity: 2,
            lineAmount: 10000,
            isTaxFree: false,
            options: [
              {
                productOptionId: shot,
                optionSetName: '추가',
                optionName: '샷 추가',
                extraPriceAmount: 500,
                quantity: 3,
                addedAmount: 1000,
              },
            ],
          },
          { productName: '우유', isTaxFree: true, options: [] },
        ],
        statusHistories: [
          { fromStatus: null, toStatus: 'PAYMENT_PENDING', actor: 'CUSTOMER' },
        ],
        events: [],
      });
      expect(order.consentedAt.getTime()).toBeGreaterThanOrEqual(before);
    });

    it('새로 만들면 앞의 결제 대기 주문을 버린다', async () => {
      const first = await service.create(me, request());
      const second = await service.create(me, request());
      expect(await statusOf(first.orderId)).toBe('PAYMENT_FAILED');
      expect(await statusOf(second.orderId)).toBe('PAYMENT_PENDING');
      expect(
        await failure(complete(me, first.orderId, new Date())),
      ).toMatchObject({ status: 409, body: { code: 'PAID_ORDER_ABANDONED' } });
    });

    it('여러 기기가 동시에 만들어도 결제 대기는 하나다', async () => {
      await Promise.all(
        Array.from({ length: 5 }, () => service.create(me, request())),
      );
      const orders = await prisma.pickupOrder.findMany({
        where: { customerId: me },
      });
      expect(orders.map((o) => o.status).sort()).toEqual([
        ...Array<string>(4).fill('PAYMENT_FAILED'),
        'PAYMENT_PENDING',
      ]);
    });

    it('점포의 도착 최소 시간보다 짧은 픽업시간은 받지 않는다', async () => {
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: { minPickupMinutes: 15 },
      });
      const { status, body } = await failure(service.create(me, request()));
      expect(status).toBe(409);
      expect(body).toMatchObject({
        check: { issues: ['PICKUP_MINUTES_UNAVAILABLE'], minPickupMinutes: 15 },
      });
      await expect(
        service.create(me, request({ pickupMinutes: 15 })),
      ).resolves.toMatchObject({ paymentAmount: 13000 });
    });

    it('걸린 것을 모두 한 번에 알리고 주문을 만들지 않는다', async () => {
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: { isAcceptingOrders: false },
      });
      await setStoreProduct({ productId: milk, isSoldOut: true });
      await prisma.product.update({
        where: { productId: coffee },
        data: { standardPriceAmount: 4500 },
      });
      const { status, body } = await failure(
        service.create(me, request({ pickupMinutes: 25 })),
      );
      expect(status).toBe(409);
      expect(body).toMatchObject({
        code: 'ORDER_CHECK_FAILED',
        check: {
          isOrderable: false,
          issues: ['STORE_NOT_ACCEPTING', 'PICKUP_MINUTES_UNAVAILABLE'],
          paymentAmount: 14000,
          lines: [
            { productId: coffee, issues: ['PRICE_CHANGED'], lineAmount: 11000 },
            { productId: milk, issues: ['SOLD_OUT'], lineAmount: 3000 },
          ],
        },
      });
      expect(await prisma.pickupOrder.count({ where: { bpCodeId } })).toBe(0);
    });

    it.each([
      ['20줄 넘음', 21, 4000, 'CART_FULL'],
      ['0원', 1, 0, 'ZERO_AMOUNT'],
      ['999원', 1, 999, 'BELOW_MINIMUM_AMOUNT'],
      // 이니시스 결제 금액은 9자리까지다
      ['10억 원', 2, 500_000_000, 'ABOVE_MAXIMUM_AMOUNT'],
    ])('%s 은 만들지 않는다', async (_, count, amount, issue) => {
      await prisma.product.update({
        where: { productId: coffee },
        data: { standardPriceAmount: amount },
      });
      const lines = Array.from({ length: count }, () => coffeeLine(amount));
      expect(await service.check(request({ lines }))).toMatchObject({
        isOrderable: false,
        issues: [issue],
      });
    });

    it('결제 금액 999,999,999원은 만들고, 한 줄이 정수 칸을 넘어도 500 이 아니라 409 다', async () => {
      await prisma.product.update({
        where: { productId: coffee },
        data: { standardPriceAmount: 999_999_999 },
      });
      const created = await service.create(
        me,
        request({ lines: [coffeeLine(999_999_999)] }),
      );
      expect(created.paymentAmount).toBe(999_999_999);
      const over = { ...coffeeLine(2_999_999_997), quantity: 3 };
      expect(
        await failure(service.create(me, request({ lines: [over] }))),
      ).toMatchObject({
        status: 409,
        body: {
          code: 'ORDER_CHECK_FAILED',
          check: { issues: ['ABOVE_MAXIMUM_AMOUNT'] },
        },
      });
    });

    it('운영 중이 아닌 점포는 주문을 받지 않는다', async () => {
      await prisma.store.update({
        where: { storeId },
        data: { storeStatusCode: 'NOT_OPERATING' },
      });
      expect(await service.check(request())).toMatchObject({
        isOrderable: false,
        issues: ['STORE_NOT_ACCEPTING'],
        lines: [],
      });
    });
  });

  describe('메뉴 노출과 가격 (SMN-01 · SMN-04)', () => {
    const newPriceList = async (
      priceListType: 'GENERAL' | 'PROMOTION',
      productListId: number,
      basePriceAmount: number | null,
      pickupPriceAmount?: number,
      [from, to] = [0, 0],
    ) => {
      const { priceListId } = await prisma.priceList.create({
        data: {
          bpCodeId,
          productListId,
          priceListType,
          name: priceListType,
          createdBy: adminId,
          ...(priceListType === 'PROMOTION' && {
            startDate: addDays(today, from),
            endDate: addDays(today, to),
          }),
        },
      });
      const { priceListItemId } = await prisma.priceListItem.create({
        data: {
          priceListId,
          productId: coffee,
          basePriceAmount,
          createdBy: adminId,
        },
      });
      if (pickupPriceAmount !== undefined)
        await prisma.priceListItemServicePrice.createMany({
          data: [
            { serviceCode: 'KIOSK', priceAmount: 1 },
            { serviceCode: 'PICK_UP_ORDER', priceAmount: pickupPriceAmount },
          ].map((row) => ({ ...row, priceListItemId, updatedBy: adminId })),
        });
      return priceListId;
    };
    /** 아메리카노만 담아 이 점포에 매핑한 상품 리스트. */
    const newList = async (isCategoryUsed = false) => {
      const { productListId } = await prisma.productList.create({
        data: { bpCodeId, name: '여름', isActive: true, createdBy: adminId },
      });
      await prisma.productListItem.create({
        data: { productListId, productId: coffee, createdBy: adminId },
      });
      await prisma.storeProductList.create({
        data: { storeId, productListId, isCategoryUsed, createdBy: adminId },
      });
      return productListId;
    };

    it('대상 점포로 고른 상품은 주문할 수 있다', async () => {
      await prisma.product.update({
        where: { productId: coffee },
        data: { isAllStores: false },
      });
      await prisma.productStoreMapping.create({
        data: { storeId, productId: coffee, createdBy: adminId },
      });
      expect((await checkCoffee()).issues).toEqual([]);
    });

    it.each([
      ['비활성', { isActive: false }, false],
      ['지운', { isDeleted: true }, false],
      ['이 점포에 매핑하지 않은', {}, true],
    ])(
      '%s 상품 리스트의 메뉴는 주문할 수 없다',
      async (_, data, isUnmapped) => {
        const productListId = await newList();
        await prisma.productListSchedule.updateMany({
          where: { storeId },
          data: { productListId },
        });
        expect((await checkCoffee()).issues).toEqual([]);
        await prisma.productList.update({ where: { productListId }, data });
        if (isUnmapped)
          await prisma.storeProductList.deleteMany({ where: { storeId } });
        expect((await checkCoffee()).issues).toEqual(['PRODUCT_UNAVAILABLE']);
      },
    );

    it('바뀐 것이 없으면 주문할 수 있다', async () => {
      expect(await service.check(request())).toMatchObject({
        isOrderable: true,
        paymentAmount: 13000,
      });
    });

    it.each([
      [
        '비활성 상품',
        () =>
          prisma.product.update({
            where: { productId: coffee },
            data: { isActive: false },
          }),
      ],
      [
        '대상 점포가 아닌 상품',
        () =>
          prisma.product.update({
            where: { productId: coffee },
            data: { isAllStores: false },
          }),
      ],
      [
        '미사용 분류',
        () =>
          prisma.category.update({
            where: { categoryId },
            data: { isActive: false },
          }),
      ],
      [
        '미사용 카테고리 리스트',
        () =>
          prisma.categoryList.updateMany({
            where: { bpCodeId },
            data: { isActive: false },
          }),
      ],
      [
        '점포가 끈 분류',
        () =>
          prisma.storeCategorySetting.create({
            data: { storeId, categoryId, isUsed: false, updatedBy: adminId },
          }),
      ],
      [
        '픽업오더 판매 중지',
        () =>
          setStoreProduct({
            productId: coffee,
            onSale: ['PICK_UP_ORDER', false],
          }),
      ],
      [
        '상품 리스트를 고르지 않은 점포',
        () => prisma.productListSchedule.deleteMany({ where: { storeId } }),
      ],
    ] as [string, () => Promise<unknown>][])(
      '%s → 주문할 수 없는 메뉴',
      async (_, change) => {
        await change();
        expect((await checkCoffee()).issues).toEqual(['PRODUCT_UNAVAILABLE']);
      },
    );

    it('다른 부가서비스만 판매 중지면 주문할 수 있다', async () => {
      await setStoreProduct({ productId: coffee, onSale: ['KIOSK', false] });
      expect((await checkCoffee()).issues).toEqual([]);
    });

    it('1단계 분류를 끄면 2단계 분류의 메뉴도 주문할 수 없다', async () => {
      const { categoryListId } = await prisma.category.findUniqueOrThrow({
        where: { categoryId },
      });
      await prisma.categoryProduct.deleteMany({ where: { productId: coffee } });
      await newCategory(categoryListId, 'SC0002', [coffee], categoryId);
      expect((await checkCoffee()).issues).toEqual([]);
      await prisma.storeCategorySetting.create({
        data: { storeId, categoryId, isUsed: false, updatedBy: adminId },
      });
      expect((await checkCoffee()).issues).toEqual(['PRODUCT_UNAVAILABLE']);
      await prisma.storeCategorySetting.deleteMany({ where: { storeId } });
      await prisma.category.update({
        where: { categoryId },
        data: { isActive: false },
      });
      expect((await checkCoffee()).issues).toEqual(['PRODUCT_UNAVAILABLE']);
    });

    it('다른 BP 의 상품은 없는 메뉴다', async () => {
      const other = await createBp(prisma, {
        data: {
          bpCode: `BP${randomInt(100_000, 999_999)}`,
          accountStatusCode: 'ACTIVE',
        },
      });
      const moveTo = (id: number) =>
        prisma.store.update({ where: { storeId }, data: { bpCodeId: id } });
      await moveTo(other.bpCodeId);
      const { issues } = await checkCoffee();
      await moveTo(bpCodeId);
      await deleteBps(prisma, [other.bpCodeId]);
      expect(issues).toEqual(['PRODUCT_REMOVED']);
    });

    it('프로모션(픽업오더 가격 → 기본 가격) → 일반 → 표준가격 순서다', async () => {
      const list = await newList();
      const general = await newPriceList('GENERAL', list, 3800);
      const amountWith = async (
        promotionPriceListId: number,
        generalPriceListId: number | null,
      ) => {
        await prisma.productListSchedule.updateMany({
          where: { storeId },
          data: {
            productListId: list,
            promotionPriceListId,
            generalPriceListId,
          },
        });
        return (await checkCoffee()).lineAmount;
      };
      const service_ = await newPriceList('PROMOTION', list, 3500, 3300);
      const base = await newPriceList('PROMOTION', list, 3500);
      const blank = await newPriceList('PROMOTION', list, null);
      const ended = await newPriceList('PROMOTION', list, 100, 100, [-2, -1]);
      const coming = await newPriceList('PROMOTION', list, 100, 100, [1, 2]);

      expect(await amountWith(service_, general)).toBe(3300);
      expect(await amountWith(base, general)).toBe(3500);
      expect(await amountWith(blank, general)).toBe(3800);
      expect(await amountWith(ended, general)).toBe(3800);
      expect(await amountWith(coming, null)).toBe(4000);
      await prisma.priceList.updateMany({
        where: { bpCodeId },
        data: { isDeleted: true },
      });
      expect(await amountWith(service_, general)).toBe(4000);
    });

    it('기간 상품 리스트가 겹치면 늦게 시작한 것을 쓴다', async () => {
      const early = await newList();
      const late = await newList();
      const price = (list: number, amount: number) =>
        newPriceList('GENERAL', list, amount);
      await prisma.productListSchedule.createMany({
        data: [
          {
            productListId: late,
            startDate: today,
            generalPriceListId: await price(late, 2000),
          },
          {
            productListId: early,
            startDate: addDays(today, -1),
            generalPriceListId: await price(early, 1000),
          },
        ].map((row) => ({
          ...row,
          storeId,
          listRole: 'PERIOD' as const,
          endDate: today,
          createdBy: adminId,
        })),
      });
      expect((await checkCoffee()).lineAmount).toBe(2000);
    });

    it('비과세 메뉴는 부가세 없이 면세 금액에 넣는다', async () => {
      await prisma.product.update({
        where: { productId: coffee },
        data: { taxType: 'NON_TAXABLE' },
      });
      const { orderId } = await service.create(me, request());
      expect(
        await prisma.pickupOrder.findUnique({
          where: { pickupOrderId: orderId },
        }),
      ).toMatchObject({ taxableAmount: 0, vatAmount: 0, taxFreeAmount: 13000 });
    });

    it.each([
      ['지운', { isDeleted: true, storeStatusCode: 'NOT_OPERATING' }],
      ['본사', { isHq: true }],
    ])('%s 점포는 주문을 받지 않는다', async (_, data) => {
      // 본사 점포는 BP 마다 하나라 원래 본사를 비켜 둔다
      await prisma.store.updateMany({
        where: { bpCodeId, isHq: true },
        data: { isHq: false },
      });
      const hq = await prisma.store.findFirstOrThrow({
        where: { bpCodeId, storeId: { not: storeId } },
      });
      await prisma.store.update({ where: { storeId }, data });
      const { issues } = await service.check(request());
      await prisma.store.update({
        where: { storeId },
        data: { isHq: false, isDeleted: false },
      });
      await prisma.store.update({
        where: { storeId: hq.storeId },
        data: { isHq: true },
      });
      expect(issues).toEqual(['STORE_NOT_ACCEPTING']);
    });

    it('오늘이 기간 안이면 기간 상품 리스트를 쓰고, 거기 없는 메뉴는 주문할 수 없다', async () => {
      const productListId = await newList();
      const period = (days: number) => ({
        startDate: addDays(today, days),
        endDate: addDays(today, days),
      });
      const { productListScheduleId } = await prisma.productListSchedule.create(
        {
          data: {
            storeId,
            productListId,
            listRole: 'PERIOD',
            createdBy: adminId,
            ...period(0),
          },
        },
      );
      const { lines } = await service.check(request());
      expect(lines.map((l) => l.issues)).toEqual([[], ['PRODUCT_UNAVAILABLE']]);
      await prisma.productListSchedule.update({
        where: { productListScheduleId },
        data: period(1),
      });
      expect((await service.check(request())).isOrderable).toBe(true);
    });

    it('분류를 쓰는 상품 리스트는 그 리스트의 분류에 있어야 한다', async () => {
      const productListId = await newList(true);
      await prisma.productListSchedule.updateMany({
        where: { storeId },
        data: { productListId },
      });
      expect((await checkCoffee()).issues).toEqual(['PRODUCT_UNAVAILABLE']);
      const { categoryListId } = await prisma.categoryList.create({
        data: {
          bpCodeId,
          productListId,
          categoryListCode: 'CT000002',
          name: '여름 카테고리',
          createdBy: adminId,
        },
      });
      await newCategory(categoryListId, 'CL0001', [coffee]);
      expect((await checkCoffee()).issues).toEqual([]);
    });

    it.each([
      [
        '비활성 옵션 상품',
        () =>
          prisma.optionProduct.updateMany({
            where: { bpCodeId },
            data: { isActive: false },
          }),
        'OPTION_UNAVAILABLE',
      ],
      [
        '지운 옵션 상품',
        () =>
          prisma.optionProduct.updateMany({
            where: { bpCodeId },
            data: { isDeleted: true },
          }),
        'OPTION_UNAVAILABLE',
      ],
      [
        '끈 옵션 묶음',
        () =>
          prisma.productOptionSet.updateMany({
            where: { productId: coffee },
            data: { isActive: false },
          }),
        'OPTION_UNAVAILABLE',
      ],
      [
        '세트의 연결 상품별 옵션',
        async () => {
          const { productComponentId } = await prisma.productComponent.create({
            data: {
              productId: coffee,
              componentProductId: milk,
              displayOrder: 1,
              createdBy: adminId,
            },
          });
          await prisma.productOptionSet.updateMany({
            where: { productId: coffee },
            data: { productComponentId },
          });
        },
        'OPTION_UNAVAILABLE',
      ],
      [
        '끈 옵션 줄',
        () =>
          prisma.productOption.update({
            where: { productOptionId: shot },
            data: { isActive: false },
          }),
        'OPTION_UNAVAILABLE',
      ],
      [
        '픽업오더 판매 중지 옵션',
        () =>
          setStoreProduct({
            productId: coffee,
            productOptionId: shot,
            onSale: ['PICK_UP_ORDER', false],
          }),
        'OPTION_UNAVAILABLE',
      ],
      [
        '품절 옵션',
        () =>
          setStoreProduct({
            productId: coffee,
            productOptionId: shot,
            isSoldOut: true,
          }),
        'SOLD_OUT',
      ],
    ] as [string, () => Promise<unknown>, string][])(
      '%s 을 고른 줄만 걸린다',
      async (_, change, issue) => {
        await change();
        const { lines } = await service.check(request());
        expect(lines.map((l) => l.issues)).toEqual([[issue], []]);
      },
    );

    it('다른 메뉴의 옵션은 고를 수 없다', async () => {
      const line = {
        ...coffeeLine(),
        options: [{ productOptionId: straw, quantity: 1 }],
      };
      const { lines } = await service.check(request({ lines: [line] }));
      expect(lines[0].issues).toEqual(['OPTION_UNAVAILABLE']);
    });
  });

  describe('승인 직전 확인 (S-PYAPPR)', () => {
    let orderId: number;
    beforeEach(async () => {
      ({ orderId } = await service.create(me, request()));
    });

    it('그대로면 통과하고 가격 · 픽업시간 · 옵션 최대 수량이 바뀐 것은 보지 않는다', async () => {
      // 10분 주문 뒤 점포가 도착 최소 시간을 30분으로 올려도 결제할 수 있어야 한다
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: { minPickupMinutes: 30 },
      });
      await prisma.productOption.update({
        where: { productOptionId: shot },
        data: { maxQuantity: 2 },
      });
      await prisma.product.update({
        where: { productId: coffee },
        data: { standardPriceAmount: 9000 },
      });
      await expect(service.assertPayable(me, orderId)).resolves.toBeUndefined();
    });

    it('여섯 칸 전에 만든 결제 대기 주문(예: 60분)도 통과한다', async () => {
      await prisma.pickupOrder.update({
        where: { pickupOrderId: orderId },
        data: { pickupMinutes: 60 },
      });
      await expect(service.assertPayable(me, orderId)).resolves.toBeUndefined();
    });

    it.each([
      [
        '연결 신호 30초 넘음',
        () =>
          prisma.pickupStoreSetting.update({
            where: { storeId },
            data: { lastHeartbeatAt: new Date(Date.now() - 31_000) },
          }),
        'STORE_NOT_ACCEPTING',
      ],
      [
        '품절',
        () => setStoreProduct({ productId: coffee, isSoldOut: true }),
        'SOLD_OUT',
      ],
      [
        '숨긴 옵션',
        () =>
          prisma.productOption.update({
            where: { productOptionId: shot },
            data: { isActive: false },
          }),
        'SOLD_OUT',
      ],
    ] as [string, () => Promise<unknown>, string][])(
      '%s 이면 막고 주문은 결제 대기로 둔다',
      async (_, change, code) => {
        await change();
        expect(await failure(service.assertPayable(me, orderId))).toMatchObject(
          {
            status: 409,
            body: { code },
          },
        );
        expect(await statusOf(orderId)).toBe('PAYMENT_PENDING');
      },
    );

    it('버린 주문은 409, 남의 주문은 404 다', async () => {
      expect(
        await failure(service.assertPayable(n + 1, orderId)),
      ).toMatchObject({ status: 404 });
      await service.abandon(me, orderId);
      expect(await failure(service.assertPayable(me, orderId))).toMatchObject({
        status: 409,
        body: { code: 'ORDER_ABANDONED' },
      });
    });
  });

  describe('결제 완료와 번호 발급 (S-OCAPPR · S-OCNUMB)', () => {
    it('접수대기로 바꾸고 번호 · 도착 예정 · 자동 취소 시각 · 새 주문 이벤트를 남긴다', async () => {
      const { orderId } = await service.create(me, request());
      const paidAt = new Date(Date.now() - 2_000);
      const result = await complete(me, orderId, paidAt);
      const yymmdd = kstToday(paidAt)
        .toISOString()
        .slice(2, 10)
        .replaceAll('-', '');
      expect(result).toEqual({
        orderId,
        orderNumber: `${yymmdd}${storeCode.slice(2)}0001`,
        pickupNumber: 900,
        arrivalAt: new Date(paidAt.getTime() + 10 * 60_000).toISOString(),
      });
      const order = await prisma.pickupOrder.findUniqueOrThrow({
        where: { pickupOrderId: orderId },
        include: {
          events: true,
          statusHistories: { orderBy: { pickupOrderStatusHistoryId: 'asc' } },
        },
      });
      expect(order).toMatchObject({
        status: 'WAITING_ACCEPTANCE',
        paidAt,
        events: [
          { kind: 'ORDER_CREATED', status: 'WAITING_ACCEPTANCE', storeId },
        ],
      });
      const changed = order.statusHistories[1];
      expect(changed).toMatchObject({
        fromStatus: 'PAYMENT_PENDING',
        toStatus: 'WAITING_ACCEPTANCE',
      });
      // 자동 취소는 결제 시각이 아니라 접수대기가 된 때부터 센다 (ORD-06)
      expect(order.autoCancelAt!.getTime()).toBe(
        changed.changedAt.getTime() + 15 * 60_000,
      );
    });

    it('회원 장바구니를 통째로 비우고 남의 장바구니는 그대로다', async () => {
      const cartOf = (customerId: number) =>
        prisma.pickupCart.create({
          data: {
            customerId,
            storeId,
            items: {
              create: {
                productId: coffee,
                productName: '아메리카노',
                quantity: 2,
                options: {
                  create: {
                    productOptionId: shot,
                    optionName: '샷 추가',
                    quantity: 3,
                  },
                },
              },
            },
          },
        });
      const other = members[1];
      await cartOf(me);
      await cartOf(other);
      const { orderId } = await service.create(me, request());
      await complete(me, orderId, new Date());

      expect(
        await prisma.pickupCart.findUnique({ where: { customerId: me } }),
      ).toBeNull();
      expect(
        await prisma.pickupCartItem.count({ where: { customerId: me } }),
      ).toBe(0);
      expect(
        await prisma.pickupCartItem.count({ where: { customerId: other } }),
      ).toBe(1);
    });

    it('이미 완료한 주문을 다시 완료해도 그 뒤에 담은 장바구니는 지우지 않는다', async () => {
      const { orderId } = await service.create(me, request());
      await complete(me, orderId, new Date());
      await prisma.pickupCart.create({
        data: {
          customerId: me,
          storeId,
          items: {
            create: { productId: milk, productName: '우유', quantity: 1 },
          },
        },
      });
      await complete(me, orderId, new Date());
      expect(
        await prisma.pickupCartItem.count({ where: { customerId: me } }),
      ).toBe(1);
    });

    it('같은 주문을 동시에 여러 번 완료해도 번호 · 이벤트는 하나다', async () => {
      const { orderId } = await service.create(me, request());
      const results = await Promise.all(
        Array.from({ length: 4 }, () => complete(me, orderId, new Date())),
      );
      expect(new Set(results.map((r) => r.orderNumber)).size).toBe(1);
      expect(
        await prisma.pickupOrderEvent.count({
          where: { pickupOrderId: orderId },
        }),
      ).toBe(1);
    });

    it('남의 주문은 404 이고 번호를 쓰지 않는다', async () => {
      const { orderId } = await service.create(me, request());
      expect(await failure(complete(n + 1, orderId, new Date()))).toMatchObject(
        { status: 404 },
      );
      expect(
        await prisma.pickupNumberCounter.count({ where: { storeId } }),
      ).toBe(0);
    });

    it('동시에 결제돼도 번호가 겹치거나 비지 않는다', async () => {
      const paidAt = new Date();
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) => pay(members[i], paidAt)),
      );
      const issued = results
        .map((r) => [r.orderNumber.slice(-4), r.pickupNumber])
        .sort();
      expect(issued).toEqual(
        Array.from({ length: 8 }, (_, i) => [`000${i + 1}`, 900 + i]),
      );
    });

    it('영업일은 결제 시각의 한국 날짜라, 0시 뒤에 처리해도 0시 전 결제는 전날 번호를 잇는다', async () => {
      const midnight = new Date('2026-12-16T15:00:00.000Z');
      const before = new Date(midnight.getTime() - 1);
      const numbers: string[] = [];
      for (const paidAt of [before, midnight, before]) {
        const { orderNumber } = await pay(me, paidAt);
        numbers.push(`${orderNumber.slice(0, 6)}-${orderNumber.slice(-4)}`);
      }
      expect(numbers).toEqual(['261216-0001', '261217-0001', '261216-0002']);
    });

    it('점포가 정한 번호대와 자동 취소 시간을 쓴다', async () => {
      const paidAt = new Date();
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: {
          autoCancelMinutes: 30,
          nextPickupNumberStart: 100,
          nextPickupNumberEnd: 299,
          nextPickupNumberDate: kstToday(paidAt),
        },
      });
      const { orderId, pickupNumber } = await pay(me, paidAt);
      expect(pickupNumber).toBe(100);
      const order = await prisma.pickupOrder.findUniqueOrThrow({
        where: { pickupOrderId: orderId },
      });
      expect(order.autoCancelAt!.getTime() - Date.now()).toBeGreaterThan(
        29 * 60_000,
      );
    });

    it('완료 · 새 주문 · 버리기가 겹치면 하나만 이기고, 진 완료는 망취소하라고 알린다', async () => {
      for (let i = 0; i < 10; i++) {
        const { orderId } = await service.create(me, request());
        const [paid, created] = await Promise.allSettled([
          complete(me, orderId, new Date()),
          service.create(me, request()),
          service.abandon(me, orderId),
        ]);
        expect(created.status).toBe('fulfilled');
        const isPaid = paid.status === 'fulfilled';
        expect(await statusOf(orderId)).toBe(
          isPaid ? 'WAITING_ACCEPTANCE' : 'PAYMENT_FAILED',
        );
        if (paid.status === 'rejected')
          expect(
            await failure(Promise.reject(paid.reason as Error)),
          ).toMatchObject({
            status: 409,
            body: { code: 'PAID_ORDER_ABANDONED' },
          });
        expect(
          await prisma.pickupOrderEvent.count({
            where: { pickupOrderId: orderId },
          }),
        ).toBe(isPaid ? 1 : 0);
      }
    });

    it('마지막 번호가 번호대보다 작으면 시작 번호부터 준다', async () => {
      const paidAt = new Date();
      await prisma.pickupNumberCounter.create({
        data: {
          storeId,
          businessDate: kstToday(paidAt),
          lastOrderSequence: 1,
          lastPickupNumber: 50,
        },
      });
      expect((await pay(me, paidAt)).pickupNumber).toBe(900);
    });

    it('끝 번호 다음 픽업번호는 시작 번호이고 주문번호는 이어진다', async () => {
      const paidAt = new Date();
      await prisma.pickupNumberCounter.create({
        data: {
          storeId,
          businessDate: kstToday(paidAt),
          lastOrderSequence: 100,
          lastPickupNumber: 999,
        },
      });
      const result = await pay(me, paidAt);
      expect(result.pickupNumber).toBe(900);
      expect(result.orderNumber.slice(-4)).toBe('0101');
    });
  });

  describe('장바구니 보관 (F-CRTEDT)', () => {
    it('마지막으로 바꾼 때부터 7일이 지난 장바구니만 줄 · 옵션과 함께 지운다', async () => {
      const now = new Date();
      const daysAgo = (days: number, ms = 0) =>
        new Date(now.getTime() - days * 24 * 60 * 60_000 + ms);
      const cartOf = (customerId: number, updatedAt: Date) =>
        prisma.pickupCart.create({
          data: {
            customerId,
            storeId,
            updatedAt,
            items: {
              create: {
                productId: coffee,
                productName: '아메리카노',
                quantity: 1,
                options: {
                  create: { productOptionId: shot, optionName: '샷 추가' },
                },
              },
            },
          },
        });
      // 7일 하고 1ms 지난 것은 지우고, 딱 7일인 것은 그대로 둔다
      const [expired, kept] = members;
      await cartOf(expired, daysAgo(7, -1));
      await cartOf(kept, daysAgo(7));

      expect(await purgeExpiredCarts(prisma, now)).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.pickupCart.findMany({
          where: { storeId },
          select: { customerId: true },
        }),
      ).toEqual([{ customerId: kept }]);
      expect(
        await prisma.pickupCartItemOption.count({
          where: { item: { customerId: expired } },
        }),
      ).toBe(0);
    });
  });

  describe('버리기 (S-PYFAIL [주문 취소])', () => {
    it('결제 실패로 남기고 다시 보내도 같다', async () => {
      const { orderId } = await service.create(me, request());
      await service.abandon(me, orderId);
      await service.abandon(me, orderId);
      expect(await statusOf(orderId)).toBe('PAYMENT_FAILED');
      expect(
        await prisma.pickupOrderStatusHistory.count({
          where: { pickupOrderId: orderId },
        }),
      ).toBe(2);
    });

    it('결제가 끝난 주문은 409, 남의 주문은 404 다', async () => {
      const { orderId } = await pay(me);
      expect(await failure(service.abandon(me, orderId))).toMatchObject({
        status: 409,
        body: { code: 'ORDER_ALREADY_PAID' },
      });
      expect(await failure(service.abandon(n + 1, orderId))).toMatchObject({
        status: 404,
      });
      expect(await statusOf(orderId)).toBe('WAITING_ACCEPTANCE');
    });
  });
  describe('경로 (HTTP)', () => {
    const http = () => supertest(app.getHttpServer() as App);
    let token = '';
    beforeAll(async () => {
      const { customerSessionId } = await app
        .get(CustomerSessionService, { strict: false })
        .issue(prisma, { customerId: me, isRemembered: false });
      token = await app.get(JwtService, { strict: false }).signAsync({
        sub: me,
        type: 'customer',
        typ: 'access',
        sid: customerSessionId,
      });
    });
    const post = (path: string) =>
      http()
        .post(`/pickup/me/orders${path}`)
        .set('Authorization', `Bearer ${token}`);
    const body = (data: object = {}) => ({ ...request(), ...data });

    it('고객 토큰이 없으면 401 이다', async () => {
      await http().post('/pickup/me/orders/check').send(body()).expect(401);
      await http().post('/pickup/me/orders').send(body()).expect(401);
    });

    it('결제 전 확인은 저장하지 않고 걸린 것을 준다', async () => {
      const before = await prisma.pickupOrder.count({ where: { bpCodeId } });
      const ok = await post('/check').send(body()).expect(200);
      expect(ok.body).toMatchObject({
        isOrderable: true,
        paymentAmount: 13000,
      });
      const changed = await post('/check')
        .send(body({ lines: [coffeeLine(3000)] }))
        .expect(200);
      expect(changed.body).toMatchObject({
        isOrderable: false,
        lines: [{ issues: ['PRICE_CHANGED'], lineAmount: 4000 }],
      });
      expect(await prisma.pickupOrder.count({ where: { bpCodeId } })).toBe(
        before,
      );
    });

    it('주문을 만들고 주문자를 회원 정보에서 복사한다 — 공백뿐인 요청사항은 없는 것이다', async () => {
      const res = await post('')
        .send(body({ requestNote: '   ' }))
        .expect(201);
      expect(res.body).toEqual({
        orderId: expect.any(Number) as number,
        paymentAmount: 13000,
      });
      expect(
        await prisma.pickupOrder.findUniqueOrThrow({
          where: { pickupOrderId: (res.body as { orderId: number }).orderId },
        }),
      ).toMatchObject({
        customerId: me,
        customerName: '박민준',
        customerPhone: '01012345678',
        requestNote: null,
        status: 'PAYMENT_PENDING',
      });
    });

    it('결제 전 확인에 걸리면 409 ORDER_CHECK_FAILED 와 확인 결과다', async () => {
      const res = await post('')
        .send(body({ pickupMinutes: 7 }))
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'ORDER_CHECK_FAILED',
        check: { isOrderable: false, issues: ['PICKUP_MINUTES_UNAVAILABLE'] },
      });
    });

    it.each([
      ['수량 21', { lines: [{ ...coffeeLine(), quantity: 21 }] }],
      ['수량 0', { lines: [{ ...coffeeLine(), quantity: 0 }] }],
      ['빈 줄', { lines: [] }],
      [
        '같은 옵션 두 번',
        {
          lines: [
            {
              ...coffeeLine(),
              options: [
                { productOptionId: 1, quantity: 1 },
                { productOptionId: 1, quantity: 1 },
              ],
            },
          ],
        },
      ],
      ['요청사항 81자', { requestNote: '가'.repeat(81) }],
      // 이체 선택자가 붙은 글자는 MaxLength 로는 한 글자지만 DB 는 두 글자로 센다
      ['요청사항 41개의 ❤️', { requestNote: '❤️'.repeat(41) }],
      ['요청사항 NUL', { requestNote: 'a\u0000b' }],
      ['모르는 칸', { couponId: 1 }],
      ['배열 안의 배열', { lines: [[coffeeLine()]] }],
    ])('%s 는 400 이다', async (_, data) => {
      await post('/check').send(body(data)).expect(400);
      await post('').send(body(data)).expect(400);
    });

    it('요청사항 80자 · 앞뒤 공백은 받는다', async () => {
      const res = await post('')
        .send(body({ requestNote: `  ${'가'.repeat(80)}  ` }))
        .expect(201);
      expect(
        (
          await prisma.pickupOrder.findUniqueOrThrow({
            where: { pickupOrderId: (res.body as { orderId: number }).orderId },
          })
        ).requestNote,
      ).toBe('가'.repeat(80));
    });

    it('결제 대기 주문을 버리고, 다시 버려도 204 다. 남의 주문 · 이상한 번호는 404 다', async () => {
      const { orderId } = await service.create(me, request());
      await post(`/${orderId}/abandon`).expect(204);
      await post(`/${orderId}/abandon`).expect(204);
      expect(await statusOf(orderId)).toBe('PAYMENT_FAILED');
      const others = await service.create(members[1], request());
      await post(`/${others.orderId}/abandon`).expect(404);
      await post('/abc/abandon').expect(404);
      await post('/0/abandon').expect(404);
    });

    it('접수대기 주문을 취소하고, 다시 보내면 처음 결과다', async () => {
      const { orderId } = await pay(me);
      // 취소는 승인된 결제를 환불로 남긴다
      const paidAt = new Date();
      await prisma.pickupPayment.create({
        data: {
          pickupOrderId: orderId,
          storeId,
          method: 'CARD',
          status: 'APPROVED',
          pgOrderId: `PK${n}-cancel`,
          amount: 13000,
          authTid: `AUTH${n}-cancel`,
          tid: `TID${n}-cancel`,
          authenticatedAt: paidAt,
          approvedAt: paidAt,
        },
      });
      const first = await post(`/${orderId}/cancel`).expect(200);
      expect(first.body).toEqual({
        orderId,
        canceledAt: expect.any(String) as string,
      });
      const again = await post(`/${orderId}/cancel`).expect(200);
      expect(again.body).toEqual(first.body);
      expect(await statusOf(orderId)).toBe('CUSTOMER_CANCELED');
    });

    it('탈퇴와 주문이 동시에 와도 탈퇴한 회원의 결제 대기 주문은 생기지 않는다', async () => {
      const profile = app.get(CustomerProfileService, { strict: false });
      for (let round = 0; round < 5; round += 1) {
        const { customerId: leaving } = await prisma.customer.create({
          data: {
            email: `leave${n}-${round}@whale.test`,
            passwordHash: '!',
            name: '박민준',
            phone: '01012345678',
          },
        });
        // afterAll 이 함께 지운다
        members.push(leaving);
        const { customerSessionId } = await app
          .get(CustomerSessionService, { strict: false })
          .issue(prisma, { customerId: leaving, isRemembered: false });
        const [withdrawn, created] = await Promise.allSettled([
          profile.withdraw(leaving, customerSessionId, {
            reasons: ['APP_INCONVENIENT'],
          }),
          service.create(leaving, request()),
        ]);
        expect(withdrawn.status).toBe('fulfilled');
        // 주문이 먼저면 탈퇴가 버리고(결제 실패), 탈퇴가 먼저면 주문이 401 이다
        if (created.status === 'rejected')
          expect((created.reason as HttpException).getStatus()).toBe(401);
        expect(
          await prisma.pickupOrder.count({
            where: { customerId: leaving, status: 'PAYMENT_PENDING' },
          }),
        ).toBe(0);
      }
    });

    it('가드를 지난 뒤 탈퇴한 회원의 주문은 만들지 않는다(401)', async () => {
      const { customerId: gone } = await prisma.customer.create({
        data: {
          status: 'WITHDRAWN',
          withdrawnAt: new Date(),
        },
      });
      try {
        expect(await failure(service.create(gone, request()))).toMatchObject({
          status: 401,
        });
        expect(
          await prisma.pickupOrder.count({ where: { customerId: gone } }),
        ).toBe(0);
      } finally {
        await prisma.customer.delete({ where: { customerId: gone } });
      }
    });
  });
});
