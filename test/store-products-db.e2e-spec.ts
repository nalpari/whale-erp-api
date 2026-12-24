import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminLoginResponseDto } from '../src/auth/dto/admin-login.response.dto';
import { hashPassword } from '../src/auth/password';
import { dateOnly } from '../src/common/date-only';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays, kstToday } from '../src/staff-members/kst-date';
import type {
  CopyStoreApplyResponseDto,
  StoreApplyResponseDto,
  StoreProductRowsResponseDto,
  StoreProductStoresResponseDto,
} from '../src/store-products/dto/store-product.response.dto';
import {
  scheduleOnDate,
  storeSchedules,
} from '../src/store-products/schedule-history';
import { createBp, deleteBaseInfo, deleteBps } from './hq-bp';

const PASSWORD = 'Whale-admin-1';
const day = (offset: number) => dateOnly(addDays(kstToday(), offset));

/** 점포 상품 관리(/store-products) — 점포 적용 · 판매 설정 · 분류 사용 · 다른 점포에 복사를 실제 DB 로. */
describe('점포 상품 관리 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let hqStoreId: number;
  let bm: string;
  let fm: string;
  let by: number;
  let source: number;
  let mapped: number;
  let unmapped: number;
  let closed: number;
  let americano: number;
  let latte: number;
  let summer: number;
  let standardCategory: number;
  const accountIds: number[] = [];
  const bpIds: number[] = [];

  const loginAs = async (roleTypeCode: string) => {
    const { roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: `${roleTypeCode}000001` },
    });
    const loginId = `sp${randomInt(10_000_000, 99_999_999)}`;
    const { adminAccountId } = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId,
        name: '점포 상품 시험',
        email: `${loginId}@test.invalid`,
        passwordHash: await hashPassword(PASSWORD),
        roleTypeCode,
        roleGroupId,
        joinPathCode: 'SIGNUP',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
      select: { adminAccountId: true },
    });
    accountIds.push(adminAccountId);
    const res = await request(app.getHttpServer())
      .post('/auth/admin/login')
      .send({ loginId, password: PASSWORD })
      .expect(200);
    return (res.body as AdminLoginResponseDto).accessToken;
  };
  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    body?: object,
    token = bm,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };
  const addStore = async (name: string) => {
    const body = { storeTypeCode: 'DIRECT', name };
    const res = await call('post', '/stores', body).expect(201);
    return (res.body as { storeId: number }).storeId;
  };
  const addProduct = async (name: string) => {
    const res = await call('post', '/products', {
      productType: 'SINGLE',
      name,
      taxType: 'TAXABLE',
      standardPriceAmount: 3000,
      categoryIds: [],
      badgeIds: [],
      isAllStores: true,
      storeIds: [],
      components: [],
      optionSets: [],
    }).expect(201);
    return (res.body as { productId: number }).productId;
  };
  const applyOf = async (storeId: number) =>
    (await call('get', `/store-products/${storeId}`).expect(200))
      .body as StoreApplyResponseDto;
  const settingsOf = (storeId: number) =>
    prisma.storeProductSetting.findMany({
      where: { storeId },
      orderBy: { productId: 'asc' },
      select: {
        productId: true,
        isSoldOut: true,
        storeProductServiceSettings: {
          select: { serviceCode: true, isOnSale: true },
          orderBy: { serviceCode: 'asc' },
        },
      },
    });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    const bp = await createBp(prisma, {
      data: {
        bpCode: `BP${randomInt(100_000, 999_999)}`,
        accountStatusCode: 'ACTIVE',
      },
    });
    bpIds.push(bp.bpCodeId);
    ({ bpCodeId, hqStoreId } = bp);
    bm = await loginAs('BM');
    [by] = accountIds;
    fm = await loginAs('FM');

    americano = await addProduct('아메리카노');
    latte = await addProduct('라떼');
    source = await addStore('원본점');
    mapped = await addStore('매핑점');
    unmapped = await addStore('안매핑점');
    closed = await addStore('폐점');
    await prisma.store.update({
      where: { storeId: closed },
      data: { storeStatusCode: 'CLOSED', closedDate: new Date() },
    });

    // 여름 리스트(라떼만) — 원본 · 매핑점에만 매핑
    ({ productListId: summer } = await prisma.productList.create({
      data: { bpCodeId, name: '여름', isActive: true, createdBy: by },
    }));
    await prisma.productListItem.create({
      data: { productListId: summer, productId: latte, createdBy: by },
    });
    await prisma.storeProductList.createMany({
      data: [source, mapped].map((storeId) => ({
        storeId,
        productListId: summer,
        createdBy: by,
      })),
    });
    const standardList = await prisma.categoryList.findFirstOrThrow({
      where: { bpCodeId, isStandard: true },
    });
    ({ categoryId: standardCategory } = await prisma.category.create({
      data: {
        categoryListId: standardList.categoryListId,
        depth: 1,
        categoryCode: 'SC9001',
        name: '커피',
        displayOrder: 1,
        createdBy: by,
      },
    }));
  });

  afterAll(async () => {
    if (prisma && bpIds.length) {
      await deleteBaseInfo(prisma, bpIds);
      const store = { bpCodeId: { in: bpIds }, isHq: false };
      await prisma.storeMasterDataSetting.deleteMany({ where: { store } });
      await prisma.storeChangeHistory.deleteMany({ where: { store } });
      await prisma.storeBusinessProfile.deleteMany({ where: { store } });
      await prisma.store.deleteMany({ where: store });
    }
    if (prisma && accountIds.length) {
      const where = { adminAccountId: { in: accountIds } };
      await prisma.adminLoginLog.deleteMany({ where });
      await prisma.adminSession.deleteMany({ where });
      await prisma.adminAccount.deleteMany({ where });
    }
    if (prisma && bpIds.length) await deleteBps(prisma, bpIds);
    await app?.close();
  });

  it('점포 목록 — 본사 제외 · 폐점 포함, 이름순', async () => {
    const { items } = (await call('get', '/store-products/stores').expect(200))
      .body as StoreProductStoresResponseDto;
    const ids = items.map((s) => s.storeId);
    expect(ids).not.toContain(hqStoreId);
    // 이름순(DB 정렬) — 매 · 안 · 원 · 폐
    expect(ids).toEqual([mapped, unmapped, source, closed]);
  });

  it('원본 점포에 점포 적용 · 판매 설정 · 분류 사용을 저장한다', async () => {
    // 분류는 표준이 적용된 동안(점포 등록 때 받은 표준 기본 줄) 저장한다
    const standard = (await applyOf(source)).choices.find((c) => c.isStandard)!;
    const saved = await call('put', `/store-products/${source}/categories`, {
      productListId: standard.productListId,
      categories: [{ categoryId: standardCategory, isUsed: false }],
    });
    expect([saved.status, saved.body]).toEqual([204, {}]);
    const { updatedAt } = await applyOf(source);
    await call('put', `/store-products/${source}`, {
      base: { productListId: summer },
      periods: [],
      updatedAt,
    }).expect(200);
    await call('put', `/store-products/${source}/settings`, {
      items: [
        { productId: americano, isSoldOut: true },
        {
          productId: latte,
          services: [{ serviceCode: 'POS', isOnSale: false }],
        },
      ],
    }).expect(204);
    // 두 번째 저장은 있는 행을 고친다(createMany 로 다시 넣지 않는다)
    await call('put', `/store-products/${source}/settings`, {
      items: [{ productId: americano, isSoldOut: false }],
    }).expect(204);
    expect(await settingsOf(source)).toEqual([
      {
        productId: americano,
        isSoldOut: false,
        storeProductServiceSettings: [],
      },
      {
        productId: latte,
        isSoldOut: false,
        storeProductServiceSettings: [{ serviceCode: 'POS', isOnSale: false }],
      },
    ]);
    expect(
      await prisma.storeCategorySetting.findMany({
        where: { storeId: source },
        select: { categoryId: true, isUsed: true },
      }),
    ).toEqual([{ categoryId: standardCategory, isUsed: false }]);
  });

  it('저장된 줄의 리스트가 지금 꺼져 있어도 그대로 다시 저장된다', async () => {
    await prisma.productList.update({
      where: { productListId: summer },
      data: { isActive: false },
    });
    try {
      const { updatedAt } = await applyOf(source);
      await call('put', `/store-products/${source}`, {
        base: { productListId: summer },
        periods: [],
        updatedAt,
      }).expect(200);
    } finally {
      await prisma.productList.update({
        where: { productListId: summer },
        data: { isActive: true },
      });
    }
  });

  it('가맹 마스터는 메뉴 권한이 없어 403', async () => {
    await call(
      'post',
      `/store-products/${source}/copy`,
      {
        targetStoreIds: [mapped],
        includeCategory: false,
        includeSales: false,
        applyFrom: 'TODAY',
        updatedAt: null,
      },
      fm,
    ).expect(403);
  });

  it('폐점 · 본사 · 원본 자신은 400, 버전이 다르면 409', async () => {
    const { updatedAt } = await applyOf(source);
    const body = (targetStoreIds: number[], at = updatedAt) => ({
      targetStoreIds,
      includeCategory: true,
      includeSales: true,
      applyFrom: 'TODAY',
      updatedAt: at,
    });
    for (const targets of [[closed], [hqStoreId], [source], [mapped, mapped]])
      await call(
        'post',
        `/store-products/${source}/copy`,
        body(targets),
      ).expect(400);
    await call(
      'post',
      `/store-products/${source}/copy`,
      body([mapped], '2000-01-01T00:00:00.000Z'),
    ).expect(409);
  });

  it('복사 — 매핑점은 ALL, 안매핑점은 표준으로 바뀌어 PARTIAL, 판매 · 분류 설정을 덮는다', async () => {
    // 대상에만 있던 설정은 지워진다
    await call('put', `/store-products/${unmapped}/settings`, {
      items: [{ productId: americano, isSoldOut: true }],
    }).expect(204);
    const { updatedAt } = await applyOf(source);
    const res = await call('post', `/store-products/${source}/copy`, {
      targetStoreIds: [mapped, unmapped],
      includeCategory: true,
      includeSales: true,
      applyFrom: 'TODAY',
      updatedAt,
    }).expect(200);
    expect(res.body as CopyStoreApplyResponseDto).toEqual({
      results: [
        { storeId: mapped, storeName: '매핑점', result: 'ALL', skipped: [] },
        {
          storeId: unmapped,
          storeName: '안매핑점',
          result: 'PARTIAL',
          skipped: [
            {
              productListName: '여름',
              listRole: 'DEFAULT',
              startDate: null,
              endDate: null,
            },
          ],
        },
      ],
    });
    expect((await applyOf(mapped)).base.productListId).toBe(summer);
    const unmappedApply = await applyOf(unmapped);
    expect(unmappedApply.base.productListId).not.toBe(summer);
    expect(unmappedApply.updatedAt).not.toBeNull();

    // 매핑점에는 여름(라떼)만 적용 — 아메리카노 설정은 옮기지 않는다
    expect(await settingsOf(mapped)).toEqual([
      {
        productId: latte,
        isSoldOut: false,
        storeProductServiceSettings: [{ serviceCode: 'POS', isOnSale: false }],
      },
    ]);
    // 안매핑점은 표준이 적용돼 원본 설정을 모두 받는다(대상에만 있던 품절은 원본 값으로)
    expect(await settingsOf(unmapped)).toEqual(await settingsOf(source));

    for (const storeId of [mapped, unmapped])
      expect(
        await prisma.storeCategorySetting.findMany({
          where: { storeId },
          select: { categoryId: true, isUsed: true },
        }),
      ).toEqual([{ categoryId: standardCategory, isUsed: false }]);
  });

  it('지난 기간 줄은 저장된 그대로만 다시 저장되고, 지난 날짜의 새 기간 · 겹침은 400', async () => {
    // 지난 기간은 화면으로 새로 만들 수 없어(PL-4) 이미 저장된 줄로 넣는다
    await prisma.productListSchedule.create({
      data: {
        storeId: mapped,
        listRole: 'PERIOD',
        productListId: summer,
        startDate: new Date(`${day(-30)}T00:00:00.000Z`),
        endDate: new Date(`${day(-20)}T00:00:00.000Z`),
        createdBy: by,
        updatedBy: by,
      },
    });
    const saved = await applyOf(mapped);
    const input = (row: StoreApplyResponseDto['base']) => ({
      productListId: row.productListId,
      ...(row.startDate && { startDate: row.startDate, endDate: row.endDate }),
      generalPriceListId: row.generalPriceListId,
      promotionPriceListId: row.promotionPriceListId,
    });
    const body = (extra: object[] = []) => ({
      base: input(saved.base),
      periods: [...saved.periods.map(input), ...extra],
    });
    await call('put', `/store-products/${mapped}`, {
      ...body(),
      updatedAt: saved.updatedAt,
    }).expect(200);
    const again = await applyOf(mapped);
    for (const extra of [
      { productListId: summer, startDate: day(-10), endDate: day(-5) },
      { productListId: summer, startDate: day(-25), endDate: day(5) },
    ])
      await call('put', `/store-products/${mapped}`, {
        ...body([extra]),
        updatedAt: again.updatedAt,
      }).expect(400);
    // 다음 시험이 이 점포의 기간을 새로 쓰므로 넣은 지난 기간을 지운다
    await prisma.productListSchedule.deleteMany({
      where: { storeId: mapped, endDate: { lt: kstToday() } },
    });
  });

  it('같은 리스트를 두 기간에 걸면 가격이 기준일을 따른다', async () => {
    const priceOf = async (name: string, basePriceAmount: number) => {
      const { priceListId } = await prisma.priceList.create({
        data: {
          bpCodeId,
          productListId: summer,
          priceListType: 'GENERAL',
          name,
          createdBy: by,
        },
      });
      await prisma.priceListItem.create({
        data: {
          priceListId,
          productId: latte,
          basePriceAmount,
          createdBy: by,
        },
      });
      return priceListId;
    };
    const [first, second] = [
      await priceOf('첫 기간', 2500),
      await priceOf('둘째 기간', 2000),
    ];
    const { choices, updatedAt } = await applyOf(mapped);
    const standard = choices.find((c) => c.isStandard)!.productListId;
    const period = (from: number, to: number, generalPriceListId: number) => ({
      productListId: summer,
      startDate: day(from),
      endDate: day(to),
      generalPriceListId,
    });
    await call('put', `/store-products/${mapped}`, {
      base: { productListId: standard },
      periods: [period(1, 5, first), period(10, 15, second)],
      updatedAt,
    }).expect(200);

    const on = async (productListId: number, priceDate?: string) => {
      const res = await call(
        'get',
        `/store-products/${mapped}/products?productListId=${productListId}${
          priceDate ? `&priceDate=${priceDate}` : ''
        }`,
      ).expect(200);
      const rows = res.body as StoreProductRowsResponseDto;
      const row = rows.items.find((i) => i.productId === latte)!;
      return [
        rows.priceDate,
        rows.priceSchedule?.generalPriceListName,
        row.priceAmount,
      ];
    };
    // 빼면 첫 기간의 시작일
    expect(await on(summer)).toEqual([day(1), '첫 기간', 2500]);
    expect(await on(summer, day(5))).toEqual([day(5), '첫 기간', 2500]);
    expect(await on(summer, day(15))).toEqual([day(15), '둘째 기간', 2000]);
    // 걸려 있지 않은 날은 표준가격
    expect(await on(summer, day(7))).toEqual([day(7), undefined, 3000]);
    // 기본 리스트는 오늘, 다른 기간에 덮인 날은 걸려 있지 않다
    expect(await on(standard)).toEqual([day(0), null, 3000]);
    expect(await on(standard, day(10))).toEqual([day(10), undefined, 3000]);
    const path = `/store-products/${mapped}`;
    await call(
      'get',
      `${path}/products?productListId=${summer}&priceDate=2026-02-30`,
    ).expect(400);
  });
  it('바뀐 줄만 교체한다 — 기간을 더하기만 하면 이력이 없고, 하루 두 번 바꾸면 시각마다 그때의 줄이다', async () => {
    const histories = () =>
      prisma.productListScheduleHistory.count({ where: { storeId: mapped } });
    const before = await histories();
    const save = async (endOffset: number | null) => {
      const { base, periods, updatedAt } = await applyOf(mapped);
      const input = (row: StoreApplyResponseDto['base']) => ({
        productListId: row.productListId,
        ...(row.startDate && {
          startDate: row.startDate,
          endDate: row.endDate,
        }),
        generalPriceListId: row.generalPriceListId,
        promotionPriceListId: row.promotionPriceListId,
      });
      const kept = periods.filter((p) => p.startDate !== day(20)).map(input);
      await call('put', `/store-products/${mapped}`, {
        base: input(base),
        periods:
          endOffset === null
            ? kept
            : [
                ...kept,
                {
                  productListId: summer,
                  startDate: day(20),
                  endDate: day(endOffset),
                },
              ],
        updatedAt,
      }).expect(200);
      return new Date();
    };
    const ids = async () =>
      (
        await prisma.productListSchedule.findMany({
          where: { storeId: mapped },
          select: { productListScheduleId: true },
        })
      ).map((r) => r.productListScheduleId);
    const kept = await ids();
    const added = await save(25);
    // 기간을 더하기만 했다 — 이력이 없고 있던 줄도 그대로다
    expect(await histories()).toBe(before);
    expect(await ids()).toEqual(expect.arrayContaining(kept));
    const changed = await save(26);
    await save(27);
    expect(await histories()).toBe(before + 2);
    const endOn = async (at: Date) =>
      dateOnly(
        scheduleOnDate(
          await storeSchedules(prisma, mapped, {}, at),
          addDays(kstToday(), 21),
        )!.endDate,
      );
    expect(await endOn(added)).toBe(day(25));
    expect(await endOn(changed)).toBe(day(26));
    expect(await endOn(new Date())).toBe(day(27));
    // 다음 시험을 위해 더한 기간을 뺀다
    await save(null);
  });

  it('기본을 바꾸면 바뀌기 전 기본이 이력에 저장되고, 익일부터 복사한 날의 오늘은 이력의 기본이다', async () => {
    const before = await applyOf(mapped);
    const standard = before.base.productListId;
    expect(standard).not.toBe(summer);
    const { updatedAt } = await applyOf(source);
    await call('post', `/store-products/${source}/copy`, {
      targetStoreIds: [mapped],
      includeCategory: false,
      includeSales: false,
      applyFrom: 'TOMORROW',
      updatedAt,
    }).expect(200);
    const after = await applyOf(mapped);
    expect(after.base.productListId).toBe(summer);
    // 지난 이력은 그대로, 오늘까지 쓴 표준이 한 줄 더해진다
    expect(after.baseHistories.slice(0, -1)).toEqual(before.baseHistories);
    expect(after.baseHistories.at(-1)).toMatchObject({
      productListId: standard,
      endDate: day(0),
    });

    // 오늘 기본은 아직 표준이라 여름은 걸려 있지 않다 — 기준일을 빼면 오늘로 본다
    const today = (
      await call(
        'get',
        `/store-products/${mapped}/products?productListId=${summer}`,
      ).expect(200)
    ).body as StoreProductRowsResponseDto;
    expect(today.priceDate).toBe(day(0));
    expect(today.priceSchedule).toBeNull();
  });
});
