import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminSessionService } from '../src/admin-session/admin-session.service';
import type {
  CustomerDetailResponseDto,
  CustomerListResponseDto,
} from '../src/customers/dto/customer.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps } from './hq-bp';

/** 회원 정보 관리를 실제 DB 로 — 켜진 메뉴(MN000202)와 플랫폼 계정 판정, 검색, 약관 동의 조인, 열람 기록. */
describe('회원 정보 관리 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const n = randomInt(100_000, 999_999);
  const name = `회원${n}`;
  const adminIds: number[] = [];
  const bpCodeIds: number[] = [];
  const customerIds: number[] = [];
  let pmId: number;
  let bmId: number;
  let active: { customerId: number; customerCode: string };
  let withdrawn: { customerId: number; customerCode: string };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const admin = async (roleCode: string, bpCodeId: number) => {
      const { roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
        where: { roleCode },
      });
      const roleTypeCode = roleCode.slice(0, 2);
      const loginId = `cust${roleTypeCode.toLowerCase()}${n}`;
      const { adminAccountId } = await prisma.adminAccount.create({
        data: {
          loginId,
          name: '테스트관리자',
          phone: '01012345678',
          email: `${loginId}@whale.test`,
          passwordHash: '!',
          joinPathCode: 'PLATFORM_REGISTERED',
          accountStatusCode: 'ACTIVE',
          roleTypeCode,
          roleGroupId,
          bpCodeId,
        },
      });
      adminIds.push(adminAccountId);
      return adminAccountId;
    };
    const platform = await prisma.bpCode.findFirstOrThrow({
      where: { bpCode: 'BP000000' },
    });
    pmId = await admin('PM000001', platform.bpCodeId);
    const bp = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '회원 조회 테스트 BP',
      },
    });
    bpCodeIds.push(bp.bpCodeId);
    bmId = await admin('BM000001', bp.bpCodeId);

    const terms = await prisma.termsVersion.findMany({
      where: { termsTypeCode: { in: ['PICKUP_SERVICE', 'PICKUP_LOCATION'] } },
    });
    active = await prisma.customer.create({
      data: {
        name,
        email: `cust${n}@whale.test`,
        phone: `0107${n}0`,
        passwordHash: '!',
        marketingPushAgreed: true,
        marketingPushChangedAt: new Date(),
        termsAgreements: {
          create: terms.map(({ termsVersionId }) => ({
            termsVersionId,
            agreedAt: new Date(),
          })),
        },
      },
    });
    withdrawn = await prisma.customer.create({
      data: {
        status: 'WITHDRAWN',
        withdrawnAt: new Date(),
        withdrawalReasons: ['REJOIN'],
      },
    });
    customerIds.push(active.customerId, withdrawn.customerId);
  });

  afterAll(async () => {
    // 준비가 중간에 실패해 id 가 비어 있으면 지우지 않는다.
    if (adminIds.length) {
      const where = { adminAccountId: { in: adminIds } };
      await prisma.customerViewLog.deleteMany({
        where: { viewerAccountId: { in: adminIds } },
      });
      await prisma.adminSession.deleteMany({ where });
      await prisma.adminAccount.deleteMany({ where });
    }
    if (customerIds.length)
      await prisma.customer.deleteMany({
        where: { customerId: { in: customerIds } },
      });
    if (bpCodeIds.length)
      await deleteBps(prisma, { where: { bpCodeId: { in: bpCodeIds } } });
    await app?.close();
  });

  const get = async (path: string, sub = pmId) => {
    const { accessToken } = await app
      .get(AdminSessionService)
      .issue({ adminAccountId: sub }, (sid) =>
        app.get(JwtService).signAsync({
          sub,
          type: 'admin',
          loginId: `admin${sub}`,
          typ: 'access',
          sid,
        }),
      );
    return request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${accessToken}`);
  };
  const search = async (params: Record<string, string>) => {
    const res = await get(`/customers?${new URLSearchParams(params)}`);
    expect(res.status).toBe(200);
    return res.body as CustomerListResponseDto;
  };

  it('플랫폼 관리자는 가린 목록을 보고, BP 관리자는 403 이다', async () => {
    const { items, total } = await search({
      searchType: 'NAME',
      keyword: name,
    });
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      customerId: active.customerId,
      maskedEmail: 'cu***@whale.test',
    });
    expect(JSON.stringify(items)).not.toContain(name);

    expect((await get('/customers', bmId)).status).toBe(403);
    expect((await get(`/customers/${active.customerId}`, bmId)).status).toBe(
      403,
    );
  });

  it('탈퇴 회원은 회원코드로 찾고 개인정보가 없다', async () => {
    const { items } = await search({
      searchType: 'CODE',
      keyword: withdrawn.customerCode,
    });
    expect(items).toEqual([
      expect.objectContaining({
        customerId: withdrawn.customerId,
        status: 'WITHDRAWN',
        maskedName: null,
        maskedEmail: null,
        maskedPhone: null,
      }),
    ]);
    // 회원코드는 일치만 — % · _ 는 글자 그대로다
    expect((await search({ searchType: 'CODE', keyword: '%' })).total).toBe(0);
    expect(
      (
        await search({
          searchType: 'CODE',
          keyword: `${withdrawn.customerCode.slice(0, -1)}_`,
        })
      ).total,
    ).toBe(0);
  });

  it('상세는 가리지 않고 정해진 약관만 주며, 연 관리자를 남긴다', async () => {
    const res = await get(`/customers/${active.customerId}`);
    expect(res.status).toBe(200);
    const body = res.body as CustomerDetailResponseDto;
    expect(body.name).toBe(name);
    expect(body.terms.map((t) => t.termsType)).toEqual(['PICKUP_SERVICE']);
    expect(res.body).not.toHaveProperty('passwordHash');
    expect(
      await prisma.customerViewLog.findMany({
        where: { customerId: active.customerId },
        select: { viewerAccountId: true },
      }),
    ).toEqual([{ viewerAccountId: pmId }]);
  });

  it('없는 회원은 404 이고 기록하지 않는다', async () => {
    expect((await get('/customers/2147483647')).status).toBe(404);
    expect(
      await prisma.customerViewLog.count({ where: { customerId: 2147483647 } }),
    ).toBe(0);
  });

  it('회원 행이 삭제돼도 열람 기록은 남는다', async () => {
    const gone = await prisma.customer.create({
      data: { status: 'WITHDRAWN', withdrawnAt: new Date() },
    });
    expect((await get(`/customers/${gone.customerId}`)).status).toBe(200);
    await prisma.customer.delete({ where: { customerId: gone.customerId } });
    expect(
      await prisma.customerViewLog.count({
        where: { customerId: gone.customerId },
      }),
    ).toBe(1);
  });
});
