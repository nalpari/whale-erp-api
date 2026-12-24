import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminLoginResponseDto } from '../src/auth/dto/admin-login.response.dto';
import { hashPassword } from '../src/auth/password';
import { dateOnly } from '../src/common/date-only';
import type {
  CreatePriceListResponseDto,
  PriceChoicesResponseDto,
  PriceHistoryPageResponseDto,
  PriceListDetailResponseDto,
  PriceListPageResponseDto,
  PriceTableResponseDto,
} from '../src/prices/dto/price.response.dto';
import { SALES_SERVICES } from '../src/prices/price-rules';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays, kstToday } from '../src/staff-members/kst-date';
import { createBp, deleteBaseInfo, deleteBps, freeStoreCode } from './hq-bp';

const PASSWORD = 'Whale-admin-1';
const day = (offset: number) => dateOnly(addDays(kstToday(), offset));
const ONGOING = { startDate: day(-1), endDate: day(1) };

/** 가격 정보 관리 — 일반 · 프로모션 가격 리스트와 가격 변경 이력(/prices)을 실제 DB 로. */
describe('가격 정보 관리 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let otherBpCodeId: number;
  let bm: string;
  let otherBm: string;
  let fm: string;
  let pm: string;
  let americano: number;
  let latte: number;
  let listId: number;
  let standardId: number;
  const accountIds: number[] = [];
  const bpIds: number[] = [];

  const newBp = async () => {
    const bp = await createBp(prisma, {
      data: {
        bpCode: `BP${randomInt(100_000, 999_999)}`,
        accountStatusCode: 'ACTIVE',
      },
    });
    bpIds.push(bp.bpCodeId);
    return bp.bpCodeId;
  };
  const loginAs = async (roleTypeCode: string, bp: number) => {
    const { roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: `${roleTypeCode}000001` },
    });
    const loginId = `pr${randomInt(10_000_000, 99_999_999)}`;
    const { adminAccountId } = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId: bp,
        name: '가격 시험',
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
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: object,
    token = bm,
    bp?: number,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    if (bp) req.set('X-Bp-Code-Id', String(bp));
    return body ? req.send(body) : req;
  };
  const messageOf = (res: { body: unknown }) =>
    JSON.stringify((res.body as { message: unknown }).message);
  const get = async <T>(path: string) =>
    (await call('get', path).expect(200)).body as T;

  const addProduct = async (
    name: string,
    standardPriceAmount: number,
    token = bm,
  ) => {
    const res = await call(
      'post',
      '/products',
      {
        productType: 'SINGLE',
        name,
        taxType: 'TAXABLE',
        standardPriceAmount,
        categoryIds: [],
        badgeIds: [],
        isAllStores: true,
        storeIds: [],
        components: [],
        optionSets: [],
      },
      token,
    ).expect(201);
    return (res.body as { productId: number }).productId;
  };
  const addProductList = async (name: string, productIds: number[]) => {
    const res = await call('post', '/products/lists', { name }).expect(201);
    const { productListId } = res.body as { productListId: number };
    for (const id of productIds)
      await call(
        'put',
        `/products/lists/${productListId}/products/${id}`,
      ).expect(200);
    return productListId;
  };
  const form = (over: object = {}) => ({
    name: '역세권가',
    priceListType: 'GENERAL',
    productListId: listId,
    items: [],
    ...over,
  });
  const promo = (over: object = {}) =>
    form({
      name: '감사제',
      priceListType: 'PROMOTION',
      ...ONGOING,
      ...over,
    });
  const add = async (body: object) =>
    (
      (await call('post', '/prices', body).expect(201))
        .body as CreatePriceListResponseDto
    ).priceListId;
  const detail = (id: number) =>
    get<PriceListDetailResponseDto>(`/prices/${id}`);
  const save = async (id: number, body: object, status = 200) => {
    const { updatedAt } = await detail(id);
    return call('put', `/prices/${id}/items`, {
      updatedAt,
      items: [],
      ...body,
    }).expect(status);
  };
  const rowOf = (d: PriceListDetailResponseDto, productId: number) =>
    d.items.find((i) => i.productId === productId)!;
  const histories = (query = '') =>
    get<PriceHistoryPageResponseDto>(`/prices/histories?${query}`);
  const changes = (h: PriceHistoryPageResponseDto) =>
    h.items.map((i) => [
      i.product.productId,
      i.serviceCode,
      i.beforeAmount,
      i.afterAmount,
    ]);

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const nest = module.createNestApplication<NestExpressApplication>();
    // main.ts 와 같은 본문 제한
    nest.useBodyParser('json', { limit: '500kb' });
    app = nest;
    await app.init();
    prisma = app.get(PrismaService);
    bpCodeId = await newBp();
    otherBpCodeId = await newBp();
    const platform = await prisma.bpCode.findFirstOrThrow({
      where: { isPlatform: true },
    });
    bm = await loginAs('BM', bpCodeId);
    otherBm = await loginAs('BM', otherBpCodeId);
    fm = await loginAs('FM', bpCodeId);
    pm = await loginAs('PM', platform.bpCodeId);
  });

  beforeEach(async () => {
    americano = await addProduct('아메리카노', 3000);
    latte = await addProduct('카페라떼', 4000);
    listId = await addProductList('기본 리스트', [americano, latte]);
    standardId = (
      await prisma.productList.findFirstOrThrow({
        where: { bpCodeId, isStandard: true },
      })
    ).productListId;
  });

  afterEach(async () => {
    await deleteBaseInfo(prisma, bpIds);
    await prisma.store.deleteMany({
      where: { bpCodeId: { in: bpIds }, isHq: false },
    });
  });

  afterAll(async () => {
    if (prisma && accountIds.length) {
      const where = { adminAccountId: { in: accountIds } };
      await prisma.adminLoginLog.deleteMany({ where });
      await prisma.adminSession.deleteMany({ where });
      await prisma.adminAccount.deleteMany({ where });
    }
    if (prisma && bpIds.length)
      await deleteBps(prisma, { where: { bpCodeId: { in: bpIds } } });
    await app?.close();
  });

  describe('권한 · BP', () => {
    it.each([
      '/prices?priceListType=GENERAL',
      '/prices/choices',
      '/prices/histories',
    ])('%s — 가맹 마스터 403, 플랫폼은 BP 를 골라야 한다', async (path) => {
      await call('get', path, undefined, fm).expect(403);
      await call('get', path, undefined, pm).expect(400);
      await call('get', path, undefined, pm, bpCodeId).expect(200);
    });

    it('다른 BP 의 가격 리스트 · 상품 리스트는 404 이고 이력에도 나오지 않는다', async () => {
      const id = await add(
        form({ items: [{ productId: americano, basePriceAmount: 3300 }] }),
      );
      const { updatedAt } = await detail(id);
      const as = (method: 'get' | 'put' | 'delete', path: string, b?: object) =>
        call(method, path, b, otherBm).expect(404);
      await as('get', `/prices/${id}`);
      await as('get', `/prices/choices/${listId}`);
      await as('put', `/prices/${id}/items`, { updatedAt, items: [] });
      await as('put', `/prices/${id}/period`, { updatedAt, ...ONGOING });
      await as('delete', `/prices/${id}`);
      await call('post', '/prices', form(), otherBm).expect(404);
      const other = await call('get', '/prices/histories', undefined, otherBm);
      expect(other.body).toMatchObject({ items: [], total: 0 });
      await call('get', '/prices/2147483648').expect(404);
      await call('get', '/prices/abc').expect(404);
    });
  });

  describe('등록', () => {
    it('일반 — 적은 가격만 줄이 생기고 이력은 빈 칸에서 시작한다', async () => {
      const id = await add(
        form({
          items: [
            { productId: americano, basePriceAmount: 0 },
            { productId: latte, basePriceAmount: null },
          ],
        }),
      );
      const d = await detail(id);
      expect(d).toMatchObject({
        name: '역세권가',
        priceListType: 'GENERAL',
        startDate: null,
        endDate: null,
        promotionStatus: null,
        referencePriceListId: null,
        isEditable: true,
        productList: { productListId: listId, isStandard: false },
        generalPriceLists: [],
        stores: [],
      });
      expect(rowOf(d, americano)).toMatchObject({
        standardPriceAmount: 3000,
        basePriceAmount: 0,
        servicePrices: [],
        updatedByName: '가격 시험',
      });
      expect(rowOf(d, latte)).toMatchObject({
        basePriceAmount: null,
        updatedAt: null,
      });
      expect(
        await prisma.priceListItem.count({ where: { priceListId: id } }),
      ).toBe(1);
      expect(changes(await histories())).toEqual([[americano, null, null, 0]]);
    });

    it('프로모션 — 기간 · 기준가격 · 부가서비스별 가격을 함께 저장한다', async () => {
      const general = await add(form());
      const id = await add(
        promo({
          referencePriceListId: general,
          items: [
            {
              productId: latte,
              basePriceAmount: null,
              servicePrices: [
                { serviceCode: 'KIOSK', priceAmount: 3000 },
                { serviceCode: 'POS', priceAmount: 0 },
              ],
            },
          ],
        }),
      );
      const d = await detail(id);
      expect(d).toMatchObject({
        ...ONGOING,
        promotionStatus: 'ONGOING',
        referencePriceListId: general,
        generalPriceLists: [{ priceListId: general, name: '역세권가' }],
      });
      // 0 원은 무료로 남고, 칸은 SalesService 순서(POS 먼저)로 나온다
      expect(rowOf(d, latte)).toMatchObject({
        basePriceAmount: null,
        servicePrices: [
          { serviceCode: 'POS', priceAmount: 0 },
          { serviceCode: 'KIOSK', priceAmount: 3000 },
        ],
      });
      expect(changes(await histories()).sort()).toEqual([
        [latte, 'KIOSK', null, 3000],
        [latte, 'POS', null, 0],
      ]);
    });

    it('표준 상품 리스트에는 프로모션만 붙는다', async () => {
      const res = await call(
        'post',
        '/prices',
        form({ productListId: standardId }),
      ).expect(400);
      expect(messageOf(res)).toContain('표준 상품 리스트');
      const id = await add(promo({ productListId: standardId }));
      expect((await detail(id)).productList.isStandard).toBe(true);
    });

    it.each<[string, () => object, number, string]>([
      ['이름 빈 값', () => form({ name: ' ' }), 400, '이름을 입력해'],
      ['이름 31자', () => form({ name: '가'.repeat(31) }), 400, '30자'],
      [
        '프로모션에 기간 없음',
        () => promo({ endDate: undefined }),
        400,
        '기간을 입력해',
      ],
      [
        '종료일이 앞섬',
        () => promo({ startDate: day(1), endDate: day(0) }),
        400,
        '시작일 이후',
      ],
      ['일반에 기간', () => form(ONGOING), 400, '기간을 둘 수 없'],
      [
        '일반에 부가서비스별 가격',
        () =>
          form({
            items: [
              {
                productId: americano,
                basePriceAmount: 1,
                servicePrices: [{ serviceCode: 'POS', priceAmount: 1 }],
              },
            ],
          }),
        400,
        '부가서비스별 가격',
      ],
      [
        '음수 가격',
        () => form({ items: [{ productId: americano, basePriceAmount: -1 }] }),
        400,
        '0 이상',
      ],
      [
        '가격 칸 누락 — 비우려면 null 이다',
        () => form({ items: [{ productId: americano }] }),
        400,
        '0 이상',
      ],
      [
        '상품 중복',
        () =>
          form({
            items: [
              { productId: americano, basePriceAmount: 1 },
              { productId: americano, basePriceAmount: 2 },
            ],
          }),
        400,
        '한 번만',
      ],
      [
        '판매용이 아닌 서비스',
        () =>
          promo({
            items: [
              {
                productId: americano,
                basePriceAmount: 1,
                servicePrices: [{ serviceCode: 'PLATFORM', priceAmount: 1 }],
              },
            ],
          }),
        400,
        'serviceCode',
      ],
      [
        '상품 리스트에 없는 상품',
        () => form({ items: [{ productId: 2147483647, basePriceAmount: 1 }] }),
        409,
        '담겨 있지 않은 상품',
      ],
      [
        '없는 상품 리스트',
        () => form({ productListId: 2147483647 }),
        404,
        '상품 리스트',
      ],
    ])('%s', async (_, body, status, message) => {
      const res = await call('post', '/prices', body()).expect(status);
      expect(messageOf(res)).toContain(message);
      expect(await prisma.priceList.count({ where: { bpCodeId } })).toBe(0);
    });

    it('기준가격은 같은 상품 리스트의 일반 가격 리스트만, 일반에는 둘 수 없다', async () => {
      const general = await add(form());
      const otherList = await addProductList('다른 리스트', [americano]);
      const elsewhere = await add(form({ productListId: otherList }));
      const promotion = await add(promo());
      for (const referencePriceListId of [elsewhere, promotion, 2147483647])
        await call('post', '/prices', promo({ referencePriceListId })).expect(
          409,
        );
      await call(
        'post',
        '/prices',
        form({ referencePriceListId: general }),
      ).expect(400);
    });
  });

  describe('가격 저장', () => {
    it('보낸 상품만 바뀌고 바뀐 칸마다 이력이 남는다', async () => {
      const id = await add(
        promo({
          items: [
            {
              productId: americano,
              basePriceAmount: 2500,
              servicePrices: [
                { serviceCode: 'POS', priceAmount: 2400 },
                { serviceCode: 'KIOSK', priceAmount: 2300 },
              ],
            },
            { productId: latte, basePriceAmount: 3500 },
          ],
        }),
      );
      const before = await detail(id);
      const res = await save(id, {
        items: [
          {
            productId: americano,
            basePriceAmount: null,
            servicePrices: [{ serviceCode: 'KIOSK', priceAmount: 2300 }],
          },
        ],
      });
      const after = await detail(id);
      expect(res.body).toEqual({ updatedAt: after.updatedAt });
      expect(rowOf(after, americano)).toMatchObject({
        basePriceAmount: null,
        servicePrices: [{ serviceCode: 'KIOSK', priceAmount: 2300 }],
      });
      expect(rowOf(after, latte)).toEqual(rowOf(before, latte));
      const h = await histories(`priceListId=${id}`);
      expect(h.total).toBe(6);
      expect(changes(h).slice(0, 2)).toEqual(
        expect.arrayContaining([
          [americano, null, 2500, null],
          [americano, 'POS', 2400, null],
        ]),
      );
    });

    it('servicePrices 를 빼면 부가서비스 칸은 그대로다', async () => {
      const servicePrices = [{ serviceCode: 'POS', priceAmount: 2400 }];
      const id = await add(
        promo({
          items: [
            { productId: americano, basePriceAmount: 2500, servicePrices },
          ],
        }),
      );
      await save(id, {
        items: [{ productId: americano, basePriceAmount: 2600 }],
      });
      expect(rowOf(await detail(id), americano)).toMatchObject({
        basePriceAmount: 2600,
        servicePrices,
      });
    });

    it('바뀐 것이 없으면 수정일시도 이력도 그대로다', async () => {
      const items = [{ productId: americano, basePriceAmount: 3300 }];
      const id = await add(form({ items }));
      const { updatedAt } = await detail(id);
      const res = await save(id, { items });
      expect(res.body).toEqual({ updatedAt });
      expect((await histories()).total).toBe(1);
    });

    it('낡은 화면은 409 이고 아무것도 바꾸지 않는다', async () => {
      const id = await add(form());
      const { updatedAt } = await detail(id);
      const item = { productId: americano, basePriceAmount: 3300 };
      await save(id, { items: [item] });
      await call('put', `/prices/${id}/items`, {
        updatedAt,
        items: [{ ...item, basePriceAmount: 9 }],
      }).expect(409);
      await call(
        'delete',
        `/prices/${id}?updatedAt=${encodeURIComponent(String(updatedAt))}`,
      ).expect(409);
      expect(rowOf(await detail(id), americano).basePriceAmount).toBe(3300);
    });

    it('동시에 저장하면 하나만 된다', async () => {
      const id = await add(form());
      const { updatedAt } = await detail(id);
      const results = await Promise.all(
        [1, 2, 3].map((n) =>
          call('put', `/prices/${id}/items`, {
            updatedAt,
            items: [{ productId: americano, basePriceAmount: n }],
          }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect((await histories()).total).toBe(1);
    });

    it('기준가격만 바꿔도 저장되고, 빼면 그대로, null 은 표준가격이다', async () => {
      const general = await add(form());
      const id = await add(promo());
      const refOf = async () => (await detail(id)).referencePriceListId;
      await save(id, { referencePriceListId: general });
      expect(await refOf()).toBe(general);
      await save(id, {
        items: [{ productId: americano, basePriceAmount: 1 }],
      });
      expect(await refOf()).toBe(general);
      await save(id, { referencePriceListId: null });
      expect(await refOf()).toBeNull();
      await save(general, { referencePriceListId: id }, 400);
    });

    it('상품 리스트에서 뺀 상품은 409, 새로 담은 상품은 빈 칸 줄로 보인다', async () => {
      const id = await add(form());
      const mocha = await addProduct('모카', 5000);
      await call('put', `/products/lists/${listId}/products/${mocha}`).expect(
        200,
      );
      await call(
        'delete',
        `/products/lists/${listId}/products/${latte}`,
      ).expect(200);
      expect(
        (await detail(id)).items.map((i) => [i.productId, i.basePriceAmount]),
      ).toEqual([
        [americano, null],
        [mocha, null],
      ]);
      await save(
        id,
        { items: [{ productId: latte, basePriceAmount: 1 }] },
        409,
      );
    });
  });

  describe('기간', () => {
    it('저장하면 상태를 다시 세고, 끝난 프로모션은 가격도 기간도 고칠 수 없다', async () => {
      const id = await add(promo({ startDate: day(1), endDate: day(2) }));
      const period = async (body: object, status = 200) => {
        const { updatedAt } = await detail(id);
        return call('put', `/prices/${id}/period`, {
          updatedAt,
          ...body,
        }).expect(status);
      };
      expect((await detail(id)).promotionStatus).toBe('SCHEDULED');
      await period({ startDate: day(0), endDate: day(0) });
      expect((await detail(id)).promotionStatus).toBe('ONGOING');
      await period({ startDate: day(1), endDate: day(0) }, 400);
      await period({ startDate: day(1) }, 400);
      await period({ startDate: day(-2), endDate: day(-1) });
      expect(await detail(id)).toMatchObject({
        promotionStatus: 'ENDED',
        isEditable: false,
      });
      const ended = '기간이 끝난 프로모션은 고칠 수 없습니다';
      expect(messageOf(await period(ONGOING, 409))).toContain(ended);
      expect(messageOf(await save(id, {}, 409))).toContain(ended);
      await call('delete', `/prices/${id}`).expect(204);
    });

    it('같은 기간을 다시 저장하면 수정일시가 그대로다', async () => {
      const id = await add(promo());
      const { updatedAt } = await detail(id);
      const res = await call('put', `/prices/${id}/period`, {
        updatedAt,
        ...ONGOING,
      }).expect(200);
      expect(res.body).toEqual({ updatedAt });
      expect((await detail(id)).updatedAt).toBe(updatedAt);
    });

    it('일반 가격 리스트에는 기간이 없다', async () => {
      const id = await add(form());
      const { updatedAt } = await detail(id);
      await call('put', `/prices/${id}/period`, {
        updatedAt,
        ...ONGOING,
      }).expect(400);
    });
  });

  describe('변경 이력 기록 (2026-12-24)', () => {
    const listHistory = (priceListId: number) =>
      prisma.priceListHistory.findMany({
        where: { priceListId },
        orderBy: { priceListHistoryId: 'asc' },
        select: {
          changeType: true,
          fieldName: true,
          beforeValue: true,
          afterValue: true,
          priceListName: true,
          changeBatchId: true,
          changedBy: true,
        },
      });
    const triples = (rows: Awaited<ReturnType<typeof listHistory>>) =>
      rows.map((r) => [r.changeType, r.fieldName, r.beforeValue, r.afterValue]);

    it('등록은 칸마다 한 줄, 첫 가격은 같은 묶음의 등록 줄 — 이름은 그 시각 값', async () => {
      const general = await add(form());
      const id = await add(
        promo({
          referencePriceListId: general,
          items: [{ productId: latte, basePriceAmount: 3500 }],
        }),
      );
      const created = await listHistory(id);
      expect(triples(created)).toEqual([
        ['CREATE', 'name', null, '감사제'],
        ['CREATE', 'price_list_type', null, 'PROMOTION'],
        ['CREATE', 'product_list_id', null, String(listId)],
        ['CREATE', 'start_date', null, ONGOING.startDate],
        ['CREATE', 'end_date', null, ONGOING.endDate],
        ['CREATE', 'reference_price_list_id', null, String(general)],
      ]);
      const [{ changeBatchId, changedBy }] = created;
      expect(new Set(created.map((r) => r.changeBatchId)).size).toBe(1);
      // bm 이 맨 먼저 로그인한 계정이다
      expect(changedBy).toBe(accountIds[0]);
      expect(
        await prisma.priceChangeHistory.findMany({
          where: { priceListId: id },
          select: {
            changeType: true,
            changeBatchId: true,
            productName: true,
            priceListName: true,
            beforeAmount: true,
            afterAmount: true,
          },
        }),
      ).toEqual([
        {
          changeType: 'CREATE',
          changeBatchId,
          productName: '카페라떼',
          priceListName: '감사제',
          beforeAmount: null,
          afterAmount: 3500,
        },
      ]);
      // 기존 「가격 변경 이력」 화면에는 가격 리스트 등록 가격은 나오고, 상품 등록의 첫 표준가격은 나오지 않는다
      expect(changes(await histories())).toEqual([[latte, null, null, 3500]]);
    });

    it('이관 줄은 표준가격 · 가격 리스트 가격 · 부가서비스 가격 모두 화면에 나오지 않는다', async () => {
      const id = await add(promo());
      const batch = randomUUID();
      const migrated = {
        changeType: 'MIGRATION' as const,
        changeBatchId: batch,
        productName: '아메리카노',
        productId: americano,
      };
      await prisma.priceChangeHistory.createMany({
        data: [
          { ...migrated, afterAmount: 3000 },
          {
            ...migrated,
            priceListId: id,
            priceListName: '감사제',
            afterAmount: 2500,
          },
          {
            ...migrated,
            priceListId: id,
            priceListName: '감사제',
            serviceCode: 'POS',
            afterAmount: 2400,
          },
        ],
      });
      expect((await histories()).total).toBe(0);
      expect((await histories(`priceListId=${id}`)).total).toBe(0);
    });

    it('기간 · 기준가격 변경은 바뀐 칸만, 가격 저장 줄과 같은 묶음', async () => {
      const general = await add(form());
      const id = await add(promo());
      const before = await detail(id);
      await call('put', `/prices/${id}/period`, {
        updatedAt: before.updatedAt,
        startDate: ONGOING.startDate,
        endDate: day(5),
      }).expect(200);
      await save(id, {
        referencePriceListId: general,
        items: [{ productId: americano, basePriceAmount: 2900 }],
      });
      const rows = (await listHistory(id)).filter(
        (r) => r.changeType === 'UPDATE',
      );
      expect(triples(rows)).toEqual([
        ['UPDATE', 'end_date', ONGOING.endDate, day(5)],
        ['UPDATE', 'reference_price_list_id', null, String(general)],
      ]);
      const price = await prisma.priceChangeHistory.findFirstOrThrow({
        where: { priceListId: id, changeType: 'UPDATE' },
      });
      expect(price.changeBatchId).toBe(rows[1].changeBatchId);
      expect(price.changeBatchId).not.toBe(rows[0].changeBatchId);
    });

    it('삭제는 사건 한 줄, 기준가격으로 쓰던 프로모션은 기준가격을 비운 줄', async () => {
      const general = await add(form());
      const id = await add(promo({ referencePriceListId: general }));
      await call('delete', `/prices/${general}`).expect(204);
      expect(triples(await listHistory(general)).at(-1)).toEqual([
        'DELETE',
        null,
        null,
        null,
      ]);
      const cleared = (await listHistory(id)).at(-1)!;
      expect(triples([cleared])).toEqual([
        ['UPDATE', 'reference_price_list_id', String(general), null],
      ]);
      const deleted = (await listHistory(general)).at(-1)!;
      expect(cleared.changeBatchId).toBe(deleted.changeBatchId);
    });

    it('지운 리스트를 기준가격으로 쓰지 않던 프로모션에는 줄이 생기지 않는다', async () => {
      const general = await add(form());
      const other = await add(form({ name: '다른 일반' }));
      const untouched = await add(
        promo({ name: '다른 감사제', referencePriceListId: other }),
      );
      const before = (await listHistory(untouched)).length;
      await call('delete', `/prices/${general}`).expect(204);
      expect(await listHistory(untouched)).toHaveLength(before);
    });

    it('상품 리스트를 지우면 살아 있는 가격 리스트마다 기준가격 비움 · 삭제 줄이 한 묶음', async () => {
      const general = await add(form());
      const promotion = await add(promo({ referencePriceListId: general }));
      const gone = await add(form({ name: '먼저 지운 리스트' }));
      await call('delete', `/prices/${gone}`).expect(204);
      await call('delete', `/products/lists/${listId}`).expect(204);
      const promoRows = await listHistory(promotion);
      expect(triples(promoRows.slice(-2))).toEqual([
        ['UPDATE', 'reference_price_list_id', String(general), null],
        ['DELETE', null, null, null],
      ]);
      const generalDeleted = (await listHistory(general)).at(-1)!;
      expect(triples([generalDeleted])).toEqual([['DELETE', null, null, null]]);
      expect(
        new Set(
          [...promoRows.slice(-2), generalDeleted].map((r) => r.changeBatchId),
        ).size,
      ).toBe(1);
      // 이미 지운 리스트는 삭제 줄이 하나뿐이다
      const goneRows = await listHistory(gone);
      expect(goneRows.filter((r) => r.changeType === 'DELETE')).toHaveLength(1);
      expect(goneRows.at(-1)!.changeBatchId).not.toBe(
        generalDeleted.changeBatchId,
      );
    });
  });

  it('삭제 — 고른 점포의 선택과 기준가격이 풀리고 이력은 남는다', async () => {
    const general = await add(
      form({ items: [{ productId: americano, basePriceAmount: 3300 }] }),
    );
    const promotion = await add(promo({ referencePriceListId: general }));
    const store = await prisma.store.create({
      data: {
        storeCode: await freeStoreCode(prisma),
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name: '을지로점',
        storeStatusCode: 'CLOSED',
        closedDate: new Date(),
      },
    });
    const dates = { startDate: new Date(day(0)), endDate: new Date(day(1)) };
    const schedule = {
      storeId: store.storeId,
      productListId: listId,
      generalPriceListId: general,
      promotionPriceListId: promotion,
      createdBy: accountIds[0],
    };
    await prisma.productListSchedule.createMany({
      data: [
        { ...schedule, listRole: 'DEFAULT' },
        { ...schedule, listRole: 'PERIOD', ...dates },
      ],
    });
    expect((await detail(general)).stores).toEqual([
      { storeId: store.storeId, name: '을지로점', isClosed: true },
    ]);
    const path = '/prices?priceListType=GENERAL';
    expect(
      (await get<PriceListPageResponseDto>(path)).items[0].storeCount,
    ).toBe(1);

    await call('delete', `/prices/${general}`).expect(204);
    await call('get', `/prices/${general}`).expect(404);
    await call('delete', `/prices/${general}`).expect(404);
    const rows = await prisma.productListSchedule.findMany({
      where: { storeId: store.storeId },
    });
    expect(
      rows.map((r) => [r.generalPriceListId, r.promotionPriceListId]),
    ).toEqual([
      [null, promotion],
      [null, promotion],
    ]);
    expect(await detail(promotion)).toMatchObject({
      referencePriceListId: null,
      generalPriceLists: [],
    });
    expect((await histories()).items[0].priceList).toEqual({
      priceListId: general,
      name: '역세권가',
      isDeleted: true,
    });
    expect((await get<PriceListPageResponseDto>(path)).counts).toEqual({
      general: 0,
      promotion: 1,
    });
    // 지운 일반 리스트는 기준가격으로 다시 고를 수 없다
    await call(
      'post',
      '/prices',
      promo({ referencePriceListId: general }),
    ).expect(409);
    await save(promotion, { referencePriceListId: general }, 409);
    // 프로모션을 지우면 점포의 프로모션 선택도 풀린다
    await call('delete', `/prices/${promotion}`).expect(204);
    expect(
      (
        await prisma.productListSchedule.findMany({
          where: { storeId: store.storeId },
        })
      ).map((r) => [r.generalPriceListId, r.promotionPriceListId]),
    ).toEqual([
      [null, null],
      [null, null],
    ]);
    // 이력 필터의 선택칸에는 지운 리스트도 나온다
    expect(
      (await get<PriceChoicesResponseDto>('/prices/choices')).priceLists,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ priceListId: general, isDeleted: true }),
        expect.objectContaining({ priceListId: promotion, isDeleted: true }),
      ]),
    );
  });

  it('가격이 있는 상품을 상품 리스트에서 빼면 열어 둔 가격 화면은 409', async () => {
    const id = await add(
      form({ items: [{ productId: latte, basePriceAmount: 4100 }] }),
    );
    const { updatedAt } = await detail(id);
    await call('delete', `/products/lists/${listId}/products/${latte}`).expect(
      200,
    );
    await call('put', `/prices/${id}/items`, {
      updatedAt,
      items: [{ productId: americano, basePriceAmount: 3100 }],
    }).expect(409);
  });

  it('지운 가격 리스트에는 상품을 빼도 이력이 더 생기지 않는다', async () => {
    const item = { productId: americano, basePriceAmount: 3300 };
    const gone = await add(form({ items: [item] }));
    const live = await add(form({ items: [item] }));
    await call('delete', `/prices/${gone}`).expect(204);
    await call(
      'delete',
      `/products/lists/${listId}/products/${americano}`,
    ).expect(200);
    expect(changes(await histories(`priceListId=${gone}`))).toHaveLength(1);
    expect(changes(await histories(`priceListId=${live}`))).toEqual([
      [americano, null, 3300, null],
      [americano, null, null, 3300],
    ]);
    // 지운 가격 리스트에 줄이 남아 있어도 상품은 지워진다(RESTRICT)
    await call('delete', `/products/${americano}`).expect(204);
  });

  it('상품 1,000개의 모든 칸을 한 번에 저장하고 1,001개는 400', async () => {
    const createdBy = accountIds[0];
    const products = await prisma.product.createManyAndReturn({
      data: Array.from({ length: 1001 }, (_, i) => ({
        bpCodeId,
        productCode: `PD${900_000 + i}`,
        name: `대량 ${i}`,
        productType: 'SINGLE' as const,
        taxType: 'TAXABLE' as const,
        standardPriceAmount: 1000,
        createdBy,
      })),
      select: { productId: true },
    });
    await prisma.productListItem.createMany({
      data: products.map((p) => ({ ...p, productListId: listId, createdBy })),
    });
    const items = products.map((p) => ({
      ...p,
      basePriceAmount: 900,
      servicePrices: SALES_SERVICES.map((serviceCode) => ({
        serviceCode,
        priceAmount: 800,
      })),
    }));
    const id = await add(promo());
    expect(messageOf(await save(id, { items }, 400))).toContain('1,000개');
    await save(id, { items: items.slice(0, 1000) });
    expect((await histories(`priceListId=${id}`)).total).toBe(6000);
    const saved = (await detail(id)).items.filter(
      (i) => i.basePriceAmount === 900,
    );
    expect(saved).toHaveLength(1000);
    expect(saved.every((i) => i.servicePrices.length === 5)).toBe(true);
  }, 60_000);

  describe('조회', () => {
    it('목록 — 유형 · 이름 · 상품 리스트 · 상태로 거르고 최근 등록이 위다', async () => {
      const first = await add(form({ name: '역세권 가격' }));
      const second = await add(form({ name: '상권 특가' }));
      const past = await add(
        promo({ startDate: day(-3), endDate: day(-2), name: '지난 것' }),
      );
      const now = await add(promo({ productListId: standardId }));
      const next = await add(promo({ startDate: day(1), endDate: day(2) }));
      const ids = async (query: string) =>
        (await get<PriceListPageResponseDto>(`/prices?${query}`)).items.map(
          (i) => i.priceListId,
        );
      expect(await ids('priceListType=GENERAL')).toEqual([second, first]);
      expect(await ids('priceListType=GENERAL&keyword=역세권가')).toEqual([
        first,
      ]);
      const P = 'priceListType=PROMOTION';
      expect(await ids(P)).toEqual([next, now, past]);
      expect(await ids(`${P}&promotionStatuses=ENDED`)).toEqual([past]);
      expect(
        await ids(`${P}&promotionStatuses=ONGOING&promotionStatuses=SCHEDULED`),
      ).toEqual([next, now]);
      expect(await ids(`${P}&productListId=${standardId}`)).toEqual([now]);
      expect(
        await get<PriceListPageResponseDto>('/prices?priceListType=GENERAL'),
      ).toMatchObject({
        total: 2,
        counts: { general: 2, promotion: 3 },
        items: [
          { productCount: 2, storeCount: 0, updatedByName: '가격 시험' },
          {},
        ],
      });
      // 오늘 시작 · 오늘 끝은 진행 중이다 — 상세의 상태와 같은 판정
      const startsToday = await add(
        promo({ startDate: day(0), endDate: day(2) }),
      );
      const endsToday = await add(
        promo({ startDate: day(-2), endDate: day(0) }),
      );
      expect(await ids(`${P}&promotionStatuses=ONGOING`)).toEqual([
        endsToday,
        startsToday,
        now,
      ]);
      expect(await ids(`${P}&promotionStatuses=SCHEDULED`)).toEqual([next]);
      expect(await ids(`${P}&promotionStatuses=ENDED`)).toEqual([past]);
      expect((await detail(endsToday)).promotionStatus).toBe('ONGOING');
      await call('get', '/prices').expect(400);
      await call('get', `/prices?${P}&promotionStatuses=NOPE`).expect(400);
    });

    it('등록 화면 — 상품 리스트 후보와 고른 리스트의 상품 · 일반 가격', async () => {
      const general = await add(
        form({ items: [{ productId: americano, basePriceAmount: 3300 }] }),
      );
      await add(promo());
      const choices = await get<PriceChoicesResponseDto>('/prices/choices');
      expect(choices.productLists).toEqual([
        {
          productListId: standardId,
          name: '표준 상품 리스트',
          isStandard: true,
          isActive: true,
          productCount: 2,
        },
        {
          productListId: listId,
          name: '기본 리스트',
          isStandard: false,
          isActive: false,
          productCount: 2,
        },
      ]);
      expect(choices.priceLists.map((p) => p.name)).toEqual([
        '감사제',
        '역세권가',
      ]);
      const table = await get<PriceTableResponseDto>(
        `/prices/choices/${listId}`,
      );
      expect(table).toEqual({
        products: [
          expect.objectContaining({
            productId: americano,
            standardPriceAmount: 3000,
          }),
          expect.objectContaining({ productId: latte }),
        ],
        generalPriceLists: [
          {
            priceListId: general,
            name: '역세권가',
            prices: [{ productId: americano, basePriceAmount: 3300 }],
          },
        ],
      });
      await call('get', '/prices/choices/2147483647').expect(404);
    });

    it('이력 — 표준가격 변경도 나오고 종류 · 상품 · 리스트 · 기간으로 거른다', async () => {
      const general = await add(
        form({ items: [{ productId: americano, basePriceAmount: 3300 }] }),
      );
      await add(
        promo({ items: [{ productId: latte, basePriceAmount: 3500 }] }),
      );
      await prisma.priceChangeHistory.create({
        data: {
          changeType: 'UPDATE',
          changeBatchId: randomUUID(),
          productId: latte,
          productName: '라떼',
          beforeAmount: 3900,
          afterAmount: 4000,
          changedBy: accountIds[0],
          // 한국 1월 2일 0시 30분
          changedAt: new Date('2026-01-01T15:30:00Z'),
        },
      });
      const kinds = async (query = '') =>
        (await histories(query)).items.map((i) => i.priceKind);
      expect(await kinds()).toEqual(['PROMOTION', 'GENERAL', 'STANDARD']);
      expect(await kinds('priceKinds=STANDARD&priceKinds=GENERAL')).toEqual([
        'GENERAL',
        'STANDARD',
      ]);
      expect(await kinds('keyword=라떼')).toEqual(['PROMOTION', 'STANDARD']);
      expect(await kinds(`priceListId=${general}`)).toEqual(['GENERAL']);
      expect(await kinds('from=2026-01-02&to=2026-01-02')).toEqual([
        'STANDARD',
      ]);
      expect(await kinds('to=2026-01-01')).toEqual([]);
      const page = await histories('pageSize=50&page=2');
      expect(page).toEqual({ items: [], total: 3 });
      expect((await histories('priceKinds=STANDARD')).items[0]).toMatchObject({
        product: { productId: latte, name: '카페라떼' },
        priceList: null,
        serviceCode: null,
        beforeAmount: 3900,
        afterAmount: 4000,
        changedByName: '가격 시험',
      });
      await call('get', '/prices/histories?from=2026-02-30').expect(400);
      await call(
        'get',
        '/prices/histories?from=2026-01-03&to=2026-01-02',
      ).expect(400);
    });
  });
});
