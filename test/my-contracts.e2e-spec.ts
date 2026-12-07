import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminSessionService } from '../src/admin-session/admin-session.service';
import { AuthSessionService } from '../src/auth-session/auth-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { STORAGE } from '../src/storage/storage.module';
import { addDays, kstToday } from '../src/staff-members/kst-date';
import { createBp, deleteBps } from './hq-bp';
import { joinedOf } from './joined-account';

// 직원 앱 날인 · 거부 · 수정 요청(WHALEERP-145)을 실제 DB 로 확인한다 — 내 계약만(남의 계약 · 후보 계정만 있는 계약 404),
// 본인 대조, 체결 완료 · 이력 · 서명 행 · 주소 고정, 두 번 누르면 409, 거부 사유는 선택. 저장소는 가짜다.
describe('직원 근로계약 날인 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let png: Buffer;
  let bpCodeId: number;
  let storeId: number;
  let adminId: number;
  const accountIds: number[] = [];
  const staffIds: number[] = [];
  /** 가짜 저장소 — 올린 키 · 지운 키 */
  const stored = new Map<string, Buffer>();
  const storage = {
    put: jest.fn((key: string, body: Buffer) => {
      stored.set(key, body);
      return Promise.resolve();
    }),
    delete: jest.fn((key: string) => {
      stored.delete(key);
      return Promise.resolve();
    }),
    // 처리 완료본(WHALEERP-131)이 서명 PNG 를 다시 읽는다
    get: jest.fn((key: string) => {
      const body = stored.get(key);
      return body
        ? Promise.resolve(body)
        : Promise.reject(new Error(`없는 키 ${key}`));
    }),
    downloadUrl: jest.fn((key: string) =>
      Promise.resolve(`https://storage.test/${key}`),
    ),
  };

  /** 날인 뒤 기다리지 않고 만드는 처리 완료본(WHALEERP-131) — 생길 때까지(최대 10초) 기다린다 */
  async function signedCopyOf(contractId: number) {
    for (let i = 0; i < 100; i++) {
      const row = await prisma.contractDocument.findFirst({
        where: { contractId, kind: 'SIGNED_COPY' },
      });
      if (row) return row;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`처리 완료본이 생기지 않았다 contract=${contractId}`);
  }

  /** 점포의 기본 사업자정보 — 상호 · 주소는 비우고 보내기 · 날인에 필요한 대표자 · 사업자등록번호만 둔다 */
  const BASE_BIZ_NO = String(randomInt(1_000_000_000, 9_999_999_999));
  const baseBiz = () => ({
    bizTradeName: null,
    bizAddress: null,
    bizCeoName: '기본 대표',
    bizRegistrationNumber: BASE_BIZ_NO,
  });

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STORAGE)
      .useValue(storage)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    png = await sharp({
      create: {
        width: 60,
        height: 20,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();

    const n = randomInt(100_000, 999_999);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '날인 테스트 BP',
      },
    }));
    ({ storeId } = await prisma.store.create({
      data: {
        storeCode: `ST${n}`,
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name: '날인 테스트 직영점',
        storeStatusCode: 'OPERATING',
        // 근로계약서를 보내고 날인하려면 사용자 칸(대표자 · 사업자등록번호)이 있어야 한다
        businessProfile: { create: baseBiz() },
      },
    }));
    const roleGroup = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    ({ adminAccountId: adminId } = await prisma.adminAccount.create({
      data: {
        loginId: `sign${n}`,
        bpCodeId,
        passwordHash: '!',
        roleTypeCode: 'BM',
        roleGroupId: roleGroup.roleGroupId,
        joinPathCode: 'PLATFORM_REGISTERED',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));
  });

  afterAll(async () => {
    if (!prisma) return;
    // 날인마다 응답 뒤에 처리 완료본을 만든다 — 다 만들어진 뒤 지운다(지운 뒤 들어오면 계약을 지우지 못한다)
    const signedIds = await prisma.contractDocument.findMany({
      where: {
        kind: 'SIGNATURE',
        contract: { staffMemberId: { in: staffIds } },
      },
      select: { contractId: true },
    });
    for (const { contractId } of signedIds) await signedCopyOf(contractId);
    const byStaff = { contract: { staffMemberId: { in: staffIds } } };
    await prisma.contractDocument.deleteMany({ where: byStaff });
    await prisma.contractStatusHistory.deleteMany({ where: byStaff });
    await prisma.contractParty.deleteMany({ where: byStaff });
    await prisma.contractWorkDay.deleteMany({ where: byStaff });
    await prisma.contract.deleteMany({
      where: { staffMemberId: { in: staffIds } },
    });
    await prisma.staffMember.deleteMany({
      where: { staffMemberId: { in: staffIds } },
    });
    await prisma.authSession.deleteMany({
      where: { accountId: { in: accountIds } },
    });
    await prisma.account.deleteMany({
      where: { accountId: { in: accountIds } },
    });
    // 날인 · 거부가 근무지를 맡은 관리자에게 운영 알림을 남긴다(WHALEERP-154) — 받는 사람 행이 이 관리자를 가리킨다. 알림은
    // 응답 뒤에 돌아 마지막 날인 · 거부의 알림이 아직 쓰는 중일 수 있다 — 정해진 시간을 기다리지 않고, 관리자를 지우다 받는
    // 사람 행에 걸리면(외래 키) 받는 사람을 다시 지우고 잠깐 뒤 다시 한다
    await prisma.adminSession.deleteMany({
      where: { adminAccountId: adminId },
    });
    for (let attempt = 1; ; attempt++) {
      await prisma.notificationRecipient.deleteMany({
        where: { adminAccountId: adminId },
      });
      try {
        await prisma.adminAccount.deleteMany({
          where: { adminAccountId: adminId },
        });
        break;
      } catch (e) {
        const fk =
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2003';
        if (!fk || attempt >= 20) throw e;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    await prisma.storeBusinessProfile.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { storeId } });
    await deleteBps(prisma, { where: { bpCodeId } });
    await app.close();
  });

  async function account() {
    const n = randomInt(10_000_000, 99_999_999);
    const { accountId } = await prisma.account.create({
      data: {
        email: `sign-${n}@test.invalid`,
        passwordHash: '!',
        realName: '홍 길동',
        birthDate: new Date('1995-03-02'),
        phone: `010${n}`,
        gender: 'FEMALE',
        zipCode: '04001',
        address: '서울 마포구 동교로 1',
        addressDetail: '2층',
        status: 'JOINED',
      },
    });
    accountIds.push(accountId);
    return joinedOf(
      await prisma.account.findUniqueOrThrow({ where: { accountId } }),
    );
  }

  /** 서명 대기 계약 — 계약서 값은 계정과 같게(이름 공백만 다르다). link 가 candidate 면 후보 계정만 둔다 */
  async function pending(
    a: { accountId: number; phone: string },
    o: { link?: 'account' | 'candidate'; name?: string } = {},
  ) {
    const link = o.link ?? 'account';
    const staff = await prisma.staffMember.create({
      data: {
        storeId,
        name: '홍길동',
        phone: a.phone,
        employmentType: 'PART_TIME',
        jobTitle: '매장',
        joinStatus: link === 'account' ? 'JOINED' : 'INVITED',
        ...(link === 'account'
          ? { accountId: a.accountId }
          : { candidateAccountId: a.accountId }),
      },
    });
    staffIds.push(staff.staffMemberId);
    const sentAt = new Date();
    const { contractId } = await prisma.contract.create({
      data: {
        staffMemberId: staff.staffMemberId,
        storeId,
        employmentType: 'PART_TIME',
        contractMethod: 'ELECTRONIC',
        startDate: addDays(kstToday(), 1),
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        status: 'PENDING_SIGNATURE',
        sentAt,
        signDeadlineAt: new Date(sentAt.getTime() + 30 * 86_400_000),
        createdBy: adminId,
        contractParty: {
          create: {
            enteredName: o.name ?? '홍길동',
            enteredPhone: a.phone,
            enteredBirthDate: new Date('1995-03-02'),
            enteredGender: 'FEMALE',
            isForeigner: false,
          },
        },
      },
    });
    return { contractId, sentAt, staffMemberId: staff.staffMemberId };
  }

  const token = async (accountId: number) => {
    const session = await app
      .get(AuthSessionService)
      .issue({ accountId, deviceIdentifier: `sign-e2e-${accountId}` });
    return app.get(JwtService).signAsync({
      sub: accountId,
      type: 'account',
      email: 'staff@test.invalid',
      typ: 'access',
      sid: session.authSessionId,
    });
  };
  const sign = (contractId: number, auth: string, sentAt: Date | string) =>
    request(app.getHttpServer())
      .post(`/me/contracts/${contractId}/sign`)
      .set('Authorization', `Bearer ${auth}`)
      .attach('signature', png, 'sign.png')
      .field(
        'sentAt',
        typeof sentAt === 'string' ? sentAt : sentAt.toISOString(),
      );
  const admin = async () =>
    (
      await app
        .get(AdminSessionService)
        .issue({ adminAccountId: adminId }, (sid) =>
          app.get(JwtService).signAsync({
            sub: adminId,
            type: 'admin',
            loginId: `admin${adminId}`,
            typ: 'access',
            sid,
          }),
        )
    ).accessToken;
  const post = (path: string, auth: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${auth}`)
      .send(body);

  it('날인 — 체결 완료 · 직원 이력 · 서명 행, 계정 주소를 당사자 칸에 고정. 두 번 누르면 409(지금 상태)', async () => {
    const a = await account();
    const { contractId, sentAt } = await pending(a);
    const auth = await token(a.accountId);
    const res = await sign(contractId, auth, sentAt).expect(200);
    expect(res.body).toMatchObject({ contractId, status: 'SIGNED' });

    // 관계는 따로 읽는다 — 한 번에 읽으면 Prisma 가 동시에 보내, 연결이 하나인 PGlite 에서 끊긴다
    const where = { contractId };
    const c = {
      ...(await prisma.contract.findUniqueOrThrow({ where })),
      contractParty: await prisma.contractParty.findUnique({ where }),
      contractDocuments: await prisma.contractDocument.findMany({ where }),
      contractStatusHistories: await prisma.contractStatusHistory.findMany({
        where,
      }),
    };
    expect(c.status).toBe('SIGNED');
    expect(
      c.contractStatusHistories.map((h) => [h.fromStatus, h.toStatus, h.actor]),
    ).toEqual([['PENDING_SIGNATURE', 'SIGNED', 'STAFF']]);
    // 처리 완료본은 응답 뒤에 만든다 — 서명 행만 본다(완료본은 아래 테스트)
    const signature = c.contractDocuments.filter((d) => d.kind === 'SIGNATURE');
    expect(signature).toEqual([
      expect.objectContaining({
        kind: 'SIGNATURE',
        fileName: `서명-${contractId}.png`,
      }),
    ]);
    expect(stored.get(signature[0].storageKey)).toEqual(png);
    expect(c.contractParty).toMatchObject({
      zipCode: '04001',
      address: '서울 마포구 동교로 1',
      addressDetail: '2층',
    });
    expect(c.contractParty?.filledAt).toBeInstanceOf(Date);

    // 관리자는 필기 서명을 내려받지 못한다 — 처리 완료본(131)에 합성할 재료다. 상세 목록에서 빠지는 건
    // contracts e2e 가 본다(상세는 관계를 동시에 읽어 연결이 하나인 PGlite 에서 끊긴다)
    await request(app.getHttpServer())
      .get(
        `/contracts/${contractId}/documents/${signature[0].contractDocumentId}/download-url`,
      )
      .set('Authorization', `Bearer ${await admin()}`)
      .expect(404);

    const again = await sign(contractId, auth, sentAt).expect(409);
    expect(again.body).toMatchObject({
      code: 'CONTRACT_STATUS_CONFLICT',
      status: 'SIGNED',
    });
  });

  it('날인하면 직원 레코드의 빈 입사일을 계약 시작일로 채우고, 이미 있으면 그대로 둔다 (WHALEERP-613)', async () => {
    const staffOf = async (contractId: number) =>
      prisma.contract.findUniqueOrThrow({
        where: { contractId },
        select: { staffMemberId: true, startDate: true },
      });
    const hiredOf = async (staffMemberId: number) =>
      (
        await prisma.staffMember.findUniqueOrThrow({
          where: { staffMemberId },
          select: { hiredDate: true },
        })
      ).hiredDate;

    const a = await account();
    const first = await pending(a);
    await sign(first.contractId, await token(a.accountId), first.sentAt).expect(
      200,
    );
    const c = await staffOf(first.contractId);
    expect(await hiredOf(c.staffMemberId)).toEqual(c.startDate);

    // 갱신 — 같은 레코드에 두 번째 계약이 체결 완료돼도 처음 입사일 그대로
    const sentAt = new Date();
    const { contractId: renewal } = await prisma.contract.create({
      data: {
        staffMemberId: c.staffMemberId,
        storeId,
        employmentType: 'PART_TIME',
        contractMethod: 'ELECTRONIC',
        startDate: addDays(kstToday(), 60),
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        status: 'PENDING_SIGNATURE',
        sentAt,
        signDeadlineAt: new Date(sentAt.getTime() + 30 * 86_400_000),
        createdBy: adminId,
        contractParty: {
          create: {
            enteredName: '홍길동',
            enteredPhone: a.phone,
            enteredBirthDate: new Date('1995-03-02'),
            enteredGender: 'FEMALE',
            isForeigner: false,
          },
        },
      },
    });
    await sign(renewal, await token(a.accountId), sentAt).expect(200);
    expect(await hiredOf(c.staffMemberId)).toEqual(c.startDate);

    // 퇴직을 예약한 뒤 그보다 늦게 시작하는 계약이 체결 완료되면 채우지 않는다 — 입사 전에 끝나는 근무
    const b = await account();
    const late = await pending(b);
    const l = await staffOf(late.contractId);
    await prisma.staffMember.update({
      where: { staffMemberId: l.staffMemberId },
      data: { retiredDate: kstToday() },
    });
    await sign(late.contractId, await token(b.accountId), late.sentAt).expect(
      200,
    );
    expect(await hiredOf(l.staffMemberId)).toBeNull();
  });

  it('백필 마이그레이션 — 레코드마다 먼저 체결 완료된 계약의 시작일, 이미 있는 입사일은 그대로 (WHALEERP-613)', async () => {
    /** 체결 완료 계약 — 시작일과 체결 완료 이력 시각을 정해 만든다 */
    const signed = (staffMemberId: number, startDate: string, at: string) =>
      prisma.contract.create({
        data: {
          staffMemberId,
          storeId,
          employmentType: 'PART_TIME',
          contractMethod: 'PAPER',
          startDate: new Date(startDate),
          isHealthPensionInsured: false,
          isEmploymentInjuryInsured: false,
          status: 'SIGNED',
          createdBy: adminId,
          contractStatusHistories: {
            create: {
              toStatus: 'SIGNED',
              actor: 'ADMIN',
              changedAt: new Date(at),
            },
          },
        },
      });
    const record = async (hiredDate: Date | null) => {
      const { staffMemberId } = await prisma.staffMember.create({
        data: {
          storeId,
          name: '홍길동',
          phone: `010${randomInt(10_000_000, 99_999_999)}`,
          employmentType: 'PART_TIME',
          jobTitle: '매장',
          hiredDate,
        },
      });
      staffIds.push(staffMemberId);
      return staffMemberId;
    };
    const hiredOf = async (staffMemberId: number) =>
      (
        await prisma.staffMember.findUniqueOrThrow({
          where: { staffMemberId },
          select: { hiredDate: true },
        })
      ).hiredDate;

    // 먼저 체결된 계약이 입사일이다 — 시작일이 더 이른 계약이 나중에 체결됐어도(뒤늦은 등록) 그 계약이 아니다
    const empty = await record(null);
    await signed(empty, '2026-03-01', '2026-02-20T01:00:00Z');
    await signed(empty, '2026-01-01', '2026-04-01T01:00:00Z');
    // 이미 입사일이 있는 레코드는 건드리지 않는다
    const filled = await record(new Date('2025-05-05'));
    await signed(filled, '2026-03-01', '2026-02-20T01:00:00Z');
    // 퇴직일이 시작일보다 앞선 레코드는 채우지 않는다
    const retired = await record(null);
    await prisma.staffMember.update({
      where: { staffMemberId: retired },
      data: { retiredDate: new Date('2026-02-28') },
    });
    await signed(retired, '2026-03-01', '2026-02-20T01:00:00Z');
    // 먼저 체결된 계약이 퇴직일 때문에 빠지면 그다음 체결된 계약을 본다(api #124 리뷰)
    const skipped = await record(null);
    await prisma.staffMember.update({
      where: { staffMemberId: skipped },
      data: { retiredDate: new Date('2026-02-28') },
    });
    await signed(skipped, '2026-03-01', '2026-02-20T01:00:00Z');
    await signed(skipped, '2026-01-01', '2026-04-01T01:00:00Z');

    const sql = readFileSync(
      join(
        __dirname,
        '../prisma/migrations/20261022142048_team3_staff_hired_date_backfill/migration.sql',
      ),
      'utf8',
    );
    const update = sql.indexOf('UPDATE');
    // 백필은 DB 전체를 고치므로 트랜잭션 안에서 돌려 본 뒤 되돌린다 — 다른 테스트의 레코드를 건드리지 않게
    const rollback = new Error('rollback');
    const seen = await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(sql.slice(update, sql.indexOf(';', update)));
        const rows = await tx.staffMember.findMany({
          where: { staffMemberId: { in: [empty, filled, retired, skipped] } },
          select: { staffMemberId: true, hiredDate: true },
        });
        throw Object.assign(rollback, { rows });
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
        return (
          e as Error & {
            rows: { staffMemberId: number; hiredDate: Date | null }[];
          }
        ).rows;
      });
    const hired = new Map(seen.map((r) => [r.staffMemberId, r.hiredDate]));

    expect(hired.get(empty)).toEqual(new Date('2026-03-01'));
    expect(hired.get(filled)).toEqual(new Date('2025-05-05'));
    expect(hired.get(retired)).toBeNull();
    expect(hired.get(skipped)).toEqual(new Date('2026-01-01'));
    // 되돌렸다
    expect(await hiredOf(empty)).toBeNull();
  });

  it('본인 대조가 틀리면 409 IDENTITY_MISMATCH — 올리지도 바꾸지도 않는다', async () => {
    const a = await account();
    const { contractId, sentAt } = await pending(a, { name: '홍길순' });
    storage.put.mockClear();
    const res = await sign(contractId, await token(a.accountId), sentAt).expect(
      409,
    );
    expect(res.body).toMatchObject({
      code: 'IDENTITY_MISMATCH',
      mismatches: ['name'],
    });
    expect(storage.put).not.toHaveBeenCalled();
    expect(
      (await prisma.contract.findUniqueOrThrow({ where: { contractId } }))
        .status,
    ).toBe('PENDING_SIGNATURE');
  });

  it('보낸 뒤 점포 대표자 · 사업자등록번호가 지워지면(본사 사업자 인증 해제) 근무지가 운영 중이 아닌 것으로 보아(사업주 정보 없음) 상세는 날인할 수 없다고 하고 날인은 409 STORE_NOT_OPERATING — 올리지도 바꾸지도 않는다', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const { contractId, sentAt } = await pending(a);
    await prisma.storeBusinessProfile.update({
      where: { storeId },
      data: { bizCeoName: null, bizRegistrationNumber: null },
    });
    try {
      const detail = await get(`/me/contracts/${contractId}`, auth).expect(200);
      expect(detail.body).toMatchObject({
        signable: false,
        storeNotOperating: true,
        mismatches: [],
      });
      storage.put.mockClear();
      const res = await sign(contractId, auth, sentAt).expect(409);
      expect(res.body).toMatchObject({ code: 'STORE_NOT_OPERATING' });
      expect(storage.put).not.toHaveBeenCalled();
      expect(
        (await prisma.contract.findUniqueOrThrow({ where: { contractId } }))
          .status,
      ).toBe('PENDING_SIGNATURE');
      expect(
        await prisma.contractParty.findUnique({
          where: { contractId },
          select: { employerFixedAt: true },
        }),
      ).toMatchObject({ employerFixedAt: null });
    } finally {
      await prisma.storeBusinessProfile.update({
        where: { storeId },
        data: baseBiz(),
      });
    }
  });

  it('보낸 뒤 근무지가 미운영이 되면(본사 사업자 인증 해제 등) 상세는 날인할 수 없다고 하고 날인은 409 STORE_NOT_OPERATING — 올리지도 바꾸지도 않는다', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const { contractId, sentAt } = await pending(a);
    await prisma.store.update({
      where: { storeId },
      data: { storeStatusCode: 'NOT_OPERATING' },
    });
    try {
      const detail = await get(`/me/contracts/${contractId}`, auth).expect(200);
      expect(detail.body).toMatchObject({
        signable: false,
        storeNotOperating: true,
        mismatches: [],
      });
      storage.put.mockClear();
      const res = await sign(contractId, auth, sentAt).expect(409);
      expect(res.body).toMatchObject({ code: 'STORE_NOT_OPERATING' });
      expect(storage.put).not.toHaveBeenCalled();
      expect(
        (await prisma.contract.findUniqueOrThrow({ where: { contractId } }))
          .status,
      ).toBe('PENDING_SIGNATURE');
    } finally {
      await prisma.store.update({
        where: { storeId },
        data: { storeStatusCode: 'OPERATING' },
      });
    }
  });

  it('기한이 지났거나 본 뒤 다시 발송됐으면 409 — 바꾸지 않는다', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const late = await pending(a);
    await prisma.contract.update({
      where: { contractId: late.contractId },
      data: { signDeadlineAt: new Date(Date.now() - 1000) },
    });
    const expired = await sign(late.contractId, auth, late.sentAt).expect(409);
    expect(expired.body).toMatchObject({ code: 'SIGN_DEADLINE_PASSED' });

    const resent = await pending(a);
    const r = await sign(
      resent.contractId,
      auth,
      new Date(resent.sentAt.getTime() - 60_000),
    ).expect(409);
    expect(r.body).toMatchObject({ code: 'CONTRACT_RESENT' });
    for (const { contractId } of [late, resent])
      expect(
        (await prisma.contract.findUniqueOrThrow({ where: { contractId } }))
          .status,
      ).toBe('PENDING_SIGNATURE');
  });

  it('발송 일시가 없거나 시간대 표기가 없으면 400 — 바꾸지 않는다', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const { contractId, sentAt } = await pending(a);
    await request(app.getHttpServer())
      .post(`/me/contracts/${contractId}/sign`)
      .set('Authorization', `Bearer ${auth}`)
      .attach('signature', png, 'sign.png')
      .expect(400);
    // 서버 시간대로 읽혀 멀쩡한 날인이 재발송(409)으로 보이지 않게
    await sign(contractId, auth, sentAt.toISOString().slice(0, -1)).expect(400);
    expect(
      (await prisma.contract.findUniqueOrThrow({ where: { contractId } }))
        .status,
    ).toBe('PENDING_SIGNATURE');
  });

  it('퇴직일이 지난 직원(배치 전)은 날인 · 거부 409 STAFF_RETIRED — 바꾸지 않는다', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const { contractId, sentAt } = await pending(a);
    const { staffMemberId } = await prisma.contract.findUniqueOrThrow({
      where: { contractId },
    });
    await prisma.staffMember.update({
      where: { staffMemberId },
      data: { retiredDate: addDays(kstToday(), -1) },
    });
    storage.put.mockClear();
    const signed = await sign(contractId, auth, sentAt).expect(409);
    expect(signed.body).toMatchObject({ code: 'STAFF_RETIRED' });
    expect(storage.put).not.toHaveBeenCalled();
    const rejected = await post(
      `/me/contracts/${contractId}/reject`,
      auth,
    ).expect(409);
    expect(rejected.body).toMatchObject({ code: 'STAFF_RETIRED' });
    expect(
      (await prisma.contract.findUniqueOrThrow({ where: { contractId } }))
        .status,
    ).toBe('PENDING_SIGNATURE');
  });

  it('남의 계약 · 후보 계정만 있는 계약은 404 — 같은 본문', async () => {
    const me = await account();
    const other = await account();
    const { contractId: othersContract, sentAt } = await pending(other);
    const { contractId: candidateOnly } = await pending(me, {
      link: 'candidate',
    });
    const auth = await token(me.accountId);
    const a = await sign(othersContract, auth, sentAt).expect(404);
    const b = await post(`/me/contracts/${candidateOnly}/reject`, auth).expect(
      404,
    );
    expect(a.body).toEqual(b.body);
    // 거부 · 수정 요청도 남의 계약이면 같은 404 — 그 계약은 그대로다(WHALEERP-157)
    const c = await post(`/me/contracts/${othersContract}/reject`, auth).expect(
      404,
    );
    const d = await post(
      `/me/contracts/${othersContract}/correction-request`,
      auth,
      { reason: '사유' },
    ).expect(404);
    // 후보 계정으로만 이어진 계약에 수정 요청해도 같은 404
    const e = await post(
      `/me/contracts/${candidateOnly}/correction-request`,
      auth,
      { reason: '사유' },
    ).expect(404);
    expect(c.body).toEqual(a.body);
    expect(d.body).toEqual(a.body);
    expect(e.body).toEqual(a.body);
    // 두 계약 모두 상태 · 수정 요청 사유 · 상태 이력이 그대로다
    for (const contractId of [othersContract, candidateOnly]) {
      expect(
        await prisma.contract.findUniqueOrThrow({
          where: { contractId },
          select: { status: true, correctionReason: true },
        }),
      ).toEqual({ status: 'PENDING_SIGNATURE', correctionReason: null });
      expect(
        await prisma.contractStatusHistory.count({
          where: {
            contractId,
            toStatus: { in: ['REJECTED', 'CORRECTION_REQUESTED'] },
          },
        }),
      ).toBe(0);
    }
  });

  it('거부는 본문 없이 받는다 — 빈 본문 · 사유를 싣던 옛 직원 앱 모두 200(forbidNonWhitelisted 400 이 아님, WHALEERP-635)', async () => {
    for (const body of [undefined, { reason: '가'.repeat(501) }]) {
      const a = await account();
      const { contractId } = await pending(a);
      const req = request(app.getHttpServer())
        .post(`/me/contracts/${contractId}/reject`)
        .set('Authorization', `Bearer ${await token(a.accountId)}`);
      await (body ? req.send(body) : req)
        .expect(200)
        .expect((r) =>
          expect(r.body).toEqual({ contractId, status: 'REJECTED' }),
        );
      expect(
        await prisma.contract.findUniqueOrThrow({
          where: { contractId },
          select: { status: true, correctionReason: true },
        }),
      ).toEqual({ status: 'REJECTED', correctionReason: null });
    }
  });

  it.each([
    ['사유 없음', {}, '수정 요청 사유를 입력해 주세요.'],
    ['빈칸', { reason: '' }, '수정 요청 사유를 입력해 주세요.'],
    ['공백만', { reason: ' \n ' }, '수정 요청 사유를 입력해 주세요.'],
    ['null', { reason: null }, '수정 요청 사유를 입력해 주세요.'],
    [
      '101자',
      { reason: '가'.repeat(101) },
      '수정 요청 사유는 100자 이하로 입력해 주세요.',
    ],
  ])(
    '수정 요청 — %s 이면 400 과 문구 하나, 상태 · 사유는 그대로',
    async (_, body, message) => {
      const a = await account();
      const { contractId } = await pending(a);
      const res = await post(
        `/me/contracts/${contractId}/correction-request`,
        await token(a.accountId),
        body,
      ).expect(400);
      expect((res.body as { message: unknown }).message).toEqual([message]);
      expect(
        await prisma.contract.findUniqueOrThrow({
          where: { contractId },
          select: { status: true, correctionReason: true },
        }),
      ).toEqual({ status: 'PENDING_SIGNATURE', correctionReason: null });
    },
  );

  it('수정 요청 — 서명 대기면 받고 앞뒤 공백을 지운 사유(100자까지)를 남긴다', async () => {
    const a = await account();
    const { contractId } = await pending(a);
    const reason = '가'.repeat(100);
    await post(
      `/me/contracts/${contractId}/correction-request`,
      await token(a.accountId),
      { reason: ` ${reason}\n` },
    )
      .expect(200)
      .expect((r) =>
        expect(r.body).toEqual({ contractId, status: 'CORRECTION_REQUESTED' }),
      );
    expect(
      await prisma.contract.findUniqueOrThrow({
        where: { contractId },
        select: { status: true, correctionReason: true },
      }),
    ).toEqual({ status: 'CORRECTION_REQUESTED', correctionReason: reason });
  });

  it('서명이 없으면 400, 관리자 토큰은 403', async () => {
    const a = await account();
    const { contractId, sentAt } = await pending(a);
    // 발송 일시는 넣고 서명만 뺀다 — DTO 가 아니라 서비스의 서명 누락 검사를 본다
    const res = await request(app.getHttpServer())
      .post(`/me/contracts/${contractId}/sign`)
      .set('Authorization', `Bearer ${await token(a.accountId)}`)
      .field('sentAt', sentAt.toISOString())
      .expect(400);
    expect(res.body).toMatchObject({
      message: '서명 이미지(signature)를 보내 주세요.',
    });
    const adminToken = await admin();
    await post(`/me/contracts/${contractId}/reject`, adminToken).expect(403);
  });

  // 직원 앱 근로계약 조회(WHALEERP-610)
  const get = (path: string, auth: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${auth}`);

  it('목록 — 내 계약 중 서명 대기 이후만, 날인을 기다리는 계약이 먼저. 발송 대기 · 남의 계약 · 후보 계정 계약은 없다', async () => {
    const a = await account();
    const other = await account();
    const auth = await token(a.accountId);
    const signed = await pending(a);
    await sign(signed.contractId, auth, signed.sentAt).expect(200);
    // 날인한 레코드는 퇴직하고 같은 근무지에 새 레코드로 다시 들어온 것처럼 — 두 줄이 각자의 레코드 id 를 싣는다(WHALEERP-775)
    await prisma.staffMember.update({
      where: { staffMemberId: signed.staffMemberId },
      data: {
        retiredDate: addDays(kstToday(), -1),
        employmentStatus: 'RETIRED',
      },
    });
    const waiting = await pending(a);
    const notSent = await pending(a);
    await prisma.contract.update({
      where: { contractId: notSent.contractId },
      data: { status: 'PENDING_SEND' },
    });
    await pending(a, { link: 'candidate' });
    await pending(other);

    const res = await get('/me/contracts', auth).expect(200);
    const body = res.body as {
      items: { contractId: number; awaitingSignature: boolean }[];
      total: number;
    };
    expect(body.items.map((i) => i.contractId)).toEqual([
      waiting.contractId,
      signed.contractId,
    ]);
    expect(body.total).toBe(2);
    expect(body.items[0]).toMatchObject({
      status: 'PENDING_SIGNATURE',
      staffMemberId: waiting.staffMemberId,
      storeId,
      storeName: '날인 테스트 직영점',
      employmentType: 'PART_TIME',
      contractMethod: 'ELECTRONIC',
      sentAt: waiting.sentAt.toISOString(),
      awaitingSignature: true,
    });
    expect(body.items[1]).toMatchObject({
      status: 'SIGNED',
      staffMemberId: signed.staffMemberId,
      awaitingSignature: false,
      processedAt: expect.any(String) as unknown,
    });
    await get('/me/contracts', await admin()).expect(403);
  });

  it('서명 대기 · 수정 요청에서 체결 없이 종료된 계약은 직원 앱 목록 · 상세에서 빠지고, 열어 둔 화면의 날인 · 거부 · 수정 요청은 409 다. 체결을 거친 종료는 남는다(WHALEERP-800)', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const waiting = await pending(a);
    const asked = await pending(a);
    await prisma.contract.update({
      where: { contractId: asked.contractId },
      data: { status: 'CORRECTION_REQUESTED' },
    });
    // 체결을 거친 계약이 대체로 닫힌 것처럼 — 종료 줄이 체결 완료에서 온다. 날인 API 는 부르지 않는다(응답 뒤 처리 완료본을
    // 만드는 일이 PGlite 한 연결에서 이 테스트의 쿼리와 섞인다)
    const signed = await pending(a);
    await prisma.contract.update({
      where: { contractId: signed.contractId },
      data: { status: 'ENDED' },
    });
    await prisma.contractStatusHistory.create({
      data: {
        contractId: signed.contractId,
        fromStatus: 'SIGNED',
        toStatus: 'ENDED',
        actor: 'ADMIN',
      },
    });

    // 관리자 [종료](ContractSendService.end, 범위 · 전환은 contracts-duplicates e2e)가 남기는 것과 같게 — 종료 · 관리자 이력
    for (const { contractId } of [waiting, asked]) {
      const { status } = await prisma.contract.findUniqueOrThrow({
        where: { contractId },
        select: { status: true },
      });
      await prisma.contract.update({
        where: { contractId },
        data: { status: 'ENDED' },
      });
      await prisma.contractStatusHistory.create({
        data: {
          contractId,
          fromStatus: status,
          toStatus: 'ENDED',
          actor: 'ADMIN',
        },
      });
    }

    const list = await get('/me/contracts', auth).expect(200);
    expect(
      (list.body as { items: { contractId: number }[] }).items.map(
        (i) => i.contractId,
      ),
    ).toEqual([signed.contractId]);
    await get(`/me/contracts/${waiting.contractId}`, auth).expect(404);
    await get(`/me/contracts/${asked.contractId}`, auth).expect(404);
    await get(`/me/contracts/${signed.contractId}`, auth).expect(200);
    // 파일 내려받기도 상세와 같은 기준 — 숨긴 계약은 파일을 보기 전에 404
    await get(
      `/me/contracts/${waiting.contractId}/documents/1/download-url`,
      auth,
    ).expect(404);

    // 열어 둔 서명 화면에서 보내도 막는다 — 없는 계약(404)이 아니라 지금 상태(종료)를 싣는 409
    const signLate = await sign(
      waiting.contractId,
      auth,
      waiting.sentAt,
    ).expect(409);
    expect(signLate.body).toMatchObject({
      code: 'CONTRACT_STATUS_CONFLICT',
      status: 'ENDED',
    });
    await post(`/me/contracts/${waiting.contractId}/reject`, auth).expect(409);
    await post(`/me/contracts/${asked.contractId}/correction-request`, auth, {
      reason: '시급이 다릅니다',
    }).expect(409);
    await expect(
      prisma.contract.findMany({
        where: { contractId: { in: [waiting.contractId, asked.contractId] } },
        select: { status: true },
        orderBy: { contractId: 'asc' },
      }),
    ).resolves.toEqual([{ status: 'ENDED' }, { status: 'ENDED' }]);

    // 이력이 아예 없는 옛 종료는 체결된 것으로 보고 남긴다(처리 완료본 내려받기의 executed() 와 같다)
    const legacy = await pending(a);
    await prisma.contract.update({
      where: { contractId: legacy.contractId },
      data: { status: 'ENDED' },
    });
    await get(`/me/contracts/${legacy.contractId}`, auth).expect(200);
    const after = await get('/me/contracts', auth).expect(200);
    expect(
      (after.body as { items: { contractId: number }[] }).items
        .map((i) => i.contractId)
        .sort((x, y) => x - y),
    ).toEqual([signed.contractId, legacy.contractId].sort((x, y) => x - y));
  });

  it('상세 — 근무 조건 · 근로자 칸 · 사용자 칸 · 본인 대조 미리보기, 받은 sentAt 그대로 날인된다', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const { contractId } = await pending(a);
    const res = await get(`/me/contracts/${contractId}`, auth).expect(200);
    const d = res.body as { sentAt: string } & Record<string, unknown>;
    expect(d).toMatchObject({
      contractId,
      status: 'PENDING_SIGNATURE',
      awaitingSignature: true,
      signable: true,
      mismatches: [],
      startDate: expect.any(String) as unknown,
      workDays: [],
      worker: { name: '홍길동', gender: 'FEMALE', jobTitle: '매장' },
      employer: { storeName: '날인 테스트 직영점', tradeName: null },
      account: {
        name: '홍 길동',
        address: '서울 마포구 동교로 1',
      },
      documents: [],
    });
    await sign(contractId, auth, d.sentAt).expect(200);

    // 날인 뒤에는 읽기 전용 — 날인을 기다리지 않고, 근로자 칸에 고정한 주소가 보인다 · 서명 이미지는 싣지 않는다
    const after = await get(`/me/contracts/${contractId}`, auth).expect(200);
    expect(after.body).toMatchObject({
      status: 'SIGNED',
      awaitingSignature: false,
      signable: false,
      worker: { address: '서울 마포구 동교로 1' },
    });
    // 처리 완료본(WHALEERP-131)은 응답 뒤에 생겨 있을 수도 없을 수도 있다 — 서명 이미지가 없는 것만 본다
    expect(
      (after.body as { documents: { kind: string }[] }).documents.filter(
        (doc) => doc.kind !== 'SIGNED_COPY',
      ),
    ).toEqual([]);
  });

  it('상세 — 본인 대조가 틀리면 다른 항목을 싣고 날인할 수 없다(날인은 409 와 같은 항목)', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const { contractId, sentAt } = await pending(a, { name: '홍길순' });
    const res = await get(`/me/contracts/${contractId}`, auth).expect(200);
    expect(res.body).toMatchObject({
      awaitingSignature: true,
      signable: false,
      mismatches: ['name'],
    });
    const signed = await sign(contractId, auth, sentAt).expect(409);
    expect(signed.body).toMatchObject({ mismatches: ['name'] });
  });

  it('상세 — 남의 계약 · 후보 계정 계약 · 발송 대기는 404(같은 본문), 관리자 토큰 403', async () => {
    const me = await account();
    const other = await account();
    const auth = await token(me.accountId);
    const { contractId: others } = await pending(other);
    const { contractId: candidate } = await pending(me, { link: 'candidate' });
    const { contractId: notSent } = await pending(me);
    await prisma.contract.update({
      where: { contractId: notSent },
      data: { status: 'PENDING_SEND' },
    });
    // 차례로 — 연결이 하나인 PGlite 에 동시에 보내지 않는다
    const bodies: unknown[] = [];
    for (const id of [others, candidate, notSent])
      bodies.push((await get(`/me/contracts/${id}`, auth).expect(404)).body);
    // 날인 API 도 같은 기준 — 발송 대기는 409 가 아니라 404(계약이 있는지 드러내지 않는다)
    bodies.push(
      (await post(`/me/contracts/${notSent}/reject`, auth).expect(404)).body,
    );
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    expect(bodies[3]).toEqual(bodies[0]);
    await get(`/me/contracts/${others}`, await admin()).expect(403);
  });

  it('상세 — 사업자 정보가 있으면 사용자 칸에, 근무일은 HH:mm 으로. 임시저장은 404', async () => {
    const a = await account();
    const auth = await token(a.accountId);
    const { contractId } = await pending(a);
    await prisma.contractWorkDay.create({
      data: {
        contractId,
        weekday: 'TUE',
        startTime: new Date('1970-01-01T10:00:00.000Z'),
        endTime: new Date('1970-01-01T16:30:00.000Z'),
        breakStartTime: new Date('1970-01-01T12:00:00.000Z'),
        breakEndTime: new Date('1970-01-01T13:00:00.000Z'),
      },
    });
    await prisma.storeBusinessProfile.update({
      where: { storeId },
      data: {
        bizTradeName: '날인 테스트 상호',
        bizRegistrationNumber: '1234567890',
        bizCeoName: '김대표',
        bizAddress: '서울 마포구 양화로 1',
      },
    });
    try {
      const res = await get(`/me/contracts/${contractId}`, auth).expect(200);
      expect(res.body).toMatchObject({
        employer: {
          storeName: '날인 테스트 직영점',
          tradeName: '날인 테스트 상호',
          registrationNumber: '1234567890',
          ceoName: '김대표',
          bizAddress: '서울 마포구 양화로 1',
          bizZipCode: null,
        },
        workDays: [
          {
            weekday: 'TUE',
            startTime: '10:00',
            endTime: '16:30',
            breakStartTime: '12:00',
            breakEndTime: '13:00',
          },
        ],
      });
    } finally {
      await prisma.storeBusinessProfile.update({
        where: { storeId },
        data: baseBiz(),
      });
    }

    const { contractId: draft } = await pending(a);
    await prisma.contract.update({
      where: { contractId: draft },
      data: { status: 'DRAFT' },
    });
    await get(`/me/contracts/${draft}`, auth).expect(404);
  });
  it('날인하면 사용자 칸을 그때 점포 정보로 고정하고, 응답 뒤 서명을 합성한 처리 완료본을 만든다 — 직원이 받는다(WHALEERP-131 · 149)', async () => {
    await prisma.storeBusinessProfile.update({
      where: { storeId },
      data: {
        bizTradeName: '날인 때 상호',
        bizRegistrationNumber: '1234567890',
        bizCeoName: '김대표',
        bizAddress: '서울 마포구 양화로 1',
      },
    });
    try {
      const a = await account();
      const auth = await token(a.accountId);
      const { contractId, sentAt } = await pending(a);
      await sign(contractId, auth, sentAt).expect(200);
      expect(
        await prisma.contractParty.findUniqueOrThrow({ where: { contractId } }),
      ).toMatchObject({
        employerName: '날인 때 상호',
        employerCeoName: '김대표',
        employerRegistrationNumber: '1234567890',
        employerAddress: '서울 마포구 양화로 1',
        employerPhone: null,
        employerFixedAt: expect.any(Date) as unknown,
        // 제2조도 날인 시점 값 — 근무 장소를 비운 계약은 그때 점포명, 직무는 직원 레코드(계약 칸이 빈 옛 계약)
        fixedWorkLocation: '날인 테스트 직영점',
        fixedJobTitle: '매장',
      });

      const copy = await signedCopyOf(contractId);
      expect(copy).toMatchObject({
        fileName: `근로계약서-서명완료본-${contractId}.pdf`,
        sentAt,
      });
      const pdf = stored.get(copy.storageKey)!;
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      // 서명 이미지가 합성됐다
      expect(pdf.toString('latin1')).toContain('/Subtype /Image');

      // 날인 뒤 상호가 바뀌어도 상세의 사용자 칸은 고정한 값 — 완료본과 같다
      await prisma.storeBusinessProfile.update({
        where: { storeId },
        data: { bizTradeName: '바뀐 상호' },
      });
      const detail = await request(app.getHttpServer())
        .get(`/me/contracts/${contractId}`)
        .set('Authorization', `Bearer ${auth}`)
        .expect(200);
      const body = detail.body as {
        employer: object;
        articles: unknown[];
        documents: unknown[];
      };
      expect(body.employer).toMatchObject({ tradeName: '날인 때 상호' });
      // 점포 이름이 바뀌어도 제2조는 날인 때 점포명
      await prisma.store.update({
        where: { storeId },
        data: { name: '바뀐 점포명' },
      });
      try {
        const again = await request(app.getHttpServer())
          .get(`/me/contracts/${contractId}`)
          .set('Authorization', `Bearer ${auth}`)
          .expect(200);
        expect(
          (again.body as { articles: { blocks: { text?: string }[] }[] })
            .articles[1].blocks[0].text,
        ).toBe('날인 테스트 직영점에서 매장 업무를 한다.');
      } finally {
        // 단언이 실패해도 뒤 테스트가 점포명을 그대로 보게 되돌린다
        await prisma.store.update({
          where: { storeId },
          data: { name: '날인 테스트 직영점' },
        });
      }
      expect(body.articles).toHaveLength(10);
      expect(body.documents).toEqual([
        expect.objectContaining({
          contractDocumentId: copy.contractDocumentId,
          kind: 'SIGNED_COPY',
        }),
      ]);

      // 직원 앱 처리 완료본 내보내기(149) — 실제 SIGNED_COPY 의 주소를 받는다
      const url = await request(app.getHttpServer())
        .get(
          `/me/contracts/${contractId}/documents/${copy.contractDocumentId}/download-url`,
        )
        .set('Authorization', `Bearer ${auth}`)
        .expect(200);
      expect(url.body).toEqual({
        url: `https://storage.test/${copy.storageKey}`,
      });
    } finally {
      await prisma.storeBusinessProfile.update({
        where: { storeId },
        data: baseBiz(),
      });
    }
  });
});
