import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminLoginResponseDto } from '../src/auth/dto/admin-login.response.dto';
import { hashPassword } from '../src/auth/password';
import type {
  OptionProductDetailResponseDto,
  OptionProductListResponseDto,
} from '../src/option-products/dto/option-product.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import type {
  ProductListDetailResponseDto,
  ProductListPageResponseDto,
} from '../src/products/dto/product-list.response.dto';
import type {
  CreateProductResponseDto,
  ProductChoicesResponseDto,
  ProductDetailResponseDto,
  ProductImageResponseDto,
  ProductPageResponseDto,
} from '../src/products/dto/product.response.dto';
import { STORAGE } from '../src/storage/storage.module';
import { createBp, deleteBaseInfo, deleteBps } from './hq-bp';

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

const PASSWORD = 'Whale-admin-1';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16),
]);

/**
 * 상품 정보 관리 — 단위 상품(/products) · 상품 리스트(/products/lists)를 실제 DB 로. 옵션 상품 · 뱃지가 쓰는 상품을 세고
 * 막는 것, 점포 등록이 넣는 기본 노출 줄도 여기서 본다.
 */
describe('상품 정보 관리 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let otherBpCodeId: number;
  let hqStoreId: number;
  let bm: string;
  let otherBm: string;
  let fm: string;
  let pm: string;
  let by: number;
  const accountIds: number[] = [];
  const bpIds: number[] = [];
  const storage = {
    put: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
    downloadUrl: jest.fn((key: string) => Promise.resolve(`https://f/${key}`)),
    thumbnailUrl: jest.fn((key: string) => Promise.resolve(`https://t/${key}`)),
  };

  const newBp = async () => {
    const bp = await createBp(prisma, {
      data: {
        bpCode: `BP${randomInt(100_000, 999_999)}`,
        accountStatusCode: 'ACTIVE',
      },
    });
    bpIds.push(bp.bpCodeId);
    return bp;
  };

  const loginAs = async (roleTypeCode: string, bp: number) => {
    const { roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: `${roleTypeCode}000001` },
    });
    const loginId = `pd${randomInt(10_000_000, 99_999_999)}`;
    const { adminAccountId } = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId: bp,
        name: '상품 시험',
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

  const form = (name: string, over: object = {}) => ({
    productType: 'SINGLE',
    name,
    description: `${name} 설명`,
    taxType: 'TAXABLE',
    standardPriceAmount: 3000,
    categoryIds: [],
    badgeIds: [],
    isAllStores: true,
    storeIds: [],
    components: [],
    optionSets: [],
    ...over,
  });
  const add = async (name: string, over: object = {}, token = bm) =>
    (await call('post', '/products', form(name, over), token).expect(201))
      .body as CreateProductResponseDto;
  const detail = async (id: number) =>
    (await call('get', `/products/${id}`).expect(200))
      .body as ProductDetailResponseDto;
  const setForm = (s: ProductDetailResponseDto['optionSets'][number]) => ({
    productOptionSetId: s.productOptionSetId,
    name: s.name,
    isRequired: s.isRequired,
    isMultiple: s.isMultiple,
    isActive: s.isActive,
    options: s.options.map((o) => ({
      optionProductId: o.optionProductId,
      extraPriceAmount: o.extraPriceAmount,
      maxQuantity: o.maxQuantity,
      defaultQuantity: o.defaultQuantity,
      isDefault: o.isDefault,
      isActive: o.isActive,
    })),
  });
  /** 상세를 그대로 돌려보내는 수정 몸통 */
  const formOf = (d: ProductDetailResponseDto, over: object = {}) => ({
    productType: d.productType,
    name: d.name,
    nameEn: d.nameEn,
    description: d.description,
    taxType: d.taxType,
    standardPriceAmount: d.standardPriceAmount,
    categoryIds: d.categories.map((c) => c.categoryId),
    badgeIds: d.badges.map((b) => b.productBadgeId),
    isAllStores: d.isAllStores,
    storeIds: d.stores.map((s) => s.storeId),
    components: d.components.map((c) => ({
      productComponentId: c.productComponentId,
      componentProductId: c.componentProductId,
      optionSets: c.optionSets.map(setForm),
    })),
    optionSets: d.optionSets.map(setForm),
    updatedAt: d.updatedAt,
    ...over,
  });
  const save = async (id: number, status: number, over: object = {}) =>
    call('put', `/products/${id}`, formOf(await detail(id), over)).expect(
      status,
    );
  const addStore = async (name: string, token = bm) => {
    const body = { storeTypeCode: 'DIRECT', name };
    const res = await call('post', '/stores', body, token).expect(201);
    return (res.body as { storeId: number }).storeId;
  };
  const addOption = async (
    name: string,
    extraPriceAmount = 500,
    token = bm,
  ) => {
    const body = { name, extraPriceAmount };
    const res = await call('post', '/option-products', body, token).expect(201);
    return (res.body as { optionProductId: number }).optionProductId;
  };
  const optionSet = (name: string, options: object[], over: object = {}) => ({
    name,
    isRequired: false,
    isMultiple: true,
    options,
    ...over,
  });
  const standardCategoryListId = async () =>
    (
      await prisma.categoryList.findFirstOrThrow({
        where: { bpCodeId, isStandard: true },
      })
    ).categoryListId;
  const addCategory = async (
    name: string,
    over: { parentCategoryId?: number; isActive?: boolean } = {},
    listId?: number,
  ) =>
    (
      await prisma.category.create({
        data: {
          categoryListId: listId ?? (await standardCategoryListId()),
          depth: over.parentCategoryId ? 2 : 1,
          categoryCode: `SC${randomInt(1000, 9999)}`,
          name,
          displayOrder: 1,
          createdBy: by,
          ...over,
        },
      })
    ).categoryId;
  const addCategoryList = async (productListId: number, name: string) =>
    (
      await prisma.categoryList.create({
        data: {
          bpCodeId,
          productListId,
          categoryListCode: `CT${randomInt(900_000, 999_999)}`,
          name,
          createdBy: by,
        },
      })
    ).categoryListId;
  const closeStore = (storeId: number) =>
    prisma.store.update({
      where: { storeId },
      data: { storeStatusCode: 'CLOSED', closedDate: new Date() },
    });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(STORAGE)
      .useValue(storage)
      .compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    ({ bpCodeId, hqStoreId } = await newBp());
    ({ bpCodeId: otherBpCodeId } = await newBp());
    const platform = await prisma.bpCode.findFirstOrThrow({
      where: { isPlatform: true },
    });
    bm = await loginAs('BM', bpCodeId);
    [by] = accountIds;
    otherBm = await loginAs('BM', otherBpCodeId);
    fm = await loginAs('FM', bpCodeId);
    pm = await loginAs('PM', platform.bpCodeId);
  });

  afterAll(async () => {
    if (prisma && bpIds.length) {
      const where = { bpCodeId: { in: bpIds } };
      await deleteBaseInfo(prisma, bpIds);
      await prisma.optionProductFavorite.deleteMany({ where });
      await prisma.optionProduct.deleteMany({ where });
      await prisma.productBadge.deleteMany({ where });
      const store = { ...where, isHq: false };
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
    if (prisma && bpIds.length)
      await deleteBps(prisma, { where: { bpCodeId: { in: bpIds } } });
    await app?.close();
  });

  describe('권한 · BP', () => {
    it.each(['/products', '/products/lists', '/products/choices'])(
      '%s — 가맹 마스터 403, 플랫폼은 BP 를 골라야 한다',
      async (path) => {
        await call('get', path, undefined, fm).expect(403);
        await call('get', path, undefined, pm).expect(400);
        await call('get', path, undefined, pm, bpCodeId).expect(200);
      },
    );

    it('다른 BP 의 상품 · 표준 상품 리스트 · 범위 밖 ID 는 404', async () => {
      const { productId } = await add('남의 것', {}, otherBm);
      const path = `/products/${productId}`;
      await call('get', path).expect(404);
      await call('delete', path).expect(404);
      await call('patch', `${path}/active`, { isActive: true }).expect(404);
      await call('get', '/products/9999999999').expect(404);
      await call('get', '/products/lists/9999999999').expect(404);
      const { productListId } = await prisma.productList.findFirstOrThrow({
        where: { bpCodeId: otherBpCodeId, isStandard: true },
      });
      const standard = `/products/lists/${productListId}`;
      await call('get', standard, undefined, otherBm).expect(404);
      await call('delete', standard, undefined, otherBm).expect(404);
    });

    it('다른 BP 의 옵션 · 뱃지 · 단일 상품은 고를 수 없고 선택지에도 없다', async () => {
      const optionProductId = await addOption('남의 옵션', 500, otherBm);
      const badge = { name: '남의 뱃지', color: '#00875f' };
      const res = await call('post', '/product-badges', badge, otherBm).expect(
        201,
      );
      const { productBadgeId } = res.body as { productBadgeId: number };
      const { productId } = await add('남의 단일', {}, otherBm);
      const storeId = await addStore('남의 선택지 점포', otherBm);
      for (const over of [
        { optionSets: [optionSet('추가', [{ optionProductId }])] },
        { badgeIds: [productBadgeId] },
        {
          productType: 'SET',
          components: [{ componentProductId: productId, optionSets: [] }],
        },
      ])
        await call('post', '/products', form('x', over)).expect(400);
      const choices = (await call('get', '/products/choices').expect(200))
        .body as ProductChoicesResponseDto;
      expect(choices.optionProducts.map((o) => o.name)).not.toContain(
        '남의 옵션',
      );
      expect(choices.badges.map((b) => b.name)).not.toContain('남의 뱃지');
      expect(choices.stores.map((s) => s.storeId)).not.toContain(storeId);
    });

    it('다른 BP 의 상품 이미지는 올리지도 빼지도 못한다', async () => {
      const { productId } = await add('남의 이미지', {}, otherBm);
      const path = `/products/${productId}/image`;
      storage.put.mockClear();
      await call('put', path).attach('file', PNG, 'a.png').expect(404);
      await call('delete', path).expect(404);
      expect(storage.put).not.toHaveBeenCalled();
    });
  });

  describe('등록 · 채번 · 삭제', () => {
    it('동시에 등록해도 코드가 겹치지 않고, 비활성으로 표준 상품 리스트에 담긴다', async () => {
      const names = ['아메리카노', '카페라떼', '콜드브루'];
      const made = await Promise.all(names.map((name) => add(name)));
      expect(made.map((m) => m.productCode).sort()).toEqual([
        'PD000001',
        'PD000002',
        'PD000003',
      ]);
      expect(await detail(made[0].productId)).toMatchObject({
        isActive: false,
        firstActivatedAt: null,
        isDeletable: true,
        isUnassigned: true,
        productLists: [],
        createdByName: '상품 시험',
      });
      const standard = { bpCodeId, isStandard: true };
      expect(
        await prisma.productListItem.count({
          where: { productList: standard },
        }),
      ).toBe(3);
      expect(await prisma.productList.count({ where: standard })).toBe(1);
    });

    it('지운 코드는 다시 쓰지 않는다 — 활성화한 적이 있으면 지우지 못한다', async () => {
      const gone = await add('지울 상품');
      await save(gone.productId, 200, { standardPriceAmount: 1 });
      await call('delete', `/products/${gone.productId}`).expect(204);
      await call('get', `/products/${gone.productId}`).expect(404);
      const next = await add('다음 상품');
      expect(next.productCode > gone.productCode).toBe(true);

      const path = `/products/${next.productId}`;
      await call('patch', `${path}/active`, { isActive: true }).expect(200);
      await call('patch', `${path}/active`, { isActive: false }).expect(200);
      const first = await detail(next.productId);
      expect(first.isDeletable).toBe(false);
      await call('patch', `${path}/active`, { isActive: true }).expect(200);
      expect((await detail(next.productId)).firstActivatedAt).toBe(
        first.firstActivatedAt,
      );
      expect(messageOf(await call('delete', path).expect(409))).toContain(
        '판매한 적이 있는 상품은 삭제할 수 없습니다. 비활성으로 바꿔 주세요.',
      );
    });

    it('입력 검사 — 빈 이름 · 상품소개 51자 · 음수 가격 · 뱃지 4개 · 모르는 칸은 400', async () => {
      const ValidationMessages = [
        [{ name: ' ' }, '상품명을 입력해 주세요.'],
        [{ description: '가'.repeat(51) }, '상품소개는 50자까지입니다.'],
        [{ standardPriceAmount: -1 }, '표준가격은 0 이상'],
        [{ productType: 'SET' }, '세트에 넣을 상품을 1개 이상'],
        [{ optionSets: [optionSet(' ', [])] }, '옵션 묶음 이름을 입력해'],
        [{ badgeIds: [1, 2, 3, 4] }, '상품 뱃지는 3개까지'],
        [{ isActive: true }, 'isActive'],
      ] as const;
      for (const [over, message] of ValidationMessages)
        expect(
          messageOf(
            await call('post', '/products', form('검사', over)).expect(400),
          ),
        ).toContain(message);
      await add('소개 최대', { description: '가'.repeat(50) });
      for (const description of ['', null, undefined]) {
        const { productId } = await add(`소개 ${description}`, { description });
        expect((await detail(productId)).description).toBeNull();
      }
    });

    it('다국어 이름은 언어마다 제자리에 저장한다', async () => {
      const names = {
        nameEn: 'Latte',
        nameJa: 'ラテ',
        nameZhHans: '拿铁咖啡',
        nameZhHant: '拿鐵咖啡',
      };
      const { productId } = await add('라떼 이름', names);
      expect(await detail(productId)).toMatchObject(names);
    });

    it('낡은 updatedAt 은 409, 표준가격을 바꾸면 이력이 한 줄 남는다', async () => {
      const { productId } = await add('가격 시험', { nameEn: 'Price' });
      const before = await detail(productId);
      expect(before.nameEn).toBe('Price');
      const path = `/products/${productId}`;
      const body = formOf(before, { standardPriceAmount: 3500, nameEn: '' });
      await call('put', path, body).expect(200);
      expect(messageOf(await call('put', path, body).expect(409))).toContain(
        '다른 관리자가 먼저 수정했습니다.',
      );
      await save(productId, 200); // 같은 값은 이력을 남기지 않는다
      expect((await detail(productId)).nameEn).toBeNull();
      expect(
        await prisma.priceChangeHistory.findMany({
          where: { productId },
          orderBy: { priceChangeHistoryId: 'asc' },
          select: {
            changeType: true,
            beforeAmount: true,
            afterAmount: true,
            changedBy: true,
          },
        }),
      ).toEqual([
        // 등록의 첫 표준가격
        {
          changeType: 'CREATE',
          beforeAmount: null,
          afterAmount: 3000,
          changedBy: by,
        },
        {
          changeType: 'UPDATE',
          beforeAmount: 3000,
          afterAmount: 3500,
          changedBy: by,
        },
      ]);
    });
  });

  describe('화면이 가진 updatedAt', () => {
    const at = (updatedAt: unknown) =>
      `?updatedAt=${encodeURIComponent(String(updatedAt))}`;

    it('상태 · 이미지 — 보낸 값이 낡았으면 409, 안 보내면 그대로 바꾼다', async () => {
      const { productId, updatedAt } = await add('낡은 화면');
      await save(productId, 200, { name: '다른 관리자가 고침' });
      const path = `/products/${productId}`;
      const on = { isActive: true };
      const image = (query: string) =>
        call('put', `${path}/image${query}`).attach('file', PNG, 'a.png');
      storage.put.mockClear();
      expect(
        messageOf(
          await call('patch', `${path}/active${at(updatedAt)}`, on).expect(409),
        ),
      ).toContain('다른 관리자가 먼저 수정했습니다.');
      await image(at(updatedAt)).expect(409);
      await call('delete', `${path}/image${at(updatedAt)}`).expect(409);
      expect(storage.put).not.toHaveBeenCalled();
      await image('?updatedAt=2026-12-16').expect(400);
      expect(await detail(productId)).toMatchObject({
        isActive: false,
        image: null,
      });

      // 앞 응답의 값을 이어 보내면 된다
      const now = (await detail(productId)).updatedAt;
      const put = (await image(at(now)).expect(200))
        .body as ProductImageResponseDto;
      await call('patch', `${path}/active${at(put.updatedAt)}`, on).expect(200);
      await call('delete', `${path}/image`).expect(200);
      await call('patch', `${path}/active`, { isActive: false }).expect(200);
    });

    it('상품 리스트의 상태 · 담기 · 빼기도 같다', async () => {
      const made = (
        await call('post', '/products/lists', { name: '낡은 리스트' }).expect(
          201,
        )
      ).body as { productListId: number; updatedAt: string };
      const path = `/products/lists/${made.productListId}`;
      const { productId } = await add('담을 상품');
      const item = `${path}/products/${productId}`;
      const on = { isActive: true };
      await call('patch', `${path}/active`, on).expect(200);
      const stale = at(made.updatedAt);
      await call('patch', `${path}/active${stale}`, on).expect(409);
      await call('put', `${item}${stale}`).expect(409);
      const { updatedAt } = (await call('put', item).expect(200)).body as {
        updatedAt: string;
      };
      await call('delete', `${item}${stale}`).expect(409);
      await call('delete', `${item}${at(updatedAt)}`).expect(200);
      await call('delete', path).expect(204);
    });

    it('대상 점포 · 적용 점포를 낡은 값으로 저장하면 409', async () => {
      const { productId, updatedAt } = await add('낡은 점포 화면');
      await save(productId, 200, { name: '고친 이름' });
      const body = { isAllStores: true, storeIds: [], updatedAt };
      await call('put', `/products/${productId}/stores`, body).expect(409);
    });
  });

  describe('카테고리 · 뱃지', () => {
    it('배정 — 맨 뒤에 붙고, 2단계가 있는 1단계 · 미사용 · 남의 분류는 새로 고를 수 없다', async () => {
      const coffee = await addCategory('커피');
      const under = { parentCategoryId: coffee };
      const drip = await addCategory('드립', under);
      const season = await addCategory('시즌', { ...under, isActive: false });
      const bakery = await addCategory('베이커리');
      const a = await add('드립 A', { categoryIds: [drip, bakery] });
      const b = await add('드립 B', { categoryIds: [drip] });
      expect(
        await prisma.categoryProduct.findMany({
          where: { categoryId: drip },
          orderBy: { displayOrder: 'asc' },
          select: { productId: true, displayOrder: true },
        }),
      ).toEqual([
        { productId: a.productId, displayOrder: 1 },
        { productId: b.productId, displayOrder: 2 },
      ]);
      const post = (id: number, token = bm) =>
        call('post', '/products', form('x', { categoryIds: [id] }), token);
      expect(messageOf(await post(coffee).expect(400))).toContain(
        '카테고리 2단계를 선택해 주세요.',
      );
      await post(season).expect(409);
      await post(drip, otherBm).expect(400);

      // 이미 배정한 분류는 미사용이 되어도 남고, 미배정으로 센다
      const setDrip = (isActive: boolean) =>
        prisma.category.update({
          where: { categoryId: drip },
          data: { isActive },
        });
      await setDrip(false);
      await save(b.productId, 200);
      expect(await detail(b.productId)).toMatchObject({
        categories: [
          {
            categoryId: drip,
            parentName: '커피',
            childName: '드립',
            isUsed: false,
          },
        ],
        isUnassigned: true,
      });
      expect((await detail(a.productId)).isUnassigned).toBe(false);
      const page = async (query: string) =>
        (
          (await call('get', `/products?${query}`).expect(200))
            .body as ProductPageResponseDto
        ).items.map((i) => i.name);
      const unassigned = await page('unassignedOnly=true');
      expect(unassigned).toContain('드립 B');
      expect(unassigned).not.toContain('드립 A');
      expect(await page(`categoryId=${coffee}`)).toEqual([]);
      expect(await page(`categoryId=${bakery}`)).toEqual(['드립 A']);
      await setDrip(true);
      expect(await page(`categoryId=${coffee}`)).toEqual(['드립 B', '드립 A']);
      await save(a.productId, 200, { categoryIds: [] });
      expect((await detail(a.productId)).categories).toEqual([]);
    });

    it('뱃지 — 비활성은 새로 달 수 없고 단 것은 남으며, 단 뱃지는 지울 수 없다', async () => {
      const addBadge = async (name: string) => {
        const body = { name, color: '#00875f' };
        const res = await call('post', '/product-badges', body).expect(201);
        return (res.body as { productBadgeId: number }).productBadgeId;
      };
      const [best, fresh] = [await addBadge('BEST'), await addBadge('NEW')];
      const { productId } = await add('뱃지 상품', { badgeIds: [best] });
      for (const id of [best, fresh])
        await call('patch', `/product-badges/${id}/active`, {
          isActive: false,
        }).expect(200);
      await save(productId, 200);
      await save(productId, 409, { badgeIds: [best, fresh] });
      expect((await detail(productId)).badges).toEqual([
        {
          productBadgeId: best,
          name: 'BEST',
          color: '#00875f',
          isActive: false,
        },
      ]);
      const path = `/product-badges/${best}`;
      const badge = await call('get', path).expect(200);
      expect(badge.body).toMatchObject({ isDeletable: false });
      expect(messageOf(await call('delete', path).expect(409))).toContain(
        '뱃지를 단 상품이 있어 삭제할 수 없습니다.',
      );
      await save(productId, 200, { badgeIds: [] });
      await call('delete', path).expect(204);
      await save(productId, 400, { badgeIds: [best] });
    });
  });

  describe('옵션', () => {
    it('저장 · 순서 · 새 옵션 등록 · 줄 ID 유지', async () => {
      const shot = await addOption('샷 추가');
      const { productId } = await add('옵션 상품', {
        optionSets: [
          optionSet('추가', [
            {
              optionProductId: shot,
              extraPriceAmount: 500,
              maxQuantity: 3,
              defaultQuantity: 1,
            },
            { newOptionName: '펄 추가', extraPriceAmount: 700 },
          ]),
          // 공백을 빼면 위의 새 옵션과 같다 — 하나만 만든다
          optionSet('얼음', [{ newOptionName: '펄추가', extraPriceAmount: 0 }]),
        ],
      });
      const d = await detail(productId);
      expect(d.optionSets.map((s) => s.name)).toEqual(['추가', '얼음']);
      const [extra, ice] = d.optionSets;
      expect(extra.options).toMatchObject([
        {
          name: '샷 추가',
          isDefault: true,
          maxQuantity: 3,
          defaultQuantity: 1,
          isPriceOverridden: false,
        },
        {
          name: '펄 추가',
          extraPriceAmount: 700,
          baseExtraPriceAmount: 700,
          isPriceOverridden: false,
          isDefault: false,
        },
      ]);
      expect(ice.options[0]).toMatchObject({
        optionProductId: extra.options[1].optionProductId,
        extraPriceAmount: 0,
        isPriceOverridden: true,
      });
      expect(
        await prisma.optionProduct.count({
          where: { bpCodeId, name: { contains: '펄' } },
        }),
      ).toBe(1);

      // 점포가 정한 품절은 남는 줄에 그대로 있고, 뺀 줄의 것은 함께 지운다
      const storeId = await addStore('품절 점포');
      for (const { productOptionId } of extra.options) {
        const { storeProductSettingId } =
          await prisma.storeProductSetting.create({
            data: {
              productListId: await appliedListOf(prisma, storeId),
              storeId,
              productId,
              productOptionId,
              isSoldOut: true,
              updatedBy: by,
            },
          });
        await prisma.storeProductServiceSetting.create({
          data: {
            storeProductSettingId,
            serviceCode: 'POS',
            isOnSale: false,
            updatedBy: by,
          },
        });
      }
      // 기본 선택을 새로 넣은 줄로 옮기고 순서를 바꾼다
      const kept = setForm(extra);
      await save(productId, 200, {
        optionSets: [
          {
            ...kept,
            options: [
              { newOptionName: '시럽', extraPriceAmount: 300, isDefault: true },
              { ...kept.options[0], defaultQuantity: null, isDefault: false },
            ],
          },
        ],
      });
      const after = await detail(productId);
      expect(after.optionSets.map((s) => s.productOptionSetId)).toEqual([
        extra.productOptionSetId,
      ]);
      const { productOptionId } = extra.options[0];
      expect(after.optionSets[0].options).toMatchObject([
        { name: '시럽', isDefault: true },
        { productOptionId, isDefault: false, defaultQuantity: null },
      ]);
      expect(
        await prisma.storeProductSetting.findMany({
          where: { productId },
          select: {
            productOptionId: true,
            isSoldOut: true,
            storeProductServiceSettings: { select: { isOnSale: true } },
          },
        }),
      ).toEqual([
        {
          productOptionId,
          isSoldOut: true,
          storeProductServiceSettings: [{ isOnSale: false }],
        },
      ]);
    });

    it('한 묶음에 같은 옵션 · 비활성 옵션 · 없는 옵션 · 남의 묶음은 거절한다', async () => {
      const id = await addOption('휘핑');
      const line = { optionProductId: id, extraPriceAmount: 0 };
      const named = (newOptionName: string) => ({
        newOptionName,
        extraPriceAmount: 0,
      });
      const post = (options: object[], over: object = {}) =>
        call(
          'post',
          '/products',
          form('x', { optionSets: [optionSet('추가', options, over)] }),
        );
      expect(
        messageOf(await post([line, named(' 휘 핑 ')]).expect(400)),
      ).toContain('같은 옵션이 두 번');
      await post([{ ...line, optionProductId: 2_000_000_000 }]).expect(400);
      await post([line], { productOptionSetId: 2_000_000_000 }).expect(400);
      const optionSets = [optionSet('추가', [line])];
      const kept = await add('휘핑 상품', { optionSets });
      await call('patch', `/option-products/${id}/active`, {
        isActive: false,
      }).expect(200);
      await post([line]).expect(409);
      await post([named('휘핑')]).expect(409);
      // 실패한 저장은 새 옵션도 남기지 않는다
      await post([named('안 남을 옵션'), line]).expect(409);
      expect(
        await prisma.optionProduct.count({
          where: { bpCodeId, name: '안 남을 옵션' },
        }),
      ).toBe(0);
      await save(kept.productId, 200);
    });

    it('옵션 상품의 쓰는 수 · 삭제 막기 · 가격 반영(따로 바꾸지 않은 줄만)', async () => {
      const id = await addOption('연유', 400);
      const path = `/option-products/${id}`;
      const line = (extraPriceAmount: number) => ({
        optionSets: ['추가', '더 추가'].map((name) =>
          optionSet(name, [{ optionProductId: id, extraPriceAmount }]),
        ),
      });
      const follows = await add('따라가는 상품', line(400));
      const own = await add('따로 정한 상품', line(100));
      const option = (await call('get', path).expect(200))
        .body as OptionProductDetailResponseDto;
      expect(option).toMatchObject({ productCount: 2, isDeletable: false });
      expect(option.usages).toHaveLength(4);
      expect(option.usages).toContainEqual({
        productId: own.productId,
        productName: '따로 정한 상품',
        optionSetName: '더 추가',
      });
      expect(messageOf(await call('delete', path).expect(409))).toContain(
        '쓰는 단위 상품이 있어 삭제할 수 없습니다.',
      );
      const opened = await detail(follows.productId);
      await call('put', path, {
        name: '연유',
        extraPriceAmount: 600,
        isActive: true,
        updatedAt: option.updatedAt,
      }).expect(200);
      const prices = async (productId: number) =>
        (await detail(productId)).optionSets.map(
          (s) => s.options[0].extraPriceAmount,
        );
      expect(await prices(follows.productId)).toEqual([600, 600]);
      expect(await prices(own.productId)).toEqual([100, 100]);
      // 가격이 바뀌기 전에 연 수정 화면은 옛 가격을 되살리지 못한다
      const stale = formOf(opened);
      await call('put', `/products/${follows.productId}`, stale).expect(409);
      const unused = (
        await call('get', '/option-products?unusedOnly=true').expect(200)
      ).body as OptionProductListResponseDto;
      expect(unused.items.map((i) => i.name)).not.toContain('연유');
      expect(unused.total).toBe(unused.counts.unused);
      expect(unused.counts.unused).toBeLessThan(unused.counts.all);
      for (const { productId } of [follows, own])
        await call('delete', `/products/${productId}`).expect(204);
      await call('delete', path).expect(204);
    });
  });

  describe('세트 상품', () => {
    const component = (
      componentProductId: number,
      optionSets: object[] = [],
    ) => ({ componentProductId, optionSets });

    it('같은 상품 두 줄 · 줄마다 옵션 · 줄을 빼면 그 묶음도 지운다', async () => {
      const optionProductId = await addOption('원두 변경', 0);
      const bean = optionSet('원두', [
        { optionProductId, extraPriceAmount: 0 },
      ]);
      const one = await add('단품 커피', { optionSets: [bean] });
      const cake = await add('치즈케익');
      const set = await add('커피 둘 세트', {
        productType: 'SET',
        components: [
          component(one.productId, [bean]),
          component(one.productId),
          component(cake.productId),
        ],
        optionSets: [optionSet('포장', [])],
      });
      const d = await detail(set.productId);
      expect(d.components.map((c) => [c.name, c.optionSets.length])).toEqual([
        ['단품 커피', 1],
        ['단품 커피', 0],
        ['치즈케익', 0],
      ]);
      expect(d.optionSets.map((s) => s.name)).toEqual(['포장']);

      // 세트에 들어 있는 동안 지우거나 세트로 바꿀 수 없다
      const onePath = `/products/${one.productId}`;
      expect(await detail(one.productId)).toMatchObject({
        setProductCount: 1,
        isDeletable: false,
      });
      expect(messageOf(await call('delete', onePath).expect(409))).toContain(
        '세트 상품 1개에 연결된 상품입니다',
      );
      await save(one.productId, 409, {
        productType: 'SET',
        components: [component(cake.productId)],
      });
      // 세트 안에 세트 · 자기 자신은 넣을 수 없다
      const nested = { components: [component(set.productId)] };
      const body = form('x', { productType: 'SET', ...nested });
      await call('post', '/products', body).expect(400);
      await save(set.productId, 400, nested);

      const [first, second, third] = formOf(d).components;
      await save(set.productId, 200, { components: [third, second] });
      const after = await detail(set.productId);
      expect(after.components.map((c) => c.productComponentId)).toEqual([
        third.productComponentId,
        second.productComponentId,
      ]);
      expect(after.optionSets).toHaveLength(1);
      expect(
        await prisma.productOptionSet.count({
          where: { productId: set.productId },
        }),
      ).toBe(1);
      // 뺀 줄의 ID 나 다른 상품으로 바꾼 줄은 받지 않는다
      const swapped = { ...second, componentProductId: cake.productId };
      for (const bad of [first, swapped])
        await save(set.productId, 400, { components: [bad] });

      await save(set.productId, 200, { productType: 'SINGLE', components: [] });
      await call('delete', onePath).expect(204);
      await call('delete', `/products/${set.productId}`).expect(204);
    });

    it('묶음이 있는 연결 상품의 순서를 바꿔도 묶음 · 옵션 ID 와 점포 설정이 남고, 딸린 것이 많은 세트도 지워진다', async () => {
      const optionProductId = await addOption('세트 옵션', 100);
      const line = { optionProductId };
      const a = await add('구성 A');
      const b = await add('구성 B');
      const badge = await call('post', '/product-badges', {
        name: '세트 뱃지',
        color: '#00875f',
      }).expect(201);
      const { productBadgeId } = badge.body as { productBadgeId: number };
      const categoryId = await addCategory('세트 분류');
      const storeId = await addStore('세트 점포');
      const { productId } = await add('딸린 것이 많은 세트', {
        productType: 'SET',
        components: [
          component(a.productId, [optionSet('A 묶음', [line])]),
          component(b.productId, [optionSet('B 묶음', [line])]),
        ],
        optionSets: [optionSet('공통', [line])],
        badgeIds: [productBadgeId],
        categoryIds: [categoryId],
        isAllStores: false,
        storeIds: [storeId],
      });
      const d = await detail(productId);
      const sets = [
        ...d.optionSets,
        ...d.components.flatMap((c) => c.optionSets),
      ];
      for (const productOptionId of [
        null,
        ...sets.map((s) => s.options[0].productOptionId),
      ])
        await prisma.storeProductSetting.create({
          data: {
            productListId: await appliedListOf(prisma, storeId),
            storeId,
            productId,
            productOptionId,
            isSoldOut: true,
            updatedBy: by,
            storeProductServiceSettings: {
              create: { serviceCode: 'POS', isOnSale: false, updatedBy: by },
            },
          },
        });

      const [first, second] = formOf(d).components;
      await save(productId, 200, { components: [second, first] });
      const after = await detail(productId);
      const idsOf = (c: ProductDetailResponseDto['components'][number]) => [
        c.name,
        c.productComponentId,
        c.optionSets[0].productOptionSetId,
        c.optionSets[0].options[0].productOptionId,
      ];
      expect(after.components.map(idsOf)).toEqual(
        [...d.components].reverse().map(idsOf),
      );
      expect(after.optionSets).toEqual(d.optionSets);
      const setting = { productId, isSoldOut: true };
      expect(await prisma.storeProductSetting.count({ where: setting })).toBe(
        4,
      );
      const service = { storeProductSetting: setting };
      expect(
        await prisma.storeProductServiceSetting.count({ where: service }),
      ).toBe(4);

      // 묶음은 제자리에서만 고친다 — 공통 · 다른 연결 상품 · 다른 상품의 묶음으로 바꿔 보내지 못한다
      const [common] = formOf(d).optionSets;
      const mixed = { ...first, optionSets: [common] };
      await save(productId, 400, { components: [mixed, second] });
      const crossed = { ...first, optionSets: second.optionSets };
      await save(productId, 400, { components: [crossed] });
      await save(a.productId, 400, { optionSets: [common] });
      expect((await detail(productId)).optionSets).toEqual(d.optionSets);

      await call('put', `/products/${productId}/image`)
        .attach('file', PNG, 'a.png')
        .expect(200);
      await call('delete', `/products/${productId}`).expect(204);
      expect(await detail(a.productId)).toMatchObject({ setProductCount: 0 });
    });

    it('서로를 세트에 넣는 동시 저장은 하나만 된다', async () => {
      const a = await detail((await add('맞물림 A')).productId);
      const b = await detail((await add('맞물림 B')).productId);
      const put = (
        self: ProductDetailResponseDto,
        other: ProductDetailResponseDto,
      ) =>
        call(
          'put',
          `/products/${self.productId}`,
          formOf(self, {
            productType: 'SET',
            components: [component(other.productId)],
          }),
        );
      const res = await Promise.all([put(a, b), put(b, a)]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    });
  });

  it('대상 점포 — 본사 · 남의 점포 · 폐점 점포는 새로 고를 수 없고, 폐점한 매핑은 남는다', async () => {
    const [x, y] = [await addStore('대상 X'), await addStore('대상 Y')];
    const foreign = await addStore('남의 점포', otherBm);
    const { productId } = await add('점포 상품');
    const put = async (status: number, isAllStores: boolean, ids: number[]) => {
      const { updatedAt } = await detail(productId);
      const body = { isAllStores, storeIds: ids, updatedAt };
      return call('put', `/products/${productId}/stores`, body).expect(status);
    };
    for (const id of [hqStoreId, foreign, 2_000_000_000])
      await put(400, false, [id]);
    expect(messageOf(await put(400, false, []))).toContain(
      '대상 점포를 골라 주세요.',
    );
    await put(200, false, [x, y]);
    await closeStore(x);
    await put(200, false, [y]);
    expect(
      (await detail(productId)).stores.map((s) => [s.name, s.storeStatusCode]),
    ).toEqual([
      ['대상 X', 'CLOSED'],
      ['대상 Y', 'NOT_OPERATING'],
    ]);
    // 남은 영업 점포를 모두 빼면 폐점 점포만 남아 팔 곳이 없다
    expect(messageOf(await put(400, false, []))).toContain(
      '대상 점포를 골라 주세요.',
    );
    // 폐점으로 이미 하나도 없으면 그대로 저장된다
    await closeStore(y);
    await put(200, false, []);
    await save(productId, 200);
    const fresh = await add('새 점포 상품');
    await save(fresh.productId, 400, { isAllStores: false, storeIds: [x] });
    await put(200, true, [y]);
    expect(await detail(productId)).toMatchObject({
      isAllStores: true,
      stores: [],
    });
  });

  it('옵션 가격을 빼고 보내면 저장하는 때의 기본 추가 가격을 따른다 — 새 이름이면 0원', async () => {
    const made = (
      await call('post', '/option-products', {
        name: '가격 생략',
        extraPriceAmount: 400,
      }).expect(201)
    ).body as { optionProductId: number };
    const { optionProductId } = made;
    const bundle = (options: object[], id?: number) => [
      {
        ...(id && { productOptionSetId: id }),
        name: '추가',
        isRequired: false,
        isMultiple: true,
        options,
      },
    ];
    const { productId } = await add('가격 생략 상품', {
      optionSets: bundle([{ optionProductId }, { newOptionName: '생략 새것' }]),
    });
    const [set] = (await detail(productId)).optionSets;
    expect(
      set.options.map((o) => [o.extraPriceAmount, o.isPriceOverridden]),
    ).toEqual([
      [400, false],
      [0, false],
    ]);
    const saveLine = async (line: object) => {
      const sets = bundle(
        [{ optionProductId, ...line }],
        set.productOptionSetId,
      );
      await save(productId, 200, { optionSets: sets });
      return (await detail(productId)).optionSets[0].options[0];
    };
    expect(await saveLine({ extraPriceAmount: 900 })).toMatchObject({
      isPriceOverridden: true,
    });
    // 따로 바꾼 줄도 빼고 보내면 다시 기본 가격을 따라간다
    expect(await saveLine({})).toMatchObject({
      extraPriceAmount: 400,
      isPriceOverridden: false,
    });
    await call(
      'post',
      '/products',
      form('널 가격', {
        optionSets: bundle([{ optionProductId, extraPriceAmount: null }]),
      }),
    ).expect(400);
  });

  it('줄이 객체가 아닌 목록은 500 이 아니라 400', async () => {
    const set = { name: '묶음', isRequired: false, isMultiple: false };
    for (const over of [
      { optionSets: [[]] },
      { optionSets: [{ ...set, options: [[]] }] },
      { productType: 'SET', components: [[]] },
      {
        productType: 'SET',
        components: [{ componentProductId: 1, optionSets: [[]] }],
      },
    ])
      await call('post', '/products', form('중첩', over)).expect(400);
  });

  it('이미지 — 올리고 바꾸고 뺀다. 상품을 지우면 파일도 지운다', async () => {
    const { productId } = await add('이미지 상품');
    const path = `/products/${productId}/image`;
    const upload = (body: Buffer) =>
      call('put', path).attach('file', body, '커피.png');
    await upload(Buffer.from('not image')).expect(400);
    const first = (await upload(PNG).expect(200))
      .body as ProductImageResponseDto;
    expect(first.image).toMatchObject({
      fileName: '커피.png',
      fileType: 'PNG',
    });
    expect(first.image.url).toMatch(/^https:\/\/f\/products\//);
    await upload(PNG).expect(200);
    const live = { productId, isDeleted: false };
    expect(await prisma.productImageFile.count({ where: live })).toBe(1);
    const query = `keyword=${encodeURIComponent('이미지')}`;
    const list = (await call('get', `/products?${query}`).expect(200))
      .body as ProductPageResponseDto;
    expect(list.items[0].thumbnailUrl).toMatch(/^https:\/\/t\/products\//);
    await call('delete', path).expect(200);
    expect((await detail(productId)).image).toBeNull();
    storage.delete.mockClear();
    // 파일을 지우지 못해도 삭제는 된 것이다
    storage.delete.mockRejectedValueOnce(new Error('저장소 오류'));
    await call('delete', `/products/${productId}`).expect(204);
    expect(storage.delete).toHaveBeenCalledTimes(2);
  });

  it('목록 — 이름 · 코드로 찾고 유형 · 상태로 거르며 최근 등록이 위', async () => {
    const { productId, productCode } = await add('Vanilla Latte 특');
    const list = async (query: string) =>
      (await call('get', `/products?${query}`).expect(200))
        .body as ProductPageResponseDto;
    expect((await list('keyword=vanilla%20LATTE')).items[0]).toMatchObject({
      productId,
      productType: 'SINGLE',
      productListCount: 0,
      optionSetCount: 0,
      thumbnailUrl: null,
    });
    expect((await list(`keyword=${productCode}`)).total).toBe(1);
    expect((await list('keyword=%25')).total).toBe(0);
    const all = await list('');
    expect(all.items[0].productId).toBe(productId);
    expect(all.counts.products).toBe(all.total);
    const components = [{ componentProductId: productId, optionSets: [] }];
    const set = await add('목록 세트', { productType: 'SET', components });
    const active = `/products/${set.productId}/active`;
    await call('patch', active, { isActive: true }).expect(200);
    all.total += 1;
    const on = await list('isActive=true');
    expect(on.items[0].productId).toBe(set.productId);
    expect(on.items.every((i) => i.isActive)).toBe(true);
    const sets = await list('productType=SET');
    expect(sets.items[0].productId).toBe(set.productId);
    expect(sets.items.every((i) => i.productType === 'SET')).toBe(true);
    const singles = await list('productType=SINGLE');
    expect(singles.total + sets.total).toBe(all.total);
  });

  it('선택지 — 활성 옵션, 본사와 폐점을 뺀 점포, 분류 트리', async () => {
    const option = await addOption('선택지 옵션');
    const off = await addOption('꺼진 선택지 옵션');
    await call('put', `/option-products/${option}/favorite`).expect(200);
    const inactive = { isActive: false };
    await call('patch', `/option-products/${off}/active`, inactive).expect(200);
    for (const badge of [
      { name: '선택지 뱃지', color: '#00875f' },
      { name: '꺼진 선택지 뱃지', color: '#00875f', isActive: false },
    ])
      await call('post', '/product-badges', badge).expect(201);
    await addStore('선택지 점포');
    await closeStore(await addStore('닫은 선택지 점포'));
    const top = await addCategory('선택지 분류');
    const under = { parentCategoryId: top };
    await addCategory('켜진 아래', under);
    await addCategory('꺼진 아래', { ...under, ...inactive });

    const choices = (await call('get', '/products/choices').expect(200))
      .body as ProductChoicesResponseDto;
    const favoriteOf = new Map(
      choices.optionProducts.map((o) => [o.name, o.favoriteOrder]),
    );
    expect(favoriteOf.get('선택지 옵션')).toBe(1);
    expect(favoriteOf.has('꺼진 선택지 옵션')).toBe(false);
    const badges = choices.badges.map((b) => b.name);
    expect(badges).toContain('선택지 뱃지');
    expect(badges).not.toContain('꺼진 선택지 뱃지');
    const stores = choices.stores.map((s) => s.name);
    expect(stores).toContain('선택지 점포');
    expect(stores).not.toContain('닫은 선택지 점포');
    expect(choices.stores.map((s) => s.storeId)).not.toContain(hqStoreId);
    const category = choices.categories.find((c) => c.name === '선택지 분류');
    expect(category?.children.map((c) => [c.name, c.isActive])).toEqual([
      ['켜진 아래', true],
      ['꺼진 아래', false],
    ]);
  });

  describe('상품 리스트', () => {
    const addList = async (name: string) => {
      const res = await call('post', '/products/lists', { name }).expect(201);
      return (res.body as { productListId: number }).productListId;
    };
    const listDetail = async (id: number) =>
      (await call('get', `/products/lists/${id}`).expect(200))
        .body as ProductListDetailResponseDto;
    const putStores = async (
      id: number,
      status: number,
      storeIds: number[],
    ) => {
      const { updatedAt } = await listDetail(id);
      const body = { storeIds, updatedAt };
      return call('put', `/products/lists/${id}/stores`, body).expect(status);
    };

    it('등록 · 이름 수정 · 상태 · 목록(표준은 나오지 않는다)', async () => {
      const id = await addList('여름 메뉴');
      const d = await listDetail(id);
      expect(d).toMatchObject({
        name: '여름 메뉴',
        isActive: false,
        products: [],
        categoryList: null,
        isDeletable: true,
      });
      const path = `/products/lists/${id}`;
      const body = { name: '여름 메뉴 2', updatedAt: d.updatedAt };
      await call('put', path, body).expect(200);
      await call('put', path, body).expect(409);
      await call('patch', `${path}/active`, { isActive: true }).expect(200);
      const page = (await call('get', '/products/lists').expect(200))
        .body as ProductListPageResponseDto;
      expect(page.items[0]).toMatchObject({
        name: '여름 메뉴 2',
        isActive: true,
        storeCount: 0,
      });
      expect(page.counts.productLists).toBe(page.total);
      await addList('꺼진 겨울');
      const named = async (query: string) =>
        (
          (await call('get', `/products/lists?${query}`).expect(200))
            .body as ProductListPageResponseDto
        ).items.map((i) => i.name);
      const keyword = encodeURIComponent('여름메뉴');
      expect(await named(`keyword=${keyword}`)).toEqual(['여름 메뉴 2']);
      expect(await named('isActive=true')).toEqual(['여름 메뉴 2']);
      expect(await named('isActive=false')).toContain('꺼진 겨울');
      await call('post', '/products/lists', { name: ' ' }).expect(400);
    });

    describe('복사', () => {
      const copy = async (id: number, body: object, status = 201) =>
        (
          await call('post', `/products/lists/${id}/copies`, body).expect(
            status,
          )
        ).body as { productListId: number; updatedAt: string };
      let sourceId: number;
      let productIds: number[];
      let openStoreId: number;
      let closedStoreId: number;

      beforeAll(async () => {
        sourceId = await addList('복사 원본');
        productIds = [];
        for (const name of ['복사 가', '복사 나', '복사 다'])
          productIds.push((await add(name)).productId);
        // 넣은 차례를 상품 ID 차례와 다르게 — 가 · 다 · 나
        for (const i of [0, 2, 1])
          await call(
            'put',
            `/products/lists/${sourceId}/products/${productIds[i]}`,
          ).expect(200);
        openStoreId = await addStore('복사 영업 점포');
        closedStoreId = await addStore('복사 폐점 점포');
        const deletedStoreId = await addStore('복사 삭제 점포');
        await putStores(sourceId, 200, [
          openStoreId,
          closedStoreId,
          deletedStoreId,
        ]);
        await closeStore(closedStoreId);
        await prisma.store.update({
          where: { storeId: deletedStoreId },
          data: { isDeleted: true },
        });
        await prisma.storeProductList.updateMany({
          where: { productListId: sourceId, storeId: openStoreId },
          data: { isCategoryUsed: false },
        });
        // 원본을 가리키는 판매 일정 — 없으면 일정을 복사해도 시험이 통과한다
        await prisma.productListSchedule.create({
          data: {
            storeId: openStoreId,
            productListId: sourceId,
            listRole: 'PERIOD',
            startDate: new Date('2099-01-01'),
            endDate: new Date('2099-01-31'),
            createdBy: by,
          },
        });
        await addCategoryList(sourceId, '복사 원본 카테고리');
        await prisma.priceList.create({
          data: {
            bpCodeId,
            productListId: sourceId,
            priceListType: 'GENERAL',
            name: '복사 원본 가격',
            createdBy: by,
          },
        });
        await call('patch', `/products/lists/${sourceId}/active`, {
          isActive: true,
        }).expect(200);
      });

      it('체크하지 않으면 상품만 같은 차례로, 비활성으로 — 카테고리 · 가격 리스트와 점포는 없다', async () => {
        const before = await listDetail(sourceId);
        const made = await copy(sourceId, {
          name: '상품만 사본',
          includeStores: false,
        });
        const d = await listDetail(made.productListId);
        expect(d).toMatchObject({
          name: '상품만 사본',
          isActive: false,
          categoryList: null,
          priceLists: [],
          stores: [],
        });
        expect(d.updatedAt).toBe(made.updatedAt);
        expect(d.products.map((p) => p.productId)).toEqual(
          [1, 2, 0].map((i) => productIds[i]),
        );
        // 원본은 그대로다
        expect(await listDetail(sourceId)).toEqual(before);
      });

      it('체크하면 영업 점포만 함께 — 폐점 · 삭제 점포는 제외, 점포의 판매 일정은 그대로', async () => {
        const schedules = () =>
          prisma.productListSchedule.findMany({
            where: { storeId: openStoreId },
          });
        const before = await schedules();
        const { productListId } = await copy(sourceId, {
          name: '점포 포함 사본',
          includeStores: true,
        });
        expect(
          await prisma.storeProductList.findMany({
            where: { productListId },
            select: { storeId: true, isCategoryUsed: true, createdBy: true },
          }),
        ).toEqual([
          { storeId: openStoreId, isCategoryUsed: true, createdBy: by },
        ]);
        expect(before.map((s) => s.productListId)).toContain(sourceId);
        expect(await schedules()).toEqual(before);
      });

      it('사본을 바꿔도 원본은 그대로이고, 빈 리스트도 복사한다', async () => {
        const { productListId } = await copy(sourceId, {
          name: '바꿀 사본',
          includeStores: true,
        });
        await call(
          'delete',
          `/products/lists/${productListId}/products/${productIds[0]}`,
        ).expect(200);
        await putStores(productListId, 200, []);
        const source = await listDetail(sourceId);
        expect(source.products).toHaveLength(3);
        expect(source.stores.map((s) => s.storeId)).toContain(openStoreId);

        const emptyId = await addList('빈 원본');
        const empty = await copy(emptyId, {
          name: '빈 사본',
          includeStores: true,
        });
        expect(await listDetail(empty.productListId)).toMatchObject({
          products: [],
          stores: [],
        });
      });

      it('입력 검사 400 · 없는 · 삭제한 · 표준 · 다른 BP 의 리스트 404 · 메뉴 권한이 없으면 403', async () => {
        const body = { name: '사본', includeStores: false };
        for (const bad of [
          { includeStores: false },
          { name: ' ', includeStores: false },
          { name: '가'.repeat(51), includeStores: false },
          { name: '사본' },
          { name: '사본', includeStores: null },
          { name: '사본', includeStores: 'true' },
        ])
          await copy(sourceId, bad, 400);
        const deletedId = await addList('삭제할 원본');
        await call('delete', `/products/lists/${deletedId}`).expect(204);
        const { productListId: standardId } =
          await prisma.productList.findFirstOrThrow({
            where: { bpCodeId, isStandard: true },
          });
        for (const id of [deletedId, standardId, 2147483647, 2147483648])
          await copy(id, body, 404);
        const path = `/products/lists/${sourceId}/copies`;
        await call('post', path, body, otherBm).expect(404);
        await call('post', path, body, fm).expect(403);
      });
    });

    it('새 점포에는 표준 상품 리스트가 기본으로 걸린다', async () => {
      const storeId = await addStore('기본 점포');
      expect(
        await prisma.productListSchedule.findMany({
          where: { storeId },
          select: {
            listRole: true,
            productList: { select: { isStandard: true, bpCodeId: true } },
          },
        }),
      ).toEqual([
        { listRole: 'DEFAULT', productList: { isStandard: true, bpCodeId } },
      ]);
    });

    it('상품을 빼면 그 리스트의 가격 줄(이력은 남긴다)과 카테고리 배정만 빠진다', async () => {
      const id = await addList('가을 메뉴');
      const pathOf = (productId: number) =>
        `/products/lists/${id}/products/${productId}`;
      const kept = await add('남는 상품');
      const out = await add('뺄 상품');
      for (const { productId } of [kept, out, out])
        await call('put', pathOf(productId)).expect(200);
      const foreign = await add('남의 상품', {}, otherBm);
      await call('put', pathOf(foreign.productId)).expect(404);
      const { priceListId } = await prisma.priceList.create({
        data: {
          bpCodeId,
          productListId: id,
          priceListType: 'PROMOTION',
          name: '가을 할인',
          startDate: new Date('2020-01-01'),
          endDate: new Date('2020-01-31'),
          createdBy: by,
        },
      });
      for (const { productId } of [kept, out])
        await prisma.priceListItem.create({
          data: {
            priceListId,
            productId,
            basePriceAmount: 2500,
            createdBy: by,
            priceListItemServicePrices: {
              create: { serviceCode: 'POS', priceAmount: 2000, updatedBy: by },
            },
          },
        });
      const categoryListId = await addCategoryList(id, '가을 카테고리');
      const categoryId = await addCategory('가을', {}, categoryListId);
      await prisma.categoryProduct.create({
        data: {
          categoryId,
          productId: out.productId,
          displayOrder: 1,
          createdBy: by,
        },
      });
      const d = await listDetail(id);
      expect(d.products.map((p) => [p.name, p.isUnassigned])).toEqual([
        ['뺄 상품', false],
        ['남는 상품', true],
      ]);
      expect(d.categoryList?.name).toBe('가을 카테고리');
      expect(d.priceLists).toEqual([
        {
          priceListId,
          name: '가을 할인',
          priceListType: 'PROMOTION',
          startDate: '2020-01-01',
          endDate: '2020-01-31',
          promotionStatus: 'ENDED',
          storeNames: [],
        },
      ]);
      expect(await detail(out.productId)).toMatchObject({
        productLists: [{ name: '가을 메뉴' }],
        priceLists: [{ basePriceAmount: 2500 }],
        categoryLists: [
          { name: '가을 카테고리', categories: [{ parentName: '가을' }] },
        ],
        // 다른 리스트의 배정은 표준 카테고리 배정이 아니다
        categories: [],
        isUnassigned: true,
      });

      await call('delete', pathOf(out.productId)).expect(200);
      await call('delete', pathOf(out.productId)).expect(200);
      expect((await listDetail(id)).products.map((p) => p.name)).toEqual([
        '남는 상품',
      ]);
      expect(await prisma.priceListItem.count({ where: { priceListId } })).toBe(
        1,
      );
      const assigned = { where: { categoryId } };
      expect(await prisma.categoryProduct.count(assigned)).toBe(0);
      expect(
        await prisma.priceChangeHistory.findMany({
          where: { productId: out.productId, changeType: 'DELETE' },
          orderBy: { beforeAmount: 'asc' },
          select: { serviceCode: true, beforeAmount: true, afterAmount: true },
        }),
      ).toEqual([
        { serviceCode: 'POS', beforeAmount: 2000, afterAmount: null },
        { serviceCode: null, beforeAmount: 2500, afterAmount: null },
      ]);
      // 가격 줄과 이력이 있는 채로도 한 번도 활성화하지 않은 상품은 지운다
      for (const { productId } of [kept, out])
        await call('delete', `/products/${productId}`).expect(204);
    });

    it('한 리스트에서 빼거나 상품을 저장해도 다른 리스트의 가격 · 배정은 남는다', async () => {
      const standard = await addCategory('두 리스트 표준');
      const { productId } = await add('두 리스트 상품', {
        categoryIds: [standard],
      });
      const prepare = async (name: string) => {
        const productListId = await addList(name);
        const item = `/products/lists/${productListId}/products/${productId}`;
        await call('put', item).expect(200);
        const { priceListId } = await prisma.priceList.create({
          data: {
            bpCodeId,
            productListId,
            priceListType: 'PROMOTION',
            name,
            startDate: new Date('2020-01-01'),
            endDate: new Date('2020-01-31'),
            createdBy: by,
            priceListItems: {
              create: {
                productId,
                basePriceAmount: 1000,
                createdBy: by,
                priceListItemServicePrices: {
                  create: {
                    serviceCode: 'POS',
                    priceAmount: 900,
                    updatedBy: by,
                  },
                },
              },
            },
          },
        });
        const categoryListId = await addCategoryList(productListId, name);
        const categoryId = await addCategory(name, {}, categoryListId);
        await prisma.categoryProduct.create({
          data: { categoryId, productId, displayOrder: 1, createdBy: by },
        });
        return { item, productListId, priceListId, categoryId };
      };
      const a = await prepare('리스트 가');
      const b = await prepare('리스트 나');
      const assigned = async () =>
        (
          await prisma.categoryProduct.findMany({
            where: { productId },
            orderBy: { categoryId: 'asc' },
          })
        ).map((c) => c.categoryId);
      const all = [standard, a.categoryId, b.categoryId];
      await save(productId, 200);
      expect(await assigned()).toEqual(all);
      await save(productId, 200, { categoryIds: [] });
      expect(await assigned()).toEqual([a.categoryId, b.categoryId]);
      await save(productId, 200, { categoryIds: [standard] });
      expect(
        (await detail(productId)).priceLists.map((p) => p.productListId),
      ).toEqual([a.productListId, b.productListId]);

      await call('delete', a.item).expect(200);
      expect(await assigned()).toEqual([standard, b.categoryId]);
      expect(
        await prisma.priceListItem.findMany({
          where: { productId },
          select: {
            priceListId: true,
            basePriceAmount: true,
            priceListItemServicePrices: { select: { priceAmount: true } },
          },
        }),
      ).toEqual([
        {
          priceListId: b.priceListId,
          basePriceAmount: 1000,
          priceListItemServicePrices: [{ priceAmount: 900 }],
        },
      ]);
      const history = await prisma.priceChangeHistory.findMany({
        where: { productId, priceListId: { not: null } },
      });
      expect(history.map((h) => h.priceListId)).toEqual([
        a.priceListId,
        a.priceListId,
      ]);
    });

    it('다른 BP 의 상품 리스트는 보이지도 바뀌지도 않는다', async () => {
      const name = '남의 리스트';
      const body = { name };
      const made = await call('post', '/products/lists', body, otherBm).expect(
        201,
      );
      const { productListId, updatedAt } = made.body as {
        productListId: number;
        updatedAt: string;
      };
      const theirs = await add('남의 리스트 상품', {}, otherBm);
      const mine = await add('내 상품');
      const path = `/products/lists/${productListId}`;
      const item = (id: number) => `${path}/products/${id}`;
      await call('put', item(theirs.productId), undefined, otherBm).expect(200);
      const read = async () =>
        (await call('get', path, undefined, otherBm).expect(200))
          .body as unknown;
      const before = await read();

      await call('get', path).expect(404);
      await call('put', path, { name: 'x', updatedAt }).expect(404);
      await call('patch', `${path}/active`, { isActive: true }).expect(404);
      const stores = { storeIds: [], updatedAt };
      await call('put', `${path}/stores`, stores).expect(404);
      await call('put', item(mine.productId)).expect(404);
      await call('delete', item(theirs.productId)).expect(404);
      await call('delete', path).expect(404);
      expect(await read()).toEqual(before);
      const page = (await call('get', '/products/lists').expect(200))
        .body as ProductListPageResponseDto;
      expect(page.items.map((i) => i.name)).not.toContain(name);
      expect(page.counts.productLists).toBe(page.total);
    });

    it('점포를 빼도 다른 점포와 다른 리스트의 노출은 그대로다', async () => {
      const [id, other] = [await addList('노출 가'), await addList('노출 나')];
      const [x, y] = [await addStore('노출 X'), await addStore('노출 Y')];
      await putStores(id, 200, [x, y]);
      await putStores(other, 200, [x]);
      await prisma.productListSchedule.updateMany({
        where: { storeId: y },
        data: { productListId: id },
      });
      const period = {
        listRole: 'PERIOD' as const,
        startDate: new Date('2026-12-20'),
        endDate: new Date('2026-12-31'),
        createdBy: by,
      };
      // x 의 이 리스트 줄은 끝난 기간 줄뿐이라 뺄 수 있다 — 판매하는 점포는 뺄 수 없다(아래 「쓰는 점포가 있으면 막는다」)
      const ended = {
        startDate: new Date('2020-01-01'),
        endDate: new Date('2020-01-31'),
      };
      await prisma.productListSchedule.createMany({
        data: [
          { ...period, ...ended, storeId: x, productListId: id },
          { ...period, storeId: x, productListId: other },
          { ...period, storeId: y, productListId: id },
        ],
      });
      await putStores(id, 200, [y]);
      const schedules = async (storeId: number) =>
        (
          await prisma.productListSchedule.findMany({
            where: { storeId },
            orderBy: { productListScheduleId: 'asc' },
            select: {
              listRole: true,
              productListId: true,
              productList: { select: { isStandard: true } },
            },
          })
        ).map((s) => [
          s.listRole,
          s.productList.isStandard ? '표준' : s.productListId,
        ]);
      // 끝난 기간 줄은 지난 기록이라 유지된다(2026-12-24 사용자 결정)
      expect(await schedules(x)).toEqual([
        ['DEFAULT', '표준'],
        ['PERIOD', id],
        ['PERIOD', other],
      ]);
      expect(await schedules(y)).toEqual([
        ['DEFAULT', id],
        ['PERIOD', id],
      ]);
    });

    it('지운 점포의 적용 · 점포 분류 설정 · 참조 가격이 남아 있어도 리스트를 지운다', async () => {
      const id = await addList('흔적 많은 리스트');
      const storeId = await addStore('지운 점포');
      await putStores(id, 200, [storeId]);
      const priceList = { bpCodeId, productListId: id, createdBy: by };
      const { priceListId } = await prisma.priceList.create({
        data: { ...priceList, priceListType: 'GENERAL', name: '참조 일반' },
      });
      const promotion = await prisma.priceList.create({
        data: {
          ...priceList,
          priceListType: 'PROMOTION',
          name: '참조하는 할인',
          startDate: new Date('2026-12-20'),
          endDate: new Date('2026-12-31'),
          referencePriceListId: priceListId,
        },
      });
      await prisma.productListSchedule.updateMany({
        where: { storeId },
        data: { productListId: id, generalPriceListId: priceListId },
      });
      const categoryListId = await addCategoryList(id, '흔적 카테고리');
      const categoryId = await addCategory('흔적', {}, categoryListId);
      await prisma.storeCategorySetting.create({
        data: { storeId, categoryId, isUsed: false, updatedBy: by },
      });
      await prisma.store.update({
        where: { storeId },
        data: { isDeleted: true },
      });
      await call('delete', `/products/lists/${id}`).expect(204);
      expect(
        await prisma.productListSchedule.findMany({
          where: { storeId },
          select: {
            generalPriceListId: true,
            productList: { select: { isStandard: true } },
          },
        }),
      ).toEqual([
        { generalPriceListId: null, productList: { isStandard: true } },
      ]);
      expect(
        await prisma.priceList.findUniqueOrThrow({
          where: { priceListId: promotion.priceListId },
        }),
      ).toMatchObject({ referencePriceListId: null, isDeleted: true });
    });

    it('판매하는 점포는 못 빼고, 점포 상품 관리에서 쓰는 점포가 있으면 리스트를 못 지운다 — 선택을 바꾸면 뺄 수 있다', async () => {
      const id = await addList('겨울 메뉴');
      const [x, y] = [await addStore('적용 X'), await addStore('적용 Y')];
      await putStores(id, 400, [hqStoreId]);
      await putStores(id, 200, [x, y]);
      const { priceListId } = await prisma.priceList.create({
        data: {
          bpCodeId,
          productListId: id,
          priceListType: 'GENERAL',
          name: '겨울가',
          createdBy: by,
        },
      });
      await prisma.productListSchedule.updateMany({
        where: { storeId: x, listRole: 'DEFAULT' },
        data: { productListId: id, generalPriceListId: priceListId },
      });
      await prisma.productListSchedule.create({
        data: {
          storeId: x,
          productListId: id,
          listRole: 'PERIOD',
          startDate: new Date('2026-12-20'),
          endDate: new Date('2026-12-31'),
          createdBy: by,
        },
      });
      const d = await listDetail(id);
      expect(d.stores.map((s) => s.name)).toEqual(['적용 X', '적용 Y']);
      expect(d.priceLists[0].storeNames).toEqual(['적용 X']);
      expect(d.isDeletable).toBe(false);
      const path = `/products/lists/${id}`;
      // 쓰는 점포는 기본 · 기간 줄로 고른 x 뿐이다 — 적용 점포로 넣기만 한 y 는 막지 않는다(2026-12-30)
      expect(messageOf(await call('delete', path).expect(409))).toContain(
        '점포 1곳이 점포 상품 관리에서 쓰는 상품 리스트라 삭제할 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
      );

      // x 는 기본 줄 · 끝나지 않은 기간 줄이 이 리스트라 뺄 수 없다. 노출 줄에 걸지 않은 y 는 뺄 수 있다
      expect(messageOf(await putStores(id, 409, [y]))).toContain(
        '점포 1곳이 이 상품 리스트로 판매하고 있어 뺄 수 없습니다. 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
      );
      // x 의 선택을 표준으로 바꾸고 기간 줄이 끝나면 뺄 수 있다 — 끝난 기간 줄은 지난 기록이라 유지된다(2026-12-24 사용자 결정)
      const standard = await prisma.productList.findFirstOrThrow({
        where: { bpCodeId, isStandard: true },
      });
      await prisma.productListSchedule.updateMany({
        where: { storeId: x, listRole: 'DEFAULT' },
        data: {
          productListId: standard.productListId,
          generalPriceListId: null,
        },
      });
      await prisma.productListSchedule.updateMany({
        where: { storeId: x, listRole: 'PERIOD' },
        data: {
          startDate: new Date('2020-01-01'),
          endDate: new Date('2020-01-31'),
        },
      });
      await putStores(id, 200, [y]);
      expect(
        await prisma.productListSchedule.findMany({
          where: { storeId: x },
          orderBy: { productListScheduleId: 'asc' },
          select: {
            listRole: true,
            generalPriceListId: true,
            productList: { select: { isStandard: true } },
          },
        }),
      ).toEqual([
        {
          listRole: 'DEFAULT',
          generalPriceListId: null,
          productList: { isStandard: true },
        },
        {
          listRole: 'PERIOD',
          generalPriceListId: null,
          productList: { isStandard: false },
        },
      ]);
      // 폐점한 점포는 쓰는 점포가 아니다 — 폐점 점포만 남으면 지울 수 있고, 폐점 점포의 행은 그대로 유지된다(PL-3)
      await prisma.productListSchedule.updateMany({
        where: { storeId: y, listRole: 'DEFAULT' },
        data: { productListId: id, generalPriceListId: priceListId },
      });
      await prisma.productListSchedule.create({
        data: {
          storeId: y,
          productListId: id,
          listRole: 'PERIOD',
          startDate: new Date('2026-12-01'),
          endDate: new Date('2026-12-15'),
          generalPriceListId: priceListId,
          createdBy: by,
        },
      });
      const rowsOf = (storeId: number) =>
        prisma.productListSchedule.findMany({
          where: { storeId },
          orderBy: { productListScheduleId: 'asc' },
        });
      await closeStore(y);
      await putStores(id, 200, []);
      expect(await listDetail(id)).toMatchObject({
        inUseStores: [],
        isDeletable: true,
      });
      const before = await rowsOf(y);
      await call('delete', path).expect(204);
      expect(await rowsOf(y)).toEqual(before);
      expect(
        await prisma.storeProductList.findMany({
          where: { productListId: id },
          select: { storeId: true },
        }),
      ).toEqual([{ storeId: y }]);
    });

    describe('쓰는 점포가 있으면 막는다', () => {
      type Conflict = {
        code?: string;
        message: string;
        stores?: { storeId: number }[];
      };
      const conflict = (res: { body: unknown }) => res.body as Conflict;
      const inUse = (storeIds: number[]) => ({
        code: 'LIST_IN_USE_BY_STORES',
        stores: storeIds.map((storeId): unknown =>
          expect.objectContaining({ storeId }),
        ),
      });
      const storeOf = async (storeId: number) =>
        prisma.store.findUniqueOrThrow({
          where: { storeId },
          select: {
            storeId: true,
            storeCode: true,
            name: true,
            storeTypeCode: true,
            storeStatusCode: true,
          },
        });

      it('상품 리스트 — 적용 점포에서 빼기는 이 리스트로 판매하는 점포(기본 줄 · 끝나지 않은 기간 줄)가 있으면 409', async () => {
        const id = await addList('판매 중 리스트');
        const [a, b, c, d, e] = [
          await addStore('판매 가'),
          await addStore('판매 나'),
          await addStore('판매 다'),
          await addStore('판매 라'),
          await addStore('판매 마'),
        ];
        await putStores(id, 200, [a, b, c, d, e]);
        await prisma.productListSchedule.updateMany({
          where: { storeId: { in: [a, e] }, listRole: 'DEFAULT' },
          data: { productListId: id },
        });
        const period = (storeId: number, start: string, end: string) => ({
          storeId,
          productListId: id,
          listRole: 'PERIOD' as const,
          startDate: new Date(start),
          endDate: new Date(end),
          createdBy: by,
        });
        await prisma.productListSchedule.createMany({
          data: [
            period(b, '2099-01-01', '2099-01-31'),
            period(c, '2020-01-01', '2020-01-31'),
          ],
        });
        // 지운 점포는 판매하는 점포가 아니다
        await prisma.store.update({
          where: { storeId: e },
          data: { isDeleted: true },
        });
        const mapped = async () =>
          (
            await prisma.storeProductList.findMany({
              where: { productListId: id },
              orderBy: { storeId: 'asc' },
              select: { storeId: true },
            })
          ).map((m) => m.storeId);

        const blocked = await putStores(id, 409, []);
        expect(conflict(blocked)).toMatchObject(inUse([a, b]));
        expect(conflict(blocked).stores?.[0]).toEqual(await storeOf(a));
        expect(conflict(blocked).message).toBe(
          '점포 2곳이 이 상품 리스트로 판매하고 있어 뺄 수 없습니다. 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
        );
        expect(await mapped()).toEqual([a, b, c, d, e]);
        expect(conflict(await putStores(id, 409, [a]))).toMatchObject(
          inUse([b]),
        );
        // 새 점포를 넣으면서 판매하는 점포를 빼도 막히고, 넣으려던 점포도 저장되지 않는다
        const f = await addStore('판매 바');
        expect(conflict(await putStores(id, 409, [a, f]))).toMatchObject(
          inUse([b]),
        );
        expect(await mapped()).toEqual([a, b, c, d, e]);

        // 판매하는 a · b 를 남기면 끝난 기간 줄뿐인 c, 걸지 않은 d, 지운 e 는 빠진다
        await putStores(id, 200, [a, b]);
        expect(await mapped()).toEqual([a, b]);
        expect(
          await prisma.productListSchedule.findMany({
            where: { storeId: { in: [c, e] } },
            orderBy: [{ storeId: 'asc' }, { productListScheduleId: 'asc' }],
            select: {
              storeId: true,
              listRole: true,
              productList: { select: { isStandard: true } },
            },
          }),
        ).toEqual([
          {
            storeId: c,
            listRole: 'DEFAULT',
            productList: { isStandard: true },
          },
          // c 의 끝난 기간 줄은 지난 기록이라 유지된다(2026-12-24 사용자 결정)
          {
            storeId: c,
            listRole: 'PERIOD',
            productList: { isStandard: false },
          },
          {
            storeId: e,
            listRole: 'DEFAULT',
            productList: { isStandard: true },
          },
        ]);
      });

      it('상품 리스트 — 오늘(한국 날짜) 끝나는 기간 줄이 있는 점포도 판매 중이라 뺄 수 없다', async () => {
        const id = await addList('오늘까지 판매 리스트');
        const storeId = await addStore('오늘까지 판매');
        await putStores(id, 200, [storeId]);
        // 서버는 요청 때 날짜로 본다 — 한국 자정 10초 안이면 자정을 넘긴 뒤에 준비해 준비와 요청이 같은 날이 되게 한다
        const DAY_MS = 24 * 60 * 60 * 1000;
        const toMidnight =
          DAY_MS - ((Date.now() + 9 * 60 * 60 * 1000) % DAY_MS);
        if (toMidnight < 10_000)
          await new Promise((resolve) => setTimeout(resolve, toMidnight + 500));
        const today = new Date(Date.now() + 9 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
        await prisma.productListSchedule.create({
          data: {
            storeId,
            productListId: id,
            listRole: 'PERIOD',
            startDate: new Date('2020-01-01'),
            endDate: new Date(today),
            createdBy: by,
          },
        });
        expect(conflict(await putStores(id, 409, []))).toMatchObject(
          inUse([storeId]),
        );
        // 자정 직전이면 최대 10.5초 기다리므로 기본 5초보다 길게 준다
      }, 20_000);

      // 점포 상품 관리의 기본 줄을 그 리스트로 — 화면 저장 대신 직접(이력 없이)
      const pickBase = (storeId: number, productListId: number) =>
        prisma.productListSchedule.updateMany({
          where: { storeId, listRole: 'DEFAULT' },
          data: { productListId },
        });
      const standardListId = async () =>
        (
          await prisma.productList.findFirstOrThrow({
            where: { bpCodeId, isStandard: true },
          })
        ).productListId;

      it('상품 리스트 — 비활성 · 삭제는 점포 상품 관리에서 고른 영업 점포가 있으면 409(적용 점포로 넣기만 한 점포는 막지 않는다), 폐점하면 풀린다', async () => {
        const id = await addList('쓰는 상품 리스트');
        const path = `/products/lists/${id}`;
        await call('patch', `${path}/active`, { isActive: true }).expect(200);
        const x = await addStore('쓰는 점포 가');
        await putStores(id, 200, [x]);
        expect((await listDetail(id)).inUseStores).toEqual([]);
        await pickBase(x, id);
        expect((await listDetail(id)).inUseStores).toEqual([await storeOf(x)]);

        const off = await call('patch', `${path}/active`, {
          isActive: false,
        }).expect(409);
        expect(conflict(off)).toMatchObject(inUse([x]));
        expect(conflict(off).message).toBe(
          '점포 1곳이 점포 상품 관리에서 쓰는 상품 리스트라 비활성으로 바꿀 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
        );
        const del = await call('delete', path).expect(409);
        expect(conflict(del)).toMatchObject(inUse([x]));
        expect(conflict(del).message).toBe(
          '점포 1곳이 점포 상품 관리에서 쓰는 상품 리스트라 삭제할 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
        );
        expect((await listDetail(id)).isActive).toBe(true);
        // 켜기는 묻지 않는다
        await call('patch', `${path}/active`, { isActive: true }).expect(200);
        // 폐점하면 쓰는 점포가 아니다 — 비활성 · 삭제가 풀린다
        await closeStore(x);
        expect((await listDetail(id)).inUseStores).toEqual([]);
        await call('patch', `${path}/active`, { isActive: false }).expect(200);
        await call('delete', path).expect(204);

        // 이미 비활성인 리스트는 쓰는 점포가 있어도 다시 꺼도 된다 — 막는 것은 활성에서 비활성으로 바꿀 때다
        const offId = await addList('꺼 둔 상품 리스트');
        const y = await addStore('꺼 둔 점포');
        await putStores(offId, 200, [y]);
        await pickBase(y, offId);
        expect((await listDetail(offId)).inUseStores).toHaveLength(1);
        await call('patch', `/products/lists/${offId}/active`, {
          isActive: false,
        }).expect(200);
        await pickBase(y, await standardListId());
      });

      it('카테고리 리스트 — 미사용 저장 · 삭제는 연결된 상품 리스트를 점포 상품 관리에서 쓰는 점포가 있으면 409', async () => {
        const productListId = await addList('카테고리 쓰는 리스트');
        const categoryListId = await addCategoryList(
          productListId,
          `쓰는 카테고리 ${randomInt(1000, 9999)}`,
        );
        const x = await addStore('카테고리 점포');
        await putStores(productListId, 200, [x]);
        const path = `/categories/lists/${categoryListId}`;
        const tree = async () =>
          (await call('get', path).expect(200)).body as {
            name: string;
            isActive: boolean;
            updatedAt: string;
            inUseStores: unknown[];
          };
        // 적용 점포로 넣기만 해서는 쓰는 점포가 아니다
        let t = await tree();
        expect(t.inUseStores).toEqual([]);
        await pickBase(x, productListId);
        t = await tree();
        expect(t.inUseStores).toEqual([await storeOf(x)]);
        const off = await call('put', path, {
          name: t.name,
          isActive: false,
          updatedAt: t.updatedAt,
        }).expect(409);
        expect(conflict(off)).toMatchObject(inUse([x]));
        expect(conflict(off).message).toBe(
          '점포 1곳이 점포 상품 관리에서 쓰는 상품 리스트의 카테고리 리스트라 미사용으로 바꿀 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
        );
        // 사용 상태 그대로 이름만 바꾸는 것은 된다
        await call('put', path, {
          name: `${t.name}2`,
          isActive: true,
          updatedAt: t.updatedAt,
        }).expect(200);
        t = await tree();
        const del = await call(
          'delete',
          `${path}?updatedAt=${encodeURIComponent(t.updatedAt)}`,
        ).expect(409);
        expect(conflict(del)).toMatchObject(inUse([x]));
        expect(conflict(del).message).toBe(
          '점포 1곳이 점포 상품 관리에서 쓰는 상품 리스트의 카테고리 리스트라 삭제할 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.',
        );
        await pickBase(x, await standardListId());
        t = await tree();
        expect(t.inUseStores).toEqual([]);
        await call('put', path, {
          name: t.name,
          isActive: false,
          updatedAt: t.updatedAt,
        }).expect(200);
        await call('delete', path).expect(204);
        // 이미 미사용인 리스트는 쓰는 점포가 생겨도 미사용 그대로 이름을 고칠 수 있다
        const offList = await addCategoryList(
          productListId,
          `꺼 둔 카테고리 ${randomInt(1000, 9999)}`,
        );
        const offPath = `/categories/lists/${offList}`;
        type Head = { name: string; updatedAt: string };
        let o = (await call('get', offPath).expect(200)).body as Head;
        await call('put', offPath, {
          name: o.name,
          isActive: false,
          updatedAt: o.updatedAt,
        }).expect(200);
        await pickBase(x, productListId);
        o = (await call('get', offPath).expect(200)).body as Head;
        await call('put', offPath, {
          name: `${o.name}2`,
          isActive: false,
          updatedAt: o.updatedAt,
        }).expect(200);
        await pickBase(x, await standardListId());
        // 표준 카테고리는 끄거나 지울 수 없으니 쓰는 점포를 싣지 않는다
        const standard = (
          await call('get', '/categories/lists/standard').expect(200)
        ).body as {
          inUseStores: unknown[];
        };
        expect(standard.inUseStores).toEqual([]);
      });

      it('가격 리스트 — 삭제는 기본 줄이나 끝나지 않은 기간 줄로 고른 영업 점포가 있으면 409', async () => {
        const id = await addList('가격 쓰는 리스트');
        const { priceListId } = await prisma.priceList.create({
          data: {
            bpCodeId,
            productListId: id,
            priceListType: 'GENERAL',
            name: '쓰는 가격',
            createdBy: by,
          },
        });
        const [x, y, z] = [
          await addStore('가격 기본'),
          await addStore('가격 앞으로'),
          await addStore('가격 끝남'),
        ];
        await putStores(id, 200, [x, y, z]);
        await prisma.productListSchedule.updateMany({
          where: { storeId: x, listRole: 'DEFAULT' },
          data: { productListId: id, generalPriceListId: priceListId },
        });
        const period = (storeId: number, start: string, end: string) => ({
          storeId,
          productListId: id,
          listRole: 'PERIOD' as const,
          startDate: new Date(start),
          endDate: new Date(end),
          generalPriceListId: priceListId,
          createdBy: by,
        });
        await prisma.productListSchedule.createMany({
          data: [
            period(y, '2099-01-01', '2099-01-31'),
            period(z, '2020-01-01', '2020-01-31'),
          ],
        });
        const path = `/prices/${priceListId}`;
        const detailOf = async () =>
          (await call('get', path).expect(200)).body as {
            inUseStores: { storeId: number }[];
          };
        expect((await detailOf()).inUseStores.map((s) => s.storeId)).toEqual([
          x,
          y,
        ]);
        const del = await call('delete', path).expect(409);
        expect(conflict(del)).toMatchObject(inUse([x, y]));
        expect(conflict(del).message).toBe(
          '점포 2곳이 쓰는 가격 리스트라 삭제할 수 없습니다. 점포의 가격 리스트 선택을 먼저 바꿔 주세요.',
        );
        // 기본 줄의 선택을 풀고 앞으로의 기간 점포를 폐점하면 끝난 기간 줄만 남는다 — 지우면 폐점 점포의 앞으로의 줄만 풀리고,
        // 끝난 기간 줄은 지난 기록이라 지운 가격 리스트를 그대로 가리킨다(2026-12-24 사용자 결정)
        await prisma.productListSchedule.updateMany({
          where: { storeId: x, listRole: 'DEFAULT' },
          data: { generalPriceListId: null },
        });
        await closeStore(y);
        expect((await detailOf()).inUseStores).toEqual([]);
        await call('delete', path).expect(204);
        expect(
          await prisma.productListSchedule.findMany({
            where: { generalPriceListId: priceListId },
            select: { storeId: true },
          }),
        ).toEqual([{ storeId: z }]);
        // 폐점 점포의 줄은 제자리에서 풀고 바뀐 뒤 값(가격 리스트 없음)을 수정 이력에 기록했다
        expect(
          await prisma.productListScheduleHistory.findMany({
            where: { storeId: y },
            select: { changeType: true, generalPriceListId: true },
          }),
        ).toContainEqual({ changeType: 'UPDATE', generalPriceListId: null });
      });

      it('가격 리스트 — 오늘 끝나는 기간 줄도 쓰는 것이고, 프로모션으로 고른 줄도 센다', async () => {
        const id = await addList('프로모션 쓰는 리스트');
        // 한국 날짜 오늘 — @db.Date 비교가 실제 DB 에서 오늘을 포함하는지. 서버는 요청 때 날짜로 보므로, 한국 자정 10초 안이면
        // 자정을 넘긴 뒤에 준비해 준비와 요청이 같은 날이 되게 한다
        const DAY_MS = 24 * 60 * 60 * 1000;
        const toMidnight =
          DAY_MS - ((Date.now() + 9 * 60 * 60 * 1000) % DAY_MS);
        if (toMidnight < 10_000)
          await new Promise((resolve) => setTimeout(resolve, toMidnight + 500));
        const today = new Date(Date.now() + 9 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
        const { priceListId } = await prisma.priceList.create({
          data: {
            bpCodeId,
            productListId: id,
            priceListType: 'PROMOTION',
            name: '오늘까지',
            startDate: new Date('2020-01-01'),
            endDate: new Date(today),
            createdBy: by,
          },
        });
        const x = await addStore('프로모션 오늘');
        await putStores(id, 200, [x]);
        await prisma.productListSchedule.create({
          data: {
            storeId: x,
            productListId: id,
            listRole: 'PERIOD',
            startDate: new Date('2020-01-01'),
            endDate: new Date(today),
            promotionPriceListId: priceListId,
            createdBy: by,
          },
        });
        const path = `/prices/${priceListId}`;
        const body = (await call('get', path).expect(200)).body as {
          inUseStores: { storeId: number }[];
        };
        expect(body.inUseStores.map((s) => s.storeId)).toEqual([x]);
        expect(conflict(await call('delete', path).expect(409))).toMatchObject(
          inUse([x]),
        );
      });
    });

    describe('담은 상품 일괄 추가 · 포함 여부 · 쪽 조회', () => {
      type Added = {
        addedCount: number;
        skippedCount: number;
        updatedAt: string;
      };
      type Page = {
        items: (ProductListDetailResponseDto['products'][number] & {
          isInProductList?: boolean;
        })[];
        total: number;
      };
      const bulk = (id: number, body: object, status: number) =>
        call('post', `/products/lists/${id}/products`, body).expect(status);
      const inList = async (id: number) =>
        prisma.productListItem.count({ where: { productListId: id } });
      const products = async (query: string) =>
        (await call('get', `/products?${query}`).expect(200)).body as Page;
      const listProducts = async (id: number, query = '') =>
        (
          await call('get', `/products/lists/${id}/products?${query}`).expect(
            200,
          )
        ).body as Page;

      it('일괄 추가 — 중복 id 는 한 번, 담긴 상품은 건너뛰고, 남의 · 없는 상품이 섞이면 하나도 담지 않는다', async () => {
        const id = await addList('일괄 담기');
        const [a, b, c] = [
          await add('일괄 가'),
          await add('일괄 나'),
          await add('일괄 다'),
        ];
        await call(
          'put',
          `/products/lists/${id}/products/${a.productId}`,
        ).expect(200);
        const before = await listDetail(id);
        const ids = [a.productId, b.productId, b.productId, c.productId];
        const first = (
          await bulk(id, { productIds: ids, updatedAt: before.updatedAt }, 201)
        ).body as Added;
        expect(first).toMatchObject({ addedCount: 2, skippedCount: 1 });
        expect(first.updatedAt).not.toBe(before.updatedAt);
        expect(await inList(id)).toBe(3);
        // 보낸 updatedAt 이 낡았으면 409
        await bulk(id, { productIds: ids, updatedAt: before.updatedAt }, 409);
        // 모두 담겨 있으면 아무것도 쓰지 않는다
        const again = (await bulk(id, { productIds: ids }, 201)).body as Added;
        expect(again).toEqual({
          addedCount: 0,
          skippedCount: 3,
          updatedAt: first.updatedAt,
        });

        const d = await add('일괄 라');
        const foreign = await add('일괄 남의 것', {}, otherBm);
        for (const stranger of [foreign.productId, 2_147_483_647])
          await bulk(id, { productIds: [d.productId, stranger] }, 404);
        expect(await inList(id)).toBe(3);

        await bulk(id, { productIds: [] }, 400);
        const many = Array.from({ length: 501 }, (_, i) => i + 1);
        await bulk(id, { productIds: many }, 400);
        await bulk(id, { productIds: [0] }, 400);
        await bulk(999_999_999, { productIds: [d.productId] }, 404);
        // 표준 · 지운 상품 리스트에는 담지 못한다
        const standard = await prisma.productList.findFirstOrThrow({
          where: { bpCodeId, isStandard: true },
        });
        const deleted = await addList('지울 일괄');
        await call('delete', `/products/lists/${deleted}`).expect(204);
        for (const listId of [standard.productListId, deleted]) {
          const before = await inList(listId);
          await bulk(listId, { productIds: [d.productId] }, 404);
          expect(await inList(listId)).toBe(before);
        }
        await call('get', `/products?productListId=${deleted}`).expect(404);
      });

      it('상품 목록 — productListId 를 주면 포함 여부를 싣고, excludeInProductList 면 담긴 것을 빼고 센다', async () => {
        const id = await addList('포함 여부');
        const mark = `포함${randomInt(100_000, 999_999)}`;
        const [a, b, c] = [
          await add(`${mark} 가`),
          await add(`${mark} 나`),
          await add(`${mark} 다`),
        ];
        await bulk(id, { productIds: [a.productId, c.productId] }, 201);
        const keyword = `keyword=${encodeURIComponent(mark)}`;

        const plain = await products(keyword);
        expect(plain.total).toBe(3);
        expect(plain.items.every((i) => !('isInProductList' in i))).toBe(true);

        const marked = await products(`${keyword}&productListId=${id}`);
        expect(marked.total).toBe(3);
        expect(
          marked.items.map((i) => [i.productId, i.isInProductList]),
        ).toEqual([
          [c.productId, true],
          [b.productId, false],
          [a.productId, true],
        ]);

        const left = await products(
          `${keyword}&productListId=${id}&excludeInProductList=true`,
        );
        expect(left).toMatchObject({
          total: 1,
          items: [{ productId: b.productId, isInProductList: false }],
        });

        const alone = await call(
          'get',
          `/products?excludeInProductList=true`,
        ).expect(400);
        expect((alone.body as { message: unknown }).message).toEqual([
          'excludeInProductList 는 productListId 와 함께 보내 주세요.',
        ]);
        const other = await call(
          'post',
          '/products/lists',
          { name: '남의 리스트' },
          otherBm,
        ).expect(201);
        const otherId = (other.body as { productListId: number }).productListId;
        await call('get', `/products?productListId=${otherId}`).expect(404);
        const standard = await prisma.productList.findFirstOrThrow({
          where: { bpCodeId, isStandard: true },
        });
        await call(
          'get',
          `/products?productListId=${standard.productListId}`,
        ).expect(404);
      });

      it('담은 상품 쪽 조회 — 상세 products 와 같은 줄, 찾기 · 미배정 · 10줄 쪽, 상세에는 건수', async () => {
        const id = await addList('쪽 조회');
        const mark = `쪽${randomInt(100_000, 999_999)}`;
        const added: number[] = [];
        for (let i = 0; i < 12; i++)
          added.push(
            (await add(`${mark} ${String(i).padStart(2, '0')}`)).productId,
          );
        await bulk(id, { productIds: added }, 201);
        // 카테고리 리스트가 없으면 미배정은 없다
        expect(await listProducts(id, 'unassignedOnly=true')).toEqual({
          items: [],
          total: 0,
        });
        expect(await listDetail(id)).toMatchObject({
          productCount: 12,
          unassignedCount: 0,
        });

        const categoryListId = await addCategoryList(id, '쪽 카테고리');
        const categoryId = await addCategory('쪽 분류', {}, categoryListId);
        await prisma.categoryProduct.create({
          data: {
            categoryId,
            productId: added[0],
            displayOrder: 1,
            createdBy: by,
          },
        });
        const d = await listDetail(id);
        expect(d).toMatchObject({ productCount: 12, unassignedCount: 11 });

        const first = await listProducts(id, 'pageSize=10');
        const second = await listProducts(id, 'pageSize=10&page=2');
        expect(first.total).toBe(12);
        expect([...first.items, ...second.items]).toEqual(d.products);
        expect(first.items).toHaveLength(10);

        const searched = await listProducts(
          id,
          `keyword=${encodeURIComponent(`${mark} 1`)}`,
        );
        expect(searched.items.map((i) => i.name)).toEqual([
          `${mark} 11`,
          `${mark} 10`,
        ]);
        const unassigned = await listProducts(
          id,
          'unassignedOnly=true&pageSize=50',
        );
        expect(unassigned.total).toBe(11);
        expect(unassigned.items.map((i) => i.productId)).not.toContain(
          added[0],
        );
        expect(unassigned.items.every((i) => i.isUnassigned)).toBe(true);

        // 다른 카테고리 리스트(표준)의 배정은 이 리스트의 미배정을 풀지 않는다
        await prisma.categoryProduct.create({
          data: {
            categoryId: await addCategory('표준 쪽 분류'),
            productId: added[1],
            displayOrder: 1,
            createdBy: by,
          },
        });
        expect(await listDetail(id)).toMatchObject({ unassignedCount: 11 });
        expect((await listProducts(id, 'unassignedOnly=true')).total).toBe(11);

        // 2단계 분류는 위 분류를 끄면 쓰지 않는 분류다 — 필터 · 건수 · 줄 표시가 같게 센다
        const child = await addCategory(
          '쪽 2단계',
          { parentCategoryId: categoryId },
          categoryListId,
        );
        await prisma.categoryProduct.create({
          data: {
            categoryId: child,
            productId: added[2],
            displayOrder: 1,
            createdBy: by,
          },
        });
        expect(await listDetail(id)).toMatchObject({ unassignedCount: 10 });
        await prisma.category.update({
          where: { categoryId },
          data: { isActive: false },
        });
        const off = await listDetail(id);
        expect(off.unassignedCount).toBe(12);
        expect(off.products.every((p) => p.isUnassigned)).toBe(true);
        expect((await listProducts(id, 'unassignedOnly=true')).total).toBe(12);

        await call('get', `/products/lists/${id}/products?pageSize=20`).expect(
          400,
        );
        await call(
          'get',
          `/products/lists/${id}/products`,
          undefined,
          otherBm,
        ).expect(404);
        await call('get', '/products/lists/0/products').expect(404);
      });
    });

    it('삭제 — 카테고리 리스트 · 가격 리스트는 지움 표시(분류 · 배정 유지), 상품은 남는다', async () => {
      const id = await addList('지울 리스트');
      const { productId } = await add('리스트 상품');
      const path = `/products/lists/${id}`;
      await call('put', `${path}/products/${productId}`).expect(200);
      const { priceListId } = await prisma.priceList.create({
        data: {
          bpCodeId,
          productListId: id,
          priceListType: 'GENERAL',
          name: '지울 가격',
          createdBy: by,
        },
      });
      const categoryListId = await addCategoryList(id, '지울 카테고리');
      const top = await addCategory('위', {}, categoryListId);
      const under = { parentCategoryId: top };
      const categoryId = await addCategory('아래', under, categoryListId);
      await prisma.categoryProduct.create({
        data: { categoryId, productId, displayOrder: 1, createdBy: by },
      });
      await call('delete', path).expect(204);
      await call('get', path).expect(404);
      expect(
        await prisma.categoryList.findUniqueOrThrow({
          where: { categoryListId },
          select: {
            isDeleted: true,
            productListId: true,
            deletedProductListId: true,
          },
        }),
      ).toEqual({
        isDeleted: true,
        productListId: null,
        deletedProductListId: id,
      });
      expect(
        await prisma.categoryProduct.count({ where: { categoryId } }),
      ).toBe(1);
      const priceList = await prisma.priceList.findUniqueOrThrow({
        where: { priceListId },
      });
      expect(priceList.isDeleted).toBe(true);
      expect(await detail(productId)).toMatchObject({
        productLists: [],
        priceLists: [],
        categoryLists: [],
      });
      // 지운 리스트에 줄이 남아 있어도 상품을 지울 수 있다
      await call('delete', `/products/${productId}`).expect(204);
    });
  });
  describe('변경 이력 기록 (2026-12-24)', () => {
    const historyOf = (productId: number) =>
      prisma.productChangeHistory.findMany({
        where: { productId },
        orderBy: { productChangeHistoryId: 'asc' },
      });
    type Row = Awaited<ReturnType<typeof historyOf>>[number];
    const brief = (rows: Row[]) =>
      rows.map((r) => [
        r.changeType,
        r.targetType,
        r.fieldName,
        r.beforeValue,
        r.afterValue,
      ]);

    it('등록 — 칸마다 등록 줄(사용 여부도 칸), 첫 표준가격과 같은 묶음', async () => {
      const shot = await addOption('이력 샷', 500);
      const { productId, productCode } = await add('이력 커피', {
        taxType: 'EXEMPT',
        optionSets: [optionSet('추가', [{ optionProductId: shot }])],
      });
      const rows = await historyOf(productId);
      expect(brief(rows.filter((r) => r.targetType === 'PRODUCT'))).toEqual([
        ['CREATE', 'PRODUCT', 'product_type', null, 'SINGLE'],
        ['CREATE', 'PRODUCT', 'name', null, '이력 커피'],
        ['CREATE', 'PRODUCT', 'description', null, '이력 커피 설명'],
        ['CREATE', 'PRODUCT', 'tax_type', null, 'EXEMPT'],
        ['CREATE', 'PRODUCT', 'is_all_stores', null, 'true'],
        ['CREATE', 'PRODUCT', 'is_active', null, 'false'],
      ]);
      expect(
        rows.find((r) => r.fieldName === 'extra_price_amount'),
      ).toMatchObject({
        changeType: 'CREATE',
        targetType: 'OPTION',
        optionSetName: '추가',
        optionProductId: shot,
        optionProductName: '이력 샷',
        afterValue: '500',
      });
      expect(
        rows.every((r) => r.productCode === productCode && r.changedBy === by),
      ).toBe(true);
      const [price] = await prisma.priceChangeHistory.findMany({
        where: { productId },
      });
      expect(price).toMatchObject({
        changeType: 'CREATE',
        productName: '이력 커피',
        priceListName: null,
        afterAmount: 3000,
        changeBatchId: rows[0].changeBatchId,
      });
      expect(new Set(rows.map((r) => r.changeBatchId)).size).toBe(1);
    });

    it('수정 — 바뀐 칸만, 옵션 가격 · 직접 수정 여부와 표준가격이 한 묶음', async () => {
      const shot = await addOption('수정 샷', 500);
      const { productId } = await add('수정 커피', {
        optionSets: [optionSet('추가', [{ optionProductId: shot }])],
      });
      const created = (await historyOf(productId)).length;
      const d = await detail(productId);
      const sets = d.optionSets.map(setForm);
      sets[0].options[0].extraPriceAmount = 700;
      await call(
        'put',
        `/products/${productId}`,
        formOf(d, {
          name: '수정 라떼',
          taxType: 'NON_TAXABLE',
          standardPriceAmount: 3200,
          optionSets: sets,
        }),
      ).expect(200);
      const rows = (await historyOf(productId)).slice(created);
      expect(brief(rows)).toEqual([
        ['UPDATE', 'PRODUCT', 'name', '수정 커피', '수정 라떼'],
        ['UPDATE', 'PRODUCT', 'tax_type', 'TAXABLE', 'NON_TAXABLE'],
        ['UPDATE', 'OPTION', 'extra_price_amount', '500', '700'],
        ['UPDATE', 'OPTION', 'is_price_overridden', 'false', 'true'],
      ]);
      expect(rows.every((r) => r.productName === '수정 라떼')).toBe(true);
      const price = await prisma.priceChangeHistory.findFirstOrThrow({
        where: { productId, changeType: 'UPDATE' },
      });
      expect(price).toMatchObject({
        productName: '수정 라떼',
        beforeAmount: 3000,
        afterAmount: 3200,
      });
      expect(
        new Set([...rows.map((r) => r.changeBatchId), price.changeBatchId])
          .size,
      ).toBe(1);
      // 같은 값으로 다시 저장하면 줄이 늘지 않는다
      const count = (await historyOf(productId)).length;
      await save(productId, 200);
      expect((await historyOf(productId)).length).toBe(count);
    });

    it('옵션 SET 을 빼면 SET · 줄의 삭제 사건, 상태 스위치는 사용 사건', async () => {
      const shot = await addOption('뺄 샷', 500);
      const { productId } = await add('뺄 커피', {
        optionSets: [optionSet('추가', [{ optionProductId: shot }])],
      });
      const count = (await historyOf(productId)).length;
      await save(productId, 200, { optionSets: [] });
      await call('patch', `/products/${productId}/active`, {
        isActive: true,
      }).expect(200);
      expect(brief((await historyOf(productId)).slice(count))).toEqual([
        ['DELETE', 'OPTION_SET', null, null, null],
        ['DELETE', 'OPTION', null, null, null],
        ['ACTIVATE', 'PRODUCT', null, null, null],
      ]);
    });

    it('적용 점포 저장은 전체 점포 여부만 기록한다', async () => {
      const { productId } = await add('점포 커피');
      const count = (await historyOf(productId)).length;
      const storeId = await addStore('이력 점포');
      const { updatedAt } = await detail(productId);
      await call('put', `/products/${productId}/stores`, {
        isAllStores: false,
        storeIds: [storeId],
        updatedAt,
      }).expect(200);
      expect(brief((await historyOf(productId)).slice(count))).toEqual([
        ['UPDATE', 'PRODUCT', 'is_all_stores', 'true', 'false'],
      ]);
    });

    it('옵션 상품 기본 가격 변경은 따라 바뀐 줄에만 반영 사건', async () => {
      const id = await addOption('반영 시럽', 400);
      const follows = await add('따르는 커피', {
        optionSets: [
          optionSet('추가', [{ optionProductId: id, extraPriceAmount: 400 }]),
        ],
      });
      const own = await add('직접 커피', {
        optionSets: [
          optionSet('추가', [{ optionProductId: id, extraPriceAmount: 100 }]),
        ],
      });
      const option = (await call('get', `/option-products/${id}`).expect(200))
        .body as OptionProductDetailResponseDto;
      await call('put', `/option-products/${id}`, {
        name: '반영 시럽',
        extraPriceAmount: 600,
        isActive: true,
        updatedAt: option.updatedAt,
      }).expect(200);
      const applied = { changeType: 'OPTION_PRODUCT_PRICE' as const };
      expect(
        await prisma.productChangeHistory.findMany({
          where: { ...applied, optionProductId: id },
          select: {
            productId: true,
            fieldName: true,
            beforeValue: true,
            afterValue: true,
            optionProductName: true,
            changedBy: true,
          },
        }),
      ).toEqual([
        {
          productId: follows.productId,
          fieldName: 'extra_price_amount',
          beforeValue: '400',
          afterValue: '600',
          optionProductName: '반영 시럽',
          changedBy: by,
        },
      ]);
      expect(
        await prisma.productChangeHistory.count({
          where: { ...applied, productId: own.productId },
        }),
      ).toBe(0);
    });

    it('한 번도 활성화하지 않은 상품을 지우면 상품 · 가격 이력도 함께 지운다', async () => {
      const { productId } = await add('지울 커피');
      await call('delete', `/products/${productId}`).expect(204);
      expect(
        await prisma.productChangeHistory.count({ where: { productId } }),
      ).toBe(0);
      expect(
        await prisma.priceChangeHistory.count({ where: { productId } }),
      ).toBe(0);
    });
  });
});
