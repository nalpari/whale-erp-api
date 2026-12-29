import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { hashPassword } from '../src/auth/password';
import type { PosSessionResponseDto } from '../src/pos/auth/dto/pos-session.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps } from './hq-bp';

const PASSWORD = 'Whale-admin-1';

// 토스 POS 플러그인 로그인 · 가맹점 연결 · 메뉴를 실제 DB 로 확인한다. 연결 표의 기본키 · 외래키 · CHECK 와
// store 토큰으로만 열리는 메뉴 경로는 목으로 증명되지 않는다.
describe('토스 POS 플러그인 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let loginId: string;
  let adminAccountId: number;
  const stores: { storeId: number; storeCode: string; biz: string }[] = [];
  const merchantIds: string[] = [];

  const biz = () => String(randomInt(1_000_000_000, 9_999_999_999));
  const merchantId = () => {
    const id = String(randomInt(1, 2 ** 47));
    merchantIds.push(id);
    return id;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const n = randomInt(100_000, 899_999);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        tradeName: '토스 시험 BP',
        accountStatusCode: 'ACTIVE',
      },
    }));
    // 0 · 1: 번호가 서로 다른 점포, 2 · 3: 같은 번호 점포 둘
    const shared = biz();
    for (const [i, number] of [biz(), biz(), shared, shared].entries()) {
      const store = await prisma.store.create({
        data: {
          storeCode: `ST${n + i}`,
          bpCodeId,
          storeTypeCode: 'FRANCHISE',
          name: `토스 점포 ${i}`,
          storeStatusCode: 'OPERATING',
          businessProfile: { create: { bizRegistrationNumber: number } },
        },
      });
      stores.push({ ...store, biz: number });
    }
    const { roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    loginId = `toss${randomInt(10_000_000, 99_999_999)}`;
    const admin = await prisma.adminAccount.create({
      data: {
        loginId,
        bpCodeId,
        name: '홍길동',
        passwordHash: await hashPassword(PASSWORD),
        roleTypeCode: 'BM',
        roleGroupId,
        joinPathCode: 'SIGNUP',
        isAllStores: false,
        accountStatusCode: 'ACTIVE',
      },
    });
    adminAccountId = admin.adminAccountId;
    await prisma.adminStoreMapping.createMany({
      data: stores.map((s) => ({ adminAccountId, storeId: s.storeId })),
    });
  });

  afterAll(async () => {
    const byStore = { storeId: { in: stores.map((s) => s.storeId) } };
    const byAdmin = { adminAccountId };
    await prisma.posTossMerchant.deleteMany({
      where: { tossMerchantId: { in: merchantIds } },
    });
    await prisma.posSession.deleteMany({ where: byStore });
    await prisma.posDevice.deleteMany({ where: byStore });
    await prisma.adminLoginLog.deleteMany({ where: byAdmin });
    await prisma.adminStoreMapping.deleteMany({ where: byAdmin });
    await prisma.adminAccount.deleteMany({ where: byAdmin });
    await prisma.storeBusinessProfile.deleteMany({ where: byStore });
    await prisma.store.deleteMany({ where: byStore });
    await deleteBps(prisma, { where: { bpCodeId } });
    await app.close();
  });

  const tossLogin = (body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/pickup/pos/auth/toss-login')
      .send({
        loginId,
        password: PASSWORD,
        deviceUid: randomUUID(),
        tossMerchantName: '힘이나커피',
        ...body,
      });

  it('사업자등록번호가 같은 관리 점포로 로그인하고 연결을 기록한다', async () => {
    const id = merchantId();
    const res = await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[0].biz.replace(/^(\d{3})(\d{2})/, '$1-$2-'),
    }).expect(200);
    const session = res.body as PosSessionResponseDto;
    expect(session.store.storeCode).toBe(stores[0].storeCode);
    expect(session.accountKind).toBe('ERP');
    expect(
      await prisma.posTossMerchant.findUnique({
        where: { tossMerchantId: id },
      }),
    ).toMatchObject({
      storeId: stores[0].storeId,
      businessNumber: stores[0].biz,
      merchantName: '힘이나커피',
      linkedBy: adminAccountId,
    });
  });

  it('연결된 가맹점은 다음 로그인에서 그 점포로만 들어간다', async () => {
    const id = merchantId();
    await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[1].biz,
    }).expect(200);
    const again = await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[1].biz,
    }).expect(200);
    expect((again.body as PosSessionResponseDto).store.storeId).toBe(
      stores[1].storeId,
    );
    // 다른 점포로 바꾸려 해도 그 점포의 사업자등록번호가 같아야 한다
    const other = await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[1].biz,
      storeCode: stores[0].storeCode,
    }).expect(403);
    expect(other.body).toMatchObject({ code: 'BUSINESS_NUMBER_MISMATCH' });
  });

  it('접속은 마지막 사용 + 30일이고, 매출 전에는 점포를 바꿀 수 있지만 매출 뒤에는 바꿀 수 없다', async () => {
    const id = merchantId();
    const login = (storeCode: string) =>
      tossLogin({
        tossMerchantId: id,
        tossBusinessNumber: stores[2].biz,
        storeCode,
      });
    const first = (await login(stores[2].storeCode).expect(200))
      .body as PosSessionResponseDto;
    const days =
      (new Date(first.refreshTokenExpiresAt).getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(29.9);
    expect(first.tossMerchant).toEqual({ tossMerchantId: id, hasSales: false });

    // 매출 전 — 다른 점포코드로 로그인하면 연결이 옮겨지고 옛 점포 접속은 끝난다
    const moved = (await login(stores[3].storeCode).expect(200))
      .body as PosSessionResponseDto;
    expect(moved.store.storeId).toBe(stores[3].storeId);
    expect(
      await prisma.posTossMerchant.findUnique({
        where: { tossMerchantId: id },
      }),
    ).toMatchObject({ storeId: stores[3].storeId, firstSaleAt: null });
    await request(app.getHttpServer())
      .post('/pickup/pos/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(401);
    expect(
      await prisma.posSession.findFirst({
        where: { tossMerchantId: id, storeId: stores[2].storeId },
      }),
    ).toMatchObject({ revokeReason: 'TOSS_MERCHANT_RELINKED' });

    // 매출 보고 — 두 번 보내도 첫 시각 그대로
    const report = () =>
      request(app.getHttpServer())
        .post('/pickup/pos/toss-sales')
        .set('Authorization', `Bearer ${moved.accessToken}`)
        .expect(204);
    await report();
    const { firstSaleAt } = await prisma.posTossMerchant.findUniqueOrThrow({
      where: { tossMerchantId: id },
    });
    expect(firstSaleAt).not.toBeNull();
    await report();
    expect(
      (
        await prisma.posTossMerchant.findUniqueOrThrow({
          where: { tossMerchantId: id },
        })
      ).firstSaleAt,
    ).toEqual(firstSaleAt);

    // 매출 뒤 — 점포 변경은 409, 연결된 점포로는 들어가고 화면은 점포 변경을 표시하지 않는다
    const locked = await login(stores[2].storeCode).expect(409);
    expect(locked.body).toMatchObject({ code: 'TOSS_MERCHANT_HAS_SALES' });
    const after = (await login(stores[3].storeCode).expect(200))
      .body as PosSessionResponseDto;
    expect(after.tossMerchant).toEqual({ tossMerchantId: id, hasSales: true });
  });

  it('같은 번호 점포가 둘이면 후보를 주고, 점포코드를 넣으면 들어간다', async () => {
    const id = merchantId();
    const first = await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[2].biz,
    }).expect(409);
    expect(first.body).toMatchObject({
      code: 'STORE_SELECTION_REQUIRED',
      stores: [
        { storeCode: stores[2].storeCode, storeName: '토스 점포 2' },
        { storeCode: stores[3].storeCode, storeName: '토스 점포 3' },
      ],
    });
    const picked = await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[2].biz,
      storeCode: stores[3].storeCode.toLowerCase(),
    }).expect(200);
    expect((picked.body as PosSessionResponseDto).store.storeId).toBe(
      stores[3].storeId,
    );
  });

  it('번호가 다른 점포코드나 같은 번호 점포가 없으면 403 BUSINESS_NUMBER_MISMATCH', async () => {
    const mismatch = await tossLogin({
      tossMerchantId: merchantId(),
      tossBusinessNumber: stores[0].biz,
      storeCode: stores[1].storeCode,
    }).expect(403);
    expect(mismatch.body).toMatchObject({ code: 'BUSINESS_NUMBER_MISMATCH' });
    const none = await tossLogin({
      tossMerchantId: merchantId(),
      tossBusinessNumber: '0000000000',
    }).expect(403);
    expect(none.body).toMatchObject({ code: 'BUSINESS_NUMBER_MISMATCH' });
  });

  it('비밀번호가 틀리면 401 이고 연결을 만들지 않는다', async () => {
    const id = merchantId();
    await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[0].biz,
      password: 'wrong-password-1',
    }).expect(401);
    expect(
      await prisma.posTossMerchant.findUnique({
        where: { tossMerchantId: id },
      }),
    ).toBeNull();
  });

  it('메뉴는 store 토큰으로만 열리고 토큰의 점포 것이다', async () => {
    const res = await tossLogin({
      tossMerchantId: merchantId(),
      tossBusinessNumber: stores[0].biz,
    }).expect(200);
    const { accessToken } = res.body as PosSessionResponseDto;
    const menus = await request(app.getHttpServer())
      .get('/pickup/pos/menus')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(menus.body).toEqual({ sections: [], uncategorized: [] });
    const detail = await request(app.getHttpServer())
      .get('/pickup/pos/menus/2147483647')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(404);
    expect(detail.body).toMatchObject({ code: 'MENU_NOT_FOUND' });
    await request(app.getHttpServer()).get('/pickup/pos/menus').expect(401);
  });
});
