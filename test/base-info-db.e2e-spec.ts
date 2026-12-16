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
  CreateOptionProductResponseDto,
  FavoriteOptionProductListResponseDto,
  OptionProductDetailResponseDto,
  OptionProductListResponseDto,
} from '../src/option-products/dto/option-product.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import type {
  CreateProductBadgeResponseDto,
  ProductBadgeDetailResponseDto,
  ProductBadgeListResponseDto,
} from '../src/product-badges/dto/product-badge.response.dto';
import { createBp, deleteBps } from './hq-bp';

const PASSWORD = 'Whale-admin-1';

/**
 * 기초정보관리 — 옵션 상품(/option-products) · 상품 뱃지(/product-badges)를 실제 DB 로: 메뉴 권한 · BP 격리 · 이름 중복(공백 ·
 * 대소문자 무시) · 동시 등록의 코드와 즐겨찾기 10개 · 순서 · 낙관적 잠금 · 지움 표시 · DB 제약.
 */
describe('옵션 상품 · 상품 뱃지 (e2e, DB)', () => {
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
    const loginId = `bi${randomInt(10_000_000, 99_999_999)}`;
    const { adminAccountId } = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId: bp,
        name: '기초정보 시험',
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
    token: string,
    body?: object,
    bp?: number,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    if (bp) req.set('X-Bp-Code-Id', String(bp));
    return body ? req.send(body) : req;
  };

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

  afterAll(async () => {
    if (prisma && bpIds.length) {
      const where = { bpCodeId: { in: bpIds } };
      await prisma.optionProductFavorite.deleteMany({ where });
      await prisma.optionProduct.deleteMany({ where });
      await prisma.productBadge.deleteMany({ where });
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

  const addOption = async (body: object, token = bm) =>
    (await call('post', '/option-products', token, body).expect(201))
      .body as CreateOptionProductResponseDto;
  const favoriteIds = async () =>
    (
      (await call('get', '/option-products/favorites', bm).expect(200))
        .body as FavoriteOptionProductListResponseDto
    ).items.map((f) => f.optionProductId);

  describe('권한 · BP', () => {
    it.each(['/option-products', '/product-badges'])(
      '%s — 가맹 마스터 403, 플랫폼은 BP 를 골라야 하고(400) 고르면 200',
      async (path) => {
        await call('get', path, fm).expect(403);
        await call('get', path, pm).expect(400);
        await call('get', path, pm, undefined, bpCodeId).expect(200);
        await call('get', path, bm, undefined, otherBpCodeId).expect(403);
      },
    );

    it('플랫폼 계정이 등록하면 고른 BP 에 들어간다 — 고르지 않으면 400', async () => {
      const name = '플랫폼 등록';
      const badge = { badgeClass: 'MARKETING', name, color: '#000000' };
      await call('post', '/option-products', pm, { name }).expect(400);
      await call('post', '/product-badges', pm, badge).expect(400);
      await call(
        'post',
        '/option-products',
        pm,
        { name },
        otherBpCodeId,
      ).expect(201);
      await call('post', '/product-badges', pm, badge, otherBpCodeId).expect(
        201,
      );
      const where = { name, bpCodeId: otherBpCodeId };
      expect(await prisma.optionProduct.count({ where })).toBe(1);
      expect(await prisma.productBadge.count({ where })).toBe(1);
    });

    it('로그인 정보의 메뉴에 기초정보관리와 두 화면이 BP 마스터에게만 나온다', async () => {
      const menusOf = async (token: string) =>
        JSON.stringify(
          (
            (await call('get', '/auth/admin/login-info', token).expect(200))
              .body as { menus: unknown }
          ).menus,
        );
      const mine = await menusOf(bm);
      expect(mine).toContain('/option-products');
      expect(mine).toContain('/product-badges');
      expect(mine).not.toContain('/products');
      expect(await menusOf(fm)).not.toContain('/option-products');
    });
  });

  describe('옵션 상품', () => {
    it('코드는 BP 마다 OP000001 부터, 동시에 등록해도 겹치지 않는다', async () => {
      const created = await Promise.all(
        ['샷 추가', 'Vanilla Syrup', '덜 달게', '얼음 적게'].map((name) =>
          addOption({ name, extraPriceAmount: 500 }),
        ),
      );
      expect(created.map((c) => c.optionProductCode).sort()).toEqual([
        'OP000001',
        'OP000002',
        'OP000003',
        'OP000004',
      ]);
      expect(
        (await addOption({ name: '샷 추가' }, otherBm)).optionProductCode,
      ).toBe('OP000002'); // 플랫폼 계정이 위에서 하나 넣었다
    });

    it('이름은 공백 · 대소문자를 빼고 겹치지 않는다 — 동시에 보내도 하나만 된다', async () => {
      const res = await call('post', '/option-products', bm, {
        name: ' vanillasyrup ',
      }).expect(409);
      expect(res.body).toMatchObject({
        code: 'OPTION_PRODUCT_NAME_DUPLICATED',
        duplicate: { name: 'Vanilla Syrup', isActive: true },
      });
      const check = await call(
        'get',
        `/option-products/name-availability?name=${encodeURIComponent('VANILLA syrup')}`,
        bm,
      ).expect(200);
      expect(check.body).toMatchObject({
        available: false,
        duplicate: { name: 'Vanilla Syrup' },
      });
      const both = await Promise.all(
        ['휘핑 추가', '휘핑추가'].map((name) =>
          call('post', '/option-products', bm, { name }),
        ),
      );
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('입력 검사 — 빈 이름 · 31자 · 음수 · 10자리 · null 은 400', async () => {
      const empty = await call('post', '/option-products', bm, {
        name: '   ',
      }).expect(400);
      expect(JSON.stringify(empty.body)).toContain(
        '옵션 상품명을 입력해 주세요.',
      );
      for (const body of [
        { name: '가'.repeat(31) },
        { name: '음수', extraPriceAmount: -1 },
        { name: '큰수', extraPriceAmount: 1_000_000_000 },
        { name: '소수', extraPriceAmount: 1.5 },
        { name: '널', isActive: null },
      ])
        await call('post', '/option-products', bm, body).expect(400);
    });

    it('목록 — 코드 내림차순, 이름 · 코드로 찾고 숫자 카드는 전체에서 센다', async () => {
      const list = (
        await call(
          'get',
          `/option-products?keyword=${encodeURIComponent('vanilla SY')}`,
          bm,
        ).expect(200)
      ).body as OptionProductListResponseDto;
      expect(list.items.map((i) => i.name)).toEqual(['Vanilla Syrup']);
      expect(list.total).toBe(1);
      expect(list.counts).toEqual({
        all: 5,
        active: 5,
        inactive: 0,
        unused: 5,
      });
      const byCode = (
        await call('get', '/option-products?keyword=op00000', bm).expect(200)
      ).body as OptionProductListResponseDto;
      const codes = byCode.items.map((i) => i.optionProductCode);
      expect(codes).toEqual([...codes].sort().reverse());
      expect(codes).toHaveLength(5);
      // 와일드카드는 글자 그대로
      const percent = (
        await call('get', '/option-products?keyword=%25', bm).expect(200)
      ).body as OptionProductListResponseDto;
      expect(percent.total).toBe(0);
      await call('get', '/option-products?isActive=yes', bm).expect(400);
      await call('get', '/option-products?pageSize=20', bm).expect(400);
    });

    it('수정 — 옛 updatedAt 은 409, 비활성이면 즐겨찾기에서 빠진다', async () => {
      const a = await addOption({ name: '펄 추가', isFavorite: true });
      const b = await addOption({ name: '꿀 추가', isFavorite: true });
      expect([a.favoriteOrder, b.favoriteOrder]).toEqual([1, 2]);
      const path = `/option-products/${a.optionProductId}`;
      const before = (await call('get', path, bm).expect(200))
        .body as OptionProductDetailResponseDto;
      expect(before).toMatchObject({
        isFavorite: true,
        favoriteOrder: 1,
        isDeletable: true,
        usages: [],
      });
      const body = {
        name: '펄추가',
        extraPriceAmount: 700,
        isActive: false,
        updatedAt: before.updatedAt,
      };
      await call('put', path, bm, body).expect(200);
      await call('put', path, bm, body).expect(409);
      expect(await favoriteIds()).toEqual([b.optionProductId]);
      const inactive = (
        await call('get', '/option-products?isActive=false', bm).expect(200)
      ).body as OptionProductListResponseDto;
      expect(inactive.items.map((i) => i.name)).toEqual(['펄추가']);
      expect(inactive.counts.inactive).toBe(1);
      const fresh = (
        await call('get', `/option-products/${b.optionProductId}`, bm)
      ).body as OptionProductDetailResponseDto;
      const named = await call(
        'put',
        `/option-products/${b.optionProductId}`,
        bm,
        {
          name: 'vanilla  SYRUP',
          extraPriceAmount: 0,
          isActive: true,
          updatedAt: fresh.updatedAt,
        },
      ).expect(409);
      expect(named.body).toMatchObject({
        code: 'OPTION_PRODUCT_NAME_DUPLICATED',
        duplicate: { name: 'Vanilla Syrup' },
      });
      const after = (await call('get', path, bm).expect(200))
        .body as OptionProductDetailResponseDto;
      expect(after).toMatchObject({
        name: '펄추가',
        extraPriceAmount: 700,
        isActive: false,
        favoriteOrder: null,
      });
      await call('put', `${path}/favorite`, bm).expect(409);
      await call('patch', `${path}/active`, bm, { isActive: true }).expect(200);
      await call('put', `${path}/favorite`, bm).expect(200);
      await call('put', `${path}/favorite`, bm).expect(200);
      expect(await favoriteIds()).toEqual([
        b.optionProductId,
        a.optionProductId,
      ]);
    });

    it('즐겨찾기 순서 바꾸기 · 빼기 · 10개 상한(동시에 넣어도)', async () => {
      const [x, y] = await favoriteIds();
      const other = await addOption(
        { name: '남의 즐겨찾기', isFavorite: true },
        otherBm,
      );
      expect(other.favoriteOrder).toBe(1);
      expect(await favoriteIds()).toEqual([x, y]);
      await call('put', '/option-products/favorites', bm, {
        optionProductIds: [y, x],
      }).expect(200);
      expect(await favoriteIds()).toEqual([y, x]);
      await call('put', '/option-products/favorites', bm, {
        optionProductIds: [y],
      }).expect(409);
      await call('delete', `/option-products/${y}/favorite`, bm).expect(200);
      expect(await favoriteIds()).toEqual([x]);
      const results = await Promise.all(
        Array.from({ length: 11 }, (_, i) =>
          call('post', '/option-products', bm, {
            name: `즐겨찾기 ${i}`,
            isFavorite: true,
          }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(9);
      expect(results.filter((r) => r.status === 409)).toHaveLength(2);
      const rows = await prisma.optionProductFavorite.findMany({
        where: { bpCodeId },
        orderBy: { displayOrder: 'asc' },
      });
      expect(rows.map((r) => r.displayOrder)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
      ]);
      const favoriteOnly = (
        await call('get', '/option-products?favoriteOnly=true', bm).expect(200)
      ).body as OptionProductListResponseDto;
      expect(favoriteOnly.total).toBe(10);
      // 다른 BP 의 즐겨찾기는 그대로다
      expect(
        await prisma.optionProductFavorite.findMany({
          where: { bpCodeId: otherBpCodeId },
          select: { optionProductId: true, displayOrder: true },
        }),
      ).toEqual([{ optionProductId: other.optionProductId, displayOrder: 1 }]);
      // 별을 동시에 눌러도 번호가 겹치지 않는다
      const ids = await favoriteIds();
      await Promise.all(
        ids
          .slice(0, 5)
          .map((id) =>
            call('delete', `/option-products/${id}/favorite`, bm).expect(200),
          ),
      );
      await Promise.all(
        ids
          .slice(0, 5)
          .map((id) =>
            call('put', `/option-products/${id}/favorite`, bm).expect(200),
          ),
      );
      const again = await prisma.optionProductFavorite.findMany({
        where: { bpCodeId },
        orderBy: { displayOrder: 'asc' },
      });
      expect(again.map((r) => r.displayOrder)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
      ]);
    });

    it('삭제하면 목록 · 즐겨찾기에서 빠지고 이름은 다시, 코드는 다시 쓰지 않는다', async () => {
      const option = await addOption({ name: '지울 옵션' });
      const path = `/option-products/${option.optionProductId}`;
      await call('delete', path, otherBm).expect(404);
      await call('delete', path, bm).expect(204);
      await call('get', path, bm).expect(404);
      await call('delete', path, bm).expect(404);
      const again = await addOption({ name: '지울 옵션' });
      expect(again.optionProductCode > option.optionProductCode).toBe(true);
      await call('get', '/option-products/9999999999', bm).expect(404);
    });
  });

  describe('상품 뱃지', () => {
    const add = async (body: object) =>
      (await call('post', '/product-badges', bm, body).expect(201))
        .body as CreateProductBadgeResponseDto;

    it('등록 · 목록(최근이 위) · 거르기', async () => {
      await add({ badgeClass: 'MARKETING', name: 'NEW', color: '#00875F' });
      await add({
        badgeClass: 'ATTRIBUTE',
        name: '디카페인',
        color: '#875f00',
      });
      // 다른 BP 는 같은 명칭을 쓸 수 있다
      await call('post', '/product-badges', otherBm, {
        badgeClass: 'MARKETING',
        name: 'NEW',
        color: '#00875f',
      }).expect(201);
      const all = (await call('get', '/product-badges', bm).expect(200))
        .body as ProductBadgeListResponseDto;
      expect(all.items.map((b) => [b.name, b.color, b.isActive])).toEqual([
        ['디카페인', '#875f00', true],
        ['NEW', '#00875f', true],
      ]);
      const filtered = (
        await call(
          'get',
          '/product-badges?badgeClass=MARKETING&isActive=true&keyword=n%20e',
          bm,
        ).expect(200)
      ).body as ProductBadgeListResponseDto;
      expect(filtered.items.map((b) => b.name)).toEqual(['NEW']);
      await call('get', '/product-badges?badgeClass=ETC', bm).expect(400);
    });

    it('명칭은 분류가 달라도 겹치지 않고, 색은 색판의 값만 받는다', async () => {
      const dup = await call('post', '/product-badges', bm, {
        badgeClass: 'ATTRIBUTE',
        name: 'n ew',
        color: '#875f00',
      }).expect(409);
      expect((dup.body as { message: string }).message).toBe(
        '이미 있는 명칭입니다(마케팅 · NEW).',
      );
      const color = await call('post', '/product-badges', bm, {
        badgeClass: 'ATTRIBUTE',
        name: '매움',
        color: '#123456',
      }).expect(400);
      expect(JSON.stringify(color.body)).toContain('색상을 선택해 주세요.');
      await call('post', '/product-badges', bm, {
        badgeClass: 'ATTRIBUTE',
        name: '열한글자가되는뱃지이름',
        color: '#875f00',
      }).expect(400);
    });

    it('수정 · 상태 스위치 · 삭제', async () => {
      const { productBadgeId } = await add({
        badgeClass: 'ATTRIBUTE',
        name: '매운맛',
        color: '#d70000',
      });
      const path = `/product-badges/${productBadgeId}`;
      const before = (await call('get', path, bm).expect(200))
        .body as ProductBadgeDetailResponseDto;
      expect(before.isDeletable).toBe(true);
      const body = {
        badgeClass: 'MARKETING',
        name: '매운맛',
        color: '#ff0000',
        isActive: true,
        updatedAt: before.updatedAt,
      };
      await call('put', path, bm, body).expect(200);
      await call('put', path, bm, body).expect(409);
      const { updatedAt } = (await call('get', path, bm))
        .body as ProductBadgeDetailResponseDto;
      const dup = await call('put', path, bm, {
        ...body,
        name: 'ne w',
        updatedAt,
      }).expect(409);
      expect((dup.body as { message: string }).message).toContain('NEW');
      await call('patch', `${path}/active`, bm, { isActive: false }).expect(
        200,
      );
      expect((await call('get', path, bm)).body).toMatchObject({
        badgeClass: 'MARKETING',
        color: '#ff0000',
        isActive: false,
      });
      await call('get', path, otherBm).expect(404);
      await call('delete', path, bm).expect(204);
      await call('get', path, bm).expect(404);
      await add({ badgeClass: 'ATTRIBUTE', name: '매운맛', color: '#d70000' });
    });
  });

  it('DB 의 마지막 선 — 즐겨찾기 순서는 한 BP 에서 겹치지 않는다', async () => {
    const favorite = await prisma.optionProductFavorite.findFirstOrThrow({
      where: { bpCodeId },
    });
    const spare = await addOption({ name: '순서 시험' });
    await expect(
      prisma.optionProductFavorite.create({
        data: {
          bpCodeId,
          optionProductId: spare.optionProductId,
          displayOrder: favorite.displayOrder,
          createdBy: favorite.createdBy,
        },
      }),
    ).rejects.toThrow('option_product_favorites_bp_code_id_display_order_excl');
  });

  it('DB 의 마지막 선 — 이름 부분 고유와 색 모양', async () => {
    await prisma.productBadge.deleteMany({ where: { bpCodeId } });
    await prisma.productBadge.create({
      data: {
        bpCodeId,
        badgeClass: 'ATTRIBUTE',
        name: 'NEW',
        color: '#000000',
      },
    });
    const data = { bpCodeId, badgeClass: 'MARKETING' as const };
    await expect(
      prisma.productBadge.create({
        data: { ...data, name: ' n e w', color: '#000000' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.productBadge.create({
        data: { ...data, name: '색오류', color: '#ABCDEF' },
      }),
    ).rejects.toThrow('product_badges_color_format');
  });
});
