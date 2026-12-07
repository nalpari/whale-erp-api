import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminSessionService } from '../src/admin-session/admin-session.service';
import { AuthSessionService } from '../src/auth-session/auth-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays, kstDayStart, kstToday } from '../src/staff-members/kst-date';
import { HQ_SHARING_CONSENT_VERSION } from '../src/admin-scope/hq-sharing';
import { createBp, deleteBps } from './hq-bp';

// 관리자 웹 출·퇴근 현황 조회를 실제 DB 로 확인한다(WHALEERP-217 · 219) — 메뉴 권한 · 업무 범위 밖 점포 빠짐, 하루 · 기간 조회, 짝 퇴근,
// 상태 판정, 본사 계정에게 동의 없는 가맹 직원은 줄도 상태별 건수도 빠지는 것(ATT-30), 점포의 열린 출근(WHALEERP-644).
describe('출·퇴근 현황 조회 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const today = kstToday();
  const yesterday = addDays(today, -1);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  /** 한국 시각 그날 hh:mm */
  const at = (day: Date, hh: number, mm = 0) =>
    new Date(kstDayStart(day).getTime() + (hh * 60 + mm) * 60_000);

  let bpCodeId: number;
  let otherBpCodeId: number;
  let bmId: number;
  let pmId: number;
  let directStoreId: number;
  let franchiseStoreId: number;
  let otherStoreId: number;
  let directStaffId: number;
  let hiddenStaffId: number;
  let sharedStaffId: number;
  let staffAccountId: number;
  const accountIds: number[] = [];
  const staffIds: number[] = [];

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const n = randomInt(100_000, 999_999);
    const bp = (offset: number) =>
      createBp(prisma, {
        data: {
          bpCode: `BP${(n + offset) % 1_000_000}`,
          isPlatform: false,
          accountStatusCode: 'ACTIVE',
          tradeName: '출퇴근 현황 BP',
        },
      });
    ({ bpCodeId } = await bp(0));
    ({ bpCodeId: otherBpCodeId } = await bp(1));
    const store = (offset: number, owner: number, storeTypeCode: string) =>
      prisma.store.create({
        data: {
          storeCode: `ST${(n + offset) % 1_000_000}`,
          bpCodeId: owner,
          storeTypeCode,
          name: `현황 ${storeTypeCode}`,
          storeStatusCode: 'OPERATING',
        },
      });
    ({ storeId: directStoreId } = await store(0, bpCodeId, 'DIRECT'));
    ({ storeId: franchiseStoreId } = await store(1, bpCodeId, 'FRANCHISE'));
    ({ storeId: otherStoreId } = await store(2, otherBpCodeId, 'DIRECT'));
    const roleGroup = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    ({ adminAccountId: bmId } = await prisma.adminAccount.create({
      data: {
        loginId: `attrec${n}`,
        bpCodeId,
        passwordHash: '!',
        roleTypeCode: 'BM',
        roleGroupId: roleGroup.roleGroupId,
        joinPathCode: 'PLATFORM_REGISTERED',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));

    // 플랫폼 계정 — 플랫폼 BP 소속 PM. 상단에서 고른 BP(X-Bp-Code-Id)의 점포 전부를 다룬다(WHALEERP-637)
    ({ adminAccountId: pmId } = await prisma.adminAccount.create({
      data: {
        loginId: `attrecpm${n}`,
        bpCodeId: (
          await prisma.bpCode.findFirstOrThrow({ where: { isPlatform: true } })
        ).bpCodeId,
        passwordHash: '!',
        roleTypeCode: 'PM',
        roleGroupId: (
          await prisma.roleGroup.findFirstOrThrow({
            where: { roleCode: 'PM000001' },
          })
        ).roleGroupId,
        joinPathCode: 'PLATFORM_REGISTERED',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));

    directStaffId = await staff(directStoreId, '가직영', false);
    hiddenStaffId = await staff(franchiseStoreId, '나가맹', false);
    sharedStaffId = await staff(franchiseStoreId, '다가맹동의', true);
    staffAccountId = (
      await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: directStaffId },
      })
    ).accountId!;

    // 어제: 직영 09:00 예정 · 09:05 출근 · 18:00 퇴근(지각), 가맹 둘은 출근만(퇴근 미등록)
    await prisma.workSchedule.create({
      data: {
        staffMemberId: directStaffId,
        storeId: directStoreId,
        startAt: at(yesterday, 9),
        endAt: at(yesterday, 18),
        breakMinutes: 60,
        createdBy: bmId,
      },
    });
    const inRec = await punch(
      directStaffId,
      directStoreId,
      'CHECK_IN',
      at(yesterday, 9, 5),
    );
    await punch(
      directStaffId,
      directStoreId,
      'CHECK_OUT',
      at(yesterday, 18),
      inRec,
      'OUT_OF_RADIUS_CHECKOUT',
    );
    await punch(hiddenStaffId, franchiseStoreId, 'CHECK_IN', at(yesterday, 10));
    await punch(sharedStaffId, franchiseStoreId, 'CHECK_IN', at(yesterday, 11));
  });

  async function staff(storeId: number, name: string, consented: boolean) {
    const n = randomInt(10_000_000, 99_999_999);
    const { accountId } = await prisma.account.create({
      data: {
        email: `attrec-${n}@test.invalid`,
        passwordHash: '!',
        realName: name,
        birthDate: new Date('1990-01-01'),
        phone: `010${n}`,
        status: 'JOINED',
        ...(consented
          ? {
              isHqSharingConsented: true,
              hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
              hqSharingAgreedAt: new Date(),
            }
          : {}),
      },
    });
    accountIds.push(accountId);
    const { staffMemberId } = await prisma.staffMember.create({
      data: {
        storeId,
        accountId,
        name,
        phone: `010${n}`,
        employmentType: 'PART_TIME',
        jobTitle: '홀',
        joinStatus: 'JOINED',
      },
    });
    staffIds.push(staffMemberId);
    await prisma.contract.create({
      data: {
        staffMemberId,
        storeId,
        employmentType: 'PART_TIME',
        contractMethod: 'PAPER',
        startDate: addDays(today, -30),
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        status: 'SIGNED',
        createdBy: bmId,
      },
    });
    return staffMemberId;
  }

  async function punch(
    staffMemberId: number,
    storeId: number,
    kind: 'CHECK_IN' | 'CHECK_OUT',
    recordedAt: Date,
    checkIn?: number,
    reviewReason?: 'OUT_OF_RADIUS_CHECKOUT',
  ) {
    const r = await prisma.attendanceRecord.create({
      data: {
        staffMemberId,
        storeId,
        kind,
        recordedAt,
        receivedAt: recordedAt,
        checkInAttendanceRecordId: checkIn ?? null,
        reviewReason: reviewReason ?? null,
      },
    });
    return r.attendanceRecordId;
  }

  afterAll(async () => {
    if (!prisma) return;
    const records = { staffMemberId: { in: staffIds } };
    await prisma.payslip.deleteMany({ where: records });
    await prisma.attendanceCorrection.deleteMany({
      where: { attendanceRecord: records },
    });
    await prisma.attendanceRecord.deleteMany({
      where: { ...records, kind: 'CHECK_OUT' },
    });
    await prisma.attendanceRecord.deleteMany({ where: records });
    await prisma.workSchedule.deleteMany({ where: records });
    await prisma.contract.deleteMany({ where: records });
    await prisma.staffMember.deleteMany({ where: records });
    const accounts = { accountId: { in: accountIds } };
    await prisma.authSession.deleteMany({ where: accounts });
    await prisma.locationConsent.deleteMany({ where: accounts });
    await prisma.account.deleteMany({ where: accounts });
    const adminIds = [bmId, pmId].filter((id) => id !== undefined);
    await prisma.adminSession.deleteMany({
      where: { adminAccountId: { in: adminIds } },
    });
    await prisma.adminAccount.deleteMany({
      where: { adminAccountId: { in: adminIds } },
    });
    await prisma.store.deleteMany({
      where: {
        storeId: { in: [directStoreId, franchiseStoreId, otherStoreId] },
      },
    });
    await deleteBps(prisma, {
      where: { bpCodeId: { in: [bpCodeId, otherBpCodeId] } },
    });
    await app.close();
  });

  const adminToken = async (sub = bmId) =>
    (
      await app.get(AdminSessionService).issue({ adminAccountId: sub }, (sid) =>
        app.get(JwtService).signAsync({
          sub,
          type: 'admin',
          loginId: `admin${sub}`,
          typ: 'access',
          sid,
        }),
      )
    ).accessToken;
  const get = async (path: string, status: number) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${await adminToken()}`)
      .expect(status);

  type Row = {
    staffMemberId: number;
    date?: string;
    status: string | null;
    pairs: {
      checkIn: { time: string } | null;
      checkOut: { time: string; reviewReason: string | null } | null;
    }[];
    schedules: { startTime: string; endTime: string }[];
  };

  it('하루 — 예정 · 출근 · 짝 퇴근 · 사유 · 상태(첫 출근이 시작보다 늦으면 지각)', async () => {
    const res = await get(
      `/attendance-records/daily?storeIds=${directStoreId}&date=${ymd(yesterday)}`,
      200,
    );
    const row = (res.body as { items: Row[] }).items.find(
      (r) => r.staffMemberId === directStaffId,
    )!;
    // 본사 여부는 stores.is_hq 그대로(본사 아닌 직영)
    expect(row).toMatchObject({ storeIsHq: false });
    expect(row.schedules).toEqual([
      expect.objectContaining({ startTime: '09:00', endTime: '18:00' }),
    ]);
    expect(row.pairs).toEqual([
      {
        checkIn: expect.objectContaining({ time: '09:05' }) as unknown,
        checkOut: expect.objectContaining({
          time: '18:00',
          reviewReason: 'OUT_OF_RADIUS_CHECKOUT',
        }) as unknown,
      },
    ]);
    expect(row.status).toBe('LATE');
  });

  it('하루 — 본사 계정에게 동의 없는 가맹 직원은 줄도 상태별 건수도 빠진다(ATT-30, 운영 정책 v218 2026-10-27)', async () => {
    const res = await get(
      `/attendance-records/daily?storeIds=${franchiseStoreId}&date=${ymd(yesterday)}`,
      200,
    );
    const body = res.body as { items: Row[]; counts: Record<string, number> };
    expect(body.items.map((r) => r.staffMemberId)).toEqual([sharedStaffId]);
    // 어제 퇴근 없는 출근 둘 — 보이는 하나만 센다(가린 하나는 빠진다). 근무스케줄이 없는 어제라 아직 퇴근을 기다려(밤샘 근무) 퇴근 미등록이 아니다
    expect(body.counts.NORMAL).toBe(1);
    expect(body.counts.MISSING_CHECK_OUT).toBe(0);
  });

  it('기간 — 기록 · 근무스케줄이 있는 날만, 직원을 고르면 그 직원만', async () => {
    const res = await get(
      `/attendance-records?storeIds=${directStoreId}&from=${ymd(addDays(today, -7))}&to=${ymd(today)}&staffMemberId=${directStaffId}`,
      200,
    );
    const items = (res.body as { items: Row[] }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      staffMemberId: directStaffId,
      date: ymd(yesterday),
      status: 'LATE',
    });
    // 한 주가 아니면 근태 요약 값이 없다
    expect(res.body).not.toHaveProperty('weekStaff');
  });

  it('기간이 월~일 한 주면 직원별 근태 요약 — 급여 계산과 같은 규칙(근무는 휴게를 뺀다)', async () => {
    const back = (yesterday.getUTCDay() + 6) % 7;
    const monday = addDays(yesterday, -back);
    const res = await get(
      `/attendance-records?storeIds=${directStoreId}&from=${ymd(monday)}&to=${ymd(addDays(monday, 6))}&staffMemberId=${directStaffId}`,
      200,
    );
    // 어제 09:05 ~ 18:00 = 535분, 근무스케줄 휴게 60분을 뺀다
    expect(
      (
        res.body as {
          weekStaff: {
            staffMemberId: number;
            workedMinutes: number;
            isWeeklyHolidayEligible: boolean;
          }[];
        }
      ).weekStaff,
    ).toEqual([
      expect.objectContaining({
        staffMemberId: directStaffId,
        workedMinutes: 475,
        // 계약 근무 요일이 없는 계약(1주 소정 0시간) — 주휴 대상 아님
        isWeeklyHolidayEligible: false,
      }),
    ]);
  });

  it('점포의 열린 출근 — 보정할 수 있는 3개월 안의 퇴근 없는 출근만 출근 시각순, 가려진 직원은 줄 없이 수만(hiddenCount) · 범위 밖 404(WHALEERP-644)', async () => {
    type Open = {
      storeId: number;
      count: number;
      hiddenCount: number;
      items: {
        staffMemberId: number;
        name: string;
        recordedAt: string;
        isCheckOutExpired: boolean;
      }[];
    };
    const franchise = (
      await get(
        `/attendance-records/open-check-ins?storeId=${franchiseStoreId}`,
        200,
      )
    ).body as Open;
    // 어제 출근 둘 중 가려진 하나는 줄을 빼고 수만 센다. 어제 출근은 오늘까지 앱으로 퇴근할 수 있다
    expect(franchise).toEqual({
      storeId: franchiseStoreId,
      count: 1,
      hiddenCount: 1,
      items: [
        expect.objectContaining({
          staffMemberId: sharedStaffId,
          name: '다가맹동의',
          recordedAt: at(yesterday, 11).toISOString(),
          isCheckOutExpired: false,
        }),
      ],
    });
    // 퇴근까지 있는 짝은 열린 출근이 아니다. 사흘 전 것은 앱 퇴근 기한이 지났고, 3개월보다 오래된 것은 보지 않는다. 퇴직한
    // 직원 레코드의 것도 그 점포에 남은 열린 출근이다
    const retiredId = await staff(directStoreId, '라퇴직', false);
    await prisma.staffMember.update({
      where: { staffMemberId: retiredId },
      data: { employmentStatus: 'RETIRED', retiredDate: addDays(today, -1) },
    });
    const retiredOpen = await punch(
      retiredId,
      directStoreId,
      'CHECK_IN',
      at(addDays(today, -2), 9),
    );
    const stale = await punch(
      directStaffId,
      directStoreId,
      'CHECK_IN',
      at(addDays(today, -3), 9),
    );
    const ancient = await punch(
      directStaffId,
      directStoreId,
      'CHECK_IN',
      at(addDays(today, -120), 9),
    );
    try {
      const direct = (
        await get(
          `/attendance-records/open-check-ins?storeId=${directStoreId}`,
          200,
        )
      ).body as Open;
      expect(direct.count).toBe(2);
      expect(direct.hiddenCount).toBe(0);
      expect(direct.items).toEqual([
        expect.objectContaining({
          staffMemberId: directStaffId,
          recordedAt: at(addDays(today, -3), 9).toISOString(),
          isCheckOutExpired: true,
        }),
        expect.objectContaining({
          staffMemberId: retiredId,
          recordedAt: at(addDays(today, -2), 9).toISOString(),
          isCheckOutExpired: true,
        }),
      ]);
    } finally {
      await prisma.attendanceRecord.deleteMany({
        where: { attendanceRecordId: { in: [stale, ancient, retiredOpen] } },
      });
    }
    await get(
      `/attendance-records/open-check-ins?storeId=${otherStoreId}`,
      404,
    );
    await get('/attendance-records/open-check-ins?storeId=abc', 400);
  });

  it('기간 — 가려지는 직원 · 다른 점포 직원을 고르면 404, 92일을 넘으면 400', async () => {
    await get(
      `/attendance-records?storeIds=${franchiseStoreId}&from=${ymd(yesterday)}&to=${ymd(today)}&staffMemberId=${hiddenStaffId}`,
      404,
    );
    await get(
      `/attendance-records?storeIds=${franchiseStoreId}&from=${ymd(yesterday)}&to=${ymd(today)}&staffMemberId=${directStaffId}`,
      404,
    );
    await get(
      `/attendance-records?storeIds=${directStoreId}&from=${ymd(addDays(today, -92))}&to=${ymd(today)}`,
      400,
    );
  });

  it('업무 범위 밖 점포는 빠진다(빈 목록) · 점포 유형 범위는 그 유형만 · 직원 앱 토큰은 403', async () => {
    const outside = await get(
      `/attendance-records/daily?storeIds=${otherStoreId}&date=${ymd(yesterday)}`,
      200,
    );
    expect((outside.body as { items: Row[] }).items).toEqual([]);
    const direct = await get(
      `/attendance-records/daily?storeTypes=DIRECT&date=${ymd(yesterday)}`,
      200,
    );
    const ids = (direct.body as { items: Row[] }).items.map(
      (r) => r.staffMemberId,
    );
    expect(ids).toContain(directStaffId);
    expect(ids).not.toContain(sharedStaffId);
    const session = await app.get(AuthSessionService).issue({
      accountId: staffAccountId,
      deviceIdentifier: `attrec-${staffAccountId}`,
    });
    const token = await app.get(JwtService).signAsync({
      sub: staffAccountId,
      type: 'account',
      email: 'staff@test.invalid',
      typ: 'access',
      sid: session.authSessionId,
    });
    await request(app.getHttpServer())
      .get(
        `/attendance-records/daily?storeIds=${directStoreId}&date=${ymd(today)}`,
      )
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
  });

  it('플랫폼 계정 — 고른 BP(X-Bp-Code-Id)의 기록만, 헤더가 없으면 범위를 보기 전에 400(WHALEERP-637)', async () => {
    const asPm = async (path: string, status: number, bp?: number) => {
      const req = request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${await adminToken(pmId)}`);
      if (bp !== undefined) req.set('X-Bp-Code-Id', String(bp));
      return req.expect(status);
    };
    const daily = `/attendance-records/daily?date=${ymd(yesterday)}`;
    const ids = async (bp: number) =>
      ((await asPm(daily, 200, bp)).body as { items: Row[] }).items.map(
        (r) => r.staffMemberId,
      );
    expect(await ids(bpCodeId)).toContain(directStaffId);
    expect(await ids(otherBpCodeId)).not.toContain(directStaffId);
    const { attendanceRecordId } =
      await prisma.attendanceRecord.findFirstOrThrow({
        where: { staffMemberId: directStaffId, kind: 'CHECK_IN' },
      });
    const history = `/attendance-records/${attendanceRecordId}/history`;
    await asPm(history, 200, bpCodeId);
    await asPm(history, 404, otherBpCodeId);
    // 고치는 경로도 다른 BP 를 고르면 없는 것과 같다(바꾸지 않는다)
    await request(app.getHttpServer())
      .post(`/attendance-records/${attendanceRecordId}/review`)
      .set('Authorization', `Bearer ${await adminToken(pmId)}`)
      .set('X-Bp-Code-Id', String(otherBpCodeId))
      .expect(404);
    // BP 를 받는 경로 전부 — 하나라도 bp 를 빠뜨리면 400 이 아니라 빈 200 · 404 가 되어 여기서 드러난다(③리뷰)
    const recordPath = `/attendance-records/${attendanceRecordId}`;
    for (const [method, path, body] of [
      ['get', daily],
      ['get', `/attendance-records?from=${ymd(yesterday)}&to=${ymd(today)}`],
      ['get', history],
      ['get', `/attendance-records/proxy-staff?date=${ymd(yesterday)}`],
      ['get', `/attendance-records/open-check-ins?storeId=${directStoreId}`],
      [
        'post',
        '/attendance-records/proxy',
        {
          staffMemberId: directStaffId,
          date: ymd(yesterday),
          checkInTime: '09:00',
          reason: '대신 등록',
        },
      ],
      [
        'post',
        `${recordPath}/correction`,
        { checkInTime: '09:00', reason: '보정' },
      ],
      ['post', `${recordPath}/review`],
      [
        'post',
        '/attendance-records/corrections',
        {
          items: [{ recordId: attendanceRecordId, checkInTime: '09:00' }],
          reason: '일괄 보정',
        },
      ],
    ] as const) {
      const res = await request(app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${await adminToken(pmId)}`)
        .send(body ?? {});
      expect([path, res.status]).toEqual([path, 400]);
      expect((res.body as { message: string }).message).toBe(
        '출퇴근 기록을 볼 BP 를 골라 주세요.',
      );
    }
  });

  const post = async (path: string, body: object, status: number) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${await adminToken()}`)
      .send(body)
      .expect(status);

  describe('보정 · 이상 없음 · 대신 등록 · 이력 (WHALEERP-218)', () => {
    it('보정 — 화면이 본 값과 같으면 고치고 이력 · 사유 지움, 그사이 바뀌었으면 409', async () => {
      const checkIn = await prisma.attendanceRecord.findFirstOrThrow({
        where: { staffMemberId: directStaffId, kind: 'CHECK_IN' },
      });
      const checkOut = await prisma.attendanceRecord.findFirstOrThrow({
        where: { checkInAttendanceRecordId: checkIn.attendanceRecordId },
      });
      await post(
        `/attendance-records/${checkIn.attendanceRecordId}/correction`,
        {
          checkInTime: '09:05',
          checkOutTime: '18:30',
          reason: '퇴근 시각 정정',
          expectedCheckInAt: checkIn.recordedAt.toISOString(),
          expectedCheckOutAt: new Date(0).toISOString(),
        },
        409,
      );
      const res = await post(
        `/attendance-records/${checkOut.attendanceRecordId}/correction`,
        {
          checkInTime: '09:05',
          checkOutTime: '18:30',
          reason: '퇴근 시각 정정',
          expectedCheckInAt: checkIn.recordedAt.toISOString(),
          expectedCheckOutAt: checkOut.recordedAt.toISOString(),
        },
        200,
      );
      expect(res.body).toEqual({ isPayslipConfirmed: false });
      const after = await prisma.attendanceRecord.findUniqueOrThrow({
        where: { attendanceRecordId: checkOut.attendanceRecordId },
      });
      expect(after.recordedAt).toEqual(at(yesterday, 18, 30));
      expect(after.reviewReason).toBeNull();
      expect(after.reviewedBy).toBe(bmId);
      const history = await get(
        `/attendance-records/${checkIn.attendanceRecordId}/history`,
        200,
      );
      expect((history.body as { items: unknown[] }).items).toEqual([
        expect.objectContaining({
          kind: 'CORRECTION',
          before: '출근 09:05 · 퇴근 18:00',
          after: '출근 09:05 · 퇴근 18:30',
          reason: '퇴근 시각 정정',
        }),
      ]);
    });

    it('보정 — 다른 짝과 겹치면 409 ATTENDANCE_OVERLAP(맞닿기만 하면 받는다) · 출근 없는 퇴근에 밤 출근을 넣으면 출근이 전날이다(PR #159 리뷰)', async () => {
      const id = await staff(directStoreId, '아겹침', false);
      const day = addDays(today, -12);
      const firstIn = await punch(id, directStoreId, 'CHECK_IN', at(day, 9));
      const firstOut = await punch(
        id,
        directStoreId,
        'CHECK_OUT',
        at(day, 12),
        firstIn,
      );
      const secondIn = await punch(id, directStoreId, 'CHECK_IN', at(day, 13));
      await punch(id, directStoreId, 'CHECK_OUT', at(day, 18), secondIn);
      const body = {
        checkInTime: '09:00',
        checkOutTime: '15:00',
        reason: '퇴근 시각 정정',
        expectedCheckInAt: at(day, 9).toISOString(),
        expectedCheckOutAt: at(day, 12).toISOString(),
      };
      const overlap = await post(
        `/attendance-records/${firstIn}/correction`,
        body,
        409,
      );
      expect((overlap.body as { code: string }).code).toBe(
        'ATTENDANCE_OVERLAP',
      );
      expect(
        (
          await prisma.attendanceRecord.findUniqueOrThrow({
            where: { attendanceRecordId: firstOut },
          })
        ).recordedAt,
      ).toEqual(at(day, 12));
      await post(
        `/attendance-records/${firstIn}/correction`,
        { ...body, checkOutTime: '13:00' },
        200,
      );

      // D일 02:00 출근 없는 퇴근에 22:00 출근을 넣으면 출근은 D-1일 22:00, 퇴근은 D일 02:00 그대로
      const night = addDays(today, -14);
      const lonely = await punch(id, directStoreId, 'CHECK_OUT', at(night, 2));
      // 짝은 출근한 날(D-1)의 것이라 그날을 덮는 확정 명세서가 있으면 알린다 — 퇴근한 날(D)만 보면 놓친다
      const { contractId } = await prisma.contract.findFirstOrThrow({
        where: { staffMemberId: id },
      });
      const prev = addDays(night, -1);
      await prisma.payslip.create({
        data: {
          staffMemberId: id,
          storeId: directStoreId,
          contractId,
          periodStartDate: prev,
          periodEndDate: prev,
          employmentType: 'PART_TIME',
          attendanceStartDate: prev,
          attendanceEndDate: prev,
          status: 'CONFIRMED',
          confirmedAt: new Date(),
        },
      });
      const filled = await post(
        `/attendance-records/${lonely}/correction`,
        {
          checkInTime: '22:00',
          checkOutTime: '02:00',
          reason: '출근 누락',
          expectedCheckOutAt: at(night, 2).toISOString(),
        },
        200,
      );
      expect(filled.body).toEqual({ isPayslipConfirmed: true });
      const fixed = await prisma.attendanceRecord.findUniqueOrThrow({
        where: { attendanceRecordId: lonely },
        select: {
          recordedAt: true,
          checkInAttendanceRecord: { select: { recordedAt: true } },
        },
      });
      expect(fixed.recordedAt).toEqual(at(night, 2));
      expect(fixed.checkInAttendanceRecord?.recordedAt).toEqual(
        at(addDays(night, -1), 22),
      );
    });

    it('보정 — 24시간 넘는 짝은 퇴근 시각을 그대로 두면 다음 날 퇴근을 지킨다 · 이력에 날이 보인다(PR #159 리뷰)', async () => {
      const id = await staff(directStoreId, '차긴짝', false);
      const day = addDays(today, -16);
      const inId = await punch(id, directStoreId, 'CHECK_IN', at(day, 9));
      const outId = await punch(
        id,
        directStoreId,
        'CHECK_OUT',
        at(addDays(day, 1), 10),
        inId,
      );
      await post(
        `/attendance-records/${inId}/correction`,
        {
          checkInTime: '08:30',
          checkOutTime: '10:00',
          // null 은 보내지 않은 것 — false(같은 날)로 읽혀 퇴근이 당겨지지 않는다
          checkOutNextDay: null,
          reason: '출근 시각 정정',
          expectedCheckInAt: at(day, 9).toISOString(),
          expectedCheckOutAt: at(addDays(day, 1), 10).toISOString(),
        },
        200,
      );
      const out = await prisma.attendanceRecord.findUniqueOrThrow({
        where: { attendanceRecordId: outId },
      });
      expect(out.recordedAt).toEqual(at(addDays(day, 1), 10));
      const history = await get(`/attendance-records/${inId}/history`, 200);
      expect((history.body as { items: unknown[] }).items).toEqual([
        expect.objectContaining({
          before: '출근 09:00 · 퇴근 10:00(다음날)',
          after: '출근 08:30 · 퇴근 10:00(다음날)',
        }),
      ]);

      // 화면이 퇴근 날을 보내면 그대로 — 다음 날 09:30 으로 고친다(시각만으로는 같은 날 09:30 이 되던 경우)
      const body = {
        checkInTime: '08:30',
        checkOutTime: '09:30',
        reason: '퇴근 시각 정정',
        expectedCheckInAt: at(day, 8, 30).toISOString(),
        expectedCheckOutAt: at(addDays(day, 1), 10).toISOString(),
      };
      // 같은 날이라고 했는데 퇴근이 출근보다 이르면 400
      await post(
        `/attendance-records/${inId}/correction`,
        { ...body, checkOutTime: '08:00', checkOutNextDay: false },
        400,
      );
      await post(
        `/attendance-records/${inId}/correction`,
        { ...body, checkOutNextDay: true },
        200,
      );
      expect(
        (
          await prisma.attendanceRecord.findUniqueOrThrow({
            where: { attendanceRecordId: outId },
          })
        ).recordedAt,
      ).toEqual(at(addDays(day, 1), 9, 30));
    });

    it('대신 등록 — 보정할 수 있는 기간(3개월)보다 오래 열린 출근은 출근만 넣는 것을 막지 않는다(PR #159 리뷰)', async () => {
      const id = await staff(directStoreId, '자오래', false);
      await punch(id, directStoreId, 'CHECK_IN', at(addDays(today, -120), 9));
      await post(
        '/attendance-records/proxy',
        {
          staffMemberId: id,
          date: ymd(addDays(today, -2)),
          checkInTime: '09:00',
          reason: '위치 수집 일시 중지',
        },
        200,
      );
    });

    it('보정 — 퇴근 미등록 짝에 퇴근을 넣으면 짝 퇴근이 생기고, 대신 등록이 아니라 보정 한 건이다(2026-10-26)', async () => {
      const checkIn = await prisma.attendanceRecord.findFirstOrThrow({
        where: { staffMemberId: sharedStaffId, kind: 'CHECK_IN' },
      });
      await post(
        `/attendance-records/${checkIn.attendanceRecordId}/correction`,
        {
          checkInTime: '11:00',
          checkOutTime: '20:00',
          reason: '퇴근 누락',
          expectedCheckInAt: checkIn.recordedAt.toISOString(),
        },
        200,
      );
      const out = await prisma.attendanceRecord.findFirstOrThrow({
        where: { checkInAttendanceRecordId: checkIn.attendanceRecordId },
      });
      expect(out).toMatchObject({
        kind: 'CHECK_OUT',
        entryMethod: 'SELF',
        proxyBy: null,
        proxyReason: null,
      });
      const history = await get(
        `/attendance-records/${checkIn.attendanceRecordId}/history`,
        200,
      );
      expect(
        (history.body as { items: { kind: string }[] }).items.map(
          (i) => i.kind,
        ),
      ).toEqual(['CORRECTION']);
    });

    it('이상 없음 — 사유만 지운다, 사유가 없으면 409 · 가려진 직원 기록은 404', async () => {
      const r = await prisma.attendanceRecord.create({
        data: {
          staffMemberId: directStaffId,
          storeId: directStoreId,
          kind: 'CHECK_IN',
          recordedAt: at(today, 9),
          receivedAt: at(today, 9),
          reviewReason: 'OUT_OF_RADIUS_CHECKIN',
        },
      });
      await post(`/attendance-records/${r.attendanceRecordId}/review`, {}, 200);
      const after = await prisma.attendanceRecord.findUniqueOrThrow({
        where: { attendanceRecordId: r.attendanceRecordId },
      });
      expect(after).toMatchObject({ reviewReason: null, reviewedBy: bmId });
      expect(after.recordedAt).toEqual(at(today, 9));
      await post(`/attendance-records/${r.attendanceRecordId}/review`, {}, 409);
      const hidden = await prisma.attendanceRecord.findFirstOrThrow({
        where: { staffMemberId: hiddenStaffId },
      });
      await post(
        `/attendance-records/${hidden.attendanceRecordId}/review`,
        {},
        404,
      );
    });

    it('본사 역할에게 가려진 가맹 직원은 이력 · 보정 · 대신 등록 모두 404, 대신 등록 선택지에도 없다(ATT-30, WHALEERP-223)', async () => {
      const hidden = await prisma.attendanceRecord.findFirstOrThrow({
        where: { staffMemberId: hiddenStaffId },
      });
      await get(
        `/attendance-records/${hidden.attendanceRecordId}/history`,
        404,
      );
      await post(
        `/attendance-records/${hidden.attendanceRecordId}/correction`,
        { checkInTime: '10:00', checkOutTime: '18:00', reason: '보정' },
        404,
      );
      await post(
        '/attendance-records/proxy',
        {
          staffMemberId: hiddenStaffId,
          date: ymd(yesterday),
          checkInTime: '09:00',
          checkOutTime: '18:00',
          reason: '대신 등록',
        },
        404,
      );
      const options = await get(
        `/attendance-records/proxy-staff?storeIds=${franchiseStoreId}&date=${ymd(yesterday)}`,
        200,
      );
      expect(
        (options.body as { items: { staffMemberId: number }[] }).items.map(
          (i) => i.staffMemberId,
        ),
      ).not.toContain(hiddenStaffId);
      // 선택지 줄도 본사 여부를 싣는다(가맹 점포라 false)
      const optionItems = (options.body as { items: { storeIsHq: boolean }[] })
        .items;
      expect(optionItems.length).toBeGreaterThan(0);
      expect(optionItems.every((i) => i.storeIsHq === false)).toBe(true);
    });

    it('대신 등록 — 위치정보 동의 없는 직원은 대신 등록(isProxy)으로 등록된다 · 3개월 지난 날은 400', async () => {
      const options = await get(
        `/attendance-records/proxy-staff?storeIds=${directStoreId}&date=${ymd(yesterday)}`,
        200,
      );
      expect(
        (
          options.body as {
            items: { staffMemberId: number; isProxy: boolean }[];
          }
        ).items.find((i) => i.staffMemberId === directStaffId),
      ).toMatchObject({ isProxy: true });
      await post(
        '/attendance-records/proxy',
        {
          staffMemberId: directStaffId,
          date: ymd(addDays(today, -2)),
          checkInTime: '22:00',
          checkOutTime: '02:00',
          reason: '위치 수집 일시 중지 · 점장 확인',
        },
        200,
      );
      const proxies = await prisma.attendanceRecord.findMany({
        where: { staffMemberId: directStaffId, entryMethod: 'PROXY' },
        orderBy: { attendanceRecordId: 'asc' },
      });
      expect(proxies.map((p) => [p.kind, p.recordedAt])).toEqual([
        ['CHECK_IN', at(addDays(today, -2), 22)],
        ['CHECK_OUT', at(addDays(today, -1), 2)],
      ]);
      // 기간 조회 줄에 이력이 붙는다 — 보정이 필요한 기록의 「대신 등록 사유 · 처리한 사람」
      const period = await get(
        `/attendance-records?storeIds=${directStoreId}&from=${ymd(addDays(today, -2))}&to=${ymd(addDays(today, -2))}&staffMemberId=${directStaffId}`,
        200,
      );
      const [day] = (
        period.body as {
          items: {
            edits: {
              kind: string;
              by: string;
              byRole: string | null;
              reason: string;
            }[];
          }[];
        }
      ).items;
      const admin = await prisma.adminAccount.findUniqueOrThrow({
        where: { adminAccountId: bmId },
        select: { name: true, loginId: true, roleGroup: true },
      });
      expect(day.edits).toEqual([
        expect.objectContaining({
          kind: 'PROXY',
          by: admin.name ?? admin.loginId,
          byRole: admin.roleGroup.name,
          reason: '위치 수집 일시 중지 · 점장 확인',
        }),
      ]);
      await post(
        '/attendance-records/proxy',
        {
          staffMemberId: directStaffId,
          date: ymd(addDays(today, -100)),
          checkInTime: '09:00',
          reason: '오래된 기록',
        },
        400,
      );
    });

    it('보정 — 보정 · 대신 등록한 기록도 다시 보정할 수 있고, 고칠 때마다 이력이 한 건씩 쌓이며 대신 등록은 대신 등록으로 남는다(ATT-20 v283, WHALEERP-687)', async () => {
      const day = addDays(today, -25);
      await post(
        '/attendance-records/proxy',
        {
          staffMemberId: directStaffId,
          date: ymd(day),
          checkInTime: '10:00',
          checkOutTime: '12:00',
          reason: '위치 수집 일시 중지 · 점장 확인',
        },
        200,
      );
      const pairOf = async () => {
        const checkIn = await prisma.attendanceRecord.findFirstOrThrow({
          where: {
            staffMemberId: directStaffId,
            kind: 'CHECK_IN',
            recordedAt: { gte: at(day, 0), lt: at(addDays(day, 1), 0) },
          },
        });
        const checkOut = await prisma.attendanceRecord.findFirstOrThrow({
          where: { checkInAttendanceRecordId: checkIn.attendanceRecordId },
        });
        return { checkIn, checkOut };
      };
      const correct = async (checkInTime: string, checkOutTime: string) => {
        const { checkIn, checkOut } = await pairOf();
        await post(
          `/attendance-records/${checkIn.attendanceRecordId}/correction`,
          {
            checkInTime,
            checkOutTime,
            checkOutNextDay: false,
            reason: '점장 확인 후 정정',
            expectedCheckInAt: checkIn.recordedAt.toISOString(),
            expectedCheckOutAt: checkOut.recordedAt.toISOString(),
          },
          200,
        );
      };
      // 대신 등록한 짝을 고치고, 고친 짝을 한 번 더 고친다
      await correct('10:00', '12:30');
      await correct('09:30', '12:30');
      const { checkIn, checkOut } = await pairOf();
      expect([checkIn.recordedAt, checkOut.recordedAt]).toEqual([
        at(day, 9, 30),
        at(day, 12, 30),
      ]);
      expect([checkIn.entryMethod, checkOut.entryMethod]).toEqual([
        'PROXY',
        'PROXY',
      ]);
      const history = await get(
        `/attendance-records/${checkIn.attendanceRecordId}/history`,
        200,
      );
      const items = (
        history.body as {
          items: {
            kind: string;
            before: string | null;
            after: string | null;
          }[];
        }
      ).items;
      expect(items.map((i) => i.kind)).toEqual([
        'CORRECTION',
        'CORRECTION',
        'PROXY',
      ]);
      expect(items.slice(0, 2).map((i) => [i.before, i.after])).toEqual([
        ['출근 10:00 · 퇴근 12:30', '출근 09:30 · 퇴근 12:30'],
        ['출근 10:00 · 퇴근 12:00', '출근 10:00 · 퇴근 12:30'],
      ]);
    });

    it('보정 — 출근만 대신 등록한 짝에 퇴근을 채우면 새 퇴근도 대신 등록이고, 이력은 대신 등록 한 건 · 보정 한 건이다(ATT-20 v283, WHALEERP-687)', async () => {
      const day = addDays(today, -27);
      // 다른 시험이 남긴 열린 출근이 있어 출근만 넣는 대신 등록은 막힌다 — 대신 등록이 만드는 모양 그대로 출근 하나를 직접 둔다
      const checkIn = await prisma.attendanceRecord.create({
        data: {
          staffMemberId: directStaffId,
          storeId: directStoreId,
          kind: 'CHECK_IN',
          recordedAt: at(day, 9),
          receivedAt: at(day, 20),
          entryMethod: 'PROXY',
          proxyBy: bmId,
          proxyReason: '위치 수집 일시 중지 · 점장 확인',
        },
      });
      await post(
        `/attendance-records/${checkIn.attendanceRecordId}/correction`,
        {
          checkInTime: '09:00',
          checkOutTime: '18:00',
          checkOutNextDay: false,
          reason: '퇴근 누락 · 점장 확인',
          expectedCheckInAt: checkIn.recordedAt.toISOString(),
        },
        200,
      );
      const checkOut = await prisma.attendanceRecord.findFirstOrThrow({
        where: { checkInAttendanceRecordId: checkIn.attendanceRecordId },
      });
      expect(checkOut).toMatchObject({
        recordedAt: at(day, 18),
        entryMethod: 'PROXY',
        proxyBy: checkIn.proxyBy,
        proxyReason: '위치 수집 일시 중지 · 점장 확인',
        receivedAt: checkIn.receivedAt,
      });
      const history = await get(
        `/attendance-records/${checkIn.attendanceRecordId}/history`,
        200,
      );
      const items = (
        history.body as {
          items: { kind: string; after: string | null; reason: string }[];
        }
      ).items;
      expect(items.map((i) => i.kind)).toEqual(['CORRECTION', 'PROXY']);
      // 대신 등록 줄은 지금 짝의 값을 보인다 — 채운 퇴근도 함께(원래부터 등록 때 값이 아니라 지금 값)
      expect(items[1]).toMatchObject({
        after: '출근 09:00 · 퇴근 18:00',
        reason: '위치 수집 일시 중지 · 점장 확인',
      });
    });

    it('대신 등록 — 같은 직원의 기록과 시간이 겹치면 409 ATTENDANCE_OVERLAP · 아무것도 남지 않는다(다시 누르기 · 두 관리자)', async () => {
      const body = {
        staffMemberId: directStaffId,
        date: ymd(addDays(today, -6)),
        checkInTime: '10:00',
        checkOutTime: '15:00',
        reason: '위치 수집 일시 중지',
      };
      await post('/attendance-records/proxy', body, 200);
      const before = await prisma.attendanceRecord.count({
        where: { staffMemberId: directStaffId },
      });
      const again = await post('/attendance-records/proxy', body, 409);
      expect((again.body as { code: string }).code).toBe('ATTENDANCE_OVERLAP');
      await post(
        '/attendance-records/proxy',
        { ...body, checkInTime: '14:00', checkOutTime: '18:00' },
        409,
      );
      expect(
        await prisma.attendanceRecord.count({
          where: { staffMemberId: directStaffId },
        }),
      ).toBe(before);
      // 맞닿기만 한 짝은 받는다(15:00 퇴근 · 15:00 출근)
      await post(
        '/attendance-records/proxy',
        { ...body, checkInTime: '15:00', checkOutTime: '18:00' },
        200,
      );
      // 열린 출근은 지금까지 근무 중으로 본다 — 그 뒤 시간에 짝을 넣으면 409
      const openStaff = await staff(directStoreId, '바열림', false);
      const openDay = ymd(addDays(today, -8));
      await post(
        '/attendance-records/proxy',
        {
          ...body,
          staffMemberId: openStaff,
          date: openDay,
          checkInTime: '09:00',
          checkOutTime: undefined,
        },
        200,
      );
      const inside = await post(
        '/attendance-records/proxy',
        {
          ...body,
          staffMemberId: openStaff,
          date: openDay,
          checkInTime: '10:00',
          checkOutTime: '12:00',
        },
        409,
      );
      expect((inside.body as { code: string }).code).toBe('ATTENDANCE_OVERLAP');
      expect((inside.body as { message: string }).message).toContain(
        '퇴근 미등록 출근',
      );
      // 출근만 넣는 것도 지금까지 근무 중으로 본다 — 뒤에 닫힌 짝이 있으면 409(닫힐 때 그 시간이 두 번 들어가므로)
      const early = await staff(directStoreId, '사앞열림', false);
      const day = ymd(addDays(today, -9));
      await post(
        '/attendance-records/proxy',
        { ...body, staffMemberId: early, date: day },
        200,
      );
      await post(
        '/attendance-records/proxy',
        {
          ...body,
          staffMemberId: early,
          date: day,
          checkInTime: '09:00',
          checkOutTime: undefined,
        },
        409,
      );
      // 밤샘 짝(22:00 ~ 다음 날 02:00)과 다음 날 새벽 짝도 겹친다
      await post(
        '/attendance-records/proxy',
        {
          ...body,
          staffMemberId: early,
          date: ymd(addDays(today, -11)),
          checkInTime: '22:00',
          checkOutTime: '02:00',
        },
        200,
      );
      await post(
        '/attendance-records/proxy',
        {
          ...body,
          staffMemberId: early,
          date: ymd(addDays(today, -10)),
          checkInTime: '01:00',
          checkOutTime: '03:00',
        },
        409,
      );
    });

    it('대신 등록 — 아직 오지 않은 시각은 400 · 아무것도 남지 않는다(오늘 출근의 다음 날 퇴근)', async () => {
      const before = await prisma.attendanceRecord.count({
        where: { staffMemberId: directStaffId },
      });
      const res = await post(
        '/attendance-records/proxy',
        {
          staffMemberId: directStaffId,
          date: ymd(today),
          checkInTime: '00:00',
          checkOutTime: '00:00',
          reason: '미리 등록',
        },
        400,
      );
      expect((res.body as { message: string }).message).toContain(
        '아직 오지 않은 시각',
      );
      expect(
        await prisma.attendanceRecord.count({
          where: { staffMemberId: directStaffId },
        }),
      ).toBe(before);
    });

    it('위치정보에 동의한 직원은 기록 없는 날만 출근 · 퇴근을 함께 넣어 보정으로 채운다(2026-10-26)', async () => {
      const id = await staff(directStoreId, '마동의', false);
      const { accountId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: id },
      });
      const { version } = await prisma.termsVersion.findFirstOrThrow({
        where: { termsTypeCode: 'LOCATION', isActive: true, isDeleted: false },
        orderBy: [{ effectiveDate: 'desc' }, { termsVersionId: 'desc' }],
      });
      await prisma.locationConsent.create({
        data: { accountId: accountId!, consentVersion: version },
      });
      const day = ymd(addDays(today, -3));
      const options = await get(
        `/attendance-records/proxy-staff?storeIds=${directStoreId}&date=${day}`,
        200,
      );
      expect(
        (
          options.body as {
            items: { staffMemberId: number; isProxy: boolean }[];
          }
        ).items.find((i) => i.staffMemberId === id),
      ).toMatchObject({ isProxy: false });
      const body = {
        staffMemberId: id,
        date: day,
        checkInTime: '09:00',
        reason: '출퇴근 누락 · 점장 확인',
      };
      await post('/attendance-records/proxy', body, 400);
      await post(
        '/attendance-records/proxy',
        { ...body, checkOutTime: '18:00' },
        200,
      );
      const records = await prisma.attendanceRecord.findMany({
        where: { staffMemberId: id },
        orderBy: { attendanceRecordId: 'asc' },
      });
      expect(records.map((r) => [r.kind, r.entryMethod, r.recordedAt])).toEqual(
        [
          ['CHECK_IN', 'SELF', at(addDays(today, -3), 9)],
          ['CHECK_OUT', 'SELF', at(addDays(today, -3), 18)],
        ],
      );
      const history = await get(
        `/attendance-records/${records[0].attendanceRecordId}/history`,
        200,
      );
      expect(
        (history.body as { items: { kind: string; reason: string }[] }).items,
      ).toEqual([
        expect.objectContaining({
          kind: 'CORRECTION',
          reason: '출퇴근 누락 · 점장 확인',
        }),
      ]);
      // 그날 기록이 생겼으니 다시 넣으면 일별 출퇴근에서 그 줄을 보정하라고 409
      const again = await post(
        '/attendance-records/proxy',
        { ...body, checkOutTime: '18:00' },
        409,
      );
      const exists = again.body as { code: string; message: string };
      expect(exists.code).toBe('ATTENDANCE_EXISTS');
      expect(exists.message).toContain('일별 출퇴근에서 그날 기록의 [보정]');
      // 그날 기록이 없어도 앞날 밤샘 짝과 시간이 겹치면 409 — 같은 시간이 급여에 두 번 들어가지 않게
      await post(
        '/attendance-records/proxy',
        {
          ...body,
          date: ymd(addDays(today, -5)),
          checkInTime: '22:00',
          checkOutTime: '02:00',
        },
        200,
      );
      const overlap = await post(
        '/attendance-records/proxy',
        {
          ...body,
          date: ymd(addDays(today, -4)),
          checkInTime: '01:00',
          checkOutTime: '05:00',
        },
        409,
      );
      expect((overlap.body as { code: string }).code).toBe(
        'ATTENDANCE_OVERLAP',
      );
    });

    it('대신 등록 — 그날 체결 완료 계약이 없거나 퇴직일 뒤면 422 NO_CONTRACT · 아무것도 남기지 않는다', async () => {
      const before = await prisma.attendanceRecord.count({
        where: { staffMemberId: directStaffId },
      });
      const body = {
        staffMemberId: directStaffId,
        checkInTime: '09:00',
        checkOutTime: '18:00',
        reason: '계약 밖',
      };
      // 계약은 30일 전부터 — 그 앞날은 계약 기간 밖
      const outside = await post(
        '/attendance-records/proxy',
        { ...body, date: ymd(addDays(today, -40)) },
        422,
      );
      expect((outside.body as { code: string }).code).toBe('NO_CONTRACT');
      await prisma.staffMember.update({
        where: { staffMemberId: directStaffId },
        data: { retiredDate: addDays(today, -5) },
      });
      try {
        const retired = await post(
          '/attendance-records/proxy',
          { ...body, date: ymd(addDays(today, -4)) },
          422,
        );
        expect((retired.body as { code: string }).code).toBe('NO_CONTRACT');
      } finally {
        await prisma.staffMember.update({
          where: { staffMemberId: directStaffId },
          data: { retiredDate: null },
        });
      }
      expect(
        await prisma.attendanceRecord.count({
          where: { staffMemberId: directStaffId },
        }),
      ).toBe(before);
    });

    it('대신 등록 — 열린 출근이 범위 밖 근무지에 있으면 409 이고 보정을 권하지 않는다(ATT-35)', async () => {
      const id = await staff(directStoreId, '라겸직', false);
      const { accountId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: id },
      });
      const { staffMemberId: elsewhere } = await prisma.staffMember.create({
        data: {
          storeId: otherStoreId,
          accountId,
          name: '라겸직',
          phone: '01000000000',
          employmentType: 'PART_TIME',
          jobTitle: '홀',
          joinStatus: 'JOINED',
        },
      });
      staffIds.push(elsewhere);
      // 다른 근무지도 체결 완료 소속이어야 열린 출근으로 친다(직원 앱과 같은 ACTIVE_STAFF)
      await prisma.contract.create({
        data: {
          staffMemberId: elsewhere,
          storeId: otherStoreId,
          employmentType: 'PART_TIME',
          contractMethod: 'PAPER',
          startDate: addDays(today, -30),
          isHealthPensionInsured: false,
          isEmploymentInjuryInsured: false,
          status: 'SIGNED',
          createdBy: bmId,
        },
      });
      await punch(elsewhere, otherStoreId, 'CHECK_IN', at(yesterday, 8));
      const res = await post(
        '/attendance-records/proxy',
        {
          staffMemberId: id,
          date: ymd(yesterday),
          checkInTime: '09:00',
          reason: '대신 등록',
        },
        409,
      );
      expect((res.body as { message: string }).message).toBe(
        '이 직원은 다른 근무지에 퇴근하지 않은 출근이 있어 대신 등록할 수 없습니다. 그 근무지에서 퇴근이 등록된 뒤 다시 해 주세요.',
      );
    });
  });

  describe('일괄 보정 (WHALEERP-792)', () => {
    type Punch = {
      attendanceRecordId: number;
      recordedAt: string;
      time: string;
    };
    type Pair = { checkIn: Punch | null; checkOut: Punch | null };
    type Result = {
      corrected: {
        index: number;
        recordId: number;
        isPayslipConfirmed: boolean;
        pair: Pair;
      }[];
      unchanged: { index: number; recordId: number }[];
      failed: {
        index: number;
        recordId: number;
        statusCode: number;
        code: string | null;
        message: string;
        pair: Pair | null;
      }[];
      isPayslipConfirmed: boolean;
    };
    const correctionsOf = (ids: number[]) =>
      prisma.attendanceCorrection.count({
        where: { attendanceRecordId: { in: ids } },
      });

    it('되는 줄만 저장한다 — 성공 · 바뀐 값 없음 · 그사이 고침 · 3개월 밖 · 없는 기록 · 가려진 직원이 섞여도 줄마다 결과, 성공 줄만 이력 한 건씩', async () => {
      const id = await staff(directStoreId, '자일괄', false);
      const d1 = addDays(today, -20);
      const d2 = addDays(today, -19);
      const d3 = addDays(today, -18);
      const d4 = addDays(today, -17);
      const old = addDays(today, -120);
      // d1: 지각 + 확인 필요 퇴근, d2: 퇴근 미등록, d3: 이미 09:00–18:00, d4: 화면이 본 값과 다르게 보낸다, old: 3개월 밖
      const in1 = await punch(id, directStoreId, 'CHECK_IN', at(d1, 9, 5));
      const out1 = await punch(
        id,
        directStoreId,
        'CHECK_OUT',
        at(d1, 18, 7),
        in1,
        'OUT_OF_RADIUS_CHECKOUT',
      );
      const in2 = await punch(id, directStoreId, 'CHECK_IN', at(d2, 9, 10));
      const in3 = await punch(id, directStoreId, 'CHECK_IN', at(d3, 9));
      await punch(id, directStoreId, 'CHECK_OUT', at(d3, 18), in3);
      const in4 = await punch(id, directStoreId, 'CHECK_IN', at(d4, 9, 3));
      const inOld = await punch(id, directStoreId, 'CHECK_IN', at(old, 9, 3));
      const hiddenIn = await prisma.attendanceRecord.findFirstOrThrow({
        where: { staffMemberId: hiddenStaffId, kind: 'CHECK_IN' },
      });
      const nineToSix = { checkInTime: '09:00', checkOutTime: '18:00' };

      const res = await post(
        '/attendance-records/corrections',
        {
          items: [
            {
              recordId: in1,
              ...nineToSix,
              checkOutNextDay: false,
              expectedCheckInAt: at(d1, 9, 5).toISOString(),
              expectedCheckOutAt: at(d1, 18, 7).toISOString(),
            },
            {
              recordId: in2,
              ...nineToSix,
              checkOutNextDay: false,
              expectedCheckInAt: at(d2, 9, 10).toISOString(),
            },
            {
              recordId: in3,
              ...nineToSix,
              checkOutNextDay: false,
              expectedCheckInAt: at(d3, 9).toISOString(),
              expectedCheckOutAt: at(d3, 18).toISOString(),
            },
            {
              recordId: in4,
              ...nineToSix,
              checkOutNextDay: false,
              expectedCheckInAt: at(d4, 9).toISOString(),
            },
            {
              recordId: inOld,
              checkInTime: '09:00',
              expectedCheckInAt: at(old, 9, 3).toISOString(),
            },
            { recordId: 2_147_483_000, checkInTime: '09:00' },
            {
              recordId: hiddenIn.attendanceRecordId,
              checkInTime: '09:00',
              expectedCheckInAt: hiddenIn.recordedAt.toISOString(),
            },
          ],
          reason: '09-18 맞추기',
        },
        200,
      );
      const body = res.body as Result;

      expect(body.corrected).toEqual([
        {
          index: 0,
          recordId: in1,
          isPayslipConfirmed: false,
          pair: {
            checkIn: {
              attendanceRecordId: in1,
              recordedAt: at(d1, 9).toISOString(),
              time: '09:00',
            },
            checkOut: {
              attendanceRecordId: out1,
              recordedAt: at(d1, 18).toISOString(),
              time: '18:00',
            },
          },
        },
        expect.objectContaining({ index: 1, recordId: in2 }),
      ]);
      // 퇴근 미등록 짝에는 짝 퇴근이 새로 생긴다
      expect(body.corrected[1].pair.checkOut).toMatchObject({
        recordedAt: at(d2, 18).toISOString(),
        time: '18:00',
      });
      expect(body.unchanged).toEqual([{ index: 2, recordId: in3 }]);
      expect(body.failed).toEqual([
        {
          index: 3,
          recordId: in4,
          statusCode: 409,
          code: 'ATTENDANCE_CHANGED',
          message:
            '그사이 다른 관리자가 이 기록을 고쳤습니다. 최신 기록을 다시 불러왔습니다.',
          pair: {
            checkIn: {
              attendanceRecordId: in4,
              recordedAt: at(d4, 9, 3).toISOString(),
              time: '09:03',
            },
            checkOut: null,
          },
        },
        {
          index: 4,
          recordId: inOld,
          statusCode: 400,
          code: null,
          message: '최근 3개월 안의 기록만 고칠 수 있습니다.',
          pair: expect.objectContaining({ checkOut: null }) as unknown,
        },
        {
          index: 5,
          recordId: 2_147_483_000,
          statusCode: 404,
          code: null,
          message: '출퇴근 기록을 찾을 수 없습니다.',
          pair: null,
        },
        {
          index: 6,
          recordId: hiddenIn.attendanceRecordId,
          statusCode: 404,
          code: null,
          message: '출퇴근 기록을 찾을 수 없습니다.',
          pair: null,
        },
      ]);
      expect(body.isPayslipConfirmed).toBe(false);

      // 성공 줄만 이력 한 건씩(같은 사유), 확인 필요 사유는 지워진다. 실패 · 바뀐 값 없음 줄은 아무것도 남기지 않는다
      const corrections = await prisma.attendanceCorrection.findMany({
        where: { attendanceRecordId: { in: [in1, in2, in3, in4, inOld] } },
        orderBy: { attendanceRecordId: 'asc' },
      });
      expect(
        corrections.map((c) => [c.attendanceRecordId, c.reason, c.correctedBy]),
      ).toEqual([
        [in1, '09-18 맞추기', bmId],
        [in2, '09-18 맞추기', bmId],
      ]);
      const out1After = await prisma.attendanceRecord.findUniqueOrThrow({
        where: { attendanceRecordId: out1 },
      });
      expect(out1After.reviewReason).toBeNull();
      expect(
        (
          await prisma.attendanceRecord.findUniqueOrThrow({
            where: { attendanceRecordId: in4 },
          })
        ).recordedAt,
      ).toEqual(at(d4, 9, 3));
    });

    it('확인 필요 사유만 있는 같은 값 줄은 보정이다(사유 해제 + 이력)', async () => {
      const id = await staff(directStoreId, '차사유', false);
      const day = addDays(today, -15);
      const inId = await punch(id, directStoreId, 'CHECK_IN', at(day, 9));
      const outId = await punch(
        id,
        directStoreId,
        'CHECK_OUT',
        at(day, 18),
        inId,
        'OUT_OF_RADIUS_CHECKOUT',
      );
      const res = await post(
        '/attendance-records/corrections',
        {
          items: [
            {
              recordId: outId,
              checkInTime: '09:00',
              checkOutTime: '18:00',
              checkOutNextDay: false,
              expectedCheckInAt: at(day, 9).toISOString(),
              expectedCheckOutAt: at(day, 18).toISOString(),
            },
          ],
          reason: '위치 확인함',
        },
        200,
      );
      expect((res.body as Result).corrected).toEqual([
        expect.objectContaining({ index: 0, recordId: outId }),
      ]);
      expect(await correctionsOf([inId])).toBe(1);
      expect(
        (
          await prisma.attendanceRecord.findUniqueOrThrow({
            where: { attendanceRecordId: outId },
          })
        ).reviewReason,
      ).toBeNull();
    });

    it('같은 직원의 줄은 차례대로 저장한다 — 앞 줄이 저장된 뒤 겹치게 된 뒷 줄만 409 ATTENDANCE_OVERLAP', async () => {
      const id = await staff(directStoreId, '카겹침', false);
      const day = addDays(today, -14);
      const firstIn = await punch(id, directStoreId, 'CHECK_IN', at(day, 9));
      const firstOut = await punch(
        id,
        directStoreId,
        'CHECK_OUT',
        at(day, 10),
        firstIn,
      );
      const secondIn = await punch(id, directStoreId, 'CHECK_IN', at(day, 11));
      const secondOut = await punch(
        id,
        directStoreId,
        'CHECK_OUT',
        at(day, 12),
        secondIn,
      );
      // 앞 줄 09:00–10:30 은 지금 기록과 겹치지 않는다. 뒷 줄 10:00–12:00 은 원래 앞 짝(09–10)과는 맞닿기만 하지만 저장된 앞 줄과 겹친다
      const res = await post(
        '/attendance-records/corrections',
        {
          items: [
            {
              recordId: firstIn,
              checkInTime: '09:00',
              checkOutTime: '10:30',
              checkOutNextDay: false,
              expectedCheckInAt: at(day, 9).toISOString(),
              expectedCheckOutAt: at(day, 10).toISOString(),
            },
            {
              recordId: secondIn,
              checkInTime: '10:00',
              checkOutTime: '12:00',
              checkOutNextDay: false,
              expectedCheckInAt: at(day, 11).toISOString(),
              expectedCheckOutAt: at(day, 12).toISOString(),
            },
          ],
          reason: '겹침',
        },
        200,
      );
      const body = res.body as Result;
      expect(body.corrected.map((c) => c.recordId)).toEqual([firstIn]);
      expect(body.failed).toEqual([
        expect.objectContaining({
          index: 1,
          recordId: secondIn,
          statusCode: 409,
          code: 'ATTENDANCE_OVERLAP',
          pair: {
            checkIn: expect.objectContaining({ time: '11:00' }) as unknown,
            checkOut: expect.objectContaining({
              attendanceRecordId: secondOut,
              time: '12:00',
            }) as unknown,
          },
        }),
      ]);
      expect(await correctionsOf([firstIn, secondIn])).toBe(1);
      expect(
        (
          await prisma.attendanceRecord.findUniqueOrThrow({
            where: { attendanceRecordId: firstOut },
          })
        ).recordedAt,
      ).toEqual(at(day, 10, 30));
    });

    it('본문 형식 오류(101줄 · recordId 중복 · 사유 없음)는 요청 전체 400 이고 아무 줄도 저장하지 않는다', async () => {
      const id = await staff(directStoreId, '타형식', false);
      const day = addDays(today, -13);
      const inId = await punch(id, directStoreId, 'CHECK_IN', at(day, 9, 5));
      const line = {
        recordId: inId,
        checkInTime: '09:00',
        expectedCheckInAt: at(day, 9, 5).toISOString(),
      };
      const many = await post(
        '/attendance-records/corrections',
        {
          items: [
            line,
            ...Array.from({ length: 100 }, (_, i) => ({
              recordId: 2_000_000_000 + i,
              checkInTime: '09:00',
            })),
          ],
          reason: '많음',
        },
        400,
      );
      expect((many.body as { message: string[] }).message).toContain(
        '한 번에 100건까지 보정할 수 있습니다.',
      );
      await post(
        '/attendance-records/corrections',
        { items: [line, line], reason: '중복' },
        400,
      );
      await post(
        '/attendance-records/corrections',
        { items: [line], reason: '  ' },
        400,
      );
      expect(await correctionsOf([inId])).toBe(0);
      expect(
        (
          await prisma.attendanceRecord.findUniqueOrThrow({
            where: { attendanceRecordId: inId },
          })
        ).recordedAt,
      ).toEqual(at(day, 9, 5));
    });
  });
});
