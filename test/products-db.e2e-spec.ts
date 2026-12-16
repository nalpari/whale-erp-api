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
  const addOption = async (name: string, extraPriceAmount = 500) => {
    const body = { name, extraPriceAmount };
    const res = await call('post', '/option-products', body).expect(201);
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

    it('입력 검사 — 빈 이름 · 설명 · 음수 가격 · 뱃지 4개 · 모르는 칸은 400', async () => {
      const ValidationMessages = [
        [{ name: ' ' }, '상품명을 입력해 주세요.'],
        [{ description: '' }, '설명을 입력해 주세요.'],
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
          select: { beforeAmount: true, afterAmount: true, changedBy: true },
        }),
      ).toEqual([{ beforeAmount: 3000, afterAmount: 3500, changedBy: by }]);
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
          select: { productOptionId: true },
        }),
      ).toEqual([{ productOptionId }]);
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
      expect(res.filter((r) => r.status === 200)).toHaveLength(1);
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
    const on = await list('isActive=true');
    expect(on.items.every((i) => i.isActive)).toBe(true);
    const sets = await list('productType=SET');
    expect(sets.items.every((i) => i.productType === 'SET')).toBe(true);
    const singles = await list('productType=SINGLE');
    expect(singles.total + sets.total).toBe(all.total);
  });

  it('선택지 — 활성 옵션, 본사와 폐점을 뺀 점포, 분류 트리', async () => {
    const choices = (await call('get', '/products/choices').expect(200))
      .body as ProductChoicesResponseDto;
    const options = choices.optionProducts.map((o) => o.name);
    expect(options).toContain('샷 추가');
    expect(options).not.toContain('휘핑');
    expect(choices.badges).toEqual([]);
    const stores = choices.stores.map((s) => s.name);
    expect(stores).toContain('품절 점포');
    expect(stores).not.toContain('대상 X');
    expect(choices.stores.map((s) => s.storeId)).not.toContain(hqStoreId);
    const coffee = choices.categories.find((c) => c.name === '커피');
    expect(coffee?.children.map((c) => [c.name, c.isActive])).toEqual([
      ['드립', true],
      ['시즌', false],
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
      expect(page.items.map((i) => [i.name, i.isActive])).toEqual([
        ['여름 메뉴 2', true],
      ]);
      expect(page.counts.productLists).toBe(1);
      await call('post', '/products/lists', { name: ' ' }).expect(400);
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
          where: { productId: out.productId },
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

    it('점포를 빼면 기간 줄은 지우고 기본 줄은 표준으로 — 적용 점포가 있으면 리스트를 못 지운다', async () => {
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
      expect(messageOf(await call('delete', path).expect(409))).toContain(
        '2개 점포가 쓰는 리스트입니다. 적용 점포를 먼저 빼 주세요.',
      );

      await putStores(id, 200, [y]);
      expect(
        await prisma.productListSchedule.findMany({
          where: { storeId: x },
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
      ]);
      // 폐점한 점포는 풀리지 않고 삭제 막힘에 센다
      await closeStore(y);
      await putStores(id, 200, []);
      expect(messageOf(await call('delete', path).expect(409))).toContain(
        '폐점한 점포 1개에 적용했던 리스트라 삭제할 수 없습니다. 비활성으로 바꿔 주세요.',
      );
    });

    it('삭제 — 카테고리 리스트는 지우고 가격 리스트는 지움 표시, 상품은 남는다', async () => {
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
        await prisma.categoryList.count({ where: { categoryListId } }),
      ).toBe(0);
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
});
