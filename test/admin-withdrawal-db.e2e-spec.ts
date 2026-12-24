import { randomInt, randomUUID } from 'node:crypto';
import type { ContractStatus } from '@prisma/client';
import { INestApplication, Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import type { WithdrawEligibilityResponseDto } from '../src/auth/dto/admin-withdrawal-eligibility.response.dto';
import type { AdminLoginResponseDto } from '../src/auth/dto/admin-login.response.dto';
import { hashPassword } from '../src/auth/password';
import { OPTIONAL_MAIL_SERVICE } from '../src/mail/mail.module';
import type { PosSessionResponseDto } from '../src/pos/auth/dto/pos-session.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps } from './hq-bp';

const PASSWORD = 'Whale-admin-1';
// 실제 PostgreSQL 에서만 도는 동시성 검사. PGlite 는 세션이 하나라 연결이 서로 잠금을 기다리지 않는다.
const onRealPostgres = process.env.E2E_REAL_POSTGRES === '1' ? it : it.skip;
const ELIGIBILITY = '/auth/admin/me/withdraw-eligibility';
const WITHDRAW = '/auth/admin/me/withdraw';

/**
 * 회원 탈퇴를 실제 DB 로 — 탈퇴와 폐점이 한 트랜잭션인지(폐점이 409 면 이미 지운 개인정보까지 되돌아가는지), 폐점 서비스가 실제로
 * 점포를 닫고 직원 · 계약을 처리하는지. mock 으로는 증명되지 않는다. 메일은 보내지 않는다.
 */
describe('회원 탈퇴 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const bpIds: number[] = [];
  const adminIds: number[] = [];

  const post = (token: string) =>
    request(app.getHttpServer())
      .post(WITHDRAW)
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, reasonCode: 'WD_CLOSE' });
  const eligibility = (token: string) =>
    request(app.getHttpServer())
      .get(ELIGIBILITY)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(OPTIONAL_MAIL_SERVICE)
      .useValue(null)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    // bpIds 가 비면 아무것도 지우지 않는다 — 준비 실패 때 다른 행을 건드리지 않는다.
    if (prisma && bpIds.length) {
      const stores = await prisma.store.findMany({
        where: { bpCodeId: { in: bpIds } },
        select: { storeId: true },
      });
      const storeIds = stores.map((s) => s.storeId);
      const byStore = { storeId: { in: storeIds } };
      const byAdmin = { adminAccountId: { in: adminIds } };
      await prisma.posSession.deleteMany({ where: byStore });
      await prisma.posDevice.deleteMany({ where: byStore });
      await prisma.attendanceRecord.deleteMany({ where: byStore });
      await prisma.staffMemberRetirementLog.deleteMany({
        where: { staffMember: byStore },
      });
      await prisma.contractStatusHistory.deleteMany({
        where: { contract: byStore },
      });
      await prisma.contract.deleteMany({ where: byStore });
      await prisma.staffMember.deleteMany({ where: byStore });
      await prisma.storeChangeHistory.deleteMany({ where: byStore });
      // 본사 점포(is_hq)의 사업자정보 — 일반 점포보다 먼저 지워야 점포가 지워진다.
      await prisma.storeBusinessProfile.deleteMany({ where: byStore });
      await prisma.store.deleteMany({ where: byStore });
      await prisma.bpChangeHistory.deleteMany({
        where: { bpCodeId: { in: bpIds } },
      });
      await prisma.adminChangeHistory.deleteMany({ where: byAdmin });
      await prisma.adminLoginLog.deleteMany({ where: byAdmin });
      await prisma.adminSession.deleteMany({ where: byAdmin });
      // 탈퇴가 BP 의 수정자를 그 계정으로 남긴다 — 외래키에 막히지 않게 먼저 비운다.
      await prisma.bpCode.updateMany({
        where: { bpCodeId: { in: bpIds } },
        data: { updatedBy: null },
      });
      await prisma.adminAccount.deleteMany({ where: byAdmin });
      await deleteBps(prisma, { where: { bpCodeId: { in: bpIds } } });
    }
    await app?.close();
  });

  const seed = async () => {
    const n = randomInt(100_000, 999_999);
    const { bpCodeId, hqStoreId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        tradeName: `탈퇴 DB 테스트 ${n}`,
        accountStatusCode: 'ACTIVE',
      },
    });
    bpIds.push(bpCodeId);
    const { roleGroupId } = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    const passwordHash = await hashPassword(PASSWORD);
    const admin = async (roleTypeCode: string) => {
      const created = await prisma.adminAccount.create({
        data: {
          loginId: `wdr${randomInt(10_000_000, 99_999_999)}`,
          bpCodeId,
          name: '홍길동',
          phone: '01012345678',
          email: `wd${randomInt(10_000_000, 99_999_999)}@example.com`,
          passwordHash,
          roleTypeCode,
          roleGroupId,
          joinPathCode: 'PLATFORM_REGISTERED',
          isAllStores: true,
          accountStatusCode: 'ACTIVE',
        },
      });
      adminIds.push(created.adminAccountId);
      return created;
    };
    const master = await admin('BM');
    const sub = await admin('BA');
    const login = await request(app.getHttpServer())
      .post('/auth/admin/login')
      .send({ loginId: master.loginId, password: PASSWORD })
      .expect(200);
    const token = (login.body as AdminLoginResponseDto).accessToken;

    const store = async (name: string, storeStatusCode = 'NOT_OPERATING') =>
      prisma.store.create({
        data: {
          storeCode: `ST${randomInt(100_000, 999_999)}`,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name,
          storeStatusCode,
          createdBy: master.adminAccountId,
        },
      });
    const open = await store('열린 점포');
    const second = await store('두 번째 점포');
    const closed = await store('이미 폐점', 'CLOSED');
    const staff = await prisma.staffMember.create({
      data: {
        storeId: open.storeId,
        name: '박직원',
        phone: `010${randomInt(10_000_000, 99_999_999)}`,
        jobTitle: '홀',
        employmentType: 'PART_TIME',
        joinStatus: 'INVITED',
      },
    });
    const contract = (status: ContractStatus) =>
      prisma.contract.create({
        data: {
          staffMemberId: staff.staffMemberId,
          storeId: open.storeId,
          status,
          contractMethod: 'ELECTRONIC',
          startDate: new Date('2026-01-01'),
          createdBy: master.adminAccountId,
        },
      });
    return {
      bpCodeId,
      hqStoreId,
      master,
      sub,
      token,
      open,
      second,
      closed,
      staff,
      pending: await contract('PENDING_SIGNATURE'),
      signed: await contract('SIGNED'),
    };
  };

  const statusOf = async (contractId: number) =>
    (await prisma.contract.findUniqueOrThrow({ where: { contractId } })).status;
  const account = (adminAccountId: number) =>
    prisma.adminAccount.findUniqueOrThrow({ where: { adminAccountId } });

  /** 매장 프로그램의 웨일ERP 계정 로그인. */
  const posLogin = async (loginId: string, storeCode: string) =>
    (
      await request(app.getHttpServer())
        .post('/pickup/pos/auth/erp-login')
        .send({
          loginId,
          password: PASSWORD,
          storeCode,
          deviceUid: randomUUID(),
        })
        .expect(200)
    ).body as PosSessionResponseDto;
  const posRefresh = (refreshToken: string | null) =>
    request(app.getHttpServer())
      .post('/pickup/pos/auth/refresh')
      .send({ refreshToken });

  it('폐점 안 한 점포를 모두 닫고 서명 완료 계약이 있어도 탈퇴한다 — 개인정보 · 접속 · 대기 계약까지', async () => {
    const s = await seed();

    const res = await eligibility(s.token).expect(200);
    const body = res.body as WithdrawEligibilityResponseDto;
    expect(body).toMatchObject({
      adminCount: 1,
      storeCount: 2,
      closing: { isBlocked: false },
    });
    expect(body).not.toHaveProperty('hasInProgressContract');
    // 「점포 N개」(storeCount)는 본사를 세지 않지만, 폐점 확인은 본사 점포(이름 = 상호명)도 함께 본다 — 탈퇴로 함께 닫힌다.
    expect(body.closing.stores).toEqual([
      expect.objectContaining({
        storeId: s.hqStoreId,
        storeName: expect.stringMatching(/^탈퇴 DB 테스트 /) as unknown,
        isBlocked: false,
      }),
      expect.objectContaining({
        storeId: s.open.storeId,
        storeName: '열린 점포',
        storeCode: s.open.storeCode,
        isBlocked: false,
      }),
      expect.objectContaining({
        storeId: s.second.storeId,
        storeName: '두 번째 점포',
        storeCode: s.second.storeCode,
        isBlocked: false,
      }),
    ]);

    const pos = [
      await posLogin(s.master.loginId, s.open.storeCode),
      await posLogin(s.sub.loginId, s.open.storeCode),
    ];
    const other = await seed();
    const untouched = await posLogin(
      other.master.loginId,
      other.open.storeCode,
    );

    await post(s.token).expect(204);

    // 탈퇴한 BP 계정의 매장 프로그램 접속은 접근 · 재발급 모두 401, 다른 계정의 접속은 그대로다.
    for (const session of pos) {
      await request(app.getHttpServer())
        .post('/pickup/pos/auth/logout')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .expect(401);
      await posRefresh(session.refreshToken).expect(401);
    }
    await expect(
      prisma.posSession.count({
        where: {
          adminAccountId: {
            in: [s.master.adminAccountId, s.sub.adminAccountId],
          },
          revokeReason: 'ACCOUNT_UNAVAILABLE',
        },
      }),
    ).resolves.toBe(2);
    await posRefresh(untouched.refreshToken).expect(200);

    const open = await prisma.store.findUniqueOrThrow({
      where: { storeId: s.open.storeId },
    });
    expect(open.storeStatusCode).toBe('CLOSED');
    expect(open.closedDate).not.toBeNull();
    expect(
      (
        await prisma.store.findUniqueOrThrow({
          where: { storeId: s.second.storeId },
        })
      ).storeStatusCode,
    ).toBe('CLOSED');
    expect(await statusOf(s.pending.contractId)).toBe('ENDED');
    expect(await statusOf(s.signed.contractId)).toBe('SIGNED');
    expect(
      (
        await prisma.staffMember.findUniqueOrThrow({
          where: { staffMemberId: s.staff.staffMemberId },
        })
      ).retiredDate,
    ).not.toBeNull();
    // 이미 폐점한 점포에는 폐점 이력을 더 남기지 않는다
    expect(
      await prisma.storeChangeHistory.count({
        where: { storeId: s.closed.storeId },
      }),
    ).toBe(0);

    expect(await account(s.master.adminAccountId)).toMatchObject({
      accountStatusCode: 'WITHDRAWN',
      name: null,
      phone: null,
      email: null,
    });
    expect(await account(s.sub.adminAccountId)).toMatchObject({
      accountStatusCode: 'INACTIVE',
      name: null,
      phone: null,
      email: null,
    });
    expect(
      (
        await prisma.bpCode.findUniqueOrThrow({
          where: { bpCodeId: s.bpCodeId },
        })
      ).accountStatusCode,
    ).toBe('WITHDRAWN');
    // 남은 접근 토큰은 끊겼다
    await eligibility(s.token).expect(401);
  });

  it('퇴근 기록이 없는 출근이 있으면 조회가 막힘을 알리고, 실행은 409 로 이미 쓴 것까지 전부 되돌린다', async () => {
    const s = await seed();
    const recordedAt = new Date(Date.now() - 2 * 86_400_000);
    await prisma.attendanceRecord.create({
      data: {
        staffMemberId: s.staff.staffMemberId,
        storeId: s.open.storeId,
        kind: 'CHECK_IN',
        recordedAt,
        receivedAt: recordedAt,
      },
    });

    const check = await eligibility(s.token).expect(200);
    const { closing } = check.body as WithdrawEligibilityResponseDto;
    expect(closing.isBlocked).toBe(true);
    // 첫 줄은 본사 점포라 열린 점포를 id 로 찾는다.
    expect(
      closing.stores.find((st) => st.storeId === s.open.storeId)?.openCheckIns,
    ).toEqual({
      count: 1,
      hiddenCount: 0,
    });
    // 열린 출근은 수만 — 직원 이름은 나가지 않는다
    expect(JSON.stringify(closing)).not.toContain('박직원');

    const res = await post(s.token).expect(409);
    expect(res.body).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: 'OPEN_CHECK_IN',
      storeId: s.open.storeId,
      message: '퇴근 기록이 없는 출근이 있어 폐점할 수 없습니다.',
    });

    // close 앞에서 쓴 것 — 계정 · 개인정보 · BP · 이력 — 이 모두 그대로다
    expect(await account(s.master.adminAccountId)).toMatchObject({
      accountStatusCode: 'ACTIVE',
      name: '홍길동',
      phone: '01012345678',
      email: s.master.email,
      withdrawReasonCode: null,
    });
    expect(await account(s.sub.adminAccountId)).toMatchObject({
      accountStatusCode: 'ACTIVE',
      name: '홍길동',
      email: s.sub.email,
    });
    expect(
      (
        await prisma.bpCode.findUniqueOrThrow({
          where: { bpCodeId: s.bpCodeId },
        })
      ).accountStatusCode,
    ).toBe('ACTIVE');
    expect(
      await prisma.bpChangeHistory.count({ where: { bpCodeId: s.bpCodeId } }),
    ).toBe(0);
    expect(
      await prisma.adminChangeHistory.count({
        where: {
          adminAccountId: {
            in: [s.master.adminAccountId, s.sub.adminAccountId],
          },
        },
      }),
    ).toBe(0);
    expect(
      (
        await prisma.store.findUniqueOrThrow({
          where: { storeId: s.open.storeId },
        })
      ).storeStatusCode,
    ).toBe('NOT_OPERATING');
    expect(await statusOf(s.pending.contractId)).toBe('PENDING_SIGNATURE');
    // 접속도 끊기지 않았다
    await eligibility(s.token).expect(200);
  });

  onRealPostgres(
    '탈퇴가 점포 잠금을 기다리는 동안 그 점포가 닫히면 목록에서 빠지고 탈퇴는 성공한다',
    async () => {
      const s = await seed();
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let holding!: (pid: number) => void;
      const held = new Promise<number>((resolve) => (holding = resolve));
      const closer = prisma.$transaction(
        async (tx) => {
          const [{ pid }] = await tx.$queryRaw<
            { pid: number }[]
          >`SELECT pg_backend_pid() AS pid`;
          await tx.$executeRaw`UPDATE stores SET store_status_code = 'CLOSED', closed_date = CURRENT_DATE WHERE store_id = ${s.second.storeId}`;
          holding(pid);
          await released;
        },
        { timeout: 20_000 },
      );
      const holder = await held;

      const withdrawal = post(s.token).then((res) => res);
      let isBlocked = false;
      for (let i = 0; i < 200 && !isBlocked; i++) {
        const [{ c }] = await prisma.$queryRaw<{ c: number }[]>`
          SELECT count(*)::int AS c FROM pg_stat_activity
           WHERE ${holder}::int = ANY (pg_blocking_pids(pid))`;
        isBlocked = c > 0;
        if (!isBlocked) await new Promise((r) => setTimeout(r, 25));
      }
      release();
      await closer;
      expect(isBlocked).toBe(true);

      expect((await withdrawal).status).toBe(204);
      expect(
        (
          await prisma.store.findUniqueOrThrow({
            where: { storeId: s.open.storeId },
          })
        ).storeStatusCode,
      ).toBe('CLOSED');
      // 먼저 닫힌 점포는 탈퇴의 폐점 대상이 아니었다 — 점포상태 이력이 없다
      expect(
        await prisma.storeChangeHistory.count({
          where: { storeId: s.second.storeId },
        }),
      ).toBe(0);
    },
    30_000,
  );

  // 둘 다 관리자 행 → 점포 행 순서로 잠근다. 점포 행을 잡아 두 요청을 겹쳐 놓는다. 교착이 나면 진 쪽이 500 이거나
  // (탈퇴는 한 번 재시도한다) PostgreSQL 로그에 「deadlock detected」 가 남는다.
  onRealPostgres.each(['로그인', '탈퇴'])(
    '%s 이 먼저 잠근 채 로그인과 탈퇴가 겹쳐도 교착 없이 끝나고 접속은 남지 않는다',
    async (first) => {
      const s = await seed();
      const login = () =>
        request(app.getHttpServer()).post('/pickup/pos/auth/erp-login').send({
          loginId: s.master.loginId,
          password: PASSWORD,
          storeCode: s.open.storeCode,
          deviceUid: randomUUID(),
        });
      // 탈퇴는 교착이면 한 번 재시도해 204 가 되므로, 재시도 경고로 잡는다.
      const warn = jest.spyOn(Logger.prototype, 'warn');
      const sends = [login, () => post(s.token)];
      if (first === '탈퇴') sends.reverse();

      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let holding!: () => void;
      const held = new Promise<void>((resolve) => (holding = resolve));
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM stores WHERE store_id = ${s.open.storeId} FOR NO KEY UPDATE`;
          holding();
          await released;
        },
        { timeout: 20_000 },
      );
      await held;

      const responses: Promise<request.Response>[] = [];
      let warned = '';
      try {
        for (const send of sends) {
          responses.push(send().then((res) => res));
          let waiting = 0;
          for (let i = 0; i < 200 && waiting < responses.length; i++) {
            [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
            SELECT count(*)::int AS waiting FROM pg_locks l JOIN pg_stat_activity a USING (pid)
            WHERE NOT l.granted AND a.datname = current_database()`;
            await new Promise((r) => setTimeout(r, 25));
          }
          expect(waiting).toBe(responses.length);
        }
      } finally {
        // 검증이 실패해도 점포 잠금과 보낸 요청이 다음 테스트로 넘어가지 않는다.
        release();
        await Promise.allSettled([holder, ...responses]);
        warned = warn.mock.calls.join();
        warn.mockRestore();
      }
      await holder;

      const results = await Promise.all(responses);
      if (first === '탈퇴') results.reverse();
      const [loggedIn, withdrawn] = results;
      expect(warned).not.toContain('교착');
      expect(withdrawn.status).toBe(204);
      expect(loggedIn.status).toBe(first === '로그인' ? 200 : 401);
      await expect(
        prisma.posSession.count({
          where: { adminAccountId: s.master.adminAccountId, revokedAt: null },
        }),
      ).resolves.toBe(0);
    },
    30_000,
  );

  // 탈퇴는 마스터 → 점포 → 하위 관리자, 하위 관리자의 로그인은 자기 행 → 점포라 교착이 난다. 로그인(또는 탈퇴)이 한 번
  // 다시 해 500 없이 끝난다.
  onRealPostgres(
    '하위 관리자의 로그인이 탈퇴와 겹쳐도 500 없이 403 이고 접속은 남지 않는다',
    async () => {
      const s = await seed();
      const { loginId, adminAccountId } = s.sub;
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let holding!: () => void;
      const held = new Promise<void>((resolve) => (holding = resolve));
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM stores WHERE store_id = ${s.open.storeId} FOR NO KEY UPDATE`;
          holding();
          await released;
        },
        { timeout: 20_000 },
      );
      await held;

      const responses: Promise<request.Response>[] = [];
      const sends = [
        () => post(s.token),
        () =>
          request(app.getHttpServer()).post('/pickup/pos/auth/erp-login').send({
            loginId,
            password: PASSWORD,
            storeCode: s.open.storeCode,
            deviceUid: randomUUID(),
          }),
      ];
      try {
        for (const send of sends) {
          responses.push(send().then((res) => res));
          let waiting = 0;
          for (let i = 0; i < 200 && waiting < responses.length; i++) {
            [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
            SELECT count(*)::int AS waiting FROM pg_locks l JOIN pg_stat_activity a USING (pid)
             WHERE NOT l.granted AND a.datname = current_database()`;
            await new Promise((r) => setTimeout(r, 25));
          }
          expect(waiting).toBe(responses.length);
        }
      } finally {
        // 검증이 실패해도 점포 잠금과 보낸 요청이 다음 테스트로 넘어가지 않는다.
        release();
        await Promise.allSettled([holder, ...responses]);
      }
      await holder;

      const [withdrawn, loggedIn] = await Promise.all(responses);
      expect(withdrawn.status).toBe(204);
      expect(loggedIn.status).toBe(403);
      expect(loggedIn.body).toMatchObject({ code: 'ACCOUNT_UNAVAILABLE' });
      await expect(
        prisma.posSession.count({
          where: { adminAccountId, revokedAt: null },
        }),
      ).resolves.toBe(0);
    },
    30_000,
  );
});
