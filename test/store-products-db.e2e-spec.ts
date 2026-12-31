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
  StoreScheduleProductsResponseDto,
} from '../src/store-products/dto/store-product.response.dto';
import { StoreCatalogService } from '../src/pickup/catalog/store-catalog.service';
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
  let standardId: number;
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
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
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
      orderBy: [{ productListId: 'asc' }, { productId: 'asc' }],
      select: {
        productListId: true,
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
    ({ productListId: standardId } = await prisma.productList.findFirstOrThrow({
      where: { bpCodeId, isStandard: true },
    }));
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
    const settings = (productListId: number, items: object[]) =>
      call('put', `/store-products/${source}/settings`, {
        productListId,
        items,
      });
    // 같은 라떼도 리스트마다 따로 — 표준에서는 품절, 여름에서는 POS 판매 중지
    await settings(standardId, [
      { productId: americano, isSoldOut: true },
      { productId: latte, isSoldOut: true },
    ]).expect(204);
    await settings(summer, [
      { productId: latte, services: [{ serviceCode: 'POS', isOnSale: false }] },
    ]).expect(204);
    // 두 번째 저장은 있는 행을 고친다(createMany 로 다시 넣지 않는다)
    await settings(standardId, [
      { productId: americano, isSoldOut: false },
    ]).expect(204);
    // 여름에 없는 상품 · 이 점포에 매핑되지 않은 리스트는 400
    await settings(summer, [{ productId: americano }]).expect(400);
    await call('put', `/store-products/${unmapped}/settings`, {
      productListId: summer,
      items: [{ productId: latte }],
    }).expect(400);
    expect(await settingsOf(source)).toEqual([
      {
        productListId: standardId,
        productId: americano,
        isSoldOut: false,
        storeProductServiceSettings: [],
      },
      {
        productListId: standardId,
        productId: latte,
        isSoldOut: true,
        storeProductServiceSettings: [],
      },
      {
        productListId: summer,
        productId: latte,
        isSoldOut: false,
        storeProductServiceSettings: [{ serviceCode: 'POS', isOnSale: false }],
      },
    ]);
    // 상품 탭은 고른 리스트의 설정만 — 여름의 라떼는 품절 아님
    const rowsOf = async (productListId: number) =>
      (
        (
          await call(
            'get',
            `/store-products/${source}/products?productListId=${productListId}`,
          ).expect(200)
        ).body as StoreProductRowsResponseDto
      ).items;
    expect(
      (await rowsOf(summer)).map((i) => [i.productId, i.isSoldOut]),
    ).toEqual([[latte, false]]);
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

  it('복사 — 매핑점은 ALL, 안매핑점은 표준으로 바뀌어 PARTIAL, 판매 · 분류 설정을 리스트별로 덮는다', async () => {
    // 대상에만 있던 표준 설정은 원본 값으로 바뀐다
    await call('put', `/store-products/${unmapped}/settings`, {
      productListId: standardId,
      items: [{ productId: americano, isSoldOut: true }],
    }).expect(204);
    // 대상에 매핑되지 않은 리스트(여름)의 설정 — 매핑을 뺀 뒤 남은 값이라 복사가 건드리지 않는다
    await prisma.storeProductSetting.create({
      data: {
        storeId: unmapped,
        productListId: summer,
        productId: latte,
        isSoldOut: true,
        updatedBy: by,
      },
    });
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

    // 매핑점은 표준 · 여름 모두 매핑 — 원본 설정을 리스트별로 모두 받는다
    const sourceSettings = await settingsOf(source);
    expect(await settingsOf(mapped)).toEqual(sourceSettings);
    // 안매핑점은 표준 것만 받는다. 매핑되지 않은 여름의 설정은 그대로 유지된다
    expect(await settingsOf(unmapped)).toEqual([
      ...sourceSettings.filter((x) => x.productListId === standardId),
      {
        productListId: summer,
        productId: latte,
        isSoldOut: true,
        storeProductServiceSettings: [],
      },
    ]);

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
  it('바뀐 줄만 고친다 — 기간을 더하면 등록 이력 하나, 하루 두 번 바꾸면 시각마다 그때의 줄이다', async () => {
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
    // 기간을 더하기만 했다 — 등록 이력 하나, 있던 줄은 그대로다
    expect(await histories()).toBe(before + 1);
    expect(await ids()).toEqual(expect.arrayContaining(kept));
    const changed = await save(26);
    await save(27);
    // 종료일만 두 번 고쳤다 — 같은 줄의 수정 이력 둘
    expect(await histories()).toBe(before + 3);
    expect(await ids()).toHaveLength(kept.length + 1);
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

  it('익일부터 복사하면 오늘 기본은 오늘로 끝나고 새 기본은 익일부터 — 지난 기본은 그대로', async () => {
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
    expect(after.base).toMatchObject({
      productListId: standard,
      endDate: day(0),
    });
    expect(after.plannedBases).toEqual([
      expect.objectContaining({
        listRole: 'DEFAULT',
        productListId: summer,
        startDate: day(1),
        endDate: null,
      }),
    ]);
    expect(after.baseHistories).toEqual(before.baseHistories);

    // 예정된 기본 리스트는 기준일을 빼면 그 시작일(익일)의 가격이고, 오늘을 기준일로 보면 걸려 있지 않다
    const rowsOn = async (priceDate?: string) =>
      (
        await call(
          'get',
          `/store-products/${mapped}/products?productListId=${summer}${priceDate ? `&priceDate=${priceDate}` : ''}`,
        ).expect(200)
      ).body as StoreProductRowsResponseDto;
    expect(await rowsOn()).toMatchObject({
      priceDate: day(1),
      priceSchedule: { listRole: 'DEFAULT', startDate: day(1) },
    });
    expect((await rowsOn(day(0))).priceSchedule).toBeNull();
  });

  it('판매는 일정 표만 읽는다 — 익일부터 복사한 날의 오늘은 기존 기본, 품절도 오늘 파는 리스트 것, 이력을 비워도 같다', async () => {
    const target = await addStore('익일점');
    await prisma.storeProductList.create({
      data: { storeId: target, productListId: summer, createdBy: by },
    });
    const settings = (productListId: number, isSoldOut: boolean) =>
      call('put', `/store-products/${target}/settings`, {
        productListId,
        items: [{ productId: latte, isSoldOut }],
      }).expect(204);
    await settings(standardId, true);
    await settings(summer, false);
    const copyTomorrow = async (from: number, to: number[]) =>
      call('post', `/store-products/${from}/copy`, {
        targetStoreIds: to,
        includeCategory: false,
        includeSales: false,
        applyFrom: 'TOMORROW',
        updatedAt: (await applyOf(from)).updatedAt,
      }).expect(200);
    await copyTomorrow(source, [target]);

    const catalog = app.get(StoreCatalogService);
    const store = { storeId: target, bpCodeId };
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const soldOut = async (at: Date) =>
      (await catalog.findProducts(store, [latte], at)).get(latte)?.isSoldOut;
    // 오늘은 표준(라떼 품절), 익일부터 여름(라떼 판매)
    expect(await soldOut(new Date())).toBe(true);
    expect(await soldOut(tomorrow)).toBe(false);
    await prisma.productListScheduleHistory.deleteMany({
      where: { storeId: target },
    });
    expect(await soldOut(new Date())).toBe(true);
    expect(await soldOut(tomorrow)).toBe(false);

    // 같은 날 다시 익일부터 복사해도 예정된 기본은 하나 — 오늘로 끝난 기본은 그대로
    await copyTomorrow(source, [target]);
    const bases = await prisma.productListSchedule.findMany({
      where: { storeId: target, listRole: 'DEFAULT' },
      orderBy: { productListScheduleId: 'asc' },
    });
    expect(
      bases.map((r) => [
        r.productListId,
        dateOnly(r.startDate),
        dateOnly(r.endDate),
      ]),
    ).toEqual(
      expect.arrayContaining([
        [standardId, null, day(0)],
        [summer, day(1), null],
      ]),
    );
    expect(bases).toHaveLength(2);

    // 예정된 기본이 있는 점포를 원본으로 오늘부터 복사하면 대상에도 예정된 기본이 옮겨진다
    const second = await addStore('복사점');
    await prisma.storeProductList.create({
      data: { storeId: second, productListId: summer, createdBy: by },
    });
    await call('post', `/store-products/${target}/copy`, {
      targetStoreIds: [second],
      includeCategory: false,
      includeSales: false,
      applyFrom: 'TODAY',
      updatedAt: (await applyOf(target)).updatedAt,
    }).expect(200);
    const copied = await applyOf(second);
    expect(copied.base).toMatchObject({
      productListId: standardId,
      startDate: null,
      endDate: day(0),
    });
    expect(copied.plannedBases).toEqual([
      expect.objectContaining({ productListId: summer, startDate: day(1) }),
    ]);

    // 기본을 바꿔 저장하면 오늘부터 새 기본, 예정된 기본은 없어진다(A안)
    await call('put', `/store-products/${target}`, {
      base: { productListId: summer },
      periods: [],
      updatedAt: (await applyOf(target)).updatedAt,
    }).expect(200);
    const saved = await applyOf(target);
    expect(saved.base).toMatchObject({
      productListId: summer,
      startDate: null,
      endDate: null,
    });
    expect(saved.plannedBases).toEqual([]);
    expect(await soldOut(new Date())).toBe(false);
  });

  it('상품 보기 — 일정의 일부만 덮는 프로모션과 채널별 가격도 내려 주고, 빼면 오늘의 기본 줄이다', async () => {
    const store = await addStore('상품보기점');
    await prisma.storeProductList.create({
      data: { storeId: store, productListId: summer, createdBy: by },
    });
    const { priceListId } = await prisma.priceList.create({
      data: {
        bpCodeId,
        productListId: summer,
        priceListType: 'PROMOTION',
        name: '채널 특가',
        startDate: new Date(`${day(10)}T00:00:00.000Z`),
        endDate: new Date(`${day(12)}T00:00:00.000Z`),
        createdBy: by,
      },
    });
    await prisma.priceListItem.create({
      data: {
        priceListId,
        productId: latte,
        basePriceAmount: null,
        createdBy: by,
        priceListItemServicePrices: {
          create: [{ serviceCode: 'KIOSK', priceAmount: 0, updatedBy: by }],
        },
      },
    });
    const general = await prisma.priceList.create({
      data: {
        bpCodeId,
        productListId: summer,
        priceListType: 'GENERAL',
        name: '상품보기 일반가',
        createdBy: by,
        priceListItems: {
          create: [{ productId: latte, basePriceAmount: 2700, createdBy: by }],
        },
      },
    });
    const { updatedAt } = await applyOf(store);
    await call('put', `/store-products/${store}`, {
      base: { productListId: standardId },
      periods: [
        {
          productListId: summer,
          startDate: day(5),
          endDate: day(20),
          generalPriceListId: general.priceListId,
          promotionPriceListId: priceListId,
        },
      ],
      updatedAt,
    }).expect(200);
    const { base, periods } = await applyOf(store);
    const path = `/store-products/${store}/schedule-products`;
    const periodId = periods[0].productListScheduleId;
    const period = await call(
      'get',
      `${path}?productListScheduleId=${periodId}`,
    ).expect(200);
    expect(period.body as StoreScheduleProductsResponseDto).toMatchObject({
      productListScheduleId: periodId,
      listRole: 'PERIOD',
      startDate: day(5),
      endDate: day(20),
      productListName: '여름',
      generalPriceListName: '상품보기 일반가',
      promotion: { name: '채널 특가', startDate: day(10), endDate: day(12) },
      items: [
        {
          productId: latte,
          priceAmount: 2700,
          priceSource: 'GENERAL',
          promotionAmount: null,
          promotionServicePrices: [{ serviceCode: 'KIOSK', priceAmount: 0 }],
        },
      ],
    });
    const today = (await call('get', path).expect(200))
      .body as StoreScheduleProductsResponseDto;
    expect(today).toMatchObject({
      productListScheduleId: base.productListScheduleId,
      listRole: 'DEFAULT',
      isStandard: true,
      promotion: null,
    });
    expect(today.items.map((i) => i.productId)).toEqual([americano, latte]);
    // 다른 점포의 줄 · 없는 줄은 404, 모양이 틀리면 400
    await call(
      'get',
      `/store-products/${mapped}/schedule-products?productListScheduleId=${periodId}`,
    ).expect(404);
    await call('get', `${path}?productListScheduleId=2147483647`).expect(404);
    await call('get', `${path}?productListScheduleId=abc`).expect(400);

    // 끝난 기본 줄 · 오늘 진행 중인 기간 줄이 먼저 있어도 오늘의 기본 줄을 찾는다
    const dated = await addStore('기본줄점');
    const at = (n: number) => new Date(`${day(n)}T00:00:00.000Z`);
    await prisma.productListSchedule.updateMany({
      where: { storeId: dated },
      data: { endDate: at(-1) },
    });
    const row = { storeId: dated, productListId: standardId, createdBy: by };
    await prisma.productListSchedule.create({
      data: { ...row, listRole: 'PERIOD', startDate: at(-2), endDate: at(2) },
    });
    const current = await prisma.productListSchedule.create({
      data: {
        ...row,
        productListId: summer,
        listRole: 'DEFAULT',
        startDate: at(0),
      },
    });
    const found = await call(
      'get',
      `/store-products/${dated}/schedule-products`,
    ).expect(200);
    expect(found.body).toMatchObject({
      productListScheduleId: current.productListScheduleId,
      listRole: 'DEFAULT',
      productListName: '여름',
    });
  });

  it('적용 점포로 넣기만 했거나 끝난 기간 줄뿐인 상품 리스트는 비활성 · 삭제된다 — 지운 뒤에도 그 기간의 상품 · 가격 · 프로모션 · 카테고리를 조회한다(조회만)', async () => {
    const store = await addStore('삭제점');
    const { productListId: autumn } = await prisma.productList.create({
      data: { bpCodeId, name: '가을', isActive: true, createdBy: by },
    });
    await prisma.productListItem.create({
      data: { productListId: autumn, productId: latte, createdBy: by },
    });
    // 적용 점포로 넣어 둔 채 — 이제는 적용 점포만으로 막지 않는다
    await prisma.storeProductList.create({
      data: {
        storeId: store,
        productListId: autumn,
        isCategoryUsed: true,
        createdBy: by,
      },
    });
    const priceList = (data: object) =>
      prisma.priceList.create({
        data: {
          bpCodeId,
          productListId: autumn,
          createdBy: by,
          updatedBy: by,
          ...data,
        } as never,
      });
    const { priceListId: autumnPrice } = await priceList({
      priceListType: 'GENERAL',
      name: '가을가',
    });
    const { priceListId: autumnPromotion } = await priceList({
      priceListType: 'PROMOTION',
      name: '가을 행사',
      startDate: new Date(`${day(-20)}T00:00:00.000Z`),
      endDate: new Date(`${day(-10)}T00:00:00.000Z`),
    });
    await prisma.priceListItem.createMany({
      data: [
        { priceListId: autumnPrice, productId: latte, basePriceAmount: 4500 },
        {
          priceListId: autumnPromotion,
          productId: latte,
          basePriceAmount: 4000,
        },
      ].map((row) => ({ ...row, createdBy: by })),
    });
    const { categoryListId } = await prisma.categoryList.create({
      data: {
        bpCodeId,
        productListId: autumn,
        categoryListCode: `CT${randomInt(100_000, 999_999)}`,
        name: `가을 카테고리 ${randomInt(1000, 9999)}`,
        createdBy: by,
      },
    });
    const { categoryId } = await prisma.category.create({
      data: {
        categoryListId,
        depth: 1,
        categoryCode: `CL${randomInt(1000, 9999)}`,
        name: '가을 분류',
        displayOrder: 1,
        createdBy: by,
      },
    });
    await prisma.categoryProduct.create({
      data: { categoryId, productId: latte, displayOrder: 1, createdBy: by },
    });
    // 지난 날짜는 화면으로 넣을 수 없어 직접 — 끝난 기간 줄
    const { productListScheduleId } = await prisma.productListSchedule.create({
      data: {
        storeId: store,
        listRole: 'PERIOD',
        productListId: autumn,
        generalPriceListId: autumnPrice,
        promotionPriceListId: autumnPromotion,
        startDate: new Date(`${day(-20)}T00:00:00.000Z`),
        endDate: new Date(`${day(-10)}T00:00:00.000Z`),
        createdAt: new Date(`${day(-30)}T00:00:00.000Z`),
        createdBy: by,
        updatedBy: by,
      },
    });

    const path = `/products/lists/${autumn}`;
    const detail = (await call('get', path).expect(200)).body as {
      inUseStores: unknown[];
      isDeletable: boolean;
    };
    expect(detail).toMatchObject({ inUseStores: [], isDeletable: true });
    // 비활성 · 다시 켜기 · 삭제 모두 된다 — 끝난 기간 줄 · 적용 점포만 있다
    const activeOf = (isActive: boolean) =>
      call('patch', `${path}/active`, { isActive }).expect(200);
    await activeOf(false);
    await activeOf(true);
    await call('delete', path).expect(204);

    // 카테고리 리스트는 지움 표시 — 분류 · 배정 · 적용 점포 매핑은 유지된다
    expect(
      await prisma.categoryList.findUniqueOrThrow({
        where: { categoryListId },
      }),
    ).toMatchObject({
      isDeleted: true,
      productListId: null,
      deletedProductListId: autumn,
    });
    expect(await prisma.categoryProduct.count({ where: { categoryId } })).toBe(
      1,
    );
    expect(
      await prisma.storeProductList.count({
        where: { storeId: store, productListId: autumn },
      }),
    ).toBe(1);

    const apply = await applyOf(store);
    expect(apply.periods).toEqual([
      expect.objectContaining({
        productListId: autumn,
        productListName: '가을',
        isProductListDeleted: true,
        startDate: day(-20),
        endDate: day(-10),
        generalPriceListId: autumnPrice,
        generalPriceListName: '가을가',
        isGeneralPriceListDeleted: true,
      }),
    ]);
    expect(apply.choices.map((c) => c.productListId)).not.toContain(autumn);

    // 상품 탭 — 그 기간의 상품 · 가격 · 프로모션 · 분류
    const rows = (
      await call(
        'get',
        `/store-products/${store}/products?productListId=${autumn}&priceDate=${day(-15)}`,
      ).expect(200)
    ).body as StoreProductRowsResponseDto;
    expect(rows).toMatchObject({
      productListId: autumn,
      isProductListDeleted: true,
      priceDate: day(-15),
      priceSchedule: {
        listRole: 'PERIOD',
        generalPriceListName: '가을가',
        isGeneralPriceListDeleted: true,
        promotionPriceListName: '가을 행사',
        isPromotionPriceListDeleted: true,
      },
    });
    expect(rows.items).toEqual([
      expect.objectContaining({
        productId: latte,
        priceAmount: 4500,
        priceSource: 'GENERAL',
        categoryPaths: ['가을 분류'],
        promotion: expect.objectContaining({ amount: 4000 }) as unknown,
      }),
    ]);
    // 기준일을 빼면 이 리스트의 첫 줄 시작일이다
    expect(
      (
        (
          await call(
            'get',
            `/store-products/${store}/products?productListId=${autumn}`,
          ).expect(200)
        ).body as StoreProductRowsResponseDto
      ).priceDate,
    ).toBe(day(-20));

    // 분류 탭 — 지운 카테고리 리스트의 분류
    const categories = (
      await call(
        'get',
        `/store-products/${store}/categories?productListId=${autumn}`,
      ).expect(200)
    ).body as {
      isProductListDeleted: boolean;
      isCategoryListDeleted: boolean;
      isCategoryUsed: boolean | null;
      items: { categoryId: number; name: string; productCount: number }[];
    };
    expect(categories).toMatchObject({
      isProductListDeleted: true,
      isCategoryListDeleted: true,
      isCategoryUsed: true,
      items: [
        expect.objectContaining({
          categoryId,
          name: '가을 분류',
          productCount: 1,
        }),
      ],
    });

    // 상품 보기 팝업 — 끝난 줄도
    const popup = (
      await call(
        'get',
        `/store-products/${store}/schedule-products?productListScheduleId=${productListScheduleId}`,
      ).expect(200)
    ).body as StoreScheduleProductsResponseDto;
    expect(popup).toMatchObject({
      productListId: autumn,
      isProductListDeleted: true,
      generalPriceListName: '가을가',
      promotion: expect.objectContaining({
        name: '가을 행사',
        isDeleted: true,
      }) as unknown,
    });
    expect(popup.items).toEqual([
      expect.objectContaining({
        productId: latte,
        priceAmount: 4500,
        promotionAmount: 4000,
        categoryPaths: ['가을 분류'],
      }),
    ]);

    // 지운 리스트는 조회만 — 분류 사용 · 판매 설정 저장은 400
    await call('put', `/store-products/${store}/categories`, {
      productListId: autumn,
      categories: [{ categoryId, isUsed: false }],
    }).expect(400);
    await call('put', `/store-products/${store}/settings`, {
      productListId: autumn,
      items: [{ productId: latte, isSoldOut: true }],
    }).expect(400);
    // 끝난 기간 줄은 이력 없이 그대로
    expect(
      await prisma.productListScheduleHistory.count({
        where: { storeId: store, productListId: autumn },
      }),
    ).toBe(0);
  });

  it('지금 · 앞으로의 기본 줄이나 끝나지 않은 기간 줄로 고른 상품 리스트는 비활성 · 삭제가 409, 연결된 카테고리 리스트도 미사용 · 삭제가 409', async () => {
    const store = await addStore('쓰는점');
    const { productListId: winter } = await prisma.productList.create({
      data: { bpCodeId, name: '겨울', isActive: true, createdBy: by },
    });
    await prisma.storeProductList.create({
      data: { storeId: store, productListId: winter, createdBy: by },
    });
    const { categoryListId } = await prisma.categoryList.create({
      data: {
        bpCodeId,
        productListId: winter,
        categoryListCode: `CT${randomInt(100_000, 999_999)}`,
        name: `겨울 카테고리 ${randomInt(1000, 9999)}`,
        createdBy: by,
      },
    });
    await call('put', `/store-products/${store}`, {
      base: { productListId: standardId },
      periods: [{ productListId: winter, startDate: day(5), endDate: day(9) }],
      updatedAt: (await applyOf(store)).updatedAt,
    }).expect(200);
    const inUse = {
      code: 'LIST_IN_USE_BY_STORES',
      stores: [expect.objectContaining({ storeId: store })],
    };
    const off = await call('patch', `/products/lists/${winter}/active`, {
      isActive: false,
    }).expect(409);
    expect(off.body).toMatchObject(inUse);
    expect((off.body as { message: string }).message).toBe(
      '점포 1곳이 점포 상품 관리에서 쓰는 상품 리스트라 비활성으로 바꿀 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
    );
    expect(
      (await call('delete', `/products/lists/${winter}`).expect(409)).body,
    ).toMatchObject(inUse);
    const del = await call(
      'delete',
      `/categories/lists/${categoryListId}`,
    ).expect(409);
    expect(del.body).toMatchObject(inUse);
    expect((del.body as { message: string }).message).toBe(
      '점포 1곳이 점포 상품 관리에서 쓰는 상품 리스트의 카테고리 리스트라 삭제할 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
    );

    // 기간 줄을 빼면 풀린다 — 카테고리 리스트를 지우고 같은 상품 리스트에 새로 만들 수 있다(이름도 다시 쓸 수 있다)
    await call('put', `/store-products/${store}`, {
      base: { productListId: standardId },
      periods: [],
      updatedAt: (await applyOf(store)).updatedAt,
    }).expect(200);
    const { name } = await prisma.categoryList.findUniqueOrThrow({
      where: { categoryListId },
    });
    await call('delete', `/categories/lists/${categoryListId}`).expect(204);
    await call('get', `/categories/lists/${categoryListId}`).expect(404);
    const created = await call('post', '/categories/lists', {
      name,
      productListId: winter,
    }).expect(201);
    expect(
      (created.body as { categoryListId: number }).categoryListId,
    ).not.toBe(categoryListId);
    // 카테고리 리스트 목록에는 지운 리스트가 없다
    const lists = (await call('get', '/categories/lists').expect(200)).body as {
      items: { categoryListId: number }[];
    };
    expect(lists.items.map((l) => l.categoryListId)).not.toContain(
      categoryListId,
    );
  });

  it('카테고리 리스트만 지워도 끝난 일정에는 그 분류가 보인다 — 지금 파는 점포의 오늘에는 보이지 않는다', async () => {
    const [past, selling] = [
      await addStore('끝난점'),
      await addStore('파는점'),
    ];
    const { productListId: list } = await prisma.productList.create({
      data: { bpCodeId, name: '봄', isActive: true, createdBy: by },
    });
    await prisma.productListItem.create({
      data: { productListId: list, productId: latte, createdBy: by },
    });
    await prisma.storeProductList.createMany({
      data: [past, selling].map((storeId) => ({
        storeId,
        productListId: list,
        createdBy: by,
      })),
    });
    const { categoryListId } = await prisma.categoryList.create({
      data: {
        bpCodeId,
        productListId: list,
        categoryListCode: `CT${randomInt(100_000, 999_999)}`,
        name: `봄 카테고리 ${randomInt(1000, 9999)}`,
        createdBy: by,
      },
    });
    const { categoryId } = await prisma.category.create({
      data: {
        categoryListId,
        depth: 1,
        categoryCode: `CL${randomInt(1000, 9999)}`,
        name: '봄 분류',
        displayOrder: 1,
        createdBy: by,
      },
    });
    await prisma.categoryProduct.create({
      data: { categoryId, productId: latte, displayOrder: 1, createdBy: by },
    });
    const rows = await prisma.productListSchedule.createManyAndReturn({
      data: [past, selling].map((storeId) => ({
        storeId,
        listRole: 'PERIOD' as const,
        productListId: list,
        startDate: new Date(`${day(-20)}T00:00:00.000Z`),
        endDate: new Date(`${day(-10)}T00:00:00.000Z`),
        createdAt: new Date(`${day(-30)}T00:00:00.000Z`),
        createdBy: by,
        updatedBy: by,
      })),
    });
    await call('delete', `/categories/lists/${categoryListId}`).expect(204);
    // 지운 뒤 한 점포가 같은 상품 리스트를 다시 기본으로 판다
    await call('put', `/store-products/${selling}`, {
      base: { productListId: list },
      periods: [],
      updatedAt: (await applyOf(selling)).updatedAt,
    }).expect(200);

    const tab = async (store: number) =>
      (
        await call(
          'get',
          `/store-products/${store}/categories?productListId=${list}`,
        ).expect(200)
      ).body as {
        isProductListDeleted: boolean;
        isCategoryListDeleted: boolean;
        items: { categoryId: number }[];
      };
    expect(await tab(past)).toMatchObject({
      isProductListDeleted: false,
      isCategoryListDeleted: true,
      items: [expect.objectContaining({ categoryId })],
    });
    expect(await tab(selling)).toMatchObject({
      isCategoryListDeleted: false,
      items: [],
    });

    const pathsOn = async (store: number, priceDate: string) =>
      JSON.stringify(
        (
          await call(
            'get',
            `/store-products/${store}/products?productListId=${list}&priceDate=${priceDate}`,
          ).expect(200)
        ).body,
      ).includes('봄 분류');
    expect(await pathsOn(past, day(-15))).toBe(true);
    expect(await pathsOn(selling, day(-15))).toBe(true);
    expect(await pathsOn(selling, day(0))).toBe(false);

    const popup = await call(
      'get',
      `/store-products/${past}/schedule-products?productListScheduleId=${
        rows.find((r) => r.storeId === past)!.productListScheduleId
      }`,
    ).expect(200);
    expect(JSON.stringify(popup.body)).toContain('봄 분류');
  });

  it('일정 변경 이력 — 등록 · 수정마다 바뀐 뒤 값, 최근순 · 리스트로 거르기 · 이력에 나온 리스트 목록, 폐점 점포도 조회', async () => {
    const store = await addStore('이력점');
    await prisma.storeProductList.create({
      data: { storeId: store, productListId: summer, createdBy: by },
    });
    const save = async (base: number, periods: object[]) =>
      call('put', `/store-products/${store}`, {
        base: { productListId: base },
        periods,
        updatedAt: (await applyOf(store)).updatedAt,
      }).expect(200);
    const period = {
      productListId: summer,
      startDate: day(5),
      endDate: day(9),
    };
    await save(summer, [period]); // 표준 기본 → 이력 1
    await save(standardId, [{ ...period, endDate: day(10) }]); // 여름 기본 · 기간 → 이력 2 · 3
    type Res = {
      items: {
        changeType: string;
        listRole: string;
        productListId: number;
        changedAt: string;
        changedByName: string | null;
        endDate: string | null;
      }[];
      total: number;
      productLists: { productListId: number; productListName: string }[];
    };
    const histories = async (query = '', token = bm) =>
      (
        await call(
          'get',
          `/store-products/${store}/schedule-histories${query}`,
          undefined,
          token,
        ).expect(200)
      ).body as Res;

    // 최근순 — 두 번째 저장(기본 · 기간 수정), 첫 저장(기간 등록 · 기본 수정), 점포 등록 때의 표준 기본 등록
    const all = await histories();
    expect(all.total).toBe(5);
    expect(
      all.items.map((i) => [i.changeType, i.listRole, i.productListId]),
    ).toEqual([
      ['UPDATE', 'DEFAULT', standardId],
      ['UPDATE', 'PERIOD', summer],
      ['CREATE', 'PERIOD', summer],
      ['UPDATE', 'DEFAULT', summer],
      ['CREATE', 'DEFAULT', standardId],
    ]);
    expect(all.items[0].changedAt >= all.items[4].changedAt).toBe(true);
    expect(all.items[1].endDate).toBe(day(10));
    expect(all.items.at(-1)?.changedByName).toBe('점포 상품 시험');
    expect(all.productLists.map((l) => l.productListId).sort()).toEqual(
      [standardId, summer].sort(),
    );
    // 여름만 — 기본 줄과 기간 줄, 목록은 그대로 전체
    const onlySummer = await histories(`?productListId=${summer}`);
    expect(onlySummer.total).toBe(3);
    expect(onlySummer.items.every((i) => i.productListId === summer)).toBe(
      true,
    );
    expect(onlySummer.productLists).toHaveLength(2);
    // 페이지 — 1개씩, 마지막을 넘기면 빈 목록
    const second = await histories('?page=2&pageSize=1');
    expect([second.total, second.items.length]).toEqual([5, 1]);
    expect((await histories('?page=9&pageSize=1')).items).toEqual([]);
    await call(
      'get',
      `/store-products/${store}/schedule-histories?pageSize=201`,
    ).expect(400);
    // 폐점 점포도 조회된다(가맹 역할은 메뉴 권한을 받으면 GET :storeId 와 같이 조회된다 — 서비스는 역할로 막지 않는다)
    await call('get', `/store-products/${closed}/schedule-histories`).expect(
      200,
    );
  });

  it('익일부터 복사로 내일 기본이 된 리스트는 그 점포를 적용 점포에서 뺄 수 없다(409) — 예정된 기본은 그대로', async () => {
    const target = await addStore('내일기본점');
    await prisma.storeProductList.create({
      data: { storeId: target, productListId: summer, createdBy: by },
    });
    await call('post', `/store-products/${source}/copy`, {
      targetStoreIds: [target],
      includeCategory: false,
      includeSales: false,
      applyFrom: 'TOMORROW',
      updatedAt: (await applyOf(source)).updatedAt,
    }).expect(200);
    expect((await applyOf(target)).plannedBases).toEqual([
      expect.objectContaining({ productListId: summer, startDate: day(1) }),
    ]);
    const mappings = await prisma.storeProductList.findMany({
      where: { productListId: summer },
      select: { storeId: true },
    });
    const { updatedAt } = await prisma.productList.findUniqueOrThrow({
      where: { productListId: summer },
    });
    const res = await call('put', `/products/lists/${summer}/stores`, {
      storeIds: mappings.map((m) => m.storeId).filter((id) => id !== target),
      updatedAt: updatedAt.toISOString(),
    }).expect(409);
    expect(res.body).toMatchObject({
      code: 'LIST_IN_USE_BY_STORES',
      stores: [expect.objectContaining({ storeId: target })],
    });
    expect((await applyOf(target)).plannedBases).toEqual([
      expect.objectContaining({ productListId: summer, startDate: day(1) }),
    ]);
  });

  it('오늘 기본 줄의 일반 가격 리스트를 바꾼 직후에도 바꾸기 전 가격 리스트는 삭제할 수 없다(409) — 오늘 앞서 판 주문에 쓰였을 수 있다', async () => {
    const target = await addStore('가격점');
    await prisma.storeProductList.create({
      data: { storeId: target, productListId: summer, createdBy: by },
    });
    const general = (name: string) =>
      prisma.priceList.create({
        data: {
          bpCodeId,
          productListId: summer,
          priceListType: 'GENERAL',
          name,
          createdBy: by,
        },
      });
    const before = await general('바꾸기 전 가격');
    const after = await general('바꾼 뒤 가격');
    const saveBase = async (generalPriceListId: number) =>
      call('put', `/store-products/${target}`, {
        base: { productListId: summer, generalPriceListId },
        periods: [],
        updatedAt: (await applyOf(target)).updatedAt,
      }).expect(200);
    await saveBase(before.priceListId);
    await saveBase(after.priceListId);
    expect((await applyOf(target)).base).toMatchObject({
      generalPriceListId: after.priceListId,
    });
    const res = await call(
      'delete',
      `/prices/${before.priceListId}?updatedAt=${encodeURIComponent(before.updatedAt.toISOString())}`,
    ).expect(409);
    expect(res.body).toMatchObject({
      code: 'LIST_IN_USE_BY_STORES',
      stores: [expect.objectContaining({ storeId: target })],
    });
  });

  it('기간 줄 번호를 보내면 그 줄의 변경으로 기록된다 — 같은 리스트의 기간 둘을 한 번에 고쳐도 엇갈리지 않는다', async () => {
    const store = await addStore('줄번호점');
    await prisma.storeProductList.create({
      data: { storeId: store, productListId: summer, createdBy: by },
    });
    const save = async (periods: object[]) =>
      call('put', `/store-products/${store}`, {
        base: { productListId: standardId },
        periods,
        updatedAt: (await applyOf(store)).updatedAt,
      }).expect(200);
    await save([
      { productListId: summer, startDate: day(10), endDate: day(12) },
      { productListId: summer, startDate: day(20), endDate: day(22) },
    ]);
    const ids = (await applyOf(store)).periods.map((p) => [
      p.productListScheduleId,
      p.startDate,
    ]);
    const idOn = (date: string) => ids.find(([, start]) => start === date)![0];
    // 늦은 줄을 앞에 보내도 번호로 짝짓는다
    await save([
      {
        productListScheduleId: idOn(day(20)),
        productListId: summer,
        startDate: day(20),
        endDate: day(25),
      },
      {
        productListScheduleId: idOn(day(10)),
        productListId: summer,
        startDate: day(10),
        endDate: day(15),
      },
    ]);
    const updates = await prisma.productListScheduleHistory.findMany({
      where: { storeId: store, changeType: 'UPDATE' },
      orderBy: { productListScheduleId: 'asc' },
    });
    expect(
      updates.map((h) => [
        h.productListScheduleId,
        dateOnly(h.startDate),
        dateOnly(h.endDate),
      ]),
    ).toEqual(
      [
        [idOn(day(10)), day(10), day(15)],
        [idOn(day(20)), day(20), day(25)],
      ].sort((a, b) => Number(a[0]) - Number(b[0])),
    );
    // 다른 점포의 줄 번호는 400
    await call('put', `/store-products/${store}`, {
      base: { productListId: standardId },
      periods: [
        {
          productListScheduleId: 2147483647,
          productListId: summer,
          startDate: day(10),
          endDate: day(15),
        },
      ],
      updatedAt: (await applyOf(store)).updatedAt,
    }).expect(400);
  });
});
