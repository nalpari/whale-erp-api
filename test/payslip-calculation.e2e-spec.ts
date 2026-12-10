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
import { createBp, deleteBps } from './hq-bp';

// 급여명세서 지급 항목 계산을 실제 DB 로 확인한다(WHALEERP-227) — 초안의 기본급 · 주휴수당 · 연장수당이 근로계약 · 출퇴근
// 기록으로 채워지고, 가산 적용을 끄면 다시 계산되고, 「출퇴근으로 다시 계산」이 고친 값을 버리고 검토 사유를 모두 새로 판정하는 것.
// 급여 기간 중 계약이 바뀌면 날마다 그날 계약으로 계산한다(2026-10-26).
//
// 파트타이머 · 시급 10,000 · 월 · 수 · 금 10:00–15:00(휴게 없음, 1주 15시간). 2026-09 의 월 · 수 · 금 13일을 10:00–15:00 에
// 출퇴근하고, 9/9(수)만 17:00 퇴근(+2시간 연장). 주휴는 일요일이 9월인 개근 주 넷(8/31 · 9/7 · 9/14 · 9/21 주).
describe('급여명세서 지급 항목 계산 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const n = randomInt(100_000, 999_999);
  let bpCodeId: number;
  let storeId: number;
  let bmId: number;
  let accountId: number;
  let staffMemberId: number;
  let payslipId: number;

  const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  const at = (ymd: string, hh: number) =>
    new Date(kstDayStart(day(ymd)).getTime() + hh * 60 * 60_000);
  const time = (hh: number) => new Date(Date.UTC(1970, 0, 1, hh));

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

    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '급여 계산 BP',
      },
    }));
    ({ storeId } = await prisma.store.create({
      data: {
        storeCode: `ST${n}`,
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name: '급여 계산 점포',
        storeStatusCode: 'OPERATING',
      },
    }));
    const roleGroup = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    ({ adminAccountId: bmId } = await prisma.adminAccount.create({
      data: {
        loginId: `paycalc${n}`,
        bpCodeId,
        passwordHash: '!',
        roleTypeCode: 'BM',
        roleGroupId: roleGroup.roleGroupId,
        joinPathCode: 'PLATFORM_REGISTERED',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));
    ({ accountId } = await prisma.account.create({
      data: {
        email: `paycalc-${n}@test.invalid`,
        passwordHash: '!',
        realName: '가계산',
        birthDate: new Date('1990-01-01'),
        phone: `0109${n}`,
        status: 'JOINED',
      },
    }));
    ({ staffMemberId } = await prisma.staffMember.create({
      data: {
        storeId,
        accountId,
        name: '가계산',
        phone: `0109${n}`,
        employmentType: 'PART_TIME',
        jobTitle: '홀',
        joinStatus: 'JOINED',
      },
    }));
    await prisma.contract.create({
      data: {
        staffMemberId,
        storeId,
        employmentType: 'PART_TIME',
        contractMethod: 'PAPER',
        startDate: day('2026-08-01'),
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        wageAmount: 10_000,
        weeklyHoliday: 'SUN',
        status: 'SIGNED',
        createdBy: bmId,
        contractWorkDays: {
          create: (['MON', 'WED', 'FRI'] as const).map((weekday) => ({
            weekday,
            startTime: time(10),
            endTime: time(15),
          })),
        },
      },
    });
    for (
      let d = day('2026-08-31');
      d <= day('2026-09-30');
      d = new Date(d.getTime() + 86_400_000)
    ) {
      if (![1, 3, 5].includes(d.getUTCDay())) continue;
      const ymd = d.toISOString().slice(0, 10);
      const { attendanceRecordId } = await prisma.attendanceRecord.create({
        data: {
          staffMemberId,
          storeId,
          kind: 'CHECK_IN',
          recordedAt: at(ymd, 10),
          receivedAt: at(ymd, 10),
        },
      });
      const out = at(ymd, ymd === '2026-09-09' ? 17 : 15);
      await prisma.attendanceRecord.create({
        data: {
          staffMemberId,
          storeId,
          kind: 'CHECK_OUT',
          recordedAt: out,
          receivedAt: out,
          checkInAttendanceRecordId: attendanceRecordId,
        },
      });
    }
  });

  afterAll(async () => {
    if (!prisma) return;
    const mine = { staffMemberId };
    const payslip = { payslip: mine };
    await prisma.payslipLog.deleteMany({ where: payslip });
    await prisma.payslipReviewReason.deleteMany({ where: payslip });
    await prisma.payslipItem.deleteMany({ where: payslip });
    await prisma.payslipWorkDay.deleteMany({ where: payslip });
    await prisma.payslipWorkWeek.deleteMany({ where: payslip });
    await prisma.payslip.deleteMany({ where: mine });
    await prisma.authSession.deleteMany({ where: { accountId } });
    await prisma.attendanceRecord.deleteMany({
      where: { ...mine, kind: 'CHECK_OUT' },
    });
    await prisma.attendanceRecord.deleteMany({ where: mine });
    await prisma.contractWorkDay.deleteMany({ where: { contract: mine } });
    await prisma.contract.deleteMany({ where: mine });
    await prisma.staffMember.deleteMany({ where: mine });
    await prisma.account.deleteMany({ where: { accountId } });
    if (bmId !== undefined) {
      await prisma.adminSession.deleteMany({ where: { adminAccountId: bmId } });
      await prisma.adminAccount.deleteMany({ where: { adminAccountId: bmId } });
    }
    await prisma.store.deleteMany({ where: { storeId } });
    await deleteBps(prisma, { where: { bpCodeId } });
    await app.close();
  });

  const token = async () =>
    (
      await app
        .get(AdminSessionService)
        .issue({ adminAccountId: bmId }, (sid) =>
          app.get(JwtService).signAsync({
            sub: bmId,
            type: 'admin',
            loginId: `admin${bmId}`,
            typ: 'access',
            sid,
          }),
        )
    ).accessToken;
  const send = async (
    method: 'get' | 'post' | 'put',
    path: string,
    status: number,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await token()}`);
    return (body ? req.send(body) : req).expect(status);
  };

  type WorkBreakdown = {
    weeks: {
      weekStartDate: string;
      days: {
        workDate: string;
        weekday: string;
        workedMinutes: number;
        overtimeMinutes: number;
        baseAmount: number;
        overtimeAmount: number;
        amount: number;
      }[];
      priorMonthOvertimeAmount: number;
      weeklyHolidayStatus: string;
      weeklyHolidayAmount: number;
      totalAmount: number;
    }[];
    totalAmount: number;
    isDifferentFromItems: boolean;
  };
  type Detail = {
    updatedAt: string;
    status: string;
    isPremiumApplied: boolean;
    isWithholdingApplied: boolean;
    grossPayAmount: number;
    items: {
      payslipItemId: number;
      payslipItemMasterId: number;
      itemCode: string;
      itemName: string;
      calculatedAmount: number | null;
      adjustedAmount: number | null;
      isEntered: boolean;
      workMinutes: number | null;
      calculationText: string | null;
    }[];
    logs: { summary: string }[];
    /** 일자별 근무 내역(WHALEERP-794) */
    workBreakdown: WorkBreakdown | null;
    reviewReasons: {
      reviewReason: string;
      detail: string | null;
      acknowledgedAt: string | null;
    }[];
  };
  const detail = async () =>
    (await send('get', `/payslips/${payslipId}`, 200)).body as Detail;
  const amounts = (d: Detail) =>
    Object.fromEntries(
      d.items
        .filter((i) =>
          ['BASE_PAY', 'WEEKLY_HOLIDAY_PAY', 'OVERTIME_PAY'].includes(
            i.itemCode,
          ),
        )
        .map((i) => [
          i.itemCode,
          i.isEntered ? (i.adjustedAmount ?? i.calculatedAmount) : null,
        ]),
    );
  /** 항목 코드별 [시간(분), 계산식] (WHALEERP-755) */
  const basis = (d: { items: Detail['items'] }) =>
    Object.fromEntries(
      d.items
        .filter((i) => i.workMinutes !== null || i.calculationText !== null)
        .map((i) => [i.itemCode, [i.workMinutes, i.calculationText]]),
    );
  /** 화면이 하는 임시저장 — 지금 보이는 값을 그대로 다시 보낸다 */
  const save = (d: Detail, over: object) =>
    send('put', `/payslips/${payslipId}`, 200, {
      updatedAt: d.updatedAt,
      isPremiumApplied: d.isPremiumApplied,
      isWithholdingApplied: d.isWithholdingApplied,
      items: d.items.map((i) => ({
        payslipItemMasterId: i.payslipItemMasterId,
        amount: i.isEntered ? (i.adjustedAmount ?? i.calculatedAmount) : null,
      })),
      ...over,
    });

  // 목록의 이 명세서 줄 — 검토 대기 사유와 「검토 대기만」에 드는지
  const listed = async () => {
    const q = `/payslips?month=2026-09&storeIds=${storeId}`;
    type Body = {
      items: { payslipId: number; pendingReviewReasons: string[] }[];
      reviewPendingCount: number;
      total: number;
    };
    const all = (await send('get', q, 200)).body as Body;
    const pending = (await send('get', `${q}&reviewPending=true`, 200))
      .body as Body;
    return {
      reasons: all.items.find((i) => i.payslipId === payslipId)!
        .pendingReviewReasons,
      inPending: pending.items.some((i) => i.payslipId === payslipId),
      count: all.reviewPendingCount,
      pendingTotal: pending.total,
    };
  };
  it('초안 — 기본급(연장 뺀 근무 × 시급) · 주휴(개근 주 4 × 30,000) · 연장(2시간 × 1.5)', async () => {
    ({ payslipId } = (
      await send('post', '/payslips', 201, { staffMemberId, month: '2026-09' })
    ).body as { payslipId: number });
    const d = await detail();
    expect(amounts(d)).toEqual({
      BASE_PAY: 650_000,
      WEEKLY_HOLIDAY_PAY: 120_000,
      OVERTIME_PAY: 30_000,
    });
    expect(d.grossPayAmount).toBe(800_000);
    // 시간 · 한 줄 계산식(WHALEERP-755) — 주휴는 개근 주마다 실근무 15시간 ÷ 5
    expect(basis(d)).toEqual({
      BASE_PAY: [3_900, '65.0시간 × 10,000원'],
      WEEKLY_HOLIDAY_PAY: [
        720,
        '4주 · 실근무(주 40시간까지) 60.0시간 ÷ 5 × 10,000원',
      ],
      OVERTIME_PAY: [120, '2.0시간 × 10,000원 × 1.5배'],
    });
    // 계약 근무 요일을 모두 출퇴근했다 — 출퇴근 검토 대기 사유가 없다(WHALEERP-229)
    expect(d.reviewReasons).toEqual([]);
  });

  it('가산 적용을 끄면 연장수당을 가산 없이 1배로 계산한다(PAY-05)', async () => {
    await save(await detail(), { isPremiumApplied: false });
    const d = await detail();
    expect(amounts(d)).toEqual({
      BASE_PAY: 650_000,
      WEEKLY_HOLIDAY_PAY: 120_000,
      OVERTIME_PAY: 20_000,
    });
    expect(d.grossPayAmount).toBe(790_000);
    expect(basis(d).OVERTIME_PAY).toEqual([120, '2.0시간 × 10,000원 × 1배']);
  });

  it('계산값을 고치면 「2.0시간 · 직접 입력」, 야간수당은 시간을 함께 받아 「2.0시간」 — 발송 뒤 직원 앱도 같은 글자(WHALEERP-755)', async () => {
    const before = await detail();
    const masterOf = (code: string) =>
      before.items.find((i) => i.itemCode === code)!.payslipItemMasterId;
    // 시간 칸을 비운(null) 채 야간수당 금액만 넣으면 400 — 키가 아예 없으면(옛 화면) 막지 않는다(아래 확정 시험)
    const res = await request(app.getHttpServer())
      .put(`/payslips/${payslipId}`)
      .set('Authorization', `Bearer ${await token()}`)
      .send({
        updatedAt: before.updatedAt,
        isPremiumApplied: before.isPremiumApplied,
        isWithholdingApplied: before.isWithholdingApplied,
        items: [
          {
            payslipItemMasterId: masterOf('NIGHT_WORK_PAY'),
            amount: 30_000,
            workMinutes: null,
          },
        ],
      })
      .expect(400);
    expect((res.body as { message: string }).message).toBe(
      '야간 · 휴일근무수당은 근무시간을 함께 입력해 주세요.',
    );

    await save(before, {
      items: [
        { payslipItemMasterId: masterOf('OVERTIME_PAY'), amount: 25_000 },
        {
          payslipItemMasterId: masterOf('NIGHT_WORK_PAY'),
          amount: 30_000,
          workMinutes: 120,
        },
      ],
    });
    const d = await detail();
    expect(basis(d)).toMatchObject({
      OVERTIME_PAY: [120, '2.0시간 · 직접 입력'],
      NIGHT_WORK_PAY: [120, '2.0시간'],
    });

    // 발송된 명세서로 두고 직원 앱 상세를 본다 — 관리자 상세와 같은 글자
    await prisma.payslip.update({
      where: { payslipId },
      data: { status: 'SENT' },
    });
    const sendLog = await prisma.payslipLog.create({
      data: { payslipId, logType: 'SEND', summary: '발송', changedBy: bmId },
    });
    const session = await app.get(AuthSessionService).issue({
      accountId,
      deviceIdentifier: `paycalc-e2e-${accountId}`,
    });
    const staffToken = await app.get(JwtService).signAsync({
      sub: accountId,
      type: 'account',
      email: `paycalc-${n}@test.invalid`,
      typ: 'access',
      sid: session.authSessionId,
    });
    const mine = await request(app.getHttpServer())
      .get(`/me/payslips/${payslipId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(basis(mine.body as { items: Detail['items'] })).toEqual(basis(d));
    await request(app.getHttpServer())
      .get(`/me/payslips/${payslipId}/pdf`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    await prisma.payslipLog.delete({
      where: { payslipLogId: sendLog.payslipLogId },
    });
    await prisma.payslip.update({
      where: { payslipId },
      data: { status: 'DRAFTING' },
    });

    // 계산값으로 되돌리면 식이 돌아오고, 야간수당은 0원으로 되돌려 다음 시험이 시간 없이 저장하게 둔다
    await save(await detail(), {
      items: [
        { payslipItemMasterId: masterOf('OVERTIME_PAY'), amount: 20_000 },
        {
          payslipItemMasterId: masterOf('NIGHT_WORK_PAY'),
          amount: 0,
          workMinutes: null,
        },
      ],
    });
    expect(basis(await detail())).toEqual({
      BASE_PAY: [3_900, '65.0시간 × 10,000원'],
      WEEKLY_HOLIDAY_PAY: [
        720,
        '4주 · 실근무(주 40시간까지) 60.0시간 ÷ 5 × 10,000원',
      ],
      OVERTIME_PAY: [120, '2.0시간 × 10,000원 × 1배'],
    });
  });

  it('금액이 있는 야간수당에 근무시간이 없으면(옛 화면이 남긴 줄) 확정이 422 WORK_HOURS_MISSING 이다(WHALEERP-755 최종 게이트)', async () => {
    const before = await detail();
    const night = before.items.find((i) => i.itemCode === 'NIGHT_WORK_PAY')!;
    // 옛 관리자 화면은 workMinutes 를 보내지 않는다 — 키가 없으면 저장은 되고 시간은 비어 남는다
    await save(before, {
      items: [
        { payslipItemMasterId: night.payslipItemMasterId, amount: 30_000 },
      ],
    });
    const saved = await detail();
    expect(
      saved.items.find((i) => i.itemCode === 'NIGHT_WORK_PAY')!.workMinutes,
    ).toBeNull();
    // 공제 미입력이 먼저 막지 않게 공제를 0 으로 채운다
    const deductions = { payslipId, itemCategory: { not: 'EARNING' as const } };
    await prisma.payslipItem.updateMany({
      where: deductions,
      data: { adjustedAmount: 0, isEntered: true },
    });
    const res = await send('post', `/payslips/${payslipId}/confirm`, 422, {
      updatedAt: saved.updatedAt,
    });
    expect(res.body).toMatchObject({
      code: 'WORK_HOURS_MISSING',
      items: [{ payslipItemId: night.payslipItemId, itemName: night.itemName }],
    });
    // 다음 시험을 위해 되돌린다 — 공제는 미입력, 야간수당은 0원
    await prisma.payslipItem.updateMany({
      where: deductions,
      data: { adjustedAmount: null, isEntered: false },
    });
    await save(await detail(), {
      items: [
        {
          payslipItemMasterId: night.payslipItemMasterId,
          amount: 0,
          workMinutes: null,
        },
      ],
    });
  });

  it('출퇴근으로 다시 계산 — 관리자가 고친 기본급을 버리고 계산값으로', async () => {
    const before = await detail();
    const base = before.items.find((i) => i.itemCode === 'BASE_PAY')!;
    await save(before, {
      items: [
        { payslipItemMasterId: base.payslipItemMasterId, amount: 600_000 },
      ],
    });
    expect(amounts(await detail()).BASE_PAY).toBe(600_000);

    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    const d = await detail();
    expect(amounts(d).BASE_PAY).toBe(650_000);
    expect(d.logs.map((l) => l.summary)).toContain(
      '출퇴근으로 다시 계산 · 기본급 600,000원 → 650,000원',
    );
  });

  it('일자별 근무 내역(WHALEERP-794) — 줄 합 = 지급 항목, 고치면 안내, 가산을 바꾸면 연장분이 바뀌고, 발송하면 직원 앱도 같은 표 · 검토 중이면 가림', async () => {
    const calculated = (d: Detail, code: string) =>
      d.items.find((i) => i.itemCode === code)!.calculatedAmount;
    const sums = (b: WorkBreakdown) => {
      const days = b.weeks.flatMap((w) => w.days);
      const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
      return {
        BASE_PAY: sum(days.map((x) => x.baseAmount)),
        OVERTIME_PAY:
          sum(days.map((x) => x.overtimeAmount)) +
          sum(b.weeks.map((w) => w.priorMonthOvertimeAmount)),
        WEEKLY_HOLIDAY_PAY: sum(b.weeks.map((w) => w.weeklyHolidayAmount)),
      };
    };
    const day9 = (b: WorkBreakdown) =>
      b.weeks.flatMap((w) => w.days).find((x) => x.workDate === '2026-09-09')!;

    // 앞 시험에서 다시 계산했고 가산은 끈 채다 — 9/9 연장 2시간은 1배 20,000
    let d = await detail();
    expect(d.isPremiumApplied).toBe(false);
    let b = d.workBreakdown!;
    expect(sums(b)).toEqual({
      BASE_PAY: calculated(d, 'BASE_PAY'),
      OVERTIME_PAY: calculated(d, 'OVERTIME_PAY'),
      WEEKLY_HOLIDAY_PAY: calculated(d, 'WEEKLY_HOLIDAY_PAY'),
    });
    expect(sums(b)).toEqual({
      BASE_PAY: 650_000,
      OVERTIME_PAY: 20_000,
      WEEKLY_HOLIDAY_PAY: 120_000,
    });
    expect(b.isDifferentFromItems).toBe(false);
    // 8/31 · 9/7 · 9/14 · 9/21 주는 지급, 9/28 주는 9월 몫(9/28 · 30)이 10시간이라 다음 달
    expect(
      b.weeks.map((w) => [w.weekStartDate, w.weeklyHolidayStatus]),
    ).toEqual([
      ['2026-08-31', 'PAID'],
      ['2026-09-07', 'PAID'],
      ['2026-09-14', 'PAID'],
      ['2026-09-21', 'PAID'],
      ['2026-09-28', 'COUNTED_IN_NEXT_MONTH'],
    ]);
    expect(b.weeks.flatMap((w) => w.days)).toHaveLength(13);
    expect(day9(b)).toMatchObject({
      weekday: 'WED',
      workedMinutes: 420,
      overtimeMinutes: 120,
      baseAmount: 50_000,
      overtimeAmount: 20_000,
      amount: 70_000,
    });
    expect(b.totalAmount).toBe(790_000);

    // 기본급을 고쳐 저장 — 표는 그대로, 안내만
    const base = d.items.find((i) => i.itemCode === 'BASE_PAY')!;
    await save(d, {
      items: [
        { payslipItemMasterId: base.payslipItemMasterId, amount: 640_000 },
      ],
    });
    d = await detail();
    expect(d.workBreakdown!.isDifferentFromItems).toBe(true);
    expect(d.workBreakdown!.weeks).toEqual(b.weeks);

    // 가산을 켜면 연장분이 1.5배로 — 표를 새로 만든다
    await save(d, { isPremiumApplied: true });
    d = await detail();
    expect(day9(d.workBreakdown!).overtimeAmount).toBe(30_000);
    expect(calculated(d, 'OVERTIME_PAY')).toBe(30_000);
    // 고친 기본급은 그대로라 안내는 남는다
    expect(d.workBreakdown!.isDifferentFromItems).toBe(true);

    // 다시 계산으로 고친 값을 버리고 가산을 다시 끈다 — 다음 시험이 앞 상태를 그대로 쓴다
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: d.updatedAt,
    });
    await save(await detail(), { isPremiumApplied: false });
    d = await detail();
    b = d.workBreakdown!;
    expect(b.isDifferentFromItems).toBe(false);
    expect(day9(b).overtimeAmount).toBe(20_000);

    // 발송된 명세서로 두면 직원 앱 상세가 관리자와 같은 표
    await prisma.payslip.update({
      where: { payslipId },
      data: { status: 'SENT' },
    });
    const sendLog = await prisma.payslipLog.create({
      data: { payslipId, logType: 'SEND', summary: '발송', changedBy: bmId },
    });
    const session = await app.get(AuthSessionService).issue({
      accountId,
      deviceIdentifier: `paycalc-e2e-794-${accountId}`,
    });
    const staffToken = await app.get(JwtService).signAsync({
      sub: accountId,
      type: 'account',
      email: `paycalc-${n}@test.invalid`,
      typ: 'access',
      sid: session.authSessionId,
    });
    const mine = async () =>
      (
        await request(app.getHttpServer())
          .get(`/me/payslips/${payslipId}`)
          .set('Authorization', `Bearer ${staffToken}`)
          .expect(200)
      ).body as { workBreakdown: WorkBreakdown | null };
    expect((await mine()).workBreakdown).toEqual(b);
    await request(app.getHttpServer())
      .get(`/me/payslips/${payslipId}/pdf`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    // 발송 뒤 출퇴근을 고쳐도(9/16 퇴근 15시 → 16시) 표는 그대로 — 다시 계산할 때만 바뀐다
    const out916 = await prisma.attendanceRecord.findFirstOrThrow({
      where: {
        staffMemberId,
        kind: 'CHECK_OUT',
        recordedAt: at('2026-09-16', 15),
      },
    });
    await prisma.attendanceRecord.update({
      where: { attendanceRecordId: out916.attendanceRecordId },
      data: { recordedAt: at('2026-09-16', 16) },
    });
    expect((await mine()).workBreakdown).toEqual(b);
    expect((await detail()).workBreakdown).toEqual(b);
    await prisma.attendanceRecord.update({
      where: { attendanceRecordId: out916.attendanceRecordId },
      data: { recordedAt: at('2026-09-16', 15) },
    });

    // 확정 취소로 검토 중이면 직원 앱은 가린다(PAY-20)
    await prisma.payslip.update({
      where: { payslipId },
      data: { status: 'REVIEWING' },
    });
    expect((await mine()).workBreakdown).toBeNull();
    expect((await detail()).workBreakdown).toEqual(b);

    // 정직원 명세서는 표가 없다 — 다시 계산하면 지운다(두 응답 모두 null)
    await prisma.payslip.update({
      where: { payslipId },
      data: { employmentType: 'FULL_TIME' },
    });
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    expect((await detail()).workBreakdown).toBeNull();
    await prisma.payslip.update({
      where: { payslipId },
      data: { status: 'SENT' },
    });
    expect((await mine()).workBreakdown).toBeNull();
    expect(await prisma.payslipWorkWeek.count({ where: { payslipId } })).toBe(
      0,
    );

    // 되돌린다 — 파트타이머 · 작성 중으로 다시 계산
    await prisma.payslipLog.delete({
      where: { payslipLogId: sendLog.payslipLogId },
    });
    await prisma.payslip.update({
      where: { payslipId },
      data: { status: 'DRAFTING', employmentType: 'PART_TIME' },
    });
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    expect((await detail()).workBreakdown).toEqual(b);
  });

  it('목록 — 상단 점포 범위의 점포 유형(storeTypes)으로 거른다, 모르는 유형은 400', async () => {
    const ids = async (types: string) =>
      (
        (
          await send(
            'get',
            `/payslips?month=2026-09&storeIds=${storeId}&storeTypes=${types}`,
            200,
          )
        ).body as { items: { payslipId: number | null }[] }
      ).items.map((i) => i.payslipId);
    expect(await ids('DIRECT')).toEqual([payslipId]);
    expect(await ids('FRANCHISE')).toEqual([]);
    await send('get', '/payslips?month=2026-09&storeTypes=HEAD_OFFICE', 400);
  });

  it('점포 · 월 요약 — 명세서의 지급 합계를 고용형태별로 센다(WHALEERP-621)', async () => {
    const { grossPayAmount } = await detail();
    const summary = async (q: string) =>
      (await send('get', `/payslips/summary?${q}`, 200)).body as Record<
        string,
        unknown
      >;
    const zero = { count: 0, grossPayAmount: 0 };
    // 파트타이머 계약 하나의 명세서
    expect(await summary(`storeId=${storeId}&month=2026-09`)).toEqual({
      month: '2026-09',
      total: { count: 1, grossPayAmount },
      fullTime: zero,
      partTime: { count: 1, grossPayAmount },
    });
    expect((await summary(`storeId=${storeId}&month=2026-10`)).total).toEqual(
      zero,
    );
    // 관리 범위 밖(없는) 점포는 목록처럼 0건
    expect((await summary('storeId=2147483647&month=2026-09')).total).toEqual(
      zero,
    );
    await send('get', '/payslips/summary?month=2026-09', 400);
    await send('get', `/payslips/summary?storeId=${storeId}&month=2026-9`, 400);
  });

  it('다시 계산은 그사이 고친 명세서면 409', async () => {
    await send('post', `/payslips/${payslipId}/recalculate`, 409, {
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('검토 대기 분류 — 보정할 날(퇴근 미등록 · 출근·퇴근 모두 없음)과 계약 만료 후 기록을 다시 계산이 붙인다(WHALEERP-229)', async () => {
    // 9/2 퇴근을 지우고(퇴근 미등록), 9/4 기록을 모두 지우고(출근·퇴근 모두 없음), 계약을 9/25 에 끝낸다(9/28 · 9/30 은 만료 뒤)
    const dayRange = (ymd: string) => ({
      gte: at(ymd, 0),
      lt: at(ymd, 24),
    });
    await prisma.attendanceRecord.deleteMany({
      where: {
        staffMemberId,
        kind: 'CHECK_OUT',
        recordedAt: { gte: at('2026-09-02', 0), lt: at('2026-09-05', 0) },
      },
    });
    await prisma.attendanceRecord.deleteMany({
      where: { staffMemberId, recordedAt: dayRange('2026-09-04') },
    });
    await prisma.contract.updateMany({
      where: { staffMemberId },
      data: { endDate: day('2026-09-25') },
    });

    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    const d = await detail();
    expect(d.reviewReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reviewReason: 'MISSING_ATTENDANCE',
          detail:
            '출퇴근 기록이 등록되지 않은 날이 2일 있습니다(9월 4일 출근·퇴근 미등록, 9월 2일 퇴근 미등록).',
        }),
        expect.objectContaining({
          reviewReason: 'AFTER_CONTRACT_END',
          detail:
            '근로계약 종료일(2026년 9월 25일) 이후의 출퇴근 기록이 2일 있습니다(9월 28일, 9월 30일).',
        }),
      ]),
    );
    expect(d.logs.map((l) => l.summary)).toContainEqual(
      expect.stringContaining('출퇴근 누락 추가 · 계약 만료 후 기록 추가'),
    );
  });
  it('확정 취소는 확정이 확인한 검토 사유를 다시 확인 전으로 돌리고, 공제 미입력도 검토 대기다(운영 정책 v221 PAY-06) · 다시 계산은 기간 중 계약 변경도 붙인다(2026-10-26)', async () => {
    // 공제가 비어 있으면 「공제 미입력」 — 사유 행이 아니라 공제 칸으로 판정한다
    expect((await listed()).reasons).toContain('DEDUCTION_MISSING');

    // 빈 칸을 0 으로 채워 확정(남은 사유를 확인) → 확정 취소. 확정이 찍은 확인 표시를 풀어 다시 검토 대기다
    const filled = await detail();
    await save(filled, {
      items: filled.items.map((i) => ({
        payslipItemMasterId: i.payslipItemMasterId,
        amount: i.isEntered ? (i.adjustedAmount ?? i.calculatedAmount) : 0,
      })),
    });
    await send('post', `/payslips/${payslipId}/confirm`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    await send('post', `/payslips/${payslipId}/cancel-confirmation`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    const cancelled = await detail();
    expect(cancelled.status).toBe('REVIEWING');
    expect(cancelled.reviewReasons.length).toBeGreaterThan(0);
    expect(
      cancelled.reviewReasons.every((r) => r.acknowledgedAt === null),
    ).toBe(true);
    const afterCancel = await listed();
    expect(afterCancel.inPending).toBe(true);
    expect(afterCancel.count).toBe(afterCancel.pendingTotal);
    expect(afterCancel.reasons).not.toContain('DEDUCTION_MISSING');
    expect(cancelled.logs[0].summary).toBe(
      `확정 취소 · 검토 사유 ${cancelled.reviewReasons.length}건 다시 검토 대기`,
    );

    // 9/26 부터 시급 12,000 새 계약(앞 계약은 9/25 에 끝났다) — 9/28 · 9/30 은 새 계약 시급으로 센다
    await prisma.contract.create({
      data: {
        staffMemberId,
        storeId,
        employmentType: 'PART_TIME',
        contractMethod: 'PAPER',
        startDate: day('2026-09-26'),
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        wageAmount: 12_000,
        weeklyHoliday: 'SUN',
        status: 'SIGNED',
        createdBy: bmId,
        contractWorkDays: {
          create: (['MON', 'WED', 'FRI'] as const).map((weekday) => ({
            weekday,
            startTime: time(10),
            endTime: time(15),
          })),
        },
      },
    });
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    const d = await detail();
    expect(d.reviewReasons.map((r) => r.reviewReason).sort()).toEqual([
      'CONTRACT_CHANGED',
      'MISSING_ATTENDANCE',
    ]);
    expect(d.reviewReasons.every((r) => r.acknowledgedAt === null)).toBe(true);
    // 앞 계약 45시간(연장 2시간 뺀) × 10,000 + 새 계약 9/28 · 9/30 의 10시간 × 12,000
    expect(amounts(d).BASE_PAY).toBe(570_000);
    // 시급이 바뀌면 시급별 구간을 「 + 」로(WHALEERP-755)
    expect(basis(d).BASE_PAY).toEqual([
      3_300,
      '45.0시간 × 10,000원 + 10.0시간 × 12,000원',
    ]);
    expect(d.logs.map((l) => l.summary)).toContainEqual(
      expect.stringContaining(
        '계약 만료 후 기록 해소 · 기간 중 계약 변경 추가',
      ),
    );
  });

  it('3.3% 를 켜면 소득세 · 지방소득세 대신 원천징수가 비었는지로 공제 미입력을 본다 — 「검토 대기만」 · 건수 · 줄 사유가 확정이 막는 조건과 같다(운영 정책 v221 PAY-06)', async () => {
    // 출퇴근 사유 행을 지워 공제 미입력만 남는지 본다
    await prisma.payslipReviewReason.deleteMany({ where: { payslipId } });
    const fill = (d: Detail, empty: string[]) =>
      d.items.map((i) => ({
        payslipItemMasterId: i.payslipItemMasterId,
        amount: empty.includes(i.itemCode)
          ? null
          : i.isEntered
            ? (i.adjustedAmount ?? i.calculatedAmount)
            : 0,
      }));
    const withholdingOn = async (empty: string[]) => {
      const d = await detail();
      await save(d, { isWithholdingApplied: true, items: fill(d, empty) });
    };

    // 소득세 · 지방소득세는 3.3% 를 켜면 숨는 줄이라 비어 있어도 공제 미입력이 아니다
    await withholdingOn(['INCOME_TAX', 'LOCAL_INCOME_TAX']);
    const hiddenEmpty = await listed();
    expect(hiddenEmpty.reasons).toEqual([]);
    expect(hiddenEmpty.inPending).toBe(false);
    expect(hiddenEmpty.count).toBe(hiddenEmpty.pendingTotal);

    // 원천징수가 비면 공제 미입력 — 「검토 대기만」 · 건수에 들고 확정은 422
    await withholdingOn(['BUSINESS_INCOME_TAX']);
    const shownEmpty = await listed();
    expect(shownEmpty.reasons).toEqual(['DEDUCTION_MISSING']);
    expect(shownEmpty.inPending).toBe(true);
    expect(shownEmpty.count).toBe(shownEmpty.pendingTotal);
    const blocked = await send('post', `/payslips/${payslipId}/confirm`, 422, {
      updatedAt: (await detail()).updatedAt,
    });
    expect((blocked.body as { code: string }).code).toBe('DEDUCTION_MISSING');

    // 원천징수를 채우면 숨은 소득세 · 지방소득세가 비어 있어도 확정된다(목록 판정과 같다). 다음 시험을 위해 되돌려 둔다
    await withholdingOn(['INCOME_TAX', 'LOCAL_INCOME_TAX']);
    await send('post', `/payslips/${payslipId}/confirm`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    await send('post', `/payslips/${payslipId}/cancel-confirmation`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    const d = await detail();
    await save(d, { isWithholdingApplied: false, items: fill(d, []) });
  });

  it('4대보험 줄은 근로계약의 가입 체크대로 — 미가입이면 비운 채 확정되고, 달 중간에 가입하면 가입한 보험만 공제 미입력 · 「기간 중 계약 변경」(WHALEERP-756)', async () => {
    const INSURANCE = [
      'NATIONAL_PENSION',
      'HEALTH_INSURANCE',
      'LONG_TERM_CARE_INSURANCE',
      'EMPLOYMENT_INSURANCE',
    ];
    type Insured = Detail & {
      isHealthPensionInsured: boolean;
      isEmploymentInjuryInsured: boolean;
      totalDeductionAmount: number;
    };
    const insuredDetail = async () => (await detail()) as Insured;
    const fill = (d: Detail, empty: string[], zero = false) =>
      d.items.map((i) => ({
        payslipItemMasterId: i.payslipItemMasterId,
        amount: empty.includes(i.itemCode)
          ? zero
            ? 0
            : null
          : i.isEntered
            ? (i.adjustedAmount ?? i.calculatedAmount)
            : 0,
      }));
    const confirmThenCancel = async () => {
      await send('post', `/payslips/${payslipId}/confirm`, 200, {
        updatedAt: (await detail()).updatedAt,
      });
      await send('post', `/payslips/${payslipId}/cancel-confirmation`, 200, {
        updatedAt: (await detail()).updatedAt,
      });
    };

    // 두 계약 모두 미체크 — 4대보험 넷을 비워도 공제 미입력이 아니고 확정된다
    const before = await insuredDetail();
    expect(before.isHealthPensionInsured).toBe(false);
    expect(before.isEmploymentInjuryInsured).toBe(false);
    await save(before, { items: fill(before, INSURANCE) });
    const none = await listed();
    expect(none.reasons).not.toContain('DEDUCTION_MISSING');
    expect(none.count).toBe(none.pendingTotal);
    await confirmThenCancel();

    // 미가입이어도 0 아닌 금액이 든 4대보험 줄은 숨지 않고 공제 합계에 든다 — 예전엔 4대보험을 모두 채워야 확정돼, 채워 둔 금액이 줄 없이
    // 합계에서 빠지지 않게(2026-11-24 사용자 결정, 리뷰 M5). 0 으로 되돌리면 다시 숨고 합계에서도 빠진다
    const blank = await insuredDetail();
    const withPension = (d: Detail, amount: number | null) =>
      fill(d, INSURANCE).map((l, i) =>
        d.items[i].itemCode === 'NATIONAL_PENSION' ? { ...l, amount } : l,
      );
    await save(blank, { items: withPension(blank, 45_000) });
    const kept = await insuredDetail();
    expect(kept.isHealthPensionInsured).toBe(false);
    expect(kept.totalDeductionAmount).toBe(blank.totalDeductionAmount + 45_000);
    expect((await listed()).reasons).not.toContain('DEDUCTION_MISSING');
    await confirmThenCancel();
    const back = await insuredDetail();
    await save(back, { items: withPension(back, 0) });
    expect((await insuredDetail()).totalDeductionAmount).toBe(
      blank.totalDeductionAmount,
    );
    // 다음 단계는 4대보험이 비어 있는 데서 시작한다
    const zero = await insuredDetail();
    await save(zero, { items: withPension(zero, null) });

    // 9/26 계약만 건강보험 · 국민연금 체크(달 중간 미가입 → 가입) — 그 셋만 보이고 고용보험은 숨는다
    await prisma.contract.updateMany({
      where: { staffMemberId, startDate: day('2026-09-26') },
      data: { isHealthPensionInsured: true },
    });
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    const joined = await insuredDetail();
    expect(joined.isHealthPensionInsured).toBe(true);
    expect(joined.isEmploymentInjuryInsured).toBe(false);
    expect(joined.reviewReasons.map((r) => r.reviewReason)).toContain(
      'CONTRACT_CHANGED',
    );
    const pending = await listed();
    expect(pending.reasons).toContain('DEDUCTION_MISSING');
    expect(pending.inPending).toBe(true);
    expect(pending.count).toBe(pending.pendingTotal);
    const blocked = await send('post', `/payslips/${payslipId}/confirm`, 422, {
      updatedAt: joined.updatedAt,
    });
    expect(
      (blocked.body as { items: { itemName: string }[] }).items
        .map((i) => i.itemName)
        .sort(),
    ).toEqual(['건강보험', '국민연금', '장기요양보험'].sort());

    // 셋을 0 으로 채우면 고용보험이 비어 있어도 확정 — 3.3% 를 켜도 확정은 막지 않는다(화면이 안내만)
    await save(joined, {
      isWithholdingApplied: true,
      items: fill(
        joined,
        ['NATIONAL_PENSION', 'HEALTH_INSURANCE', 'LONG_TERM_CARE_INSURANCE'],
        true,
      ).map((l, i) =>
        joined.items[i].itemCode === 'EMPLOYMENT_INSURANCE'
          ? { ...l, amount: null }
          : l,
      ),
    });
    const filled = await listed();
    expect(filled.reasons).not.toContain('DEDUCTION_MISSING');
    await confirmThenCancel();

    // 다음 시험을 위해 되돌려 둔다
    await prisma.contract.updateMany({
      where: { staffMemberId },
      data: { isHealthPensionInsured: false },
    });
    const d = await detail();
    await save(d, { isWithholdingApplied: false, items: fill(d, []) });
  });

  it('고용형태가 다른 계약이 섞이면 기본급 · 주휴 · 연장을 계산하지 않고 「기간 중 계약 변경」이 직접 입력을 요구한다(PR #159 리뷰)', async () => {
    // 앞 테스트의 9/26 새 계약을 정직원으로 — 파트타이머 9/1~25 · 정직원 9/26~
    await prisma.contract.updateMany({
      where: { staffMemberId, startDate: day('2026-09-26') },
      data: { employmentType: 'FULL_TIME', baseHours: 209 },
    });
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    const d = await detail();
    const a = amounts(d);
    expect([a.BASE_PAY, a.WEEKLY_HOLIDAY_PAY, a.OVERTIME_PAY]).toEqual([
      null,
      null,
      null,
    ]);
    // 세 금액을 계산하지 않으면 일자별 근무 내역도 없다(WHALEERP-794)
    expect(d.workBreakdown).toBeNull();
    expect(
      d.reviewReasons.find((r) => r.reviewReason === 'CONTRACT_CHANGED')
        ?.detail,
    ).toContain('직접 입력해 주세요');
  });

  it('기간 앞 날의 퇴근 미등록도 출퇴근 누락이다 — 9월이 맡은 8/31 주의 8/31 실근무가 주휴 금액에 들어가서(PR #193 리뷰)', async () => {
    await prisma.attendanceRecord.deleteMany({
      where: {
        staffMemberId,
        kind: 'CHECK_OUT',
        recordedAt: { gte: at('2026-08-31', 0), lt: at('2026-09-01', 0) },
      },
    });
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: (await detail()).updatedAt,
    });
    const d = await detail();
    expect(
      d.reviewReasons.find((r) => r.reviewReason === 'MISSING_ATTENDANCE')
        ?.detail,
    ).toMatch(/8월 31일 퇴근 미등록\)\.$/);
  });

  it('급여 기간 마지막 날(한국)이 지나기 전에는 확정이 422 PERIOD_NOT_ENDED 다 — 그 전에 퇴직했으면 퇴직일 다음 날부터 된다(운영 정책 PAY-06 v247 · v251)', async () => {
    // 기간 끝을 오늘로 잠시 옮긴다 — 오늘은 아직 끝나지 않았다
    const confirms = () =>
      prisma.payslipLog.count({ where: { payslipId, logType: 'CONFIRM' } });
    const before = await confirms();
    const { periodEndDate, status } = await prisma.payslip.findUniqueOrThrow({
      where: { payslipId },
    });
    const { retiredDate } = await prisma.staffMember.findUniqueOrThrow({
      where: { staffMemberId },
    });
    await prisma.payslip.update({
      where: { payslipId },
      data: { periodEndDate: kstToday() },
    });
    try {
      const blocked = await send(
        'post',
        `/payslips/${payslipId}/confirm`,
        422,
        {
          updatedAt: (await detail()).updatedAt,
        },
      );
      expect((blocked.body as { code: string }).code).toBe('PERIOD_NOT_ENDED');
      expect((await detail()).status).toBe(status);
      expect(await confirms()).toBe(before);

      // 어제 퇴직했으면 기간 중이어도 확정된다 — 퇴직일 다음 날부터(운영 정책 PAY-06 v251)
      await prisma.staffMember.update({
        where: { staffMemberId },
        data: { retiredDate: addDays(kstToday(), -1) },
      });
      await send('post', `/payslips/${payslipId}/confirm`, 200, {
        updatedAt: (await detail()).updatedAt,
      });
      await send('post', `/payslips/${payslipId}/cancel-confirmation`, 200, {
        updatedAt: (await detail()).updatedAt,
      });
    } finally {
      await prisma.staffMember.update({
        where: { staffMemberId },
        data: { retiredDate },
      });
      // 확정 · 확정 취소가 검토 중으로 돌려놓으므로 상태도 되돌린다
      await prisma.payslip.update({
        where: { payslipId },
        data: { periodEndDate, status },
      });
    }
  });

  it('기간 중 계약이 끝나면 다음 날부터 확정된다 — 그 계약의 갱신이 서명 대기면 막고, 임시저장이거나 다음 달에 시작하는 갱신은 막지 않는다(운영 정책 PAY-06 v251, api #206 리뷰)', async () => {
    const { periodEndDate, status } = await prisma.payslip.findUniqueOrThrow({
      where: { payslipId },
    });
    // 9/26 계약이 어제 끝났고(8/1 계약은 9/25 에 끝났다), 급여 기간 끝은 오늘이다
    const last = await prisma.contract.findFirstOrThrow({
      where: { staffMemberId, startDate: day('2026-09-26') },
    });
    await prisma.payslip.update({
      where: { payslipId },
      data: { periodEndDate: kstToday() },
    });
    await prisma.contract.update({
      where: { contractId: last.contractId },
      data: { endDate: addDays(kstToday(), -1) },
    });
    const confirm = async (code: number) =>
      send('post', `/payslips/${payslipId}/confirm`, code, {
        updatedAt: (await detail()).updatedAt,
      });
    const cancel = async () =>
      send('post', `/payslips/${payslipId}/cancel-confirmation`, 200, {
        updatedAt: (await detail()).updatedAt,
      });
    let renewalId: number | undefined;
    try {
      await confirm(200);
      await cancel();

      // 그 계약의 갱신이 오늘 시작하는데 서명 대기 — 계약이 끝나도 이어서 일하므로 막는다
      ({ contractId: renewalId } = await prisma.contract.create({
        data: {
          staffMemberId,
          storeId,
          employmentType: 'PART_TIME',
          contractMethod: 'PAPER',
          startDate: kstToday(),
          isHealthPensionInsured: false,
          isEmploymentInjuryInsured: false,
          wageAmount: 12_000,
          weeklyHoliday: 'SUN',
          status: 'PENDING_SIGNATURE',
          createdBy: bmId,
          previousContractId: last.contractId,
        },
      }));
      const blocked = await confirm(422);
      expect((blocked.body as { code: string }).code).toBe('PERIOD_NOT_ENDED');

      // 임시저장 갱신은 보내지 않았으니 막지 않는다(2026-10-30 재영, api #206 재리뷰)
      await prisma.contract.update({
        where: { contractId: renewalId },
        data: { status: 'DRAFT' },
      });
      await confirm(200);
      await cancel();
      await prisma.contract.update({
        where: { contractId: renewalId },
        data: { status: 'PENDING_SIGNATURE' },
      });

      // 갱신이 급여 기간 뒤(내일)에 시작하면 남은 날을 메우지 않는다 — 다시 확정된다
      await prisma.contract.update({
        where: { contractId: renewalId },
        data: { startDate: addDays(kstToday(), 1) },
      });
      await confirm(200);
      await cancel();
    } finally {
      if (renewalId !== undefined)
        await prisma.contract.delete({ where: { contractId: renewalId } });
      await prisma.contract.update({
        where: { contractId: last.contractId },
        data: { endDate: null },
      });
      await prisma.payslip.update({
        where: { payslipId },
        data: { periodEndDate, status },
      });
    }
  });
});
