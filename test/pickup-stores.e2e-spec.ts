import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import type {
  PickupMenuDetailResponseDto,
  PickupStoreInfoResponseDto,
  PickupStoreMenusResponseDto,
  PickupStoreCardListResponseDto,
  PickupStoreListResponseDto,
  PickupStoreResponseDto,
  PickupStoreSearchResponseDto,
} from '../src/pickup/stores/dto/pickup-store.response.dto';
import type { PickupFavoriteListResponseDto } from '../src/pickup/favorites/dto/pickup-favorite.response.dto';
import { menusInOrder } from '../src/pickup/catalog/menu-sections';
import { StoreCatalogService } from '../src/pickup/catalog/store-catalog.service';
import { CustomerSessionService } from '../src/pickup/customers/customer-session.service';
import { FavoritesService } from '../src/pickup/favorites/favorites.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { STORAGE } from '../src/storage/storage.module';
import { addDays, kstToday } from '../src/staff-members/kst-date';
import { toTime } from '../src/stores/store-operation-info';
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

// 노출 조건 · 분류 순서 · 가격 순서는 1팀 표를 실제로 읽어야 증명된다. 토큰 없이 HTTP 로 부른다.
describe('픽업 점포 화면 API (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let hqStoreId: number;
  let adminId: number;
  let storeId: number;
  let categoryListId: number;
  let coffee: number;
  let latte: number;
  let tea: number;
  let hidden: number;
  const today = kstToday();
  /** 찜하는 회원 셋과 그 접근 토큰 — 찜은 회원 표에 외래키가 있다 */
  let customers: number[] = [];
  let tokens: string[] = [];

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    // 서명 주소 대신 키를 돌려주는 저장소 — 어떤 파일을 어떤 주소(원본 · 썸네일)로 줬는지 본다
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STORAGE)
      .useValue({
        downloadUrl: (key: string) => Promise.resolve(`original:${key}`),
        thumbnailUrl: (key: string) => Promise.resolve(`thumb:${key}`),
      })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    const run = randomInt(10 ** 6, 10 ** 7);
    customers = await Promise.all(
      [1, 2, 3].map(
        async (seq) =>
          (
            await prisma.customer.create({
              data: {
                email: `fav${run}-${seq}@whale.test`,
                passwordHash: '!',
                name: '박민준',
                phone: `010${run}${seq}`.slice(0, 11),
              },
            })
          ).customerId,
      ),
    );
    tokens = await Promise.all(customers.map(tokenOf));
  }, 30_000);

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

  const get = async <T>(path: string, status = 200) =>
    (await request(app.getHttpServer()).get(path).expect(status)).body as T;
  /** n 번째 회원의 접근 토큰으로 부른다 */
  const asCustomer = (
    method: 'get' | 'put' | 'delete',
    path: string,
    customer = 1,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${tokens[customer - 1]}`);
  const post = async <T>(path: string, body: object, status = 200) =>
    (await request(app.getHttpServer()).post(path).send(body).expect(status))
      .body as T;
  /** 홈 목록 · 카드의 items — total 은 items 수인지 함께 본다 */
  const itemsOf = async <T extends { items: unknown[]; total: number }>(
    path: string,
  ) => {
    const body = await get<T>(path);
    expect(body.total).toBe(body.items.length);
    return body.items as T['items'];
  };

  let seq = 0;
  const newProduct = async (name: string, standardPriceAmount: number) => {
    seq += 1;
    const { productId } = await prisma.product.create({
      data: {
        bpCodeId,
        productCode: `PD${String(seq).padStart(6, '0')}`,
        name,
        description: `${name} 소개`,
        taxType: 'TAXABLE',
        standardPriceAmount,
        isActive: true,
        firstActivatedAt: new Date(),
        createdBy: adminId,
      },
    });
    return productId;
  };
  const newCategory = async (
    name: string,
    displayOrder: number,
    productIds: number[],
    parentCategoryId: number | null = null,
  ) => {
    seq += 1;
    const { categoryId } = await prisma.category.create({
      data: {
        categoryListId,
        parentCategoryId,
        depth: parentCategoryId ? 2 : 1,
        categoryCode: `SC${String(seq).padStart(4, '0')}`,
        name,
        displayOrder,
        createdBy: adminId,
      },
    });
    await prisma.categoryProduct.createMany({
      data: productIds.map((productId, i) => ({
        categoryId,
        productId,
        displayOrder: i + 1,
        createdBy: adminId,
      })),
    });
    return categoryId;
  };
  const setStoreProduct = async (
    productId: number,
    data: { isSoldOut?: boolean; isOnSale?: boolean },
  ) => {
    const { storeProductSettingId } = await prisma.storeProductSetting.create({
      data: {
        productListId: await appliedListOf(prisma, storeId),
        storeId,
        productId,
        isSoldOut: data.isSoldOut,
        updatedBy: adminId,
      },
    });
    if (data.isOnSale !== undefined)
      await prisma.storeProductServiceSetting.create({
        data: {
          storeProductSettingId,
          serviceCode: 'PICK_UP_ORDER',
          isOnSale: data.isOnSale,
          updatedBy: adminId,
        },
      });
  };
  const addImage = (productId: number) =>
    prisma.productImageFile.create({
      data: {
        productId,
        fileName: 'menu.jpg',
        fileType: 'JPG',
        sizeBytes: 1,
        storageKey: `products/${productId}/e2e.jpg`,
        createdBy: adminId,
      },
    });
  /** 시험 안에서 더 만든 점포 — afterEach 가 지운다 */
  let extraStores: number[] = [];
  /** 같은 BP 의 운영 점포 하나 더 — 좌표 · 사진 · 설정 행 · 상품 리스트 없음. 시험이 끝나면 지운다 */
  const secondStore = async (name = '픽업 2호점') => {
    const { storeId: id } = await prisma.store.create({
      data: {
        storeCode: await freeStoreCode(prisma),
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name,
        address: '서울 중구 세종대로 2',
        storeStatusCode: 'OPERATING',
      },
    });
    extraStores.push(id);
    return id;
  };
  const heartbeat = (secondsAgo: number) =>
    prisma.pickupStoreSetting.update({
      where: { storeId },
      data: { lastHeartbeatAt: new Date(Date.now() - secondsAgo * 1000) },
    });

  beforeEach(async () => {
    bpCodeId = storeId = adminId = hqStoreId = 0;
    ({ bpCodeId, hqStoreId } = await createBp(prisma, {
      data: {
        bpCode: `BP${randomInt(100_000, 999_999)}`,
        accountStatusCode: 'ACTIVE',
        tradeName: '픽업 BP',
      },
    }));
    const { roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    const loginId = `ps${randomInt(10_000_000, 99_999_999)}`;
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
    ({ storeId } = await prisma.store.create({
      data: {
        storeCode: await freeStoreCode(prisma),
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name: '픽업 1호점',
        phone: '07012400000',
        address: '서울 중구 세종대로 1',
        addressDetail: '1층',
        latitude: '37.566500',
        longitude: '126.978000',
        storeStatusCode: 'OPERATING',
        introduction: '첫 줄\n둘째 줄',
        snsUrl: 'https://instagram.com/whale',
        noticeContent: '오늘 공지',
        noticeStartDate: today,
        noticeEndDate: addDays(today, 3),
      },
    }));
    await prisma.storeBusinessProfile.create({
      data: {
        storeId,
        bizCeoName: '홍길동',
        bizRegistrationNumber: '1005004111',
      },
    });
    await prisma.pickupStoreSetting.create({
      data: { storeId, isAcceptingOrders: true, lastHeartbeatAt: new Date() },
    });
    coffee = await newProduct('아메리카노', 4000);
    latte = await newProduct('라떼', 4500);
    tea = await newProduct('녹차', 3000);
    hidden = await newProduct('판매 안 함', 1000);
    await prisma.productList.create({
      data: { bpCodeId, isStandard: true, name: '표준', isActive: true },
    });
    const { productListId } = await prisma.productList.findFirstOrThrow({
      where: { bpCodeId, isStandard: true },
    });
    ({ categoryListId } = await prisma.categoryList.create({
      data: {
        bpCodeId,
        isStandard: true,
        categoryListCode: 'CT000001',
        name: '표준 카테고리',
      },
    }));
    await prisma.productListSchedule.create({
      data: { storeId, productListId, listRole: 'DEFAULT' },
    });
  });

  afterEach(async () => {
    if (!prisma || !bpCodeId) return;
    const ofStore = { storeId: { in: [storeId, ...extraStores] } };
    extraStores = [];
    await prisma.pickupOrder.deleteMany({ where: { bpCodeId } });
    await prisma.pickupStoreFavorite.deleteMany({ where: ofStore });
    await prisma.pickupStoreSetting.deleteMany({ where: ofStore });
    await prisma.storeImageFile.deleteMany({ where: ofStore });
    await prisma.storeBusinessHour.deleteMany({ where: ofStore });
    await prisma.storeAmenity.deleteMany({ where: ofStore });
    await deleteBaseInfo(prisma, [bpCodeId]);
    await prisma.optionProduct.deleteMany({ where: { bpCodeId } });
    await prisma.storeBusinessProfile.deleteMany({ where: ofStore });
    await prisma.store.deleteMany({ where: ofStore });
    await prisma.adminAccount.deleteMany({
      where: { adminAccountId: adminId },
    });
    await deleteBps(prisma, [bpCodeId]);
  });

  afterAll(async () => {
    // 접속 · 찜은 CASCADE 로 함께 지워진다
    if (prisma)
      await prisma.customer.deleteMany({
        where: { customerId: { in: customers } },
      });
    await app?.close();
  });

  describe('점포 메인 머리 (API 4)', () => {
    it('토큰 없이 점포 값 · 영업중 · 찜 수를 준다', async () => {
      await prisma.pickupStoreFavorite.createMany({
        data: [
          { customerId: customers[0], storeId },
          { customerId: customers[1], storeId },
        ],
      });
      await prisma.storeImageFile.createMany({
        data: [
          {
            storeId,
            imageKind: 'SUB' as const,
            displayOrder: 1,
            fileName: 's.jpg',
          },
          { storeId, imageKind: 'MAIN' as const, fileName: 'm.jpg' },
        ].map((f, i) => ({
          ...f,
          fileType: 'JPG',
          sizeBytes: 1,
          storageKey: `stores/${storeId}/e2e-${i}.jpg`,
        })),
      });
      const body = await get<PickupStoreResponseDto>(
        `/pickup/stores/${storeId}`,
      );
      expect(body).toEqual({
        storeId,
        name: '픽업 1호점',
        introduction: '첫 줄\n둘째 줄',
        notice: {
          content: '오늘 공지',
          startDate: today.toISOString().slice(0, 10),
          endDate: addDays(today, 3).toISOString().slice(0, 10),
        },
        images: [
          { url: `original:stores/${storeId}/e2e-1.jpg` },
          { url: `original:stores/${storeId}/e2e-0.jpg` },
        ],
        isOpen: true,
        orderCount: 0,
        favoriteCount: 2,
        isFavorite: false,
      });
    });

    it('연결 신호가 1분을 넘었거나 주문받기 OFF 면 준비중이다', async () => {
      await heartbeat(50);
      expect(
        (await get<PickupStoreResponseDto>(`/pickup/stores/${storeId}`)).isOpen,
      ).toBe(true);
      await heartbeat(70);
      expect(
        (await get<PickupStoreResponseDto>(`/pickup/stores/${storeId}`)).isOpen,
      ).toBe(false);
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: { isAcceptingOrders: false, lastHeartbeatAt: new Date() },
      });
      expect(
        (await get<PickupStoreResponseDto>(`/pickup/stores/${storeId}`)).isOpen,
      ).toBe(false);
    });

    it('게시 기간이 지난 공지는 주지 않는다', async () => {
      await prisma.store.update({
        where: { storeId },
        data: {
          noticeStartDate: addDays(today, -3),
          noticeEndDate: addDays(today, -1),
        },
      });
      expect(
        (await get<PickupStoreResponseDto>(`/pickup/stores/${storeId}`)).notice,
      ).toBeNull();
    });

    it.each([
      ['운영이 아닌 점포', 'NOT_OPERATING'],
      ['폐점한 점포', 'CLOSED'],
    ])('%s 는 404 다', async (_, storeStatusCode) => {
      await prisma.store.update({
        where: { storeId },
        data: { storeStatusCode },
      });
      for (const path of ['', '/menus', '/info', `/menus/${coffee}`])
        await get(`/pickup/stores/${storeId}${path}`, 404);
    });

    it('운영 중이어도 본사 점포는 404 다', async () => {
      await prisma.store.update({
        where: { storeId: hqStoreId },
        data: { storeStatusCode: 'OPERATING' },
      });
      await get(`/pickup/stores/${hqStoreId}`, 404);
    });

    it.each(['abc', '0', '2147483648'])(
      '점포 번호가 %s 면 DB 에 묻지 않고 404 다',
      async (id) => {
        await get(`/pickup/stores/${id}`, 404);
      },
    );
  });

  describe('메뉴 목록 (API 5)', () => {
    it('1단계 노출 순서 → 바로 배정한 메뉴 → 2단계 분류 순서로, 안 보이는 메뉴 · 분류는 빼고 준다', async () => {
      const drinks = await newCategory('음료', 1, [latte]);
      await newCategory('커피', 2, [coffee, latte], drinks);
      await newCategory('차', 1, [tea], drinks);
      await newCategory('디저트', 2, [hidden]);
      const unused = await newCategory('미사용', 3, [coffee]);
      await prisma.storeCategorySetting.create({
        data: {
          storeId,
          categoryId: unused,
          isUsed: false,
          updatedBy: adminId,
        },
      });
      await setStoreProduct(hidden, { isOnSale: false });
      await setStoreProduct(tea, { isSoldOut: true });

      const body = await get<PickupStoreMenusResponseDto>(
        `/pickup/stores/${storeId}/menus`,
      );
      const ids = (menus: { productId: number }[]) =>
        menus.map((m) => m.productId);
      expect(body.uncategorized).toEqual([]);
      expect(body.sections).toHaveLength(1);
      const [section] = body.sections;
      expect(section).toMatchObject({ name: '음료' });
      expect(ids(section.menus)).toEqual([latte]);
      expect(section.groups.map((g) => [g.name, ids(g.menus)])).toEqual([
        ['차', [tea]],
        ['커피', [coffee, latte]],
      ]);
      expect(section.groups[0].menus[0]).toMatchObject({
        name: '녹차',
        description: '녹차 소개',
        priceAmount: 3000,
        listPriceAmount: null,
        isSoldOut: true,
        imageUrl: null,
        badges: [],
      });
    });

    it('보일 메뉴가 없으면 빈 목록이다', async () => {
      const body = await get<PickupStoreMenusResponseDto>(
        `/pickup/stores/${storeId}/menus`,
      );
      expect(body).toEqual({ sections: [], uncategorized: [] });
    });

    it('프로모션 가격이 다음 순위 가격보다 쌀 때만 판매가를 같이 준다', async () => {
      await newCategory('커피', 1, [coffee, latte, tea]);
      const { productListId } = await prisma.productList.findFirstOrThrow({
        where: { bpCodeId, isStandard: true },
      });
      const { priceListId } = await prisma.priceList.create({
        data: {
          bpCodeId,
          productListId,
          priceListType: 'PROMOTION',
          name: '프로모션',
          createdBy: adminId,
          startDate: today,
          endDate: today,
        },
      });
      // 쌈(4000 → 3500) · 같음(4500) · 비쌈(3000 → 3200)
      await prisma.priceListItem.createMany({
        data: [
          [coffee, 3500],
          [latte, 4500],
          [tea, 3200],
        ].map(([productId, basePriceAmount]) => ({
          priceListId,
          productId,
          basePriceAmount,
          createdBy: adminId,
        })),
      });
      await prisma.productListSchedule.updateMany({
        where: { storeId },
        data: { promotionPriceListId: priceListId },
      });
      const { productBadgeId } = await prisma.productBadge.create({
        data: { bpCodeId, name: 'BEST', color: '#d78700' },
      });
      await addImage(coffee);
      await prisma.productBadgeMapping.create({
        data: { productId: coffee, productBadgeId, createdBy: adminId },
      });

      const body = await get<PickupStoreMenusResponseDto>(
        `/pickup/stores/${storeId}/menus`,
      );
      const [promoted, same, pricier] = body.sections[0].menus;
      expect(promoted).toMatchObject({
        productId: coffee,
        priceAmount: 3500,
        listPriceAmount: 4000,
        imageUrl: `thumb:products/${coffee}/e2e.jpg`,
        badges: [{ name: 'BEST', color: '#d78700' }],
      });
      // 더 싸지 않으면 취소선 판매가는 없고, 적용 가격은 그래도 프로모션 가격이다
      expect(same).toMatchObject({
        productId: latte,
        priceAmount: 4500,
        listPriceAmount: null,
      });
      expect(pricier).toMatchObject({
        productId: tea,
        priceAmount: 3200,
        listPriceAmount: null,
      });
    });
  });

  describe('매장정보 (API 6)', () => {
    it('사업자정보 · 요일별 영업시간 · 브레이크 · 편의시설(한글)을 준다', async () => {
      const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
      await prisma.storeBusinessHour.createMany({
        data: days.map((dayOfWeek) => ({
          storeId,
          dayOfWeek,
          isRegularHoliday: dayOfWeek === 'SUN',
          openTime: toTime('07:30'),
          closeTime: toTime('21:00'),
          ...(['SAT', 'SUN'].includes(dayOfWeek)
            ? {}
            : {
                breakStartTime: toTime('15:00'),
                breakEndTime: toTime('16:00'),
              }),
        })),
      });
      await prisma.storeAmenity.createMany({
        data: [
          { storeId, amenity: 'WIFI' },
          { storeId, amenity: 'PARKING' },
        ],
      });
      const body = await get<PickupStoreInfoResponseDto>(
        `/pickup/stores/${storeId}/info`,
      );
      expect(body).toMatchObject({
        storeId,
        name: '픽업 1호점',
        bizCeoName: '홍길동',
        bizRegistrationNumber: '1005004111',
        address: '서울 중구 세종대로 1 1층',
        latitude: 37.5665,
        longitude: 126.978,
        phone: '07012400000',
        breakTimes: {
          weekday: { startTime: '15:00', endTime: '16:00' },
          weekend: null,
        },
        introduction: '첫 줄\n둘째 줄',
        notice: { content: '오늘 공지' },
        amenities: [
          { value: 'PARKING', label: '주차' },
          { value: 'WIFI', label: '무선 인터넷' },
        ],
        snsUrl: 'https://instagram.com/whale',
      });
      expect(body.businessHours.map((h) => h.dayOfWeek)).toEqual([...days]);
      expect(body.businessHours[6]).toEqual({
        dayOfWeek: 'SUN',
        isRegularHoliday: true,
        openTime: '07:30',
        closeTime: '21:00',
        isOpen24Hours: false,
        closesNextDay: false,
      });
    });

    it('운영정보를 넣지 않은 점포는 빈 값이다', async () => {
      const body = await get<PickupStoreInfoResponseDto>(
        `/pickup/stores/${storeId}/info`,
      );
      expect(body).toMatchObject({
        businessHours: [],
        breakTimes: { weekday: null, weekend: null },
        amenities: [],
      });
    });

    it('도착 최소 시간은 주문 설정 값이고, 설정 행이 없으면 0 이다 (결제 전 확인과 같은 기준)', async () => {
      await prisma.pickupStoreSetting.update({
        where: { storeId },
        data: { minPickupMinutes: 15 },
      });
      const path = `/pickup/stores/${storeId}/info`;
      expect(
        (await get<PickupStoreInfoResponseDto>(path)).minPickupMinutes,
      ).toBe(15);
      await prisma.pickupStoreSetting.delete({ where: { storeId } });
      expect(
        (await get<PickupStoreInfoResponseDto>(path)).minPickupMinutes,
      ).toBe(0);
    });
  });

  describe('메뉴 상세 (API 7)', () => {
    it('옵션 SET · 기본 선택 · 영업중을 준다', async () => {
      await newCategory('커피', 1, [coffee]);
      const { optionProductId } = await prisma.optionProduct.create({
        data: {
          bpCodeId,
          optionProductCode: 'OP000001',
          name: '샷 추가',
          extraPriceAmount: 500,
          createdBy: adminId,
        },
      });
      const { productOptionSetId } = await prisma.productOptionSet.create({
        data: {
          productId: coffee,
          name: '추가',
          isRequired: true,
          displayOrder: 1,
          createdBy: adminId,
        },
      });
      const { productOptionId } = await prisma.productOption.create({
        data: {
          productOptionSetId,
          optionProductId,
          extraPriceAmount: 0,
          maxQuantity: 5,
          defaultQuantity: 1,
          isDefault: true,
          displayOrder: 1,
          createdBy: adminId,
        },
      });
      await heartbeat(70);
      await addImage(coffee);
      const body = await get<PickupMenuDetailResponseDto>(
        `/pickup/stores/${storeId}/menus/${coffee}`,
      );
      expect(body).toEqual({
        productId: coffee,
        name: '아메리카노',
        description: '아메리카노 소개',
        imageUrl: `original:products/${coffee}/e2e.jpg`,
        badges: [],
        priceAmount: 4000,
        listPriceAmount: null,
        isSoldOut: false,
        isOpen: false,
        optionSets: [
          {
            name: '추가',
            isRequired: true,
            isMultiple: false,
            options: [
              {
                productOptionId,
                name: '샷 추가',
                extraPriceAmount: 0,
                maxQuantity: 5,
                defaultQuantity: 1,
                isDefault: true,
                isSoldOut: false,
              },
            ],
          },
        ],
      });
    });

    it('노출 조건에 빠진 메뉴 · 다른 BP 메뉴는 404 다', async () => {
      await newCategory('커피', 1, [coffee, hidden]);
      await setStoreProduct(hidden, { isOnSale: false });
      await get(`/pickup/stores/${storeId}/menus/${hidden}`, 404);
      await get(`/pickup/stores/${storeId}/menus/${tea}`, 404);
      await get(`/pickup/stores/${storeId}/menus/2147483647`, 404);
    });
  });

  describe('홈 점포 목록 (API 1)', () => {
    const order = (
      status: 'PICKED_UP' | 'READY' | 'STORE_CANCELED',
      at = new Date(),
    ) =>
      prisma.pickupOrder.create({
        data: {
          bpCodeId,
          storeId,
          customerId: 1,
          status,
          pickupMinutes: 10,
          orderNumber: `${randomInt(10 ** 7, 10 ** 8)}${randomInt(10 ** 7, 10 ** 8)}`,
          pickupNumber: 900,
          customerName: '박민준',
          customerPhone: '01012345678',
          storeName: '픽업 1호점',
          itemsAmount: 1000,
          paymentAmount: 1000,
          taxableAmount: 909,
          vatAmount: 91,
          consentedAt: at,
          paidAt: at,
          arrivalAt: at,
          ...(status === 'PICKED_UP' && { pickedUpAt: at }),
          ...(status === 'STORE_CANCELED' && {
            canceledAt: at,
            cancelActor: 'STORE' as const,
            cancelReason: '재료 소진',
          }),
        },
      });
    const listed = async () =>
      (await itemsOf<PickupStoreListResponseDto>('/pickup/stores')).filter(
        (s) => s.storeId === storeId || s.storeId === hqStoreId,
      );

    it('좌표 · 영업중 · 찜 수 · 주문수(픽업완료만)를 주고, 본사 점포는 뺀다', async () => {
      await prisma.pickupStoreFavorite.createMany({
        data: customers.map((customerId) => ({ customerId, storeId })),
      });
      await order('PICKED_UP');
      await order('PICKED_UP');
      await order('READY');
      await order('STORE_CANCELED');
      expect(await listed()).toEqual([
        {
          storeId,
          name: '픽업 1호점',
          latitude: 37.5665,
          longitude: 126.978,
          isOpen: true,
          favoriteCount: 3,
          orderCount: 2,
        },
      ]);
    });

    it('점포마다 따로 센다 — 좌표 · 설정 행이 없는 점포는 null · 준비중이다', async () => {
      await prisma.pickupStoreFavorite.create({
        data: { customerId: customers[0], storeId },
      });
      await order('PICKED_UP');
      const other = await secondStore();
      try {
        const rows = (
          await itemsOf<PickupStoreListResponseDto>('/pickup/stores')
        ).filter((s) => s.storeId === storeId || s.storeId === other);
        expect(rows).toEqual([
          expect.objectContaining({
            storeId,
            isOpen: true,
            favoriteCount: 1,
            orderCount: 1,
          }),
          {
            storeId: other,
            name: '픽업 2호점',
            latitude: null,
            longitude: null,
            isOpen: false,
            favoriteCount: 0,
            orderCount: 0,
          },
        ]);
      } finally {
        await prisma.store.delete({ where: { storeId: other } });
      }
    });

    it('연결 신호가 1분을 넘으면 준비중, 운영 중이 아니면 목록에 없다', async () => {
      await heartbeat(70);
      expect((await listed())[0]).toMatchObject({
        isOpen: false,
        favoriteCount: 0,
        orderCount: 0,
      });
      await prisma.store.update({
        where: { storeId },
        data: { storeStatusCode: 'CLOSED', closedDate: today },
      });
      expect(await listed()).toEqual([]);
    });
  });

  describe('홈 점포 카드 (API 2)', () => {
    it('받은 순서대로 썸네일 · 주소(상세 뺌) · 점포 메인에서 먼저 보이는 메뉴 3개를 주고, 보이지 않는 점포는 뺀다', async () => {
      const mocha = await newProduct('모카', 5000);
      await newCategory('차', 2, [tea]);
      await newCategory('커피', 1, [latte, hidden, coffee, mocha]);
      await setStoreProduct(hidden, { isOnSale: false });
      await prisma.storeImageFile.createMany({
        data: [
          { imageKind: 'SUB' as const, displayOrder: 1, key: 'sub' },
          { imageKind: 'MAIN' as const, key: 'main' },
        ].map(({ key, ...f }) => ({
          ...f,
          storeId,
          fileName: `${key}.jpg`,
          fileType: 'JPG',
          sizeBytes: 1,
          storageKey: `stores/${storeId}/${key}.jpg`,
        })),
      });
      const cards = await itemsOf<PickupStoreCardListResponseDto>(
        `/pickup/stores/cards?ids=${hqStoreId},${storeId},2147483647,${storeId}`,
      );
      expect(cards).toEqual([
        {
          storeId,
          address: '서울 중구 세종대로 1',
          imageUrl: `thumb:stores/${storeId}/main.jpg`,
          menuNames: ['라떼', '아메리카노', '모카'],
        },
      ]);
    });

    it('여러 점포면 받은 순서대로, 사진은 제 점포 것이다', async () => {
      await prisma.storeImageFile.create({
        data: {
          storeId,
          imageKind: 'MAIN',
          fileName: 'm.jpg',
          fileType: 'JPG',
          sizeBytes: 1,
          storageKey: `stores/${storeId}/m.jpg`,
        },
      });
      const other = await secondStore();
      try {
        expect(
          (
            await itemsOf<PickupStoreCardListResponseDto>(
              `/pickup/stores/cards?ids=${other},${storeId}`,
            )
          ).map((c) => [c.storeId, c.imageUrl]),
        ).toEqual([
          [other, null],
          [storeId, `thumb:stores/${storeId}/m.jpg`],
        ]);
      } finally {
        await prisma.store.delete({ where: { storeId: other } });
      }
    });

    it('메뉴 · 사진이 없으면 빈 값이다', async () => {
      expect(
        await itemsOf<PickupStoreCardListResponseDto>(
          `/pickup/stores/cards?ids=${storeId}`,
        ),
      ).toEqual([
        {
          storeId,
          address: '서울 중구 세종대로 1',
          imageUrl: null,
          menuNames: [],
        },
      ]);
    });

    it('번호가 없거나 숫자가 아니거나 20곳을 넘으면 400 이다', async () => {
      const ids21 = Array.from({ length: 21 }, (_, i) => i + 1).join(',');
      for (const q of [
        '',
        '?ids=',
        '?ids=a',
        '?ids=1.5',
        '?ids=0',
        '?ids=2147483648',
        `?ids=${ids21}`,
      ])
        await get(`/pickup/stores/cards${q}`, 400);
      expect(
        (await get<{ message: string[] }>('/pickup/stores/cards?ids=,', 400))
          .message,
      ).toEqual(['점포 번호가 없습니다.']);
      // 같은 번호는 한 번으로 센다 · 키를 되풀이한 꼴도 받는다
      const same = Array.from({ length: 25 }, () => storeId).join(',');
      await get(`/pickup/stores/cards?ids=${same}`, 200);
      expect(
        await itemsOf<PickupStoreCardListResponseDto>(
          `/pickup/stores/cards?ids=2147483647&ids=${storeId},`,
        ),
      ).toMatchObject([{ storeId }]);
    });

    it('같은 IP 는 분당 120건까지고 넘으면 429 다', async () => {
      // 카드 경로의 칸은 이 파일의 앞 시험들도 쓴다 — 그만큼 빨리 닿는다
      let status = 0;
      for (let i = 0; i < 121 && status !== 429; i += 1)
        ({ status } = await request(app.getHttpServer()).get(
          `/pickup/stores/cards?ids=${storeId}`,
        ));
      expect(status).toBe(429);
      expect(
        await get<{ message: string }>(
          `/pickup/stores/cards?ids=${storeId}`,
          429,
        ),
      ).toMatchObject({
        message: '요청이 많아 잠시 뒤에 다시 불러올 수 있습니다.',
      });
    });
  });

  /** 묶음 함수가 점포별 findMenus 와 같은 결과인지 — 노출 · 가격 · 취소선 · 뱃지 · 순서를 통째로 비교한다 */
  const expectSameMenus = async (storeIds: number[]) => {
    const catalog = app.get(StoreCatalogService);
    const stores = await prisma.store.findMany({
      where: { storeId: { in: storeIds } },
      select: { storeId: true, bpCodeId: true },
    });
    const now = new Date();
    const batch = await catalog.findMenusOfStores(stores, now);
    // 검색처럼 메뉴 몇 개만 주면 그 메뉴만, 점포 메인 순서대로 나온다
    const some = [coffee, tea, hidden];
    const picked = await catalog.findMenusOfStores(stores, now, some);
    for (const store of stores) {
      const full = await catalog.findMenus(store, now);
      expect(batch.get(store.storeId)).toEqual(full);
      expect(menusInOrder(picked.get(store.storeId)!)).toEqual(
        menusInOrder(full).filter((m) => some.includes(m.productId)),
      );
    }
    return batch;
  };
  const standardListId = async () =>
    (
      await prisma.productList.findFirstOrThrow({
        where: { bpCodeId, isStandard: true },
      })
    ).productListId;
  const unusedIn = (store: number, categoryId: number) =>
    prisma.storeCategorySetting.create({
      data: { storeId: store, categoryId, isUsed: false, updatedBy: adminId },
    });

  describe('점포 묶음 메뉴 (카드 · 검색)', () => {
    it('여러 점포를 한 번에 읽어도 점포마다 findMenus 와 같다 — 점포별 품절 · 판매 · 분류 미사용 · 매핑 · 프로모션 · 분류 없는 리스트', async () => {
      const only2 = await newProduct('2호점 전용', 5000);
      await prisma.product.update({
        where: { productId: only2 },
        data: { isAllStores: false },
      });
      const drinks = await newCategory('음료', 1, [latte]);
      const coffees = await newCategory(
        '커피',
        2,
        [coffee, only2, latte],
        drinks,
      );
      const teas = await newCategory('차', 1, [tea], drinks);
      await newCategory('디저트', 2, [hidden]);
      await setStoreProduct(hidden, { isOnSale: false });
      await setStoreProduct(tea, { isSoldOut: true });
      // 기본값과 같은 설정 줄(품절 아님 · 판매) — 묶음 읽기는 읽지 않아도 결과가 같아야 한다
      await setStoreProduct(latte, { isSoldOut: false, isOnSale: true });
      await unusedIn(storeId, coffees);
      // 프로모션은 1호점 스케줄에만
      const { priceListId } = await prisma.priceList.create({
        data: {
          bpCodeId,
          productListId: await standardListId(),
          priceListType: 'PROMOTION',
          name: '프로모션',
          createdBy: adminId,
          startDate: today,
          endDate: today,
        },
      });
      await prisma.priceListItem.createMany({
        data: [
          [latte, 3900],
          [tea, 3200],
        ].map(([productId, basePriceAmount]) => ({
          priceListId,
          productId,
          basePriceAmount,
          createdBy: adminId,
        })),
      });
      await prisma.productListSchedule.updateMany({
        where: { storeId },
        data: { promotionPriceListId: priceListId },
      });
      const { productBadgeId } = await prisma.productBadge.create({
        data: { bpCodeId, name: 'NEW', color: '#000000' },
      });
      await prisma.productBadgeMapping.create({
        data: { productId: latte, productBadgeId, createdBy: adminId },
      });
      await addImage(coffee);

      // 2호점: 같은 표준 리스트, 아메리카노 판매 안 함, 차 분류 미사용, 전용 메뉴 매핑
      const second = await secondStore();
      await prisma.productListSchedule.create({
        data: {
          storeId: second,
          productListId: await standardListId(),
          listRole: 'DEFAULT',
        },
      });
      const { storeProductSettingId } = await prisma.storeProductSetting.create(
        {
          data: {
            productListId: await appliedListOf(prisma, second),
            storeId: second,
            productId: coffee,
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
      await unusedIn(second, teas);
      await prisma.productStoreMapping.create({
        data: { productId: only2, storeId: second, createdBy: adminId },
      });

      // 3호점: 분류를 쓰지 않는 상품 리스트
      const third = await secondStore('픽업 3호점');
      const { productListId: plain } = await prisma.productList.create({
        data: {
          bpCodeId,
          name: '분류 없음',
          isActive: true,
          createdBy: adminId,
        },
      });
      await prisma.productListItem.createMany({
        data: [tea, latte].map((productId) => ({
          productListId: plain,
          productId,
          createdBy: adminId,
        })),
      });
      await prisma.storeProductList.create({
        data: {
          storeId: third,
          productListId: plain,
          isCategoryUsed: false,
          createdBy: adminId,
        },
      });
      await prisma.productListSchedule.create({
        data: { storeId: third, productListId: plain, listRole: 'DEFAULT' },
      });
      // 4호점: 상품 리스트 없음
      const fourth = await secondStore('픽업 4호점');
      // 5호점: 오늘 기간 리스트(분류를 쓰는 비표준 리스트)가 기본 리스트를 이긴다
      const fifth = await secondStore('픽업 5호점');
      const { productListId: period } = await prisma.productList.create({
        data: {
          bpCodeId,
          name: '기간',
          isActive: true,
          createdBy: adminId,
        },
      });
      await prisma.productListItem.createMany({
        data: [tea, coffee].map((productId) => ({
          productListId: period,
          productId,
          createdBy: adminId,
        })),
      });
      const { categoryListId: periodCategories } =
        await prisma.categoryList.create({
          data: {
            bpCodeId,
            productListId: period,
            categoryListCode: 'CT000002',
            name: '기간 카테고리',
            createdBy: adminId,
          },
        });
      const { categoryId: periodCategory } = await prisma.category.create({
        data: {
          categoryListId: periodCategories,
          depth: 1,
          categoryCode: 'SC9001',
          name: '기간 메뉴',
          displayOrder: 1,
          createdBy: adminId,
        },
      });
      await prisma.categoryProduct.createMany({
        data: [coffee, tea].map((productId, i) => ({
          categoryId: periodCategory,
          productId,
          displayOrder: i + 1,
          createdBy: adminId,
        })),
      });
      await prisma.productListSchedule.createMany({
        data: [
          {
            storeId: fifth,
            productListId: await standardListId(),
            listRole: 'DEFAULT',
          },
          {
            storeId: fifth,
            productListId: period,
            listRole: 'PERIOD',
            startDate: today,
            endDate: today,
            createdBy: adminId,
          },
        ],
      });
      await prisma.storeProductList.create({
        data: { storeId: fifth, productListId: period, createdBy: adminId },
      });
      // 6호점: 2단계 분류의 부모(음료)를 쓰지 않는다
      const sixth = await secondStore('픽업 6호점');
      await prisma.productListSchedule.create({
        data: {
          storeId: sixth,
          productListId: await standardListId(),
          listRole: 'DEFAULT',
        },
      });
      await unusedIn(sixth, drinks);

      const batch = await expectSameMenus([
        storeId,
        second,
        third,
        fourth,
        fifth,
        sixth,
      ]);
      const names = (id: number) =>
        menusInOrder(batch.get(id)!).map((m) => [m.name, m.priceAmount]);
      expect(names(storeId)).toEqual([
        ['라떼', 3900],
        ['녹차', 3200],
      ]);
      expect(names(second)).toEqual([
        ['라떼', 4500],
        ['2호점 전용', 5000],
        // 판매 안 함은 1호점에서만 껐다
        ['판매 안 함', 1000],
      ]);
      expect(names(third)).toEqual([
        ['라떼', 4500],
        ['녹차', 3000],
      ]);
      expect(batch.get(fourth)).toEqual({ sections: [], uncategorized: [] });
      expect(names(fifth)).toEqual([
        ['아메리카노', 4000],
        ['녹차', 3000],
      ]);
      expect(names(sixth)).toEqual([['판매 안 함', 1000]]);
    });
  });

  describe('점포 · 메뉴 검색 (API 3)', () => {
    const search = (q: string, status = 200) =>
      get<PickupStoreSearchResponseDto>(
        `/pickup/stores/search?q=${encodeURIComponent(q)}`,
        status,
      );

    it('점포명이 맞는 점포와 맞은 노출 메뉴를 파는 점포를 따로 주고, 대표 메뉴는 이름이 똑같은 것(대소문자 무시) · 없으면 점포 메인에서 앞의 맞은 메뉴다', async () => {
      const vanilla = await newProduct('Vanilla Latte', 5000);
      const plain = await newProduct('latte', 4200);
      const upper = await newProduct('LATTE', 4300);
      // 아메리카노가 맨 앞이지만 검색어에 맞지 않아 대표가 되지 못한다
      await newCategory('커피', 1, [coffee, vanilla, plain, upper]);
      const second = await secondStore();
      await prisma.productListSchedule.create({
        data: {
          storeId: second,
          productListId: await standardListId(),
          listRole: 'DEFAULT',
        },
      });
      // 2호점에서는 이름이 똑같은 두 메뉴를 팔지 않는다
      for (const productId of [plain, upper]) {
        const { storeProductSettingId } =
          await prisma.storeProductSetting.create({
            data: {
              productListId: await appliedListOf(prisma, second),
              storeId: second,
              productId,
              updatedBy: adminId,
            },
          });
        await prisma.storeProductServiceSetting.create({
          data: {
            storeProductSettingId,
            serviceCode: 'PICK_UP_ORDER',
            isOnSale: false,
            updatedBy: adminId,
          },
        });
      }
      await prisma.pickupStoreFavorite.create({
        data: { customerId: customers[2], storeId },
      });

      const body = await search(' LaTtE ');
      expect(body.stores).toEqual({ items: [], total: 0 });
      expect(body.menuStores.total).toBe(2);
      expect(body.menuStores.items).toEqual([
        {
          storeId,
          name: '픽업 1호점',
          latitude: 37.5665,
          longitude: 126.978,
          isOpen: true,
          favoriteCount: 1,
          orderCount: 0,
          // 똑같은 이름이 둘이면 점포 메인에서 앞의 것
          menu: { name: 'latte', priceAmount: 4200 },
        },
        {
          storeId: second,
          name: '픽업 2호점',
          latitude: null,
          longitude: null,
          isOpen: false,
          favoriteCount: 0,
          orderCount: 0,
          menu: { name: 'Vanilla Latte', priceAmount: 5000 },
        },
      ]);
      await expectSameMenus([storeId, second]);
    });

    it('오늘 파는 리스트의 판매 설정만 본다 — 표준 리스트에서 판매를 꺼도 오늘 기간 리스트로 팔면 찾고, 그 리스트에서 끄면 찾지 않는다', async () => {
      const third = await secondStore('검색 3호점');
      const { productListId: period } = await prisma.productList.create({
        data: {
          bpCodeId,
          name: '오늘 기간',
          isActive: true,
          createdBy: adminId,
        },
      });
      await prisma.productListItem.create({
        data: { productListId: period, productId: tea, createdBy: adminId },
      });
      await prisma.storeProductList.create({
        data: {
          storeId: third,
          productListId: period,
          isCategoryUsed: false,
          createdBy: adminId,
        },
      });
      await prisma.productListSchedule.createMany({
        data: [
          {
            storeId: third,
            productListId: await standardListId(),
            listRole: 'DEFAULT',
          },
          {
            storeId: third,
            productListId: period,
            listRole: 'PERIOD',
            startDate: today,
            endDate: today,
            createdBy: adminId,
          },
        ],
      });
      const stopSale = async (productListId: number) => {
        const { storeProductSettingId } =
          await prisma.storeProductSetting.create({
            data: {
              productListId,
              storeId: third,
              productId: tea,
              updatedBy: adminId,
            },
          });
        await prisma.storeProductServiceSetting.create({
          data: {
            storeProductSettingId,
            serviceCode: 'PICK_UP_ORDER',
            isOnSale: false,
            updatedBy: adminId,
          },
        });
      };
      const found = async () =>
        (await search('녹차')).menuStores.items.map((i) => i.storeId);
      await stopSale(await standardListId());
      expect(await found()).toEqual([third]);
      await stopSale(period);
      expect(await found()).toEqual([]);
    });

    it('점포명으로 찾고, 노출 조건에 빠진 메뉴 · 본사 점포는 찾지 않는다', async () => {
      await newCategory('디저트', 1, [hidden]);
      await setStoreProduct(hidden, { isOnSale: false });
      // 다른 시험 파일도 「픽업」 점포를 만들어 들어 있는지만 본다. 본사 점포 이름은 「픽업 BP」다
      const ids = (await search('픽업')).stores.items.map((s) => s.storeId);
      expect(ids).toContain(storeId);
      expect(ids).not.toContain(hqStoreId);
      expect((await search('판매 안')).menuStores).toEqual({
        items: [],
        total: 0,
      });
    });

    it('다듬은 검색어가 비면 빈 결과, %·_ 는 글자 그대로 찾고, 50자를 넘으면 400 이다', async () => {
      const empty = {
        stores: { items: [], total: 0 },
        menuStores: { items: [], total: 0 },
      };
      expect(await search('   ')).toEqual(empty);
      expect(await get('/pickup/stores/search')).toEqual(empty);
      const juice = await newProduct('100% 주스', 5000);
      await newCategory('커피', 1, [coffee, juice]);
      const underscore = await secondStore('언더_바');
      // 와일드카드로 읽히면 모든 메뉴 · 점포가 맞는다 — 글자 그대로만 맞아야 한다
      const percent = await search('0%');
      expect(percent.stores.total).toBe(0);
      expect(
        percent.menuStores.items.map((s) => [s.storeId, s.menu.name]),
      ).toEqual([[storeId, '100% 주스']]);
      const under = await search('_');
      expect(under.stores.items.map((s) => s.storeId)).toEqual([underscore]);
      expect(under.menuStores.total).toBe(0);
      await search('가'.repeat(51), 400);
      // 앞뒤 공백은 지운 뒤 센다 · NUL 은 400
      expect(await search(` ${'가'.repeat(50)} `)).toEqual(empty);
      await get('/pickup/stores/search?q=a%00b', 400);
    });

    it('같은 IP 는 분당 120건까지고 넘으면 429 다', async () => {
      // 검색 경로의 칸은 앞 검색 시험들도 쓴다 — 그만큼 빨리 닿는다
      let status = 0;
      for (let i = 0; i < 121 && status !== 429; i += 1)
        ({ status } = await request(app.getHttpServer()).get(
          '/pickup/stores/search?q=x',
        ));
      expect(status).toBe(429);
      expect(
        await get<{ message: string }>('/pickup/stores/search?q=x', 429),
      ).toMatchObject({
        message: '요청이 많아 잠시 뒤에 다시 불러올 수 있습니다.',
      });
    });
  });

  describe('즐겨찾기 (API 8 ~ 10) · 내 찜 여부 (API 4)', () => {
    const saved = { ...process.env };
    afterEach(() => {
      process.env = { ...saved };
    });
    const favoritesOf = async (customer: number, q?: string) => {
      const list = (
        await asCustomer(
          'get',
          `/pickup/me/favorites${q === undefined ? '' : `?q=${encodeURIComponent(q)}`}`,
          customer,
        ).expect(200)
      ).body as PickupFavoriteListResponseDto;
      expect(list.total).toBe(list.items.length);
      return list.items;
    };

    it('찜을 넣고 빼며, 같은 점포를 다시 넣어도 하나이고, 점포 메인의 내 찜 여부 · 찜 수가 따라 바뀐다', async () => {
      await asCustomer('put', `/pickup/me/favorites/${storeId}`).expect(204);
      await asCustomer('put', `/pickup/me/favorites/${storeId}`).expect(204);
      expect(
        await prisma.pickupStoreFavorite.count({
          where: { customerId: customers[0] },
        }),
      ).toBe(1);
      const [item] = await favoritesOf(1);
      expect(item).toMatchObject({
        storeId,
        name: '픽업 1호점',
        latitude: 37.5665,
        longitude: 126.978,
        isOpen: true,
        favoriteCount: 1,
        orderCount: 0,
      });
      expect(Number.isNaN(Date.parse(String(item.favoritedAt)))).toBe(false);

      const head = async (customer?: number) =>
        (
          await (
            customer === undefined
              ? request(app.getHttpServer()).get(`/pickup/stores/${storeId}`)
              : asCustomer('get', `/pickup/stores/${storeId}`, customer)
          ).expect(200)
        ).body as PickupStoreResponseDto;
      expect(await head(1)).toMatchObject({
        isFavorite: true,
        favoriteCount: 1,
      });
      expect(await head(2)).toMatchObject({ isFavorite: false });
      expect(await head()).toMatchObject({ isFavorite: false });

      await asCustomer('delete', `/pickup/me/favorites/${storeId}`).expect(204);
      await asCustomer('delete', `/pickup/me/favorites/${storeId}`).expect(204);
      expect(await favoritesOf(1)).toEqual([]);
      expect(await head(1)).toMatchObject({
        isFavorite: false,
        favoriteCount: 0,
      });
    });

    it('고객 토큰이 없거나 맞지 않으면 즐겨찾기는 401, 점포 메인은 토큰이 없으면 비회원이고 맞지 않으면 401 — 임시 고객 헤더는 받지 않는다', async () => {
      await prisma.pickupStoreFavorite.create({
        data: { customerId: customers[0], storeId },
      });
      const http = () => request(app.getHttpServer());
      await http().get('/pickup/me/favorites').expect(401);
      await http()
        .get('/pickup/me/favorites')
        .set('X-Pickup-Dev-Customer', String(customers[0]))
        .expect(401);
      expect(
        (
          await http()
            .get(`/pickup/stores/${storeId}`)
            .set('X-Pickup-Dev-Customer', String(customers[0]))
            .expect(200)
        ).body,
      ).toMatchObject({ isFavorite: false });
      for (const bad of ['Bearer', 'Bearer abc', 'Basic abc']) {
        await http()
          .get('/pickup/me/favorites')
          .set('Authorization', bad)
          .expect(401);
        await http()
          .get(`/pickup/stores/${storeId}`)
          .set('Authorization', bad)
          .expect(401);
      }
      // 접속이 끝난 토큰(로그아웃 · 탈퇴)도 401 이라 앱이 갱신하거나 로그인으로 보낸다
      const ended = await tokenOf(customers[0]);
      await prisma.customerSession.updateMany({
        where: { customerId: customers[0], revokedAt: null },
        data: { revokedAt: new Date() },
      });
      for (const path of ['/pickup/me/favorites', `/pickup/stores/${storeId}`])
        await http()
          .get(path)
          .set('Authorization', `Bearer ${ended}`)
          .expect(401);
      tokens[0] = await tokenOf(customers[0]);
    });

    it('가드를 지난 뒤 탈퇴한 회원의 찜은 넣지 않는다(401)', async () => {
      const gone = await prisma.customer.create({
        data: {
          email: null,
          passwordHash: null,
          name: null,
          phone: null,
          status: 'WITHDRAWN',
          withdrawnAt: new Date(),
        },
      });
      try {
        await expect(
          app.get(FavoritesService).add(gone.customerId, storeId),
        ).rejects.toMatchObject({ status: 401 });
        expect(
          await prisma.pickupStoreFavorite.count({
            where: { customerId: gone.customerId },
          }),
        ).toBe(0);
      } finally {
        await prisma.customer.delete({
          where: { customerId: gone.customerId },
        });
      }
    });

    it('앱에 보이지 않는 점포는 넣을 수 없고(404), 숨긴 찜은 목록에서 빠져도 뺄 수 있다', async () => {
      await asCustomer('put', `/pickup/me/favorites/${hqStoreId}`).expect(404);
      await asCustomer('put', '/pickup/me/favorites/abc').expect(404);
      await asCustomer('put', `/pickup/me/favorites/${storeId}`).expect(204);
      await prisma.store.update({
        where: { storeId },
        data: { storeStatusCode: 'CLOSED' },
      });
      expect(await favoritesOf(1)).toEqual([]);
      // 이미 찜한 점포는 숨겨져도 넣기가 그대로 성공이다
      await asCustomer('put', `/pickup/me/favorites/${storeId}`).expect(204);
      await asCustomer('delete', `/pickup/me/favorites/${storeId}`).expect(204);
      expect(
        await prisma.pickupStoreFavorite.count({ where: { storeId } }),
      ).toBe(0);
    });

    it('검색어가 점포명이나 노출 메뉴명에 든 찜만 주고, 비었으면 전체다', async () => {
      await newCategory('커피', 1, [coffee]);
      await newCategory('디저트', 2, [hidden]);
      await setStoreProduct(hidden, { isOnSale: false });
      const second = await secondStore('바다 2호점');
      await prisma.pickupStoreFavorite.createMany({
        data: [
          {
            customerId: customers[0],
            storeId,
            createdAt: new Date(Date.now() - 60_000),
          },
          { customerId: customers[0], storeId: second },
        ],
      });
      const ids = async (q?: string) =>
        (await favoritesOf(1, q)).map((f) => f.storeId);
      // 최근 찜한 순
      expect(await ids()).toEqual([second, storeId]);
      expect(await ids('  ')).toEqual([second, storeId]);
      expect(await ids('바다')).toEqual([second]);
      expect(await ids('아메리')).toEqual([storeId]);
      expect(await ids('판매 안')).toEqual([]);
      await asCustomer(
        'get',
        `/pickup/me/favorites?q=${encodeURIComponent('가'.repeat(51))}`,
      ).expect(400);
      // 앞뒤 공백은 지운 뒤 센다 · NUL 은 400
      expect(await ids(` ${'가'.repeat(50)} `)).toEqual([]);
      await asCustomer('get', '/pickup/me/favorites?q=a%00b').expect(400);
    });

    it('보이는 찜이 100개면 새 점포는 409, 이미 찜한 점포는 204 — 숨긴 찜은 세지 않고, 동시에 넣어도 100개를 넘지 않는다', async () => {
      const codes = new Set<string>();
      while (codes.size < 101) codes.add(await freeStoreCode(prisma));
      await prisma.store.createMany({
        data: [...codes].map((storeCode, i) => ({
          storeCode,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name: `찜 ${i}`,
          storeStatusCode: 'OPERATING',
        })),
      });
      const many = (
        await prisma.store.findMany({
          where: { storeCode: { in: [...codes] } },
          orderBy: { storeId: 'asc' },
          select: { storeId: true },
        })
      ).map((s) => s.storeId);
      extraStores.push(...many);
      const [a, b, ...rest] = many;
      // 1호점 + 98곳 = 99개
      await prisma.pickupStoreFavorite.createMany({
        data: [storeId, ...rest.slice(0, 98)].map((id) => ({
          customerId: customers[0],
          storeId: id,
        })),
      });
      const statuses = (
        await Promise.all(
          [a, b].map((id) => asCustomer('put', `/pickup/me/favorites/${id}`)),
        )
      )
        .map((r) => r.status)
        .sort();
      expect(statuses).toEqual([204, 409]);
      const next = rest[98];
      const full = await asCustomer(
        'put',
        `/pickup/me/favorites/${next}`,
      ).expect(409);
      expect(full.body).toMatchObject({
        message: '즐겨찾기는 100개까지 넣을 수 있습니다.',
      });
      await asCustomer('put', `/pickup/me/favorites/${storeId}`).expect(204);
      // 1호점을 숨기면 99개라 하나 더 넣는다
      await prisma.store.update({
        where: { storeId },
        data: { storeStatusCode: 'CLOSED' },
      });
      await asCustomer('put', `/pickup/me/favorites/${next}`).expect(204);
      // 다시 보이면 101개 — 그대로 두고, 이미 찜한 점포는 204, 새 점포는 409
      await prisma.store.update({
        where: { storeId },
        data: { storeStatusCode: 'OPERATING' },
      });
      expect(await favoritesOf(1)).toHaveLength(101);
      await asCustomer('put', `/pickup/me/favorites/${storeId}`).expect(204);
    });
  });

  describe('주소 검색 (API 11)', () => {
    const saved = { ...process.env };
    let fetchMock: jest.SpyInstance;
    beforeEach(() => {
      process.env.JUSO_API_KEY = 'e2e-juso';
      process.env.KAKAO_REST_API_KEY = 'e2e-kakao';
      fetchMock = jest.spyOn(global, 'fetch');
    });
    afterEach(() => {
      process.env = { ...saved };
      fetchMock.mockRestore();
    });

    it('토큰 없이 본문으로 받아 바깥 API 를 대신 불러 결과만 200 으로 주고, 검색어 오류는 우리 문구로 400 이다', async () => {
      fetchMock
        .mockResolvedValueOnce(
          Response.json({
            results: {
              common: { errorCode: '0', totalCount: '1' },
              juso: [
                {
                  zipNo: '04524',
                  roadAddr: '서울특별시 중구 세종대로 110 (태평로1가)',
                  roadAddrPart1: '서울특별시 중구 세종대로 110',
                  jibunAddr: '서울특별시 중구 태평로1가 31',
                  bdNm: '서울특별시청',
                },
              ],
            },
          }),
        )
        .mockResolvedValueOnce(
          Response.json({
            results: {
              common: { errorCode: 'E0008', errorMessage: '한 글자 오류' },
            },
          }),
        );
      expect(
        await post('/pickup/addresses/search', { keyword: '세종대로 110' }),
      ).toEqual({
        total: 1,
        items: [
          {
            zipCode: '04524',
            roadAddress: '서울특별시 중구 세종대로 110 (태평로1가)',
            roadAddressBase: '서울특별시 중구 세종대로 110',
            jibunAddress: '서울특별시 중구 태평로1가 31',
            buildingName: '서울특별시청',
          },
        ],
      });
      expect(
        await post<{ message: string }>(
          '/pickup/addresses/search',
          { keyword: '세 종', page: 2 },
          400,
        ),
      ).toMatchObject({ message: '검색어가 한 글자입니다.' });
      await post('/pickup/addresses/search', {}, 400);
      await post('/pickup/addresses/search', { keyword: 'ab', page: 0 }, 400);
      // 예전 GET 주소는 없다 — 검색어가 URL 에 실리지 않는다
      await get(`/pickup/addresses?keyword=ab`, 404);
    });

    it('키가 없으면 503 이다', async () => {
      delete process.env.JUSO_API_KEY;
      await post('/pickup/addresses/search', { keyword: 'ab' }, 503);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('같은 IP 는 분당 30건까지고 31번째는 429 다', async () => {
      // 좌표 경로의 칸은 이 시험만 쓴다 — 주소가 없는 400 도 한 건으로 센다
      fetchMock.mockResolvedValueOnce(
        Response.json({ documents: [{ x: '126.978', y: '37.5665' }] }),
      );
      expect(
        await post('/pickup/addresses/coordinates', {
          roadAddress: '서울특별시 중구 세종대로 110',
        }),
      ).toEqual({ latitude: 37.5665, longitude: 126.978 });
      const second = await post<{ message: string }>(
        '/pickup/addresses/coordinates',
        {},
        400,
      );
      expect(second.message).toBe('도로명주소나 지번주소가 없습니다.');
      for (let i = 2; i < 30; i += 1)
        await post('/pickup/addresses/coordinates', {}, 400);
      expect(
        await post<{ message: string }>(
          '/pickup/addresses/coordinates',
          {},
          429,
        ),
      ).toMatchObject({
        message: '요청이 많아 잠시 뒤에 다시 검색할 수 있습니다.',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('운영 스위치', () => {
    const saved = { ...process.env };
    afterEach(() => {
      process.env = { ...saved };
    });

    it('운영에서는 PICKUP_API_ENABLED=true 일 때만 열리고, 닫히면 없는 경로와 같은 404 다', async () => {
      const path = `/pickup/stores/${storeId}`;
      process.env.NODE_ENV = 'production';
      delete process.env.PICKUP_API_ENABLED;
      const closed = await get<Record<string, unknown>>(path, 404);
      const missing = await get<Record<string, unknown>>(
        `/pickup-nothing/${storeId}`,
        404,
      );
      expect(closed).toEqual({ ...missing, message: `Cannot GET ${path}` });
      // 깊은 경로 · 다른 메서드도 같은 스위치를 지난다
      await get(`${path}/menus/${coffee}`, 404);
      await request(app.getHttpServer()).head(path).expect(404);
      await request(app.getHttpServer()).post(`${path}/info`).expect(404);
      process.env.PICKUP_API_ENABLED = 'yes';
      await get(path, 404);
      process.env.PICKUP_API_ENABLED = 'true';
      await get(path, 200);
    });
  });
});
