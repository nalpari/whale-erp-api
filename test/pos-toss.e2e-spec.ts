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
  // 다른 BP — 가맹점 ID 는 서버가 진위를 확인할 수 없어, 남의 연결을 가져가지 못하는지 본다
  let otherBpCodeId: number;
  let otherLoginId: string;
  let otherAdminAccountId: number;
  let otherStore: { storeId: number; storeCode: string };
  // 플랫폼 관리자 — 연결 해제
  let platformLoginId: string;
  let platformAdminAccountId: number;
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

    // 다른 BP 에 stores[0] 과 같은 번호의 점포 — 탈퇴 · 삭제 뒤처럼 번호가 겹칠 수 있다
    ({ bpCodeId: otherBpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n + 50}`,
        tradeName: '토스 다른 BP',
        accountStatusCode: 'ACTIVE',
      },
    }));
    otherStore = await prisma.store.create({
      data: {
        storeCode: `ST${n + 50}`,
        bpCodeId: otherBpCodeId,
        storeTypeCode: 'FRANCHISE',
        name: '다른 BP 점포',
        storeStatusCode: 'OPERATING',
        businessProfile: { create: { bizRegistrationNumber: stores[0].biz } },
      },
    });
    otherLoginId = `tosx${randomInt(10_000_000, 99_999_999)}`;
    const other = await prisma.adminAccount.create({
      data: {
        loginId: otherLoginId,
        bpCodeId: otherBpCodeId,
        name: '김철수',
        passwordHash: await hashPassword(PASSWORD),
        roleTypeCode: 'BM',
        roleGroupId,
        joinPathCode: 'SIGNUP',
        isAllStores: false,
        accountStatusCode: 'ACTIVE',
      },
    });
    otherAdminAccountId = other.adminAccountId;
    await prisma.adminStoreMapping.create({
      data: {
        adminAccountId: otherAdminAccountId,
        storeId: otherStore.storeId,
      },
    });

    const platform = await prisma.bpCode.findFirstOrThrow({
      where: { isPlatform: true },
    });
    const pmGroup = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'PM000001' },
    });
    platformLoginId = `tosp${randomInt(10_000_000, 99_999_999)}`;
    ({ adminAccountId: platformAdminAccountId } =
      await prisma.adminAccount.create({
        data: {
          loginId: platformLoginId,
          bpCodeId: platform.bpCodeId,
          name: '이운영',
          passwordHash: await hashPassword(PASSWORD),
          roleTypeCode: 'PA',
          roleGroupId: pmGroup.roleGroupId,
          joinPathCode: 'PLATFORM',
          isAllStores: true,
          accountStatusCode: 'ACTIVE',
        },
      }));
  });

  afterAll(async () => {
    const byStore = {
      storeId: { in: [...stores, otherStore].map((s) => s.storeId) },
    };
    const byAdmin = {
      adminAccountId: {
        in: [adminAccountId, otherAdminAccountId, platformAdminAccountId],
      },
    };
    await prisma.posTossMerchant.deleteMany({
      where: { tossMerchantId: { in: merchantIds } },
    });
    await prisma.posSession.deleteMany({ where: byStore });
    await prisma.posDevice.deleteMany({ where: byStore });
    await prisma.pickupStoreSetting.deleteMany({ where: byStore });
    await prisma.adminLoginLog.deleteMany({ where: byAdmin });
    await prisma.adminSession.deleteMany({ where: byAdmin });
    await prisma.adminStoreMapping.deleteMany({ where: byAdmin });
    await prisma.adminAccount.deleteMany({ where: byAdmin });
    await prisma.storeBusinessProfile.deleteMany({ where: byStore });
    await prisma.store.deleteMany({ where: byStore });
    await deleteBps(prisma, {
      where: { bpCodeId: { in: [bpCodeId, otherBpCodeId] } },
    });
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

  it('다른 BP 의 관리자는 연결된 가맹점을 가져가지 못한다', async () => {
    const id = merchantId();
    await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[0].biz,
    }).expect(200);
    const before = await prisma.posTossMerchant.findUniqueOrThrow({
      where: { tossMerchantId: id },
    });
    // 점포코드 없이 — 연결된 점포를 관리하지 않는다
    expect(
      (
        await tossLogin({
          loginId: otherLoginId,
          tossMerchantId: id,
          tossBusinessNumber: stores[0].biz,
        }).expect(403)
      ).body,
    ).toMatchObject({ code: 'STORE_NOT_MANAGED' });
    // 자기 점포코드 · 연결 때와 같은 번호로 — 다른 BP 라 옮기지 않는다
    expect(
      (
        await tossLogin({
          loginId: otherLoginId,
          tossMerchantId: id,
          tossBusinessNumber: stores[0].biz,
          storeCode: otherStore.storeCode,
        }).expect(409)
      ).body,
    ).toMatchObject({ code: 'TOSS_MERCHANT_LINKED' });
    expect(
      await prisma.posTossMerchant.findUniqueOrThrow({
        where: { tossMerchantId: id },
      }),
    ).toEqual(before);
    // 원래 점포의 접속은 그대로 살아 있다
    expect(
      await prisma.posSession.findMany({
        where: { tossMerchantId: id },
        select: { storeId: true, revokedAt: true },
      }),
    ).toEqual([{ storeId: stores[0].storeId, revokedAt: null }]);
  });

  it('토스 접속은 메뉴만 열고 매장 프로그램의 주문 · 설정 · 주문받기 경로는 403', async () => {
    const res = await tossLogin({
      tossMerchantId: merchantId(),
      tossBusinessNumber: stores[1].biz,
    }).expect(200);
    const auth = `Bearer ${(res.body as PosSessionResponseDto).accessToken}`;
    const server = app.getHttpServer();
    await request(server)
      .get('/pickup/pos/menus')
      .set('Authorization', auth)
      .expect(200);
    await request(server)
      .get('/pickup/pos/active-orders')
      .set('Authorization', auth)
      .expect(403);
    await request(server)
      .get('/pickup/pos/order-settings')
      .set('Authorization', auth)
      .expect(403);
    await request(server)
      .put('/pickup/pos/accepting-orders')
      .set('Authorization', auth)
      .send({ isAcceptingOrders: true })
      .expect(403);
  });

  it('매장 PC 로 등록하지 않아 로그아웃이 점포의 주문받기를 끄지 않는다', async () => {
    // 매장 프로그램 PC 신호가 끊긴 상태(켜진 PC 없음)에서 주문받기 ON
    await prisma.pickupStoreSetting.upsert({
      where: { storeId: stores[1].storeId },
      create: { storeId: stores[1].storeId, isAcceptingOrders: true },
      update: { isAcceptingOrders: true },
    });
    const deviceUid = randomUUID();
    const res = await tossLogin({
      deviceUid,
      tossMerchantId: merchantId(),
      tossBusinessNumber: stores[1].biz,
    }).expect(200);
    expect(
      await prisma.posDevice.findUnique({
        where: { storeId_deviceUid: { storeId: stores[1].storeId, deviceUid } },
      }),
    ).toBeNull();
    const { accessToken } = res.body as PosSessionResponseDto;
    await request(app.getHttpServer())
      .post('/pickup/pos/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(204);
    expect(
      await prisma.pickupStoreSetting.findUniqueOrThrow({
        where: { storeId: stores[1].storeId },
        select: { isAcceptingOrders: true },
      }),
    ).toEqual({ isAcceptingOrders: true });
  });

  it('플랫폼 관리자가 선점된 연결을 해제하면 접속이 끝나고 실제 주인이 다시 연결한다', async () => {
    const id = merchantId();
    // 다른 BP 가 먼저 연결하고 매출까지 기록해 점포 변경을 막아 둔다
    const squatter = await tossLogin({
      loginId: otherLoginId,
      tossMerchantId: id,
      tossBusinessNumber: stores[0].biz,
    }).expect(200);
    const { accessToken } = squatter.body as PosSessionResponseDto;
    await request(app.getHttpServer())
      .post('/pickup/pos/toss-sales')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(204);

    const adminToken = async (id_: string) =>
      (
        (
          await request(app.getHttpServer())
            .post('/auth/admin/login')
            .send({ loginId: id_, password: PASSWORD })
            .expect(200)
        ).body as { accessToken: string }
      ).accessToken;
    const unlink = (token: string, merchant: string) =>
      request(app.getHttpServer())
        .delete(`/pickup/pos/toss-merchants/${merchant}`)
        .set('Authorization', `Bearer ${token}`);

    // BP 관리자는 해제할 수 없다
    await unlink(await adminToken(loginId), id).expect(403);
    const platformToken = await adminToken(platformLoginId);
    await unlink(platformToken, id).expect(204);
    expect(
      await prisma.posTossMerchant.findUnique({
        where: { tossMerchantId: id },
      }),
    ).toBeNull();
    expect(
      await prisma.posSession.findMany({
        where: {
          storeId: otherStore.storeId,
          revokeReason: 'TOSS_MERCHANT_UNLINKED',
        },
        select: { revokedAt: true },
      }),
    ).toHaveLength(1);
    // 끝난 접속은 바로 401 이다
    await request(app.getHttpServer())
      .post('/pickup/pos/toss-sales')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
    await unlink(platformToken, id).expect(404);
    await unlink(platformToken, 'abc').expect(404);

    // 실제 주인이 다시 연결한다
    const owner = await tossLogin({
      tossMerchantId: id,
      tossBusinessNumber: stores[0].biz,
      storeCode: stores[0].storeCode,
    }).expect(200);
    expect((owner.body as PosSessionResponseDto).store.storeId).toBe(
      stores[0].storeId,
    );
  });

  it('같은 가맹점을 두 BP 가 동시에 처음 연결하면 한쪽만 연결하고 진 쪽은 접속이 없다', async () => {
    for (let round = 0; round < 5; round += 1) {
      const id = merchantId();
      const results = await Promise.all([
        tossLogin({
          tossMerchantId: id,
          tossBusinessNumber: stores[0].biz,
          storeCode: stores[0].storeCode,
        }),
        tossLogin({
          loginId: otherLoginId,
          tossMerchantId: id,
          tossBusinessNumber: stores[0].biz,
          storeCode: otherStore.storeCode,
        }),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 409]);
      const winner = results.find((r) => r.status === 200)!;
      const loser = results.find((r) => r.status === 409)!;
      expect(loser.body).toMatchObject({ code: 'TOSS_MERCHANT_LINKED' });
      const { store } = winner.body as PosSessionResponseDto;
      expect(
        await prisma.posTossMerchant.findUniqueOrThrow({
          where: { tossMerchantId: id },
          select: { storeId: true },
        }),
      ).toEqual({ storeId: store.storeId });
      // 진 쪽은 접속이 없고, 이긴 쪽 접속은 살아 있다
      expect(
        await prisma.posSession.findMany({
          where: { tossMerchantId: id },
          select: { storeId: true, revokedAt: true },
        }),
      ).toEqual([{ storeId: store.storeId, revokedAt: null }]);
    }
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

  it('연결된 가맹점은 다음 로그인에서 그 점포로 들어가고, 연결 때와 다른 번호로는 옮기지 않는다', async () => {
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
