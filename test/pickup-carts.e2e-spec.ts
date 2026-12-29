import { randomInt } from 'node:crypto';
import { HttpException, INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { CartsService } from '../src/pickup/carts/carts.service';
import type {
  CartLineInput,
  DeviceCart,
} from '../src/pickup/carts/dto/cart.dto';
import { CustomerSessionService } from '../src/pickup/customers/customer-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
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

// 담기 · 합치기는 메뉴 값을 1팀 표에서 읽고, 같은 회원의 동시 담기는 잠금으로 차례를 지켜야 해 진짜 PostgreSQL 로 돌린다.
describe('픽업 장바구니 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let service: CartsService;
  let bpCodeId: number;
  let adminId: number;
  let storeId: number;
  let otherStoreId: number;
  let coffee: number;
  let milk: number;
  let latte: number;
  let shot: number;
  let hot: number;
  let syrup: number;
  const n = randomInt(100_000, 999_999);
  /** 장바구니 회원과 다른 회원 — 장바구니는 회원 표에 외래키로 잇는다 */
  let customerId: number;
  let otherCustomerId: number;
  const newCustomer = async (seq: number) =>
    (
      await prisma.customer.create({
        data: {
          email: `cart${n}-${seq}@whale.test`,
          passwordHash: '!',
          name: '박민준',
          phone: `010${n}${seq}`.slice(0, 11),
        },
      })
    ).customerId;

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
    service = app.get(CartsService);
    customerId = await newCustomer(1);
    otherCustomerId = await newCustomer(2);
  }, 30_000);

  const newProduct = async (name: string, price: number, seq: number) => {
    const { productId } = await prisma.product.create({
      data: {
        bpCodeId,
        productCode: `PD00000${seq}`,
        name,
        description: name,
        taxType: 'TAXABLE',
        standardPriceAmount: price,
        isActive: true,
        firstActivatedAt: new Date(),
        createdBy: adminId,
      },
    });
    return productId;
  };
  /** 500원 옵션 하나짜리 묶음. 수량 옵션이면 5개까지, 기본 1개. */
  const newOption = async (
    productId: number,
    name: string,
    seq: number,
    set: { isRequired?: boolean; isQuantity?: boolean } = {},
  ) => {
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
      data: {
        productId,
        name: '추가',
        displayOrder: 1,
        isRequired: set.isRequired ?? false,
        createdBy: adminId,
      },
    });
    const { productOptionId } = await prisma.productOption.create({
      data: {
        productOptionSetId,
        optionProductId,
        extraPriceAmount: 500,
        maxQuantity: set.isQuantity ? 5 : null,
        defaultQuantity: set.isQuantity ? 1 : null,
        isDefault: !!set.isQuantity,
        displayOrder: 1,
        createdBy: adminId,
      },
    });
    return productOptionId;
  };
  const newStore = async (name: string) => {
    const { storeId: id } = await prisma.store.create({
      data: {
        storeCode: await freeStoreCode(prisma),
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name,
        storeStatusCode: 'OPERATING',
      },
    });
    await prisma.pickupStoreSetting.create({
      data: {
        storeId: id,
        isAcceptingOrders: true,
        lastHeartbeatAt: new Date(),
      },
    });
    return id;
  };

  beforeEach(async () => {
    bpCodeId = storeId = otherStoreId = adminId = 0;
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
    const loginId = `pc${randomInt(10_000_000, 99_999_999)}`;
    ({ adminAccountId: adminId } = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId,
        name: '장바구니 시험',
        email: `${loginId}@test.invalid`,
        passwordHash: '!',
        roleTypeCode: 'BM',
        roleGroupId,
        joinPathCode: 'SIGNUP',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));
    storeId = await newStore('픽업 1호점');
    otherStoreId = await newStore('픽업 2호점');
    coffee = await newProduct('아메리카노', 4000, 1);
    milk = await newProduct('우유', 3000, 2);
    latte = await newProduct('라떼', 5000, 3);
    shot = await newOption(coffee, '샷 추가', 1, { isQuantity: true });
    hot = await newOption(latte, 'HOT', 2, { isRequired: true });
    syrup = await newOption(coffee, '시럽', 3);
    await prisma.product.updateMany({
      where: { productId: { in: [coffee, milk, latte] } },
      data: { isAllStores: true },
    });
    const { productListId } = await prisma.productList.create({
      data: { bpCodeId, isStandard: true, name: '표준', isActive: true },
    });
    const { categoryListId } = await prisma.categoryList.create({
      data: {
        bpCodeId,
        isStandard: true,
        categoryListCode: 'CT000001',
        name: '표준 카테고리',
      },
    });
    const { categoryId } = await prisma.category.create({
      data: {
        categoryListId,
        depth: 1,
        categoryCode: 'SC0001',
        name: '커피',
        displayOrder: 1,
        createdBy: adminId,
      },
    });
    await prisma.categoryProduct.createMany({
      data: [coffee, milk, latte].map((productId, i) => ({
        categoryId,
        productId,
        displayOrder: i + 1,
        createdBy: adminId,
      })),
    });
    await prisma.productListSchedule.createMany({
      data: [storeId, otherStoreId].map((id) => ({
        storeId: id,
        productListId,
        listRole: 'DEFAULT' as const,
      })),
    });
  });

  afterEach(async () => {
    if (!prisma || !bpCodeId) return;
    const ofStores = { storeId: { in: [storeId, otherStoreId] } };
    await prisma.pickupCart.deleteMany({ where: ofStores });
    await prisma.pickupStoreSetting.deleteMany({ where: ofStores });
    await deleteBaseInfo(prisma, [bpCodeId]);
    await prisma.optionProduct.deleteMany({ where: { bpCodeId } });
    await prisma.store.deleteMany({ where: ofStores });
    await prisma.adminAccount.deleteMany({
      where: { adminAccountId: adminId },
    });
    await deleteBps(prisma, [bpCodeId]);
  });

  afterAll(async () => {
    // 접속 · 장바구니는 CASCADE 로 함께 지워진다
    if (prisma)
      await prisma.customer.deleteMany({
        where: { customerId: { in: [customerId, otherCustomerId] } },
      });
    await app?.close();
  });

  const line = (
    productId: number,
    quantity = 1,
    options: { productOptionId: number; quantity: number }[] = [],
  ): CartLineInput => ({ productId, quantity, options });
  const add = (l: CartLineInput, store = storeId, replaceOtherStore = false) =>
    service.add(customerId, { storeId: store, line: l, replaceOtherStore });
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
  const cartRow = () => prisma.pickupCart.findUnique({ where: { customerId } });

  describe('담기 (S-MDCART)', () => {
    it('담은 메뉴를 지금 가격으로 보이고 이름을 함께 저장한다', async () => {
      const cart = await add(
        line(coffee, 2, [{ productOptionId: shot, quantity: 3 }]),
      );
      expect(cart).toEqual({
        storeId,
        lines: [
          {
            cartItemId: expect.any(Number) as number,
            productId: coffee,
            productName: '아메리카노',
            quantity: 2,
            priceAmount: 4000,
            listPriceAmount: null,
            // 기본 1개를 넘긴 2개만 더한다 (MNU-05)
            options: [
              {
                productOptionId: shot,
                optionName: '샷 추가',
                quantity: 3,
                addedAmount: 1000,
              },
            ],
            lineAmount: 10000,
            issues: [],
          },
        ],
        totalAmount: 10000,
        notices: [],
      });
      const item = await prisma.pickupCartItem.findFirstOrThrow({
        where: { customerId },
        include: { options: true },
      });
      expect(item).toMatchObject({
        productName: '아메리카노',
        options: [{ optionName: '샷 추가' }],
      });
    });

    it('같은 메뉴 · 같은 옵션은 한 줄로 합쳐 위로 올리고, 20을 넘으면 20까지만 담고 알린다', async () => {
      await add(line(coffee, 15));
      await add(line(milk));
      const cart = await add(line(coffee, 10));
      expect(cart.lines.map((l) => [l.productId, l.quantity])).toEqual([
        [coffee, 20],
        [milk, 1],
      ]);
      expect(cart.notices).toEqual([
        {
          code: 'QUANTITY_CAPPED',
          message: '한 메뉴는 최대 20개까지 담을 수 있습니다.',
        },
      ]);
    });

    it('옵션 수량이 다르면 다른 줄이다', async () => {
      await add(line(coffee, 1, [{ productOptionId: shot, quantity: 2 }]));
      const cart = await add(
        line(coffee, 1, [{ productOptionId: shot, quantity: 3 }]),
      );
      expect(cart.lines).toHaveLength(2);
    });

    it('20줄이면 새 줄은 막고, 이미 있는 줄에 합치는 담기는 된다', async () => {
      await add(line(coffee));
      // 나머지 19줄 — 같은 줄은 합쳐지므로 옵션 수량만 다른 줄을 직접 넣는다(수량이 넘친 줄도 줄로 센다)
      for (let q = 1; q <= 19; q++)
        await prisma.pickupCartItem.create({
          data: {
            customerId,
            productId: coffee,
            productName: '아메리카노',
            quantity: 1,
            options: {
              create: {
                productOptionId: shot,
                optionName: '샷 추가',
                quantity: q,
              },
            },
          },
        });
      expect(
        await failure(
          add(line(latte, 1, [{ productOptionId: hot, quantity: 1 }])),
        ),
      ).toMatchObject({ status: 409, body: { code: 'CART_FULL' } });
      const cart = await add(line(coffee));
      expect(cart.lines).toHaveLength(20);
      expect(cart.lines[0]).toMatchObject({ productId: coffee, quantity: 2 });
    });

    it('다른 점포 메뉴가 있으면 묻고, 바꾸라고 하면 앞의 메뉴를 모두 지우고 담는다', async () => {
      await add(line(coffee));
      expect(await failure(add(line(milk), otherStoreId))).toMatchObject({
        status: 409,
        body: { code: 'CART_OTHER_STORE', cartStoreId: storeId },
      });
      const cart = await add(line(milk), otherStoreId, true);
      expect(cart.storeId).toBe(otherStoreId);
      expect(cart.lines.map((l) => l.productId)).toEqual([milk]);
    });

    it('준비중 점포 · 품절 메뉴 · 필수 옵션을 안 고른 메뉴는 담지 않는다', async () => {
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: { lastHeartbeatAt: new Date(Date.now() - 61_000) },
      });
      expect(await failure(add(line(coffee)))).toMatchObject({
        status: 409,
        body: { code: 'STORE_NOT_OPEN' },
      });
      expect(
        await failure(add(line(coffee), otherStoreId + 1_000_000)),
      ).toMatchObject({
        status: 404,
        body: { code: 'STORE_NOT_FOUND' },
      });
      await prisma.storeProductSetting.create({
        data: {
          productListId: await appliedListOf(prisma, otherStoreId),
          storeId: otherStoreId,
          productId: coffee,
          isSoldOut: true,
          updatedBy: adminId,
        },
      });
      expect(await failure(add(line(coffee), otherStoreId))).toMatchObject({
        status: 409,
        body: { code: 'LINE_NOT_ORDERABLE', issues: ['SOLD_OUT'] },
      });
      expect(await failure(add(line(latte), otherStoreId))).toMatchObject({
        status: 409,
        body: { code: 'LINE_NOT_ORDERABLE', issues: ['OPTION_INVALID'] },
      });
      expect(await cartRow()).toBeNull();
    });

    it('같은 회원이 동시에 담아도 장바구니 · 줄은 하나다', async () => {
      await Promise.all(Array.from({ length: 4 }, () => add(line(coffee, 2))));
      const items = await prisma.pickupCartItem.findMany({
        where: { customerId },
      });
      expect(items.map((i) => i.quantity)).toEqual([8]);
    });
  });

  describe('열기 (F-CRTEDT 확인 시점)', () => {
    it('앱에 보이지 않는 점포면 장바구니를 비우고 알린다', async () => {
      await add(line(coffee));
      await prisma.store.update({
        where: { storeId },
        data: { storeStatusCode: 'CLOSED' },
      });
      expect(await service.open(customerId)).toEqual({
        storeId: null,
        lines: [],
        totalAmount: null,
        notices: [
          {
            code: 'STORE_UNAVAILABLE',
            message: '주문할 수 없는 점포라 장바구니를 비웠습니다.',
          },
        ],
      });
      expect(await cartRow()).toBeNull();
    });

    it('지워진 메뉴는 빼고, 운영을 멈춘 옵션은 지우고 알린다', async () => {
      await add(line(coffee, 1, [{ productOptionId: shot, quantity: 2 }]));
      await add(line(milk));
      // 지워진 메뉴 — 활성화된 상품은 지울 수 없어, 줄이 가리키는 상품을 없는 번호로 바꾼다
      await prisma.pickupCartItem.updateMany({
        where: { customerId, productId: milk },
        data: { productId: 2_000_000_000 },
      });
      await prisma.productOption.update({
        where: { productOptionId: shot },
        data: { isActive: false },
      });
      const cart = await service.open(customerId);
      expect(cart.notices).toEqual([
        {
          code: 'PRODUCT_REMOVED',
          message: '판매하지 않는 메뉴를 장바구니에서 뺐습니다. 우유',
        },
        {
          code: 'OPTION_REMOVED',
          message:
            '아메리카노 - 샷 추가은(는) 옵션으로 제공되지 않아 삭제했습니다.',
        },
      ]);
      expect(cart.lines).toMatchObject([
        { productId: coffee, options: [], lineAmount: 4000 },
      ]);
      // 정리한 것은 저장돼 다시 열면 알리지 않는다
      expect((await service.open(customerId)).notices).toEqual([]);
    });

    it('점포가 판매를 멈춘 옵션은 지우지 않고 그 줄을 다시 골라야 한다고만 보인다', async () => {
      await add(line(coffee, 1, [{ productOptionId: shot, quantity: 1 }]));
      const { storeProductSettingId } = await prisma.storeProductSetting.create(
        {
          data: {
            productListId: await appliedListOf(prisma, storeId),
            storeId,
            productId: coffee,
            productOptionId: shot,
            updatedBy: adminId,
          },
        },
      );
      await prisma.storeProductServiceSetting.create({
        data: {
          storeProductSettingId,
          serviceCode: 'PICK_UP_ORDER',
          isOnSale: false,
          updatedBy: adminId,
        },
      });
      const cart = await service.open(customerId);
      expect(cart.notices).toEqual([]);
      expect(cart.lines).toMatchObject([
        {
          options: [{ productOptionId: shot, optionName: '샷 추가' }],
          lineAmount: null,
          issues: ['OPTION_UNAVAILABLE'],
        },
      ]);
    });

    it('옵션을 지워 같아진 줄은 위의 줄에 합친다', async () => {
      await add(line(coffee, 2, [{ productOptionId: shot, quantity: 2 }]));
      await add(
        line(coffee, 3, [
          { productOptionId: shot, quantity: 2 },
          { productOptionId: syrup, quantity: 1 },
        ]),
      );
      await prisma.productOption.update({
        where: { productOptionId: syrup },
        data: { isActive: false },
      });
      const cart = await service.open(customerId);
      expect(cart.lines).toMatchObject([
        { quantity: 5, options: [{ productOptionId: shot, quantity: 2 }] },
      ]);
      expect(
        await prisma.pickupCartItem.findMany({
          where: { customerId },
          select: { quantity: true },
        }),
      ).toEqual([{ quantity: 5 }]);
    });

    it('운영을 멈춘 필수 옵션을 지우면 그 줄은 옵션을 다시 골라야 한다', async () => {
      await add(line(latte, 1, [{ productOptionId: hot, quantity: 1 }]));
      await prisma.productOption.update({
        where: { productOptionId: hot },
        data: { isActive: false },
      });
      const cart = await service.open(customerId);
      expect(cart.lines).toMatchObject([
        { productId: latte, lineAmount: null, issues: ['OPTION_INVALID'] },
      ]);
      expect(cart.totalAmount).toBeNull();
    });

    it('준비중 · 품절 · 가격 바뀜은 열 때 건드리지 않는다', async () => {
      await add(line(coffee, 1, [{ productOptionId: shot, quantity: 1 }]));
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: { isAcceptingOrders: false },
      });
      await prisma.storeProductSetting.create({
        data: {
          productListId: await appliedListOf(prisma, storeId),
          storeId,
          productId: coffee,
          isSoldOut: true,
          updatedBy: adminId,
        },
      });
      await prisma.product.update({
        where: { productId: coffee },
        data: { standardPriceAmount: 4500 },
      });
      const cart = await service.open(customerId);
      expect(cart.notices).toEqual([]);
      expect(cart.lines).toMatchObject([
        { quantity: 1, priceAmount: 4500, lineAmount: 4500, issues: [] },
      ]);
    });

    it('마지막으로 바꾼 때부터 7일이 지났으면 빈 장바구니이고 지운다', async () => {
      await add(line(coffee));
      await prisma.pickupCart.update({
        where: { customerId },
        data: {
          updatedAt: new Date(Date.now() - 7 * 24 * 60 * 60_000 - 1_000),
        },
      });
      expect((await service.open(customerId)).lines).toEqual([]);
      expect(await cartRow()).toBeNull();
    });
  });

  describe('고치기 (S-CEQTYD · S-CEOPTC)', () => {
    it('수량을 바꾸면 마지막으로 바꾼 시각도 바뀐다', async () => {
      const { lines } = await add(line(coffee));
      const before = (await cartRow())!.updatedAt;
      const cart = await service.changeQuantity(
        customerId,
        lines[0].cartItemId!,
        3,
      );
      expect(cart.lines[0]).toMatchObject({ quantity: 3, lineAmount: 12000 });
      expect((await cartRow())!.updatedAt.getTime()).toBeGreaterThan(
        before.getTime(),
      );
    });

    it('마지막 줄을 지우면 장바구니도 지운다', async () => {
      await add(line(milk));
      const { lines } = await add(line(coffee));
      await service.remove(customerId, lines[0].cartItemId!);
      const cart = await service.remove(customerId, lines[1].cartItemId!);
      expect(cart.lines).toEqual([]);
      expect(await cartRow()).toBeNull();
    });

    it('없는 줄 · 남의 줄은 404 다', async () => {
      const { lines } = await add(line(coffee));
      expect(
        await failure(
          service.changeQuantity(otherCustomerId, lines[0].cartItemId!, 2),
        ),
      ).toMatchObject({ status: 404, body: { code: 'CART_ITEM_NOT_FOUND' } });
      expect(
        await failure(
          service.remove(customerId, lines[0].cartItemId! + 1_000_000),
        ),
      ).toMatchObject({ status: 404 });
    });

    it('옵션을 바꿔 다른 줄과 같아지면 합친다', async () => {
      await add(line(coffee, 2, [{ productOptionId: shot, quantity: 2 }]));
      const { lines } = await add(line(coffee, 3));
      const plain = lines.find((l) => l.options.length === 0)!;
      const cart = await service.changeOptions(customerId, plain.cartItemId!, [
        { productOptionId: shot, quantity: 2 },
      ]);
      expect(cart.lines).toMatchObject([
        {
          cartItemId: plain.cartItemId,
          quantity: 5,
          options: [{ productOptionId: shot, quantity: 2 }],
        },
      ]);
    });

    it('옵션 규칙에 맞지 않게는 바꾸지 않는다', async () => {
      const { lines } = await add(
        line(latte, 1, [{ productOptionId: hot, quantity: 1 }]),
      );
      expect(
        await failure(
          service.changeOptions(customerId, lines[0].cartItemId!, []),
        ),
      ).toMatchObject({
        status: 409,
        body: { code: 'LINE_NOT_ORDERABLE', issues: ['OPTION_INVALID'] },
      });
    });
  });

  describe('기기 장바구니 (F-CRTEDT 저장 위치)', () => {
    const device = (lines: DeviceCart['lines']): DeviceCart => ({
      storeId: otherStoreId,
      lines,
    });
    const milkLine = () => ({
      productId: milk,
      productName: '우유',
      quantity: 2,
      options: [],
    });

    it('서버 장바구니가 비었으면 옮기기만 하고 알리지 않는다', async () => {
      const cart = await service.replace(customerId, device([milkLine()]));
      expect(cart).toMatchObject({
        storeId: otherStoreId,
        lines: [{ productId: milk, quantity: 2 }],
        notices: [],
      });
    });

    it('둘 다 있으면 합치지 않고 기기 장바구니로 바꾸고 알린다', async () => {
      await add(line(coffee));
      const cart = await service.replace(
        customerId,
        device([
          milkLine(),
          {
            productId: coffee,
            productName: '아메리카노',
            quantity: 1,
            options: [
              { productOptionId: shot, optionName: '샷 추가', quantity: 2 },
            ],
          },
        ]),
      );
      expect(cart.lines.map((l) => l.productId)).toEqual([milk, coffee]);
      expect(cart.notices).toEqual([
        {
          code: 'CART_REPLACED',
          message:
            '이전에 담아 둔 장바구니는 삭제되고, 지금 담은 메뉴로 바뀌었습니다.',
        },
      ]);
    });

    it('기기 점포가 앱에 보이지 않으면 서버 장바구니를 그대로 두고 알린다', async () => {
      await add(line(coffee));
      await prisma.store.update({
        where: { storeId: otherStoreId },
        data: { storeStatusCode: 'CLOSED' },
      });
      const cart = await service.replace(customerId, device([milkLine()]));
      expect(cart).toMatchObject({
        storeId,
        lines: [{ productId: coffee }],
        notices: [{ code: 'STORE_UNAVAILABLE' }],
      });
    });

    it('기기 줄이 정리로 모두 빠지면 서버 장바구니를 그대로 두고 뺀 것만 알린다', async () => {
      await add(line(coffee));
      const cart = await service.replace(customerId, {
        storeId,
        lines: [
          {
            productId: 2_000_000_000,
            productName: '없는 메뉴',
            quantity: 1,
            options: [],
          },
        ],
      });
      expect(cart).toMatchObject({
        storeId,
        lines: [{ productId: coffee }],
        notices: [
          {
            code: 'PRODUCT_REMOVED',
            message: '판매하지 않는 메뉴를 장바구니에서 뺐습니다. 없는 메뉴',
          },
        ],
      });
    });

    it('기기 장바구니가 비었으면 서버 장바구니를 그대로 쓴다', async () => {
      await add(line(coffee));
      const cart = await service.replace(customerId, device([]));
      expect(cart.lines.map((l) => l.productId)).toEqual([coffee]);
      expect(cart.notices).toEqual([]);
    });

    it('비회원 장바구니 확인은 정리한 줄을 주고 아무것도 저장하지 않는다', async () => {
      await prisma.productOption.update({
        where: { productOptionId: shot },
        data: { isActive: false },
      });
      const cart = await service.inspect(
        device([
          {
            productId: coffee,
            productName: '아메리카노',
            quantity: 1,
            options: [
              { productOptionId: shot, optionName: '샷 추가', quantity: 2 },
            ],
          },
        ]),
      );
      expect(cart).toMatchObject({
        storeId: otherStoreId,
        lines: [{ cartItemId: null, productId: coffee, options: [] }],
        notices: [{ code: 'OPTION_REMOVED' }],
      });
      expect(await cartRow()).toBeNull();
    });
  });

  describe('경로 (HTTP)', () => {
    const http = () => request(app.getHttpServer());
    /** 고객 로그인과 같은 접속 · 접근 토큰 */
    const tokenOf = async (id: number) => {
      const { customerSessionId } = await app
        .get(CustomerSessionService, { strict: false })
        .issue(prisma, { customerId: id, isRemembered: false });
      return app.get(JwtService, { strict: false }).signAsync({
        sub: id,
        type: 'customer',
        typ: 'access',
        sid: customerSessionId,
      });
    };
    let token = '';
    beforeAll(async () => {
      token = await tokenOf(customerId);
    });
    const me = (
      method: 'get' | 'put' | 'post' | 'patch' | 'delete',
      path: string,
    ) =>
      http()
        [method](`/pickup/me/cart${path}`)
        .set('Authorization', `Bearer ${token}`);
    const coffeeBody = (data: object = {}) => ({
      storeId,
      productId: coffee,
      quantity: 2,
      options: [{ productOptionId: shot, quantity: 3 }],
      ...data,
    });

    it('고객 토큰이 없으면 401 이고, 임시 고객 헤더는 받지 않는다', async () => {
      await http().get('/pickup/me/cart').expect(401);
      await http().post('/pickup/me/cart/items').send(coffeeBody()).expect(401);
      await http()
        .get('/pickup/me/cart')
        .set('X-Pickup-Dev-Customer', String(customerId))
        .expect(401);
    });

    it('가드를 지난 뒤 탈퇴한 회원의 장바구니는 만들지 않는다(401)', async () => {
      const gone = await newCustomer(3);
      try {
        // 가드 확인과 서비스 사이에 탈퇴한 것과 같다 — 서비스를 바로 부른다
        await prisma.customer.update({
          where: { customerId: gone },
          data: {
            status: 'WITHDRAWN',
            withdrawnAt: new Date(),
            email: null,
            passwordHash: null,
            name: null,
            phone: null,
          },
        });
        const error: unknown = await service
          .add(gone, {
            storeId,
            line: line(coffee),
            replaceOtherStore: false,
          })
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(401);
        expect(
          await prisma.pickupCart.findUnique({ where: { customerId: gone } }),
        ).toBeNull();
      } finally {
        await prisma.customer.delete({ where: { customerId: gone } });
      }
    });

    it('탈퇴가 회원 행을 잡고 있으면 기다렸다가, 탈퇴가 끝나면 장바구니를 만들지 않는다(401)', async () => {
      const gone = await newCustomer(5);
      try {
        let settled = false;
        // 탈퇴 트랜잭션처럼 회원 행을 FOR UPDATE 로 잡은 채 담기를 시작한다
        const { adding } = await prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT 1 FROM customers WHERE customer_id = ${gone} FOR UPDATE`;
            const [{ holder }] = await tx.$queryRaw<
              { holder: number }[]
            >`SELECT pg_backend_pid() AS holder`;
            const started = service
              .add(gone, {
                storeId,
                line: line(coffee),
                replaceOtherStore: false,
              })
              .catch((e: unknown) => e)
              .finally(() => (settled = true));
            // 이 트랜잭션이 담기를 막고 있을 때까지 본다 — 그 전에 탈퇴하면 기다리는 경로를 증명하지 못한다
            let blocked = false;
            for (
              const end = Date.now() + 10_000;
              !blocked && Date.now() < end;
            ) {
              const [{ count }] = await prisma.$queryRaw<{ count: number }[]>`
              SELECT count(*)::int AS count FROM pg_stat_activity
              WHERE ${holder} = ANY(pg_blocking_pids(pid))`;
              blocked = count > 0;
              if (!blocked) await new Promise((r) => setTimeout(r, 50));
            }
            expect(blocked).toBe(true);
            expect(settled).toBe(false);
            await tx.customer.update({
              where: { customerId: gone },
              data: {
                status: 'WITHDRAWN',
                withdrawnAt: new Date(),
                email: null,
                passwordHash: null,
                name: null,
                phone: null,
              },
            });
            // 트랜잭션 안에서 기다리면 서로 기다린다 — 커밋한 뒤에 본다
            return { adding: started };
          },
          { timeout: 20_000 },
        );
        const error = await adding;
        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(401);
        expect(
          await prisma.pickupCart.findUnique({ where: { customerId: gone } }),
        ).toBeNull();
      } finally {
        await prisma.customer.delete({ where: { customerId: gone } });
      }
    }, 30_000);

    it('회원 행이 지워지면 장바구니도 지워진다(외래키 CASCADE)', async () => {
      const gone = await newCustomer(4);
      await service.add(gone, {
        storeId,
        line: line(coffee),
        replaceOtherStore: false,
      });
      await prisma.customer.delete({ where: { customerId: gone } });
      expect(
        await prisma.pickupCart.findUnique({ where: { customerId: gone } }),
      ).toBeNull();
    });

    it('담고 열고 수량 · 옵션을 바꾸고 지운다', async () => {
      const added = await me('post', '/items').send(coffeeBody()).expect(200);
      const cartItemId = (added.body as { lines: { cartItemId: number }[] })
        .lines[0].cartItemId;
      expect(added.body).toMatchObject({ storeId, totalAmount: 10000 });
      expect((await me('get', '').expect(200)).body).toEqual(added.body);

      expect(
        (
          await me('patch', `/items/${cartItemId}`)
            .send({ quantity: 3 })
            .expect(200)
        ).body,
      ).toMatchObject({ lines: [{ quantity: 3, lineAmount: 15000 }] });
      expect(
        (
          await me('put', `/items/${cartItemId}/options`)
            .send({ options: [] })
            .expect(200)
        ).body,
      ).toMatchObject({ lines: [{ options: [], lineAmount: 12000 }] });
      expect(
        (await me('delete', `/items/${cartItemId}`).expect(200)).body,
      ).toMatchObject({
        storeId: null,
        lines: [],
      });
    });

    it('다른 점포 메뉴가 있으면 409 와 장바구니 점포를 주고, replaceOtherStore 로 바꾼다', async () => {
      await me('post', '/items').send(coffeeBody()).expect(200);
      const other = coffeeBody({
        storeId: otherStoreId,
        productId: milk,
        options: [],
      });
      expect(
        (await me('post', '/items').send(other).expect(409)).body,
      ).toMatchObject({
        code: 'CART_OTHER_STORE',
        cartStoreId: storeId,
      });
      expect(
        (
          await me('post', '/items')
            .send({ ...other, replaceOtherStore: true })
            .expect(200)
        ).body,
      ).toMatchObject({ storeId: otherStoreId });
    });

    it.each([
      ['수량 0', () => coffeeBody({ quantity: 0 })],
      ['수량 21', () => coffeeBody({ quantity: 21 })],
      [
        '같은 옵션 두 번',
        () =>
          coffeeBody({
            options: [
              { productOptionId: shot, quantity: 1 },
              { productOptionId: shot, quantity: 2 },
            ],
          }),
      ],
      [
        '옵션 수량 0',
        () => coffeeBody({ options: [{ productOptionId: shot, quantity: 0 }] }),
      ],
      ['모르는 칸', () => coffeeBody({ price: 100 })],
      ['옵션 없음', () => ({ storeId, productId: coffee, quantity: 1 })],
    ])('담기 요청이 틀리면 400 이다 — %s', async (_, body) => {
      // 본문은 준비가 끝난 뒤 만든다 — 표를 만들 때는 점포 · 메뉴 번호가 아직 0 이다
      await me('post', '/items').send(body()).expect(400);
      expect(await cartRow()).toBeNull();
    });

    it('빈 기기 장바구니는 점포 없이 보내도 되고, 서버 장바구니를 그대로 쓴다', async () => {
      await add(line(coffee));
      expect(
        (await me('put', '').send({ storeId: null, lines: [] }).expect(200))
          .body,
      ).toMatchObject({ storeId, lines: [{ productId: coffee }], notices: [] });
      expect(
        (
          await http()
            .post('/pickup/cart/check')
            .send({ storeId: null, lines: [] })
            .expect(200)
        ).body,
      ).toEqual({ storeId: null, lines: [], totalAmount: null, notices: [] });
      await me('put', '').send({ storeId: 'abc', lines: [] }).expect(400);
      await me('put', '').send({ lines: [] }).expect(400);
      await me('put', '')
        .send({
          storeId: null,
          lines: [
            { productId: milk, productName: '우유', quantity: 1, options: [] },
          ],
        })
        .expect(400);
    });

    it('배열 안에 배열을 보내면 400 이다', async () => {
      await me('post', '/items')
        .send(
          coffeeBody({ options: [[{ productOptionId: shot, quantity: 1 }]] }),
        )
        .expect(400);
      await http()
        .post('/pickup/cart/check')
        .send({ storeId, lines: [[]] })
        .expect(400);
      await me('put', '')
        .send({ storeId, lines: [[]] })
        .expect(400);
    });

    it('옵션 바꾸기 · 기기 줄 이름이 틀리면 400 이다', async () => {
      const { lines } = await add(line(coffee));
      const id = lines[0].cartItemId!;
      await me('put', `/items/${id}/options`)
        .send({
          options: [
            { productOptionId: shot, quantity: 1 },
            { productOptionId: shot, quantity: 2 },
          ],
        })
        .expect(400);
      await me('put', `/items/${id}/options`)
        .send({ options: [{ productOptionId: shot, quantity: 0 }] })
        .expect(400);
      await me('put', '')
        .send({
          storeId,
          lines: [
            {
              productId: milk,
              productName: '우\u0000유',
              quantity: 1,
              options: [],
            },
          ],
        })
        .expect(400);
      await me('delete', '/items/abc').expect(404);
    });

    it('줄 번호가 숫자가 아니면 404, 수량 범위 밖이면 400 이다', async () => {
      await me('patch', '/items/abc').send({ quantity: 1 }).expect(404);
      await me('patch', '/items/1').send({ quantity: 21 }).expect(400);
    });

    it('기기 장바구니는 21줄이면 400 이고, 비회원 확인은 로그인 없이 저장하지 않고 준다', async () => {
      const deviceLine = (quantity: number) => ({
        productId: milk,
        productName: '우유',
        quantity,
        options: [],
      });
      await me('put', '')
        .send({
          storeId,
          lines: Array.from({ length: 21 }, () => deviceLine(1)),
        })
        .expect(400);
      const checked = await http()
        .post('/pickup/cart/check')
        .send({ storeId, lines: [deviceLine(2)] })
        .expect(200);
      expect(checked.body).toMatchObject({
        storeId,
        lines: [
          { cartItemId: null, productId: milk, quantity: 2, lineAmount: 6000 },
        ],
        notices: [],
      });
      expect(await cartRow()).toBeNull();
      expect(
        (
          await me('put', '')
            .send({ storeId, lines: [deviceLine(2)] })
            .expect(200)
        ).body,
      ).toMatchObject({ storeId, lines: [{ productId: milk }], notices: [] });
    });
  });
});
