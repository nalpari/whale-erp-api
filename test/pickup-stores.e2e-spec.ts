import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import type {
  PickupMenuDetailResponseDto,
  PickupStoreInfoResponseDto,
  PickupStoreMenusResponseDto,
  PickupStoreResponseDto,
} from '../src/pickup/stores/dto/pickup-store.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { STORAGE } from '../src/storage/storage.module';
import { addDays, kstToday } from '../src/staff-members/kst-date';
import { toTime } from '../src/stores/store-operation-info';
import { createBp, deleteBaseInfo, deleteBps, freeStoreCode } from './hq-bp';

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
  }, 30_000);

  const get = async <T>(path: string, status = 200) =>
    (await request(app.getHttpServer()).get(path).expect(status)).body as T;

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
    const ofStore = { storeId };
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

  afterAll(() => app?.close());

  describe('점포 메인 머리 (API 4)', () => {
    it('토큰 없이 점포 값 · 영업중 · 찜 수를 준다', async () => {
      await prisma.pickupStoreFavorite.createMany({
        data: [
          { customerId: 1, storeId },
          { customerId: 2, storeId },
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
