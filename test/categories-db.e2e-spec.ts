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
  CategoryListChoicesResponseDto,
  CategoryListsResponseDto,
  CategoryTreeResponseDto,
  CreateCategoryListResponseDto,
  CreateCategoryResponseDto,
} from '../src/categories/dto/category.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import type { ProductListDetailResponseDto } from '../src/products/dto/product-list.response.dto';
import type {
  CreateProductResponseDto,
  ProductDetailResponseDto,
  ProductPageResponseDto,
} from '../src/products/dto/product.response.dto';
import { createBp, deleteBaseInfo, deleteBps } from './hq-bp';

const PASSWORD = 'Whale-admin-1';
const STANDARD = '/categories/lists/standard';

/** 카테고리 정보 관리 — 표준 카테고리와 카테고리 리스트(/categories)를 실제 DB 로. */
describe('카테고리 정보 관리 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let otherBpCodeId: number;
  let bm: string;
  let otherBm: string;
  let fm: string;
  let pm: string;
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
    const loginId = `ct${randomInt(10_000_000, 99_999_999)}`;
    const { adminAccountId } = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId: bp,
        name: '카테고리 시험',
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

  const tree = async (path = STANDARD, token = bm) =>
    (await call('get', path, undefined, token).expect(200))
      .body as CategoryTreeResponseDto;
  const treeOf = (categoryListId: number) =>
    tree(`/categories/lists/${categoryListId}`);
  const productForm = (name: string, over: object = {}) => ({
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
    ...over,
  });
  const addProduct = async (name: string, over: object = {}, token = bm) =>
    (
      (
        await call('post', '/products', productForm(name, over), token).expect(
          201,
        )
      ).body as CreateProductResponseDto
    ).productId;
  const addProductList = async (
    name: string,
    productIds: number[] = [],
    token = bm,
  ) => {
    const res = await call('post', '/products/lists', { name }, token).expect(
      201,
    );
    const { productListId } = res.body as { productListId: number };
    for (const id of productIds)
      await call(
        'put',
        `/products/lists/${productListId}/products/${id}`,
      ).expect(200);
    return productListId;
  };
  /** 분류 추가 — 지금 트리의 updatedAt 을 실어 보낸다 */
  const addCategory = async (
    name: string,
    over: { parentCategoryId?: number; categoryListId?: number } = {},
  ) => {
    const now = over.categoryListId
      ? await treeOf(over.categoryListId)
      : await tree();
    const body = {
      categoryListId: now.categoryListId,
      updatedAt: now.updatedAt,
      name,
      ...over,
    };
    return (
      (await call('post', '/categories', body).expect(201))
        .body as CreateCategoryResponseDto
    ).categoryId;
  };
  const assign = async (
    categoryId: number,
    productIds: number[],
    status = 200,
    listId?: number,
  ) => {
    const { updatedAt } = await (listId ? treeOf(listId) : tree());
    return call('put', `/categories/${categoryId}/products`, {
      productIds,
      updatedAt,
    }).expect(status);
  };
  const addList = async (name: string, productListId: number) =>
    (
      (
        await call('post', '/categories/lists', { name, productListId }).expect(
          201,
        )
      ).body as CreateCategoryListResponseDto
    ).categoryListId;
  const nodeIn = (t: CategoryTreeResponseDto, categoryId: number) =>
    t.categories
      .flatMap((c) => [c, ...c.children])
      .find((c) => c.categoryId === categoryId);
  const unassignedIn = (t: CategoryTreeResponseDto) =>
    t.products.filter((p) => p.isUnassigned).map((p) => p.productId);

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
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

  /** 시험마다 빈 BP 에서 시작한다 */
  afterEach(() => deleteBaseInfo(prisma, bpIds));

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
    it.each([STANDARD, '/categories/lists', '/categories/lists/choices'])(
      '%s — 가맹 마스터 403, 플랫폼은 BP 를 골라야 한다',
      async (path) => {
        await call('get', path, undefined, fm).expect(403);
        await call('get', path, undefined, pm).expect(400);
        await call('get', path, undefined, pm, bpCodeId).expect(200);
      },
    );

    it('다른 BP 의 트리 · 분류 · 상품 · 상품 리스트는 쓸 수 없고 범위 밖 ID 는 404', async () => {
      const categoryId = await addCategory('커피');
      const mine = await tree();
      const { updatedAt, categoryListId } = mine;
      const asOther = (
        method: 'post' | 'put' | 'delete',
        path: string,
        body?: object,
      ) => call(method, path, body, otherBm).expect(404);
      const named = { name: '남', updatedAt };
      await asOther('post', '/categories', { ...named, categoryListId });
      await asOther('put', `/categories/${categoryId}`, {
        ...named,
        isActive: true,
      });
      await asOther('put', `/categories/${categoryId}/products`, {
        productIds: [],
        updatedAt,
      });
      await asOther('put', '/categories/order', {
        categoryListId,
        parentCategoryId: null,
        categoryIds: [categoryId],
        updatedAt,
      });
      await asOther('delete', `/categories/${categoryId}`);
      await call('delete', '/categories/9999999999').expect(404);
      await call('get', '/categories/lists/9999999999').expect(404);

      await assign(
        categoryId,
        [await addProduct('남의 상품', {}, otherBm)],
        400,
      );
      const productListId = await addProductList('남의 리스트', [], otherBm);
      await call('post', '/categories/lists', {
        name: '가을',
        productListId,
      }).expect(404);
      expect(await tree()).toEqual(mine);
    });

    it('다른 BP 의 카테고리 리스트는 조회 · 수정 · 복사 · 삭제 모두 404', async () => {
      const listId = await addList('여름', await addProductList('여름'));
      const mine = await treeOf(listId);
      const target = await addProductList('남의 리스트', [], otherBm);
      const path = `/categories/lists/${listId}`;
      const asOther = (
        method: 'get' | 'post' | 'put' | 'delete',
        to: string,
        body?: object,
      ) => call(method, to, body, otherBm).expect(404);
      await asOther('get', path);
      await asOther('put', path, {
        name: '남',
        isActive: false,
        updatedAt: mine.updatedAt,
      });
      await asOther('post', `${path}/copies`, {
        name: '남',
        productListId: target,
      });
      await asOther('delete', path);
      expect(await treeOf(listId)).toEqual(mine);
      const lists = (
        await call('get', '/categories/lists', undefined, otherBm).expect(200)
      ).body as CategoryListsResponseDto;
      expect(lists.total).toBe(0);
      const choices = async (token: string) =>
        (
          (await call('get', '/categories/lists/choices', undefined, token))
            .body as CategoryListChoicesResponseDto
        ).productLists.map((l) => l.productListId);
      expect(await choices(otherBm)).toEqual([target]);
      expect(await choices(bm)).toEqual([]);
      // 표준 복사는 자기 BP 의 표준만 — 내 표준의 분류를 넣으면 400 이고 내 표준은 그대로다
      const myStandard = await addCategory('내 표준 분류');
      const before = await tree();
      await call(
        'post',
        `${STANDARD}/copies`,
        { name: '남', productListId: target, categoryIds: [myStandard] },
        otherBm,
      ).expect(400);
      expect(await tree()).toEqual(before);
      // 이름은 BP 안에서만 겹치지 않으면 된다
      const sameName = { name: '여름', productListId: target };
      await call('post', '/categories/lists', sameName, otherBm).expect(201);
    });
  });

  describe('표준 카테고리', () => {
    it('처음은 비어 있고 1 · 2단계를 추가하면 SC 코드로 맨 아래에 붙는다', async () => {
      expect(await tree()).toMatchObject({
        name: '표준 카테고리',
        productList: null,
        categories: [],
        products: [],
      });
      const coffee = await addCategory('커피');
      const bakery = await addCategory('베이커리');
      const latte = await addCategory('라떼', { parentCategoryId: coffee });
      const now = await tree();
      expect(now.updatedByName).toBe('카테고리 시험');
      expect(now.categories).toMatchObject([
        {
          categoryId: coffee,
          categoryCode: 'SC0001',
          isActive: true,
          productIds: [],
          children: [
            { categoryId: latte, categoryCode: 'SC0003', name: '라떼' },
          ],
        },
        { categoryId: bakery, categoryCode: 'SC0002', children: [] },
      ]);
    });

    it('2단계 아래 · 다른 트리의 분류 아래 · 상품을 직접 배정한 1단계 아래에는 만들 수 없다', async () => {
      const coffee = await addCategory('커피');
      const latte = await addCategory('라떼', { parentCategoryId: coffee });
      const bakery = await addCategory('베이커리');
      await assign(bakery, [await addProduct('크루아상')]);
      const listId = await addList('여름', await addProductList('여름 메뉴'));
      const post = async (
        parentCategoryId: number,
        categoryListId?: number,
      ) => {
        const now = await (categoryListId ? treeOf(categoryListId) : tree());
        return call('post', '/categories', {
          categoryListId: now.categoryListId,
          parentCategoryId,
          name: 'x',
          updatedAt: now.updatedAt,
        });
      };
      expect((await post(latte)).status).toBe(400);
      expect((await post(coffee, listId)).status).toBe(400);
      const blocked = await post(bakery);
      expect(blocked.status).toBe(409);
      expect(messageOf(blocked)).toContain('상품 1개를 모두 빼야');
      await assign(bakery, []);
      expect((await post(bakery)).status).toBe(201);
    });

    it('이름과 사용 여부를 고치고, 낡은 화면은 409', async () => {
      const coffee = await addCategory('커피');
      const { updatedAt } = await tree();
      const body = { name: ' 음료 ', isActive: false, updatedAt };
      const res = await call('put', `/categories/${coffee}`, body).expect(200);
      const now = await tree();
      expect(now.updatedAt).toBe((res.body as { updatedAt: string }).updatedAt);
      expect(nodeIn(now, coffee)).toMatchObject({
        name: '음료',
        isActive: false,
      });
      await call('put', `/categories/${coffee}`, body).expect(409);
      await call('post', '/categories', {
        ...body,
        categoryListId: now.categoryListId,
        isActive: undefined,
      }).expect(409);
      await call(
        'delete',
        `/categories/${coffee}?updatedAt=${String(updatedAt)}`,
      ).expect(409);
      for (const name of ['  ', '가'.repeat(31)])
        await call('put', `/categories/${coffee}`, { ...body, name }).expect(
          400,
        );
    });

    it('형제끼리 순서를 바꾼다 — 구성이 다르면 409', async () => {
      const [a, b, c] = [
        await addCategory('a'),
        await addCategory('b'),
        await addCategory('c'),
      ];
      const [a1, a2] = [
        await addCategory('a1', { parentCategoryId: a }),
        await addCategory('a2', { parentCategoryId: a }),
      ];
      const reorder = async (
        parentCategoryId: number | null,
        categoryIds: number[],
        status = 200,
      ) => {
        const { categoryListId, updatedAt } = await tree();
        return call('put', '/categories/order', {
          categoryListId,
          parentCategoryId,
          categoryIds,
          updatedAt,
        }).expect(status);
      };
      await reorder(null, [c, a, b]);
      await reorder(a, [a2, a1]);
      const now = await tree();
      expect(now.categories.map((x) => x.categoryId)).toEqual([c, a, b]);
      expect(now.categories[1].children.map((x) => x.categoryId)).toEqual([
        a2,
        a1,
      ]);
      await reorder(null, [c, a], 409);
      await reorder(null, [c, a, a1], 409);
      await reorder(null, [a, a, b], 400);
      await reorder(2_000_000_000, [], 400);
      const last = await addCategory('d');
      expect((await tree()).categories.at(-1)?.categoryId).toBe(last);
    });

    it('저장 응답의 updatedAt 으로 이어 저장하고, 앞의 값으로 바꾼 순서는 409', async () => {
      const p = await addProduct('a');
      const [a, b] = [await addCategory('a'), await addCategory('b')];
      const { categoryListId, updatedAt } = await tree();
      const order = (categoryIds: number[], at: unknown) =>
        call('put', '/categories/order', {
          categoryListId,
          parentCategoryId: null,
          categoryIds,
          updatedAt: at,
        });
      const next = (res: { body: unknown }) =>
        (res.body as { updatedAt: unknown }).updatedAt;
      let at = next(await order([b, a], updatedAt).expect(200));
      await order([a, b], updatedAt).expect(409);
      for (const productIds of [[p], []])
        at = next(
          await call('put', `/categories/${a}/products`, {
            productIds,
            updatedAt: at,
          }).expect(200),
        );
      const body = { categoryListId, name: 'c', updatedAt: at };
      at = next(await call('post', '/categories', body).expect(201));
      const now = await tree();
      expect(now.updatedAt).toBe(at);
      expect(now.categories.map((c) => c.name)).toEqual(['b', 'a', 'c']);
    });

    it('한 분류에서 빼도 다른 분류 · 다른 트리의 배정은 남는다', async () => {
      const p = await addProduct('a');
      const listId = await addList('여름', await addProductList('여름', [p]));
      const [a, b] = [await addCategory('a'), await addCategory('b')];
      const c = await addCategory('c', { categoryListId: listId });
      await assign(a, [p]);
      await assign(b, [p]);
      await assign(c, [p], 200, listId);
      await assign(a, []);
      const now = await tree();
      expect(nodeIn(now, a)?.productIds).toEqual([]);
      expect(nodeIn(now, b)?.productIds).toEqual([p]);
      expect(nodeIn(await treeOf(listId), c)?.productIds).toEqual([p]);
    });

    it('배정 · 순서 · 빼기는 상품 ID 전부를 보낸다. 후보는 등록순으로 온다', async () => {
      const [p1, p2, p3] = [
        await addProduct('아메리카노'),
        await addProduct('라떼'),
        await addProduct('콜드브루'),
      ];
      const coffee = await addCategory('커피');
      await assign(coffee, [p3, p1]);
      let now = await tree();
      expect(nodeIn(now, coffee)?.productIds).toEqual([p3, p1]);
      expect(now.products.map((p) => p.productId)).toEqual([p1, p2, p3]);
      expect(unassignedIn(now)).toEqual([p2]);

      const kept = () =>
        prisma.categoryProduct.findUniqueOrThrow({
          where: {
            categoryId_productId: { categoryId: coffee, productId: p1 },
          },
        });
      const before = await kept();
      await assign(coffee, [p1, p2, p3]);
      now = await tree();
      expect(nodeIn(now, coffee)?.productIds).toEqual([p1, p2, p3]);
      expect((await kept()).createdAt).toEqual(before.createdAt);

      await assign(coffee, []);
      expect(unassignedIn(await tree())).toEqual([p1, p2, p3]);
      await assign(coffee, [p1, p1], 400);
      await assign(coffee, [2_000_000_000], 400);
    });

    it('2단계가 있는 1단계에는 배정할 수 없고, 미사용 분류에는 배정할 수 있지만 미배정으로 센다', async () => {
      const p = await addProduct('아메리카노');
      const coffee = await addCategory('커피');
      const hot = await addCategory('따뜻한', { parentCategoryId: coffee });
      const ice = await addCategory('아이스', { parentCategoryId: coffee });
      const blocked = await assign(coffee, [p], 409);
      expect(messageOf(blocked)).toContain('2단계 분류가 있어');
      const setUse = async (id: number, name: string, isActive: boolean) => {
        const { updatedAt } = await tree();
        await call('put', `/categories/${id}`, {
          name,
          isActive,
          updatedAt,
        }).expect(200);
      };
      await setUse(hot, '따뜻한', false);
      await assign(hot, [p]);
      expect(unassignedIn(await tree())).toEqual([p]);
      await assign(ice, [p]);
      expect(unassignedIn(await tree())).toEqual([]);
      // 상위 1단계가 미사용이면 사용 중인 2단계의 배정도 세지 않는다 — 상품 목록의 「미배정만」과 같은 판정
      await setUse(coffee, '커피', false);
      expect(unassignedIn(await tree())).toEqual([p]);
      const page = (
        await call('get', '/products?unassignedOnly=true').expect(200)
      ).body as ProductPageResponseDto;
      expect(page.items.map((i) => i.productId)).toEqual([p]);
    });

    it('1단계를 지우면 2단계도 함께 지움 표시 — 배정 · 점포의 분류 사용 설정은 유지되고 화면에서는 사라진다. 코드는 다시 쓰지 않는다', async () => {
      const p = await addProduct('아메리카노');
      const coffee = await addCategory('커피');
      const hot = await addCategory('따뜻한', { parentCategoryId: coffee });
      const tea = await addCategory('차');
      await assign(hot, [p]);
      const store = (
        await call('post', '/stores', {
          storeTypeCode: 'DIRECT',
          name: '분류 점포',
        }).expect(201)
      ).body as { storeId: number };
      await prisma.storeCategorySetting.create({
        data: {
          storeId: store.storeId,
          categoryId: hot,
          isUsed: false,
          updatedBy: accountIds[0],
        },
      });
      await call('delete', `/categories/${coffee}`).expect(204);
      const now = await tree();
      expect(now.categories.map((c) => c.categoryId)).toEqual([tea]);
      expect(unassignedIn(now)).toEqual([p]);
      // 행 · 배정 · 점포 설정은 그대로, 지움 표시만(2026-12-30 사용자 결정)
      expect(
        await prisma.category.findMany({
          where: { categoryId: { in: [coffee, hot] } },
          orderBy: { categoryId: 'asc' },
          select: { categoryId: true, isDeleted: true },
        }),
      ).toEqual([
        { categoryId: coffee, isDeleted: true },
        { categoryId: hot, isDeleted: true },
      ]);
      expect(
        await prisma.categoryProduct.count({ where: { categoryId: hot } }),
      ).toBe(1);
      expect(
        await prisma.storeCategorySetting.count({
          where: { storeId: store.storeId, categoryId: hot },
        }),
      ).toBe(1);
      // 지운 분류는 상품 상세 · 상품 목록 분류 필터에도 없다
      const detail = (await call('get', `/products/${p}`).expect(200)).body as {
        categories: unknown[];
      };
      expect(detail.categories).toEqual([]);
      // 지운 분류는 고치기 · 배정 · 삭제 · 상위 분류로 쓰기가 모두 없는 분류다
      const { categoryListId, updatedAt } = await tree();
      await call('put', `/categories/${hot}`, {
        name: 'x',
        isActive: true,
        updatedAt,
      }).expect(404);
      await call('put', `/categories/${hot}/products`, {
        productIds: [p],
        updatedAt,
      }).expect(404);
      await call('delete', `/categories/${coffee}`).expect(404);
      await call('post', '/categories', {
        categoryListId,
        parentCategoryId: coffee,
        name: 'x',
        updatedAt,
      }).expect(400);
      // 형제 순서는 살아 있는 분류끼리
      await call('put', '/categories/order', {
        categoryListId,
        parentCategoryId: null,
        categoryIds: [tea],
        updatedAt,
      }).expect(200);
      const next = await addCategory('새 분류');
      expect(nodeIn(await tree(), next)?.categoryCode).toBe('SC0004');

      const where = { storeId: store.storeId };
      await prisma.storeCategorySetting.deleteMany({ where });
      await prisma.productListScheduleHistory.deleteMany({ where });
      await prisma.productListSchedule.deleteMany({ where });
      await prisma.storeChangeHistory.deleteMany({ where });
      await prisma.storeBusinessProfile.deleteMany({ where });
      await prisma.store.deleteMany({ where });
    });

    it('분류 코드 4자리를 다 쓰면 409', async () => {
      await addCategory('커피');
      await prisma.baseInfoCodeCounter.updateMany({
        where: { bpCodeId, codePrefix: 'SC' },
        data: { lastNumber: 9_999 },
      });
      const { categoryListId, updatedAt } = await tree();
      await call('post', '/categories', {
        categoryListId,
        name: '더',
        updatedAt,
      }).expect(409);
    });
  });

  describe('상품 등록 · 수정 화면과 함께 고칠 때', () => {
    const detailOf = async (id: number) =>
      (await call('get', `/products/${id}`).expect(200))
        .body as ProductDetailResponseDto;

    it('카테고리 화면에서 배정을 바꾸면 열어 둔 상품 수정은 409 — 순서만 바꾼 상품은 그대로다', async () => {
      const [p1, p2] = [await addProduct('a'), await addProduct('b')];
      const coffee = await addCategory('커피');
      const opened = await detailOf(p1);
      await assign(coffee, [p1]);
      const stale = productForm('a', { updatedAt: opened.updatedAt });
      await call('put', `/products/${p1}`, stale).expect(409);

      const first = await detailOf(p1);
      await assign(coffee, [p2, p1]);
      expect((await detailOf(p1)).updatedAt).toBe(first.updatedAt);
      await assign(coffee, [p2]);
      const dropped = await detailOf(p1);
      expect(dropped.updatedAt).not.toBe(first.updatedAt);
      const second = await detailOf(p2);
      await call('delete', `/categories/${coffee}`).expect(204);
      expect((await detailOf(p1)).updatedAt).toBe(dropped.updatedAt);
      expect((await detailOf(p2)).updatedAt).not.toBe(second.updatedAt);
    });

    it('상품 화면에서 배정을 바꾸면 열어 둔 카테고리 화면의 저장은 409', async () => {
      const coffee = await addCategory('커피');
      const opened = await tree();
      const p = await addProduct('아메리카노', { categoryIds: [coffee] });
      await call('put', `/categories/${coffee}/products`, {
        productIds: [],
        updatedAt: opened.updatedAt,
      }).expect(409);
      expect(nodeIn(await tree(), coffee)?.productIds).toEqual([p]);

      // 카테고리를 건드리지 않은 상품 저장은 카테고리 화면을 낡게 하지 않는다
      const now = await tree();
      const { updatedAt } = await detailOf(p);
      await call(
        'put',
        `/products/${p}`,
        productForm('이름만', { categoryIds: [coffee], updatedAt }),
      ).expect(200);
      expect((await tree()).updatedAt).toBe(now.updatedAt);
      // 빼기만 해도 낡는다
      await call(
        'put',
        `/products/${p}`,
        productForm('이름만', { updatedAt: (await detailOf(p)).updatedAt }),
      ).expect(200);
      await call('put', `/categories/${coffee}/products`, {
        productIds: [p],
        updatedAt: now.updatedAt,
      }).expect(409);
    });

    it('상품을 리스트에서 빼거나 지워 배정이 풀리면 열어 둔 카테고리 화면의 저장은 409', async () => {
      const [p, q] = [await addProduct('a'), await addProduct('b')];
      const menu = await addProductList('여름', [p, q]);
      const listId = await addList('여름', menu);
      const coffee = await addCategory('커피');
      const drinks = await addCategory('음료', { categoryListId: listId });
      const item = `/products/lists/${menu}/products/${q}`;
      await assign(coffee, [p, q]);
      await assign(drinks, [p, q], 200, listId);
      let { updatedAt } = await treeOf(listId);
      const saveDrinks = () =>
        call('put', `/categories/${drinks}/products`, {
          productIds: [q, p],
          updatedAt,
        });
      // 뺐다가 다시 담아도 풀린 배정이 낡은 저장으로 되살아나지 않는다
      await call('delete', item).expect(200);
      await call('put', item).expect(200);
      await saveDrinks().expect(409);

      ({ updatedAt } = await treeOf(listId));
      await call('delete', item).expect(200);
      expect((await treeOf(listId)).updatedAt).toBe(updatedAt); // 풀린 배정이 없다

      const standard = await tree();
      await call('delete', `/products/${p}`).expect(204);
      await call('put', `/categories/${coffee}/products`, {
        productIds: [q],
        updatedAt: standard.updatedAt,
      }).expect(409);
      expect((await treeOf(listId)).updatedAt).not.toBe(updatedAt);
    });

    it('같은 화면에서 동시에 배정하면 하나만 저장된다', async () => {
      const [p1, p2] = [await addProduct('a'), await addProduct('b')];
      const coffee = await addCategory('커피');
      const { updatedAt } = await tree();
      const results = await Promise.all(
        [[p1], [p2]].map((productIds) =>
          call('put', `/categories/${coffee}/products`, {
            productIds,
            updatedAt,
          }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(nodeIn(await tree(), coffee)?.productIds).toHaveLength(1);
    });
  });

  describe('카테고리 리스트', () => {
    it('카테고리 리스트가 없는 상품 리스트에만 붙이고, 후보 · 목록 · 상세에 나온다', async () => {
      const [p1, p2] = [await addProduct('a'), await addProduct('b')];
      const summer = await addProductList('여름 메뉴', [p2, p1]);
      const choices = async () =>
        (
          (await call('get', '/categories/lists/choices').expect(200))
            .body as CategoryListChoicesResponseDto
        ).productLists;
      const before = await choices();
      expect(before).toMatchObject([
        { productListId: summer, isActive: false },
      ]);
      expect(before[0].productIds.sort()).toEqual([p1, p2].sort());

      const listId = await addList(' 여름 카테고리 ', summer);
      expect(await choices()).toEqual([]);
      const drinks = await addCategory('음료', { categoryListId: listId });
      await assign(drinks, [p1], 200, listId);

      const lists = (await call('get', '/categories/lists').expect(200))
        .body as CategoryListsResponseDto;
      expect(lists).toEqual({
        items: [
          {
            categoryListId: listId,
            categoryListCode: 'CT000002',
            name: '여름 카테고리',
            isActive: true,
            productList: { productListId: summer, name: '여름 메뉴' },
            categoryCount: 1,
            unassignedCount: 1,
          },
        ],
        total: 1,
      });
      const now = await treeOf(listId);
      expect(now).toMatchObject({
        categoryListCode: 'CT000002',
        productList: { productListId: summer, name: '여름 메뉴' },
        categories: [{ categoryCode: 'CL0001', productIds: [p1] }],
      });
      expect(now.products.map((p) => p.productId)).toEqual([p1, p2]);
      expect(unassignedIn(now)).toEqual([p2]);
      // 카테고리 리스트의 배정은 표준 카테고리와 따로다
      expect(unassignedIn(await tree())).toEqual([p1, p2]);

      const again = { name: '또', productListId: summer };
      await call('post', '/categories/lists', again).expect(409);
    });

    it('목록의 미배정 수는 트리와 같다 — 표준 카테고리의 배정과 미사용 분류의 배정은 배정으로 세지 않는다', async () => {
      const [p1, p2] = [await addProduct('a'), await addProduct('b')];
      const menu = await addProductList('여름', [p1, p2]);
      const listId = await addList('여름', menu);
      const on = { categoryListId: listId };
      const drinks = await addCategory('음료', on);
      const ice = await addCategory('아이스', {
        ...on,
        parentCategoryId: drinks,
      });
      await assign(ice, [p1], 200, listId);
      await assign(await addCategory('커피'), [p1, p2]);
      const counts = async () => {
        const { items } = (await call('get', '/categories/lists').expect(200))
          .body as CategoryListsResponseDto;
        const inTree = unassignedIn(await treeOf(listId)).length;
        return [items[0].unassignedCount, inTree];
      };
      const turn = async (id: number, isActive: boolean) => {
        const { updatedAt } = await treeOf(listId);
        const body = { name: '이름', isActive, updatedAt };
        await call('put', `/categories/${id}`, body).expect(200);
      };
      expect(await counts()).toEqual([1, 1]);
      await turn(drinks, false); // 상위가 미사용
      expect(await counts()).toEqual([2, 2]);
      await turn(drinks, true);
      await turn(ice, false);
      expect(await counts()).toEqual([2, 2]);
    });

    it('지운 상품 리스트는 후보가 아니고 카테고리 리스트를 붙일 수 없다', async () => {
      const productListId = await addProductList('여름');
      await call('delete', `/products/lists/${productListId}`).expect(204);
      const res = await call('get', '/categories/lists/choices');
      expect(res.body).toEqual({ productLists: [] });
      const named = { name: '여름', productListId };
      await call('post', '/categories/lists', named).expect(404);
    });

    it('상품 리스트에 담지 않은 상품은 배정할 수 없다', async () => {
      const [p1, p2] = [await addProduct('a'), await addProduct('b')];
      const listId = await addList('여름', await addProductList('여름', [p1]));
      const drinks = await addCategory('음료', { categoryListId: listId });
      await assign(drinks, [p1, p2], 400, listId);
      await assign(drinks, [p1], 200, listId);
    });

    it('같은 이름은 등록 · 수정 · 복사 모두 409, 표준 상품 리스트 · 없는 상품 리스트에는 붙일 수 없다', async () => {
      const [a, b, c] = [
        await addProductList('a'),
        await addProductList('b'),
        await addProductList('c'),
      ];
      const summer = await addList('여름', a);
      const winter = await addList('겨울', b);
      const taken = { name: '여름', productListId: c };
      for (const path of [
        '/categories/lists',
        `/categories/lists/${summer}/copies`,
      ]) {
        const res = await call('post', path, taken).expect(409);
        expect(messageOf(res)).toContain('이미 있는 리스트명입니다.');
      }
      const { updatedAt } = await treeOf(winter);
      const path = `/categories/lists/${winter}`;
      const body = { name: '여름', isActive: true, updatedAt };
      await call('put', path, body).expect(409);
      await call('put', path, {
        ...body,
        name: '겨울',
        isActive: false,
      }).expect(200);
      expect((await treeOf(winter)).isActive).toBe(false);
      await call('put', path, { ...body, name: '봄' }).expect(409);

      await tree(); // 표준 리스트가 없는 BP 면 만든다
      const standard = await prisma.productList.findFirstOrThrow({
        where: { bpCodeId, isStandard: true },
      });
      for (const productListId of [standard.productListId, 2_000_000_000])
        await call('post', '/categories/lists', {
          name: '새 리스트',
          productListId,
        }).expect(404);
      await call('post', '/categories/lists', {
        name: '가'.repeat(31),
        productListId: c,
      }).expect(400);
    });

    it('표준 카테고리가 아직 없는 BP 도 그 이름은 쓸 수 없다 — 쓰면 상품 등록이 막힌다', async () => {
      const productListId = await addProductList('여름');
      const named = { name: '표준 카테고리', productListId };
      await call('post', '/categories/lists', named).expect(409);
      await addProduct('a');
    });

    it('복사 — 분류 · 사용 여부 · 순서 · 배정이 따라가고, 새 상품 리스트에 없는 상품은 빠진다', async () => {
      const [p1, p2, p3, p4] = [
        await addProduct('a'),
        await addProduct('b'),
        await addProduct('c'),
        await addProduct('d'),
      ];
      const summer = await addList(
        '여름',
        await addProductList('여름', [p1, p2, p4]),
      );
      const on = { categoryListId: summer };
      const drinks = await addCategory('음료', on);
      const food = await addCategory('푸드', on);
      const ice = await addCategory('아이스', {
        ...on,
        parentCategoryId: drinks,
      });
      await assign(ice, [p4, p2, p1], 200, summer);
      await assign(food, [p2], 200, summer);
      await addCategory('표준 분류'); // 다른 트리의 1단계는 형제가 아니다
      let { updatedAt } = await treeOf(summer);
      const off = { name: '푸드', isActive: false, updatedAt };
      const saved = await call('put', `/categories/${food}`, off).expect(200);
      ({ updatedAt } = saved.body as { updatedAt: Date });
      await call('put', '/categories/order', {
        ...on,
        parentCategoryId: null,
        categoryIds: [food, drinks],
        updatedAt,
      }).expect(200);

      const path = `/categories/lists/${summer}`;
      await call('put', path, {
        name: '여름',
        isActive: false,
        updatedAt: (await treeOf(summer)).updatedAt,
      }).expect(200);

      const fall = await addProductList('가을', [p1, p3, p4]);
      const res = await call('post', `/categories/lists/${summer}/copies`, {
        name: '가을 카테고리',
        productListId: fall,
      }).expect(201);
      const { categoryListId } = res.body as CreateCategoryListResponseDto;
      const copy = await treeOf(categoryListId);
      expect(copy).toMatchObject({
        categoryListCode: 'CT000003',
        name: '가을 카테고리',
        isActive: false,
        productList: { productListId: fall },
        categories: [
          {
            name: '푸드',
            categoryCode: 'CL0004',
            isActive: false,
            productIds: [],
          },
          {
            name: '음료',
            categoryCode: 'CL0005',
            children: [
              { name: '아이스', categoryCode: 'CL0006', productIds: [p4, p1] },
            ],
          },
        ],
      });
      expect(unassignedIn(copy)).toEqual([p3]);
      const source = await treeOf(summer);
      expect(nodeIn(source, ice)?.productIds).toEqual([p4, p2, p1]);
      // 원본을 지워도 복사본은 그대로다
      await call('delete', path).expect(204);
      expect(await treeOf(categoryListId)).toEqual(copy);
    });

    it('표준 카테고리 복사 — 체크한 분류만, 2단계를 고르면 상위도 따라가고, 새 상품 리스트에 없는 상품은 빠진다', async () => {
      const [p1, p2, p3] = [
        await addProduct('a'),
        await addProduct('b'),
        await addProduct('c'),
      ];
      const drinks = await addCategory('음료');
      const ice = await addCategory('아이스', { parentCategoryId: drinks });
      await addCategory('핫', { parentCategoryId: drinks });
      const food = await addCategory('푸드');
      await assign(ice, [p2, p1]);
      await assign(food, [p3]);
      const before = await tree();

      const fall = await addProductList('가을', [p1, p3]);
      const res = await call('post', `${STANDARD}/copies`, {
        name: '가을 카테고리',
        productListId: fall,
        categoryIds: [ice],
      }).expect(201);
      const { categoryListId } = res.body as CreateCategoryListResponseDto;
      const copy = await treeOf(categoryListId);
      expect(copy).toMatchObject({
        name: '가을 카테고리',
        isActive: true,
        productList: { productListId: fall },
        categories: [
          {
            name: '음료',
            productIds: [],
            children: [{ name: '아이스', productIds: [p1] }],
          },
        ],
      });
      expect(copy.categories).toHaveLength(1);
      expect(copy.categories[0].children).toHaveLength(1);
      expect(copy.categories[0].categoryCode).toMatch(/^CL\d{4}$/);
      // 원본 표준 카테고리는 그대로다
      expect(await tree()).toEqual(before);

      // 선택을 보내지 않으면 전부 복사한다
      const winter = await addProductList('겨울', [p3]);
      const all = await call('post', `${STANDARD}/copies`, {
        name: '겨울 카테고리',
        productListId: winter,
      }).expect(201);
      const whole = await treeOf(
        (all.body as CreateCategoryListResponseDto).categoryListId,
      );
      expect(
        whole.categories.map((c) => [c.name, c.children.map((x) => x.name)]),
      ).toEqual([
        ['음료', ['아이스', '핫']],
        ['푸드', []],
      ]);
      expect(nodeIn(whole, whole.categories[1].categoryId)?.productIds).toEqual(
        [p3],
      );
    });

    it('표준 카테고리가 아직 없는 BP 에서 표준 복사를 부르면 표준을 먼저 만들고 복사한다', async () => {
      const productListId = await addProductList('여름');
      await prisma.categoryList.deleteMany({
        where: { bpCodeId, isStandard: true },
      });
      const res = await call('post', `${STANDARD}/copies`, {
        name: '여름 카테고리',
        productListId,
      }).expect(201);
      const copy = await treeOf(
        (res.body as CreateCategoryListResponseDto).categoryListId,
      );
      expect(copy).toMatchObject({ name: '여름 카테고리', categories: [] });
      expect(
        await prisma.categoryList.count({
          where: { bpCodeId, isStandard: true },
        }),
      ).toBe(1);
    });

    it('카테고리 리스트 복사도 체크한 분류만 — 원본에 없는 분류 · 빈 선택은 400', async () => {
      const p = await addProduct('a');
      const summer = await addList('여름', await addProductList('여름', [p]));
      const on = { categoryListId: summer };
      await addCategory('음료', on);
      const food = await addCategory('푸드', on);
      await assign(food, [p], 200, summer);
      const standardCategory = await addCategory('표준 분류');

      const fall = await addProductList('가을', [p]);
      const res = await call('post', `/categories/lists/${summer}/copies`, {
        name: '가을 카테고리',
        productListId: fall,
        categoryIds: [food],
      }).expect(201);
      const copy = await treeOf(
        (res.body as CreateCategoryListResponseDto).categoryListId,
      );
      expect(copy.categories).toMatchObject([
        { name: '푸드', productIds: [p], children: [] },
      ]);
      expect(copy.categories).toHaveLength(1);

      const winter = await addProductList('겨울', [p]);
      const named = { name: '겨울 카테고리', productListId: winter };
      const notInSource =
        '복사할 리스트에 없는 분류가 있습니다. 화면을 새로 고친 뒤 다시 선택해 주세요.';
      const noneChecked = '복사할 분류를 선택해 주세요.';
      for (const [path, categoryIds, message] of [
        [`/categories/lists/${summer}/copies`, [standardCategory], notInSource],
        [`/categories/lists/${summer}/copies`, [], noneChecked],
        [`/categories/lists/${summer}/copies`, null, noneChecked],
        [`${STANDARD}/copies`, [food], notInSource],
        [`${STANDARD}/copies`, [], noneChecked],
        [`${STANDARD}/copies`, null, noneChecked],
      ] as const) {
        const bad = await call('post', path, { ...named, categoryIds }).expect(
          400,
        );
        expect(messageOf(bad)).toContain(message);
      }
      // 없는 분류는 리스트를 만들기 전에 본다 — 이름이 겹쳐도 409 가 아니라 400 이다
      const taken = await call('post', `${STANDARD}/copies`, {
        name: '가을 카테고리',
        productListId: winter,
        categoryIds: [food],
      }).expect(400);
      expect(messageOf(taken)).toContain(notInSource);
      // 표준 복사도 리스트 등록과 같은 409 — 이미 있는 이름 · 카테고리 리스트가 있는 상품 리스트
      await call('post', `${STANDARD}/copies`, {
        name: '가을 카테고리',
        productListId: winter,
      }).expect(409);
      await call('post', `${STANDARD}/copies`, {
        name: '새 이름',
        productListId: fall,
      }).expect(409);
      // 400 이면 리스트도 만들지 않는다 — 겨울 상품 리스트는 여전히 후보다
      const { productLists } = (
        await call('get', '/categories/lists/choices').expect(200)
      ).body as CategoryListChoicesResponseDto;
      expect(productLists.map((l) => l.productListId)).toContain(winter);
    });

    it('삭제는 지움 표시 — 분류 · 배정은 유지되고(점포 상품 관리의 지난 일자) 상품 리스트 연결이 풀려 다시 후보가 된다. 표준 카테고리는 리스트로 다룰 수 없다', async () => {
      const p = await addProduct('a');
      const summer = await addProductList('여름', [p]);
      const listId = await addList('여름', summer);
      const drinks = await addCategory('음료', { categoryListId: listId });
      const ice = await addCategory('아이스', {
        categoryListId: listId,
        parentCategoryId: drinks,
      });
      const stale = await treeOf(listId);
      await assign(ice, [p], 200, listId);
      const path = `/categories/lists/${listId}`;
      await call(
        'delete',
        `${path}?updatedAt=${String(stale.updatedAt)}`,
      ).expect(409);
      await call('delete', path).expect(204);
      await call('get', path).expect(404);
      // 분류 · 배정은 그대로, 행은 지움 표시와 지울 때의 상품 리스트를 기록한다
      expect(
        await prisma.category.count({ where: { categoryListId: listId } }),
      ).toBe(2);
      expect(
        await prisma.categoryProduct.count({ where: { categoryId: ice } }),
      ).toBe(1);
      expect(
        await prisma.categoryList.findUniqueOrThrow({
          where: { categoryListId: listId },
          select: {
            isDeleted: true,
            productListId: true,
            deletedProductListId: true,
          },
        }),
      ).toEqual({
        isDeleted: true,
        productListId: null,
        deletedProductListId: summer,
      });
      // 목록 · 고치기 · 복사에서는 없는 리스트다
      const lists = (await call('get', '/categories/lists').expect(200))
        .body as { items: { categoryListId: number }[] };
      expect(lists.items.map((l) => l.categoryListId)).not.toContain(listId);
      await call('put', path, {
        name: '여름2',
        isActive: true,
        updatedAt: stale.updatedAt,
      }).expect(404);
      await call('post', `${path}/copies`, {
        name: '여름 복사',
        productListId: summer,
      }).expect(404);
      const detail = (
        await call('get', `/products/lists/${summer}`).expect(200)
      ).body as ProductListDetailResponseDto;
      expect(detail).toMatchObject({
        categoryList: null,
        products: [{ productId: p }],
      });
      // 지운 리스트 코드는 다시 쓰지 않는다 — 이름은 살아 있는 리스트끼리만 겹치지 않는다
      const next = await addList('여름', summer);
      expect((await treeOf(next)).categoryListCode).toBe('CT000003');

      const { categoryListId, updatedAt } = await tree();
      const standard = `/categories/lists/${categoryListId}`;
      await call('get', standard).expect(404);
      await call('put', standard, {
        name: 'x',
        isActive: false,
        updatedAt,
      }).expect(404);
      await call('delete', standard).expect(404);
      await call('post', `${standard}/copies`, {
        name: 'x',
        productListId: summer,
      }).expect(404);
    });
  });
});
