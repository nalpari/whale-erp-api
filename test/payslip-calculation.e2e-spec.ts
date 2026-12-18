import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminSessionService } from '../src/admin-session/admin-session.service';
import { AuthSessionService } from '../src/auth-session/auth-session.service';
import { MIXED_EMPLOYMENT_DETAIL } from '../src/payslips/payslip-attendance-reasons';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays, kstDayStart, kstToday } from '../src/staff-members/kst-date';
import { createBp, deleteBps } from './hq-bp';

// 급여명세서 지급 항목 계산을 실제 DB 로 확인한다(WHALEERP-227) — 초안의 기본급 · 주휴수당 · 연장근로수당이 근로계약 · 출퇴근
// 기록으로 채워지고, 가산 적용을 끄면 다시 계산되고, 「출퇴근으로 다시 계산」이 고친 값을 버리고 검토 사유를 모두 새로 판정하는 것.
// 급여 기간 중 계약이 바뀌면 날마다 그날 계약으로 계산한다(2026-10-26). 끝의 describe 는 식대 · 자가운전보조금 · 육아수당을
// 참조 근로계약 금액으로 채우는 초안 · 다시 계산 · 지난 명세서 불러오기를 본다(PAY-24, WHALEERP-815).
//
// 파트타이머 · 시급 10,000 · 월 · 수 · 금 10:00–15:00(휴게 없음, 1주 15시간). 2026-09 의 월 · 수 · 금 13일을 10:00–15:00 에
// 출퇴근하고, 9/9(수)만 17:00 퇴근(+2시간 연장). 주휴는 일요일이 9월인 개근 주 넷(8/31 · 9/7 · 9/14 · 9/21 주).
describe('급여명세서 지급 항목 계산 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const n = randomInt(100_000, 999_999);
  /** 지급 항목 이름 — 옛 이름 → 새 이름(PL-KMIP89 PAY-02, WHALEERP-811) */
  const OLD_NAMES: Record<string, string> = {
    OVERTIME_PAY: '연장수당',
    NIGHT_WORK_PAY: '야간수당',
    HOLIDAY_WORK_PAY: '휴일근무수당',
    EXTRA_WORK_PAY: '추가근무수당',
  };
  const NEW_NAMES: Record<string, string> = {
    OVERTIME_PAY: '연장근로수당',
    NIGHT_WORK_PAY: '야간근로수당',
    HOLIDAY_WORK_PAY: '휴일근로수당',
    EXTRA_WORK_PAY: '추가근로수당',
  };
  /** 「기간 중 계약 변경」 사유의 옛 글자 — 2026-11-10 뒤 문구와 그 전(WHALEERP-662) 문구. 사유는 명세서마다 종류 하나라 따로 둔다 */
  const oldReason =
    '급여 기간 중 정직원 계약과 파트타이머 계약이 함께 있어 기본급 · 주휴수당 · 연장수당은 자동 계산되지 않았습니다. 금액을 직접 입력해 주세요.';
  const olderReason =
    '급여 기간에 고용형태가 다른 근로계약이 걸쳐 있어 기본급 · 주휴수당 · 연장수당을 계산하지 않았습니다. 직접 입력해 주세요.';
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
      /** 주간 소계 금액 */
      amount: number;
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
    // 지급 항목 이름은 법 용어 「~근로수당」(PL-KMIP89 PAY-02, WHALEERP-811) — 줄 이름은 항목 마스터 이름을 가져온다
    expect(
      Object.fromEntries(
        d.items
          .filter((i) => i.itemCode in NEW_NAMES)
          .map((i) => [i.itemCode, i.itemName]),
      ),
    ).toEqual(NEW_NAMES);
  });

  it('가산 적용을 끄면 연장근로수당을 가산 없이 1배로 계산한다(PAY-05)', async () => {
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

  it('계산값을 고치면 「2.0시간 · 직접 입력」, 야간근로수당은 시간을 함께 받아 「2.0시간」 — 발송 뒤 직원 앱도 같은 글자(WHALEERP-755)', async () => {
    const before = await detail();
    const masterOf = (code: string) =>
      before.items.find((i) => i.itemCode === code)!.payslipItemMasterId;
    // 시간 칸을 비운(null) 채 야간근로수당 금액만 넣으면 400 — 키가 아예 없으면(옛 화면) 막지 않는다(아래 확정 시험)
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
      '야간 · 휴일근로수당은 근무시간을 함께 입력해 주세요.',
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
    // 가산 적용도 관리자 상세에 저장된 그 값(PAY-05, WHALEERP-813)
    expect(
      (mine.body as { isPremiumApplied: boolean | null }).isPremiumApplied,
    ).toBe(d.isPremiumApplied);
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

    // 계산값으로 되돌리면 식이 돌아오고, 야간근로수당은 0원으로 되돌려 다음 시험이 시간 없이 저장하게 둔다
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

  it('금액이 있는 야간근로수당에 근무시간이 없으면(옛 화면이 남긴 줄) 확정이 422 WORK_HOURS_MISSING 이다(WHALEERP-755 최종 게이트)', async () => {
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
    // 다음 시험을 위해 되돌린다 — 공제는 미입력, 야간근로수당은 0원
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

    // 가산을 켜면 연장분이 1.5배로 — 표의 연장분만 고친다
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

    // 정직원 명세서는 표가 없다 — 다시 계산하면 지운다(두 응답 모두 null). 다시 계산은 형태를 계약 구간에 맞추므로(WHALEERP-821
    // 결정 기록 10) 참조 계약도 정직원으로 둔다
    const { contractId: refContractId } =
      await prisma.payslip.findUniqueOrThrow({
        where: { payslipId },
        select: { contractId: true },
      });
    await prisma.contract.update({
      where: { contractId: refContractId },
      data: { employmentType: 'FULL_TIME' },
    });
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
    await prisma.contract.update({
      where: { contractId: refContractId },
      data: { employmentType: 'PART_TIME' },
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

  it('출퇴근 보정 뒤 「다시 계산」 없이 가산만 바꾸면 표 · 기본급 · 주휴는 보정 전 그대로, 연장분만 새 배율 — 세 계산값 = 표 합, 안내 없음 · 다시 계산하면 보정이 들어간다(WHALEERP-794 리뷰 ⑦)', async () => {
    type Day = WorkBreakdown['weeks'][number]['days'][number];
    const calculated = (d: Detail, code: string) =>
      d.items.find((i) => i.itemCode === code)!.calculatedAmount;
    const sums = (b: WorkBreakdown) => {
      const days = b.weeks.flatMap((w) => w.days);
      const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
      return {
        BASE_PAY: sum(days.map((x) => x.baseAmount)),
        OVERTIME_PAY:
          sum(days.map((x) => x.overtimeAmount)) +
          sum(b.weeks.map((w) => w.priorMonthOvertimeAmount)),
        WEEKLY_HOLIDAY_PAY: sum(b.weeks.map((w) => w.weeklyHolidayAmount)),
      };
    };
    const itemsMatchTable = (d: Detail) =>
      expect(sums(d.workBreakdown!)).toEqual({
        BASE_PAY: calculated(d, 'BASE_PAY'),
        OVERTIME_PAY: calculated(d, 'OVERTIME_PAY'),
        WEEKLY_HOLIDAY_PAY: calculated(d, 'WEEKLY_HOLIDAY_PAY'),
      });
    const dayOf = (b: WorkBreakdown, ymd: string) =>
      b.weeks.flatMap((w) => w.days).find((x) => x.workDate === ymd)!;

    // 앞 시험 끝 상태 — 작성 중 · 가산 끔 · 다시 계산한 표
    let d = await detail();
    expect(d.isPremiumApplied).toBe(false);
    const before = d.workBreakdown!;
    const logCount = d.logs.length;

    // 출퇴근 보정 — 9/16 퇴근 15시 → 14시(근무 300 → 240분)
    const out916 = await prisma.attendanceRecord.findFirstOrThrow({
      where: {
        staffMemberId,
        kind: 'CHECK_OUT',
        recordedAt: at('2026-09-16', 15),
      },
    });
    await prisma.attendanceRecord.update({
      where: { attendanceRecordId: out916.attendanceRecordId },
      data: { recordedAt: at('2026-09-16', 14) },
    });

    // 「다시 계산」 없이 가산만 켠다 — 표는 보정 전 그대로, 9/9 연장 2시간만 1.5배(30,000)
    await save(d, { isPremiumApplied: true });
    d = await detail();
    const b = d.workBreakdown!;
    expect(b.weeks).toEqual(
      before.weeks.map((w) => ({
        ...w,
        days: w.days.map((x): Day =>
          x.workDate === '2026-09-09'
            ? { ...x, overtimeAmount: 30_000, amount: 80_000 }
            : x,
        ),
        ...(w.weekStartDate === '2026-09-07' && {
          amount: w.amount + 10_000,
          totalAmount: w.totalAmount + 10_000,
        }),
      })),
    );
    expect(dayOf(b, '2026-09-16')).toMatchObject({
      workedMinutes: 300,
      baseAmount: 50_000,
    });
    expect(amounts(d)).toEqual({
      BASE_PAY: 650_000,
      WEEKLY_HOLIDAY_PAY: 120_000,
      OVERTIME_PAY: 30_000,
    });
    itemsMatchTable(d);
    expect(b.isDifferentFromItems).toBe(false);
    expect(basis(d).OVERTIME_PAY).toEqual([120, '2.0시간 × 10,000원 × 1.5배']);
    const newLogs = d.logs.slice(0, d.logs.length - logCount);
    expect(newLogs.map((l) => l.summary)).toContain(
      '가산 적용 켬 · 연장근로수당 20,000원 → 30,000원',
    );
    expect(d.logs.some((l) => l.summary.includes('옛 명세서'))).toBe(false);

    // 다시 계산하면 보정이 표 · 기본급 · 주휴에 들어간다 — 9/16 240분 · 40,000, 9/14 주 주휴 (900 − 60) × 10,000 ÷ 300 = 28,000
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: d.updatedAt,
    });
    d = await detail();
    expect(dayOf(d.workBreakdown!, '2026-09-16')).toMatchObject({
      workedMinutes: 240,
      baseAmount: 40_000,
    });
    expect(amounts(d)).toEqual({
      BASE_PAY: 640_000,
      WEEKLY_HOLIDAY_PAY: 118_000,
      OVERTIME_PAY: 30_000,
    });
    itemsMatchTable(d);
    expect(d.workBreakdown!.isDifferentFromItems).toBe(false);

    // 되돌린다 — 다음 시험이 앞 상태를 그대로 쓴다
    await prisma.attendanceRecord.update({
      where: { attendanceRecordId: out916.attendanceRecordId },
      data: { recordedAt: at('2026-09-16', 15) },
    });
    await send('post', `/payslips/${payslipId}/recalculate`, 200, {
      updatedAt: d.updatedAt,
    });
    await save(await detail(), { isPremiumApplied: false });
    expect((await detail()).workBreakdown).toEqual(before);
  });

  it('앞 달 근무 연장 가산(PAY-23) — 11월이 맡은 10/26 주의 40시간 초과가 10/31 에 매겨지면 가산분만 연장근로수당, 표 합 = 지급 항목 · 가산을 끄면 앞 달 가산 0, 다시 켜면 처음 값 · 주 줄 없는 옛 명세서는 가산을 바꾸면 세 계산값 모두 새 계산(PAY-05, 2026-12-10)', async () => {
    // 11/1 이 일요일. 앞 계약(10,030원, 월 ~ 토 8시간)이 10/30 에 끝나고 새 계약(10,320원, 월 · 수 · 금 5시간)이 11/1 에 시작 — 10/31 이
    // 어느 계약에도 들지 않아 앞 달 몫으로 못 채우고 11월이 주 전체로 맡는다(pay-calculation.spec 「앞 달 근무 연장 가산」과 같은 입력)
    const { staffMemberId: other } = await prisma.staffMember.create({
      data: {
        storeId,
        name: '나가산',
        phone: `0108${n}`,
        employmentType: 'PART_TIME',
        jobTitle: '홀',
      },
    });
    try {
      const contract = (
        startDate: string,
        endDate: string | null,
        wageAmount: number,
        weekdays: readonly ('MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT')[],
        [from, to]: [number, number],
      ) =>
        prisma.contract.create({
          data: {
            staffMemberId: other,
            storeId,
            employmentType: 'PART_TIME',
            contractMethod: 'PAPER',
            startDate: day(startDate),
            endDate: endDate === null ? null : day(endDate),
            isHealthPensionInsured: false,
            isEmploymentInjuryInsured: false,
            wageAmount,
            weeklyHoliday: 'SUN',
            status: 'SIGNED',
            createdBy: bmId,
            contractWorkDays: {
              create: weekdays.map((weekday) => ({
                weekday,
                startTime: time(from),
                endTime: time(to),
              })),
            },
          },
        });
      await contract(
        '2026-01-01',
        '2026-10-30',
        10_030,
        ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        [9, 17],
      );
      await contract(
        '2026-11-01',
        null,
        10_320,
        ['MON', 'WED', 'FRI'],
        [10, 15],
      );
      for (
        let d = day('2026-10-26');
        d <= day('2026-11-30');
        d = new Date(d.getTime() + 86_400_000)
      ) {
        const ymd = d.toISOString().slice(0, 10);
        const wd = d.getUTCDay();
        const shift: [number, number] | null =
          ymd <= '2026-10-31'
            ? wd === 0
              ? null
              : [9, 17]
            : [1, 3, 5].includes(wd)
              ? [10, 15]
              : null;
        if (!shift) continue;
        const { attendanceRecordId } = await prisma.attendanceRecord.create({
          data: {
            staffMemberId: other,
            storeId,
            kind: 'CHECK_IN',
            recordedAt: at(ymd, shift[0]),
            receivedAt: at(ymd, shift[0]),
          },
        });
        await prisma.attendanceRecord.create({
          data: {
            staffMemberId: other,
            storeId,
            kind: 'CHECK_OUT',
            recordedAt: at(ymd, shift[1]),
            receivedAt: at(ymd, shift[1]),
            checkInAttendanceRecordId: attendanceRecordId,
          },
        });
      }

      const { payslipId: otherPayslipId } = (
        await send('post', '/payslips', 201, {
          staffMemberId: other,
          month: '2026-11',
        })
      ).body as { payslipId: number };
      const d = (await send('get', `/payslips/${otherPayslipId}`, 200))
        .body as Detail;
      const calculated = (code: string) =>
        d.items.find((i) => i.itemCode === code)!.calculatedAmount;
      const b = d.workBreakdown!;
      const days = b.weeks.flatMap((w) => w.days);
      const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
      expect(d.isPremiumApplied).toBe(true);
      // 480 × 10,030 × 0.5 ÷ 60 = 40,120
      expect(b.weeks[0]).toMatchObject({
        weekStartDate: '2026-10-26',
        days: [],
        priorMonthOvertimeAmount: 40_120,
        weeklyHolidayStatus: 'OUTSIDE_CONTRACT',
      });
      expect(b.isDifferentFromItems).toBe(false);
      // 기본급 = Σ 기본분 — 앞 달 날 연장을 기본급에서 빼지 않는다(13일 × 300 × 10,320 ÷ 60)
      expect(calculated('BASE_PAY')).toBe(sum(days.map((x) => x.baseAmount)));
      expect(calculated('BASE_PAY')).toBe(670_800);
      expect(calculated('OVERTIME_PAY')).toBe(
        sum(days.map((x) => x.overtimeAmount)) + 40_120,
      );

      // 주 줄 있는 명세서의 가산 변경(리뷰 ⑦) — 끄면 표의 앞 달 가산만 0, 다시 켜면 줄 하나로 HALF_UP(480 × 10,030 × 1 ÷ 120) = 40,120
      const toggle = async (isPremiumApplied: boolean) => {
        const cur = (await send('get', `/payslips/${otherPayslipId}`, 200))
          .body as Detail;
        await send('put', `/payslips/${otherPayslipId}`, 200, {
          updatedAt: cur.updatedAt,
          isPremiumApplied,
          isWithholdingApplied: cur.isWithholdingApplied,
          items: cur.items.map((i) => ({
            payslipItemMasterId: i.payslipItemMasterId,
            amount: i.isEntered
              ? (i.adjustedAmount ?? i.calculatedAmount)
              : null,
          })),
        });
        return (await send('get', `/payslips/${otherPayslipId}`, 200))
          .body as Detail;
      };
      const off = await toggle(false);
      const ob = off.workBreakdown!;
      const offCalculated = (code: string) =>
        off.items.find((i) => i.itemCode === code)!.calculatedAmount;
      expect(ob.weeks[0].priorMonthOvertimeAmount).toBe(0);
      expect(offCalculated('OVERTIME_PAY')).toBe(
        sum(ob.weeks.flatMap((w) => w.days).map((x) => x.overtimeAmount)),
      );
      expect(offCalculated('BASE_PAY')).toBe(670_800);
      expect(ob.isDifferentFromItems).toBe(false);
      const on = await toggle(true);
      expect(on.workBreakdown).toEqual(b);
      expect(on.items.find((i) => i.itemCode === 'OVERTIME_PAY')).toMatchObject(
        {
          calculatedAmount: calculated('OVERTIME_PAY'),
          workMinutes: d.items.find((i) => i.itemCode === 'OVERTIME_PAY')!
            .workMinutes,
          calculationText: d.items.find((i) => i.itemCode === 'OVERTIME_PAY')!
            .calculationText,
        },
      );

      // 옛 명세서(일자별 근무 내역 전에 만든 초안)를 흉내 낸다 — 두 표를 지우고 기본급 · 연장근로수당을 옛 방식 값으로 둔다. 옛 방식은
      // 앞 달 날 연장을 기본급에서 1배(480 × 10,030 ÷ 60 = 80,240) 빼고 연장근로수당에 배율 전부(× 1.5 = 120,360)로 넣었다
      await prisma.$executeRaw`DELETE FROM "payslip_work_days" WHERE "payslip_id" = ${otherPayslipId}`;
      await prisma.$executeRaw`DELETE FROM "payslip_work_weeks" WHERE "payslip_id" = ${otherPayslipId}`;
      const itemOf = (code: string) =>
        d.items.find((i) => i.itemCode === code)!.payslipItemId;
      await prisma.payslipItem.update({
        where: { payslipItemId: itemOf('BASE_PAY') },
        data: { calculatedAmount: 670_800 - 80_240 },
      });
      await prisma.payslipItem.update({
        where: { payslipItemId: itemOf('OVERTIME_PAY') },
        data: {
          calculatedAmount: sum(days.map((x) => x.overtimeAmount)) + 120_360,
        },
      });
      const old = (await send('get', `/payslips/${otherPayslipId}`, 200))
        .body as Detail;
      expect(old.workBreakdown).toBeNull();
      // 화면이 하는 저장 — 보이는 값을 그대로 보내고 가산만 끈다
      await send('put', `/payslips/${otherPayslipId}`, 200, {
        updatedAt: old.updatedAt,
        isPremiumApplied: false,
        isWithholdingApplied: old.isWithholdingApplied,
        items: old.items.map((i) => ({
          payslipItemMasterId: i.payslipItemMasterId,
          amount: i.isEntered ? (i.adjustedAmount ?? i.calculatedAmount) : null,
        })),
      });
      const after = (await send('get', `/payslips/${otherPayslipId}`, 200))
        .body as Detail;
      const nb = after.workBreakdown!;
      expect(nb).not.toBeNull();
      expect(nb.isDifferentFromItems).toBe(false);
      const nowCalculated = (code: string) =>
        after.items.find((i) => i.itemCode === code)!.calculatedAmount;
      const nbDays = nb.weeks.flatMap((w) => w.days);
      // 가산 끔 — 앞 달 연장 가산분은 0, 기본급은 앞 달 연장을 빼지 않은 새 값 그대로
      expect(nb.weeks[0].priorMonthOvertimeAmount).toBe(0);
      expect(nowCalculated('BASE_PAY')).toBe(
        sum(nbDays.map((x) => x.baseAmount)),
      );
      expect(nowCalculated('BASE_PAY')).toBe(670_800);
      expect(nowCalculated('OVERTIME_PAY')).toBe(
        sum(nbDays.map((x) => x.overtimeAmount)),
      );
      expect(nowCalculated('WEEKLY_HOLIDAY_PAY')).toBe(
        sum(nb.weeks.map((w) => w.weeklyHolidayAmount)),
      );
      expect(
        ['BASE_PAY', 'WEEKLY_HOLIDAY_PAY', 'OVERTIME_PAY']
          .map((c) => nowCalculated(c)!)
          .reduce((t, x) => t + x, 0),
      ).toBe(nb.totalAmount);
      const overtimeBefore = sum(days.map((x) => x.overtimeAmount)) + 120_360;
      const overtimeAfter = nowCalculated('OVERTIME_PAY')!;
      expect(after.logs.map((l) => l.summary)).toContain(
        `가산 적용 해제 · 옛 명세서라 기본급 · 주휴수당도 새로 계산 · 기본급 590,560원 → 670,800원 · 연장근로수당 ${overtimeBefore.toLocaleString('ko-KR')}원 → ${overtimeAfter.toLocaleString('ko-KR')}원`,
      );
    } finally {
      const mine = { staffMemberId: other };
      const payslip = { payslip: mine };
      await prisma.payslipLog.deleteMany({ where: payslip });
      await prisma.payslipReviewReason.deleteMany({ where: payslip });
      await prisma.payslipItem.deleteMany({ where: payslip });
      await prisma.payslipWorkDay.deleteMany({ where: payslip });
      await prisma.payslipWorkWeek.deleteMany({ where: payslip });
      await prisma.payslip.deleteMany({ where: mine });
      await prisma.attendanceRecord.deleteMany({
        where: { ...mine, kind: 'CHECK_OUT' },
      });
      await prisma.attendanceRecord.deleteMany({ where: mine });
      await prisma.contractWorkDay.deleteMany({ where: { contract: mine } });
      await prisma.contract.deleteMany({ where: mine });
      await prisma.staffMember.deleteMany({ where: mine });
    }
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

    // 가입 계약에 3.3% 를 켜는 저장은 400 WITHHOLDING_NOT_ALLOWED(PAY-03, WHALEERP-821)
    const refused = await send('put', `/payslips/${payslipId}`, 400, {
      updatedAt: joined.updatedAt,
      isPremiumApplied: joined.isPremiumApplied,
      isWithholdingApplied: true,
      items: fill(joined, []),
    });
    expect((refused.body as { code: string }).code).toBe(
      'WITHHOLDING_NOT_ALLOWED',
    );
    // 셋을 0 으로 채우면 고용보험이 비어 있어도 확정(3.3% 는 끈 채)
    await save(joined, {
      isWithholdingApplied: false,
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

  it('고용형태가 다른 계약이 섞인 옛 명세서는 needsSplit · 확정 422 PAYSLIP_NEEDS_SPLIT, 「출퇴근으로 다시 계산」이 두 장으로 나눈다(PAY-25, WHALEERP-821)', async () => {
    // 앞 테스트의 9/26 새 계약을 정직원으로 — 파트타이머 9/1~25 · 정직원 9/26~. 명세서는 9/1 ~ 9/30 한 장(섞인 채)
    const fullTime = await prisma.contract.findFirstOrThrow({
      where: { staffMemberId, startDate: day('2026-09-26') },
    });
    await prisma.contract.update({
      where: { contractId: fullTime.contractId },
      data: { employmentType: 'FULL_TIME', baseHours: 209 },
    });
    const original = await prisma.payslip.findUniqueOrThrow({
      where: { payslipId },
    });
    type Split = Detail & {
      needsSplit: boolean;
      isSplit: boolean;
      periodStartDate: string;
      periodEndDate: string;
      siblings: {
        payslipId: number;
        periodStartDate: string;
        employmentType: string;
      }[];
    };
    let created: number[] = [];
    try {
      const mixed = (await detail()) as Split;
      expect(mixed.needsSplit).toBe(true);
      const blocked = await send(
        'post',
        `/payslips/${payslipId}/confirm`,
        422,
        {
          updatedAt: mixed.updatedAt,
        },
      );
      expect((blocked.body as { code: string }).code).toBe(
        'PAYSLIP_NEEDS_SPLIT',
      );

      await send('post', `/payslips/${payslipId}/recalculate`, 200, {
        updatedAt: mixed.updatedAt,
      });
      const split = (await detail()) as Split;
      expect(split.needsSplit).toBe(false);
      expect(split.isSplit).toBe(true);
      // 참조 계약(8/1 파트타이머)이 든 구간으로 줄고, 뒤 구간(정직원)은 새 작성 중 장
      expect([split.periodStartDate, split.periodEndDate]).toEqual([
        '2026-09-01',
        '2026-09-25',
      ]);
      expect(
        split.siblings.map((g) => [g.periodStartDate, g.employmentType]),
      ).toEqual([
        ['2026-09-01', 'PART_TIME'],
        ['2026-09-26', 'FULL_TIME'],
      ]);
      expect(amounts(split).BASE_PAY).not.toBeNull();
      expect(split.logs[0].summary).toMatch(
        /^명세서 나눔 · 9\/1 ~ 9\/30 → 9\/1 ~ 9\/25 · 출퇴근으로 다시 계산/,
      );
      const [fresh] = await Promise.all(
        split.siblings
          .filter((g) => g.payslipId !== payslipId)
          .map(
            async (g) =>
              (await send('get', `/payslips/${g.payslipId}`, 200))
                .body as Detail & { status: string },
          ),
      );
      expect(fresh.status).toBe('DRAFTING');
      expect(amounts(fresh).BASE_PAY).not.toBeNull();
    } finally {
      // 테스트가 중간에 멈춰도 새 장을 지운다
      created = (
        await prisma.payslip.findMany({
          where: {
            staffMemberId,
            periodStartDate: original.periodStartDate,
            NOT: { payslipId },
          },
          select: { payslipId: true },
        })
      ).map((r) => r.payslipId);
      created.push(
        ...(
          await prisma.payslip.findMany({
            where: {
              staffMemberId,
              periodStartDate: {
                gt: original.periodStartDate,
                lte: original.periodEndDate,
              },
              NOT: { payslipId },
            },
            select: { payslipId: true },
          })
        ).map((r) => r.payslipId),
      );
      // 뒤 테스트는 섞이지 않은 9/1 ~ 9/30 한 장으로 돈다 — 새 장을 지우고 기간 · 계약을 되돌린다
      const sheet = { payslipId: { in: created } };
      await prisma.payslipLog.deleteMany({ where: sheet });
      await prisma.payslipReviewReason.deleteMany({ where: sheet });
      await prisma.payslipItem.deleteMany({ where: sheet });
      await prisma.payslipWorkDay.deleteMany({ where: sheet });
      await prisma.payslipWorkWeek.deleteMany({ where: sheet });
      await prisma.payslip.deleteMany({ where: sheet });
      await prisma.payslip.update({
        where: { payslipId },
        data: {
          periodStartDate: original.periodStartDate,
          periodEndDate: original.periodEndDate,
          attendanceStartDate: original.attendanceStartDate,
          attendanceEndDate: original.attendanceEndDate,
        },
      });
      await prisma.contract.update({
        where: { contractId: fullTime.contractId },
        data: {
          employmentType: fullTime.employmentType,
          baseHours: fullTime.baseHours,
        },
      });
    }
  });

  it('구간 하나인데 형태가 저장 형태와 다르면(파트 초안 뒤 1일자 정직원 재계약) needsSplit · 확정 422, 다시 계산하면 형태가 맞춰져 풀린다 — 형태가 같고 계약만 바뀐 장은 막히지 않는다(WHALEERP-821 결정 기록 14)', async () => {
    type Typed = Detail & {
      needsSplit: boolean;
      employmentType: string;
      status: string;
    };
    // 지금 9월 장 — 파트 8/1 계약 · 파트 9/26 계약(형태 같고 계약만 바뀜)
    const same = (await detail()) as Typed;
    expect(same.needsSplit).toBe(false);

    const original = await prisma.payslip.findUniqueOrThrow({
      where: { payslipId },
    });
    const contracts = await prisma.contract.findMany({
      where: { staffMemberId },
      select: { contractId: true, employmentType: true, baseHours: true },
    });
    try {
      // 9월에 효력 있는 계약이 모두 정직원 — 구간은 정직원 하나, 장은 파트로 저장됨
      await prisma.contract.updateMany({
        where: { staffMemberId },
        data: { employmentType: 'FULL_TIME', baseHours: 209 },
      });
      const stale = (await detail()) as Typed;
      expect(stale.needsSplit).toBe(true);
      const blocked = await send(
        'post',
        `/payslips/${payslipId}/confirm`,
        422,
        { updatedAt: stale.updatedAt },
      );
      expect((blocked.body as { code: string }).code).toBe(
        'PAYSLIP_NEEDS_SPLIT',
      );

      await send('post', `/payslips/${payslipId}/recalculate`, 200, {
        updatedAt: stale.updatedAt,
      });
      const fixed = (await detail()) as Typed;
      expect(fixed.needsSplit).toBe(false);
      expect(fixed.employmentType).toBe('FULL_TIME');
      // 이제 확정은 PAYSLIP_NEEDS_SPLIT 로 막히지 않는다(다른 확정 조건은 이 시험 밖)
      const tried = await request(app.getHttpServer())
        .post(`/payslips/${payslipId}/confirm`)
        .set('Authorization', `Bearer ${await token()}`)
        .send({ updatedAt: fixed.updatedAt });
      expect((tried.body as { code?: string }).code).not.toBe(
        'PAYSLIP_NEEDS_SPLIT',
      );
      if (tried.status === 200)
        await send('post', `/payslips/${payslipId}/cancel-confirmation`, 200, {
          updatedAt: (await detail()).updatedAt,
        });
    } finally {
      for (const c of contracts)
        await prisma.contract.update({
          where: { contractId: c.contractId },
          data: { employmentType: c.employmentType, baseHours: c.baseHours },
        });
      // 작성 중으로 두고 다시 계산 — 정직원으로 바뀌었으면 파트로 돌아오며 원천징수 줄을 다시 붙인다(결정 기록 10)
      await prisma.payslip.update({
        where: { payslipId },
        data: { status: original.status },
      });
      await send('post', `/payslips/${payslipId}/recalculate`, 200, {
        updatedAt: (await detail()).updatedAt,
      });
      await prisma.payslip.update({
        where: { payslipId },
        data: {
          contractId: original.contractId,
          isWithholdingApplied: original.isWithholdingApplied,
        },
      });
    }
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

  it('지급 항목 이름 마이그레이션 — 작성 중 · 검토 중 명세서의 네 줄과 검토 사유만 새 이름, 확정 · 발송은 옛 이름 그대로, 다른 줄은 그대로 (WHALEERP-811)', async () => {
    const sql = readFileSync(
      join(
        __dirname,
        '../prisma/migrations/20261208140607_team3_payslip_item_labor_names/migration.sql',
      ),
      'utf8',
    );
    // 주석 줄을 빼고 문장마다 나눈다 — UPDATE · COMMENT 는 글자 안에 「;」가 없고, 끝의 검사 DO $$ … $$ 블록은 안의 「;」로
    // 나누지 않고 한 문장으로 둔다
    const statements = sql
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('--'))
      .join('\n')
      .split(/(DO \$\$[\s\S]*?\$\$;)/)
      .flatMap((part) =>
        part.startsWith('DO $$') ? [part] : part.split(/;\s*$/m),
      )
      .map((st) => st.trim())
      .filter(Boolean);
    const { contractId } = await prisma.contract.findFirstOrThrow({
      where: { staffMemberId },
    });
    const masters = await prisma.payslipItemMaster.findMany({
      where: {
        itemCode: { in: [...Object.keys(OLD_NAMES), 'BASE_PAY', 'BONUS'] },
      },
    });
    const statuses = ['DRAFTING', 'REVIEWING', 'CONFIRMED', 'SENT'] as const;
    // 마이그레이션 전 모양의 명세서를 먼저 만든다 — 트랜잭션 밖이라 남지만 afterAll 이 이 직원의 명세서를 모두 지운다
    const ids: Record<string, number> = {};
    const olderIds: Record<string, number> = {};
    for (const [v, detail] of [oldReason, olderReason].entries())
      for (const [i, status] of statuses.entries()) {
        const start = day(
          `2025-${String(v * statuses.length + i + 1).padStart(2, '0')}-01`,
        );
        const { payslipId: id } = await prisma.payslip.create({
          data: {
            staffMemberId,
            storeId,
            contractId,
            periodStartDate: start,
            periodEndDate: addDays(start, 27),
            employmentType: 'PART_TIME',
            attendanceStartDate: start,
            attendanceEndDate: addDays(start, 27),
            status,
          },
        });
        (v === 0 ? ids : olderIds)[status] = id;
        await prisma.payslipItem.createMany({
          data: masters.map((m) => ({
            payslipId: id,
            itemCategory: m.category,
            payslipItemMasterId: m.payslipItemMasterId,
            itemName: OLD_NAMES[m.itemCode] ?? m.name,
          })),
        });
        await prisma.payslipReviewReason.create({
          data: { payslipId: id, reviewReason: 'CONTRACT_CHANGED', detail },
        });
      }
    // 마스터 이름은 DB 전체에 하나라 트랜잭션 안에서 옛 이름으로 되돌리고 마이그레이션을 돌려 읽은 뒤 되돌린다 — 다른 시험의
    // 행을 남기지 않게. 그동안 DB 전체의 작성 중 · 검토 중 줄과 사유를 잠그므로 병렬 e2e 와 잠금 대기가 생길 수 있음
    const rollback = new Error('rollback');
    type Seen = {
      masters: Record<string, string>;
      items: Record<string, Record<string, string>>;
      reasons: Record<string, string | null>;
      olderReasons: Record<string, string | null>;
    };
    const seen = await prisma
      .$transaction(
        async (tx) => {
          for (const [itemCode, name] of Object.entries(OLD_NAMES))
            await tx.payslipItemMaster.updateMany({
              where: { itemCode },
              data: { name },
            });
          for (const st of statements) await tx.$executeRawUnsafe(st);
          const out: Seen = {
            masters: {},
            items: {},
            reasons: {},
            olderReasons: {},
          };
          for (const m of await tx.payslipItemMaster.findMany({
            where: { itemCode: { in: Object.keys(OLD_NAMES) } },
          }))
            out.masters[m.itemCode] = m.name;
          for (const status of statuses) {
            const lines = await tx.payslipItem.findMany({
              where: { payslipId: ids[status] },
              include: { payslipItemMaster: true },
            });
            out.items[status] = Object.fromEntries(
              lines.map((l) => [l.payslipItemMaster.itemCode, l.itemName]),
            );
            out.reasons[status] = (
              await tx.payslipReviewReason.findFirstOrThrow({
                where: { payslipId: ids[status] },
              })
            ).detail;
            out.olderReasons[status] = (
              await tx.payslipReviewReason.findFirstOrThrow({
                where: { payslipId: olderIds[status] },
              })
            ).detail;
          }
          throw Object.assign(rollback, { seen: out });
        },
        { timeout: 20_000 },
      )
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
        return (e as Error & { seen: Seen }).seen;
      });
    const others = Object.fromEntries(
      masters
        .filter((m) => !(m.itemCode in OLD_NAMES))
        .map((m) => [m.itemCode, m.name]),
    );
    // 이미 끝난 마이그레이션의 결과라 글자로 둔다 — 이후 문구 변경에 묶이지 않게
    const newReason =
      '급여 기간 중 정직원 계약과 파트타이머 계약이 함께 있어 기본급 · 주휴수당 · 연장근로수당은 자동 계산되지 않았습니다. 금액을 직접 입력해 주세요.';
    const newOlderReason =
      '급여 기간에 고용형태가 다른 근로계약이 걸쳐 있어 기본급 · 주휴수당 · 연장근로수당을 계산하지 않았습니다. 직접 입력해 주세요.';

    expect(seen.masters).toEqual(NEW_NAMES);
    expect(seen.items.DRAFTING).toEqual({ ...NEW_NAMES, ...others });
    expect(seen.items.REVIEWING).toEqual({ ...NEW_NAMES, ...others });
    expect(seen.items.CONFIRMED).toEqual({ ...OLD_NAMES, ...others });
    expect(seen.items.SENT).toEqual({ ...OLD_NAMES, ...others });
    expect(seen.reasons).toEqual({
      DRAFTING: newReason,
      REVIEWING: newReason,
      CONFIRMED: oldReason,
      SENT: oldReason,
    });
    expect(seen.olderReasons).toEqual({
      DRAFTING: newOlderReason,
      REVIEWING: newOlderReason,
      CONFIRMED: olderReason,
      SENT: olderReason,
    });
  });

  it('옛 이름으로 확정 · 발송된 명세서를 확정 취소하면 네 줄 이름과 「기간 중 계약 변경」 사유가 새 글자 — 다시 확정 · 발송하면 직원 앱도 새 이름, 처리 이력은 그대로 (WHALEERP-811)', async () => {
    const { contractId } = await prisma.contract.findFirstOrThrow({
      where: { staffMemberId },
    });
    // 지급 · 기본 공제 · 원천징수 줄 모두 — 공제는 0 을 넣어 두어 다시 확정이 공제 미입력으로 막히지 않게 한다
    const masters = await prisma.payslipItemMaster.findMany({
      where: { isActive: true, category: { not: 'ADDITIONAL' } },
    });
    // 다른 줄은 붙일 때 저장한 이름 그대로여야 한다 — 상여는 마스터와 다른 글자(상여 종류 이름)로 두어, 줄을 항목 코드로
    // 고르지 않고 명세서 줄 전체를 마스터 이름으로 덮는 회귀를 잡는다
    const others: Record<string, string> = {
      ...Object.fromEntries(
        masters
          .filter((m) => !(m.itemCode in OLD_NAMES))
          .map((m) => [m.itemCode, m.name]),
      ),
      BONUS: '명절 상여',
    };
    const names = (items: { itemCode: string; itemName: string }[]) =>
      Object.fromEntries(items.map((i) => [i.itemCode, i.itemName]));
    const session = await app.get(AuthSessionService).issue({
      accountId,
      deviceIdentifier: `paycalc-e2e-cancel-${accountId}`,
    });
    const staffToken = await app.get(JwtService).signAsync({
      sub: accountId,
      type: 'account',
      email: `paycalc-${n}@test.invalid`,
      typ: 'access',
      sid: session.authSessionId,
    });
    const cases = [
      // 2026-11-10 뒤 문구는 지금 코드가 저장하는 글자로, 그 전 문구는 마이그레이션 3 과 같은 REPLACE 결과로
      { start: '2025-09-01', from: oldReason, to: MIXED_EMPLOYMENT_DETAIL },
      {
        start: '2025-10-01',
        from: olderReason,
        to: '급여 기간에 고용형태가 다른 근로계약이 걸쳐 있어 기본급 · 주휴수당 · 연장근로수당을 계산하지 않았습니다. 직접 입력해 주세요.',
      },
    ];
    for (const { start, from, to } of cases) {
      const now = new Date();
      const { payslipId: id } = await prisma.payslip.create({
        data: {
          staffMemberId,
          storeId,
          contractId,
          periodStartDate: day(start),
          periodEndDate: addDays(day(start), 27),
          employmentType: 'PART_TIME',
          attendanceStartDate: day(start),
          attendanceEndDate: addDays(day(start), 27),
          status: 'SENT',
          confirmedAt: now,
          confirmedBy: bmId,
          payslipItems: {
            createMany: {
              data: masters.map((m) => ({
                itemCategory: m.category,
                payslipItemMasterId: m.payslipItemMasterId,
                itemName: OLD_NAMES[m.itemCode] ?? others[m.itemCode],
                isTaxFree: m.isTaxFree,
                ...(m.category === 'EARNING'
                  ? {}
                  : { adjustedAmount: 0, isEntered: true }),
              })),
            },
          },
          payslipReviewReasons: {
            create: {
              reviewReason: 'CONTRACT_CHANGED',
              detail: from,
              acknowledgedAt: now,
            },
          },
          payslipLogs: {
            createMany: {
              data: [
                {
                  logType: 'EDIT',
                  summary: '연장수당 미입력 → 0원',
                  changedBy: bmId,
                },
                {
                  logType: 'CONFIRM',
                  fromStatus: 'REVIEWING',
                  toStatus: 'CONFIRMED',
                  summary: '확정 · 검토 사유 1건 확인',
                  changedBy: bmId,
                },
                { logType: 'SEND', summary: '발송', changedBy: bmId },
              ],
            },
          },
        },
      });
      const admin = async (path: string, status: number, body?: object) => {
        const req = request(app.getHttpServer())
          [body ? 'post' : 'get'](path)
          .set('Authorization', `Bearer ${await token()}`);
        return (
          (body ? req.send(body) : req).expect(status) as Promise<{
            body: Detail;
          }>
        ).then((r) => r.body);
      };
      const before = await admin(`/payslips/${id}`, 200);
      expect(names(before.items)).toEqual({ ...OLD_NAMES, ...others });

      const cancelled = await admin(
        `/payslips/${id}/cancel-confirmation`,
        200,
        {
          updatedAt: before.updatedAt,
        },
      );
      expect(cancelled.status).toBe('REVIEWING');
      expect(names(cancelled.items)).toEqual({ ...NEW_NAMES, ...others });
      expect(cancelled.reviewReasons).toEqual([
        expect.objectContaining({
          reviewReason: 'CONTRACT_CHANGED',
          detail: to,
          acknowledgedAt: null,
        }),
      ]);
      // 처리 이력은 확정 취소 한 줄만 늘고, 앞서 남은 줄(옛 이름이 든 금액 변경 줄 포함)은 그대로
      expect(cancelled.logs.map((l) => l.summary)).toEqual([
        '확정 취소 · 검토 사유 1건 다시 검토 대기',
        ...before.logs.map((l) => l.summary),
      ]);
      expect(await admin(`/payslips/${id}`, 200)).toMatchObject({
        items: cancelled.items,
        reviewReasons: cancelled.reviewReasons,
      });

      // 다시 확정하고 발송된 명세서로 두면 직원 앱도 새 이름
      const confirmed = await admin(`/payslips/${id}/confirm`, 200, {
        updatedAt: cancelled.updatedAt,
      });
      expect(names(confirmed.items)).toEqual({ ...NEW_NAMES, ...others });
      await prisma.payslip.update({
        where: { payslipId: id },
        data: { status: 'SENT' },
      });
      const mine = await request(app.getHttpServer())
        .get(`/me/payslips/${id}`)
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      expect(
        names(
          (mine.body as { items: { itemCode: string; itemName: string }[] })
            .items,
        ),
      ).toEqual({ ...NEW_NAMES, ...others });
    }
  });

  // 식대 · 자가운전보조금 · 육아수당(비과세)을 참조 근로계약의 금액으로 채운다(PAY-24, WHALEERP-815). 위 직원과 섞이지 않게 따로
  // 점포 · 직원 · 계약을 만들고 2026-11 명세서로 본다. 일괄 초안은 같은 관리 범위의 위 직원 11월 명세서도 만들 수 있다 — 위
  // afterAll 이 그 직원 명세서를 지운다. 뒤 테스트가 앞 테스트가 만든 명세서(payslipIds)를 쓴다(순서 의존) — 하나만 골라 돌리면
  // 깨진다.
  describe('비과세 수당 — 참조 계약 금액(WHALEERP-815)', () => {
    const MONTH = '2026-11';
    let allowanceStoreId: number;
    const staffIds: Record<'F' | 'P' | 'C' | 'S' | 'M', number> = {
      F: 0,
      P: 0,
      C: 0,
      S: 0,
      M: 0,
    };
    const payslipIds: Partial<Record<keyof typeof staffIds, number>> = {};
    const contractIds: Record<string, number> = {};
    const NONE = {
      mealAllowanceAmount: null,
      carAllowanceAmount: null,
      childcareAllowanceAmount: null,
    };

    const addContract = async (
      key: string,
      staff: number,
      over: {
        employmentType: 'FULL_TIME' | 'PART_TIME';
        startDate: string;
        endDate?: string;
        mealAllowanceAmount: number | null;
        carAllowanceAmount: number | null;
        childcareAllowanceAmount: number | null;
      },
    ) => {
      const fullTime = over.employmentType === 'FULL_TIME';
      ({ contractId: contractIds[key] } = await prisma.contract.create({
        data: {
          staffMemberId: staff,
          storeId: allowanceStoreId,
          employmentType: over.employmentType,
          contractMethod: 'PAPER',
          startDate: day(over.startDate),
          endDate: over.endDate ? day(over.endDate) : null,
          isHealthPensionInsured: false,
          isEmploymentInjuryInsured: false,
          wageAmount: 10_000, // 고용 형태와 상관없이 시급
          ...(fullTime && { baseHours: 209 }),
          weeklyHoliday: 'SUN',
          status: 'SIGNED',
          createdBy: bmId,
          mealAllowanceAmount: over.mealAllowanceAmount,
          carAllowanceAmount: over.carAllowanceAmount,
          childcareAllowanceAmount: over.childcareAllowanceAmount,
          contractWorkDays: {
            create: (['MON', 'WED', 'FRI'] as const).map((weekday) => ({
              weekday,
              startTime: time(10),
              endTime: time(15),
            })),
          },
        },
      }));
    };

    beforeAll(async () => {
      ({ storeId: allowanceStoreId } = await prisma.store.create({
        data: {
          // 점포 코드는 ST + 6자리(stores_store_code_format) — 위 점포와 겹치지 않게 n + 1
          storeCode: `ST${String((n + 1) % 1_000_000).padStart(6, '0')}`,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name: '비과세 수당 점포',
          storeStatusCode: 'OPERATING',
        },
      }));
      const keys = Object.keys(staffIds) as (keyof typeof staffIds)[];
      for (const [i, key] of keys.entries()) {
        ({ staffMemberId: staffIds[key] } = await prisma.staffMember.create({
          data: {
            storeId: allowanceStoreId,
            name: `비과세${key}`,
            phone: `0108${n}${i}`.slice(0, 11),
            employmentType: key === 'F' ? 'FULL_TIME' : 'PART_TIME',
            jobTitle: '홀',
          },
        }));
      }
      // F: 정직원, 11/10 입사(달 중간) — 세 금액
      await addContract('F', staffIds.F, {
        employmentType: 'FULL_TIME',
        startDate: '2026-11-10',
        mealAllowanceAmount: 200_000,
        carAllowanceAmount: 100_000,
        childcareAllowanceAmount: 100_000,
      });
      // P: 파트타이머(api 로 세 금액을 넣은 옛 데이터) — 빈 값 · 0 · 금액
      await addContract('P', staffIds.P, {
        employmentType: 'PART_TIME',
        startDate: '2026-08-01',
        mealAllowanceAmount: null,
        carAllowanceAmount: 0,
        childcareAllowanceAmount: 150_000,
      });
      // C: 기간 중 계약 변경 — 앞 계약 식대 100,000, 11/15 에 시작한 뒤 계약 식대 200,000
      await addContract('C1', staffIds.C, {
        employmentType: 'PART_TIME',
        startDate: '2026-08-01',
        endDate: '2026-11-14',
        ...NONE,
        mealAllowanceAmount: 100_000,
      });
      await addContract('C2', staffIds.C, {
        employmentType: 'PART_TIME',
        startDate: '2026-11-15',
        ...NONE,
        mealAllowanceAmount: 200_000,
      });
      // S: 시작일이 같은 두 계약 — contractId 가 큰 쪽
      await addContract('S1', staffIds.S, {
        employmentType: 'PART_TIME',
        startDate: '2026-11-01',
        ...NONE,
        mealAllowanceAmount: 100_000,
      });
      await addContract('S2', staffIds.S, {
        employmentType: 'PART_TIME',
        startDate: '2026-11-01',
        ...NONE,
        mealAllowanceAmount: 200_000,
      });
      // M: 고용 형태가 섞인 기간 — 파트타이머 ~11/14, 정직원 11/15~ (계산 항목은 셈하지 않는다)
      await addContract('M1', staffIds.M, {
        employmentType: 'PART_TIME',
        startDate: '2026-08-01',
        endDate: '2026-11-14',
        ...NONE,
      });
      await addContract('M2', staffIds.M, {
        employmentType: 'FULL_TIME',
        startDate: '2026-11-15',
        ...NONE,
        mealAllowanceAmount: 200_000,
      });
    });

    afterAll(async () => {
      if (!prisma || allowanceStoreId === undefined) return;
      const mine = { staffMemberId: { in: Object.values(staffIds) } };
      const payslip = { payslip: mine };
      await prisma.payslipLog.deleteMany({ where: payslip });
      await prisma.payslipReviewReason.deleteMany({ where: payslip });
      await prisma.payslipItem.deleteMany({ where: payslip });
      await prisma.payslipWorkDay.deleteMany({ where: payslip });
      await prisma.payslipWorkWeek.deleteMany({ where: payslip });
      await prisma.payslip.deleteMany({ where: mine });
      await prisma.contractWorkDay.deleteMany({ where: { contract: mine } });
      await prisma.contract.deleteMany({ where: mine });
      await prisma.staffMember.deleteMany({ where: mine });
      await prisma.store.deleteMany({ where: { storeId: allowanceStoreId } });
    });

    type AllowanceDetail = Detail & {
      contractId?: number;
      netPayAmount: number;
      totalDeductionAmount: number;
      contract?: { contractId: number } | null;
    };
    const get = async (id: number) =>
      (await send('get', `/payslips/${id}`, 200)).body as AllowanceDetail;
    const create = async (key: keyof typeof staffIds, month = MONTH) => {
      const { payslipId: id } = (
        await send('post', '/payslips', 201, {
          staffMemberId: staffIds[key],
          month,
        })
      ).body as { payslipId: number };
      return id;
    };
    const item = (d: Detail, code: string) =>
      d.items.find((i) => i.itemCode === code)!;
    const value = (i: Detail['items'][number]) =>
      i.isEntered ? (i.adjustedAmount ?? i.calculatedAmount) : null;
    const calculatedTotal = (d: Detail) =>
      ['BASE_PAY', 'WEEKLY_HOLIDAY_PAY', 'OVERTIME_PAY'].reduce(
        (sum, code) => sum + (value(item(d, code)) ?? 0),
        0,
      );
    const filled = (amount: number) => ({
      calculatedAmount: null,
      adjustedAmount: amount,
      isEntered: true,
      workMinutes: null,
      calculationText: null,
    });
    const EMPTY = {
      calculatedAmount: null,
      adjustedAmount: null,
      isEntered: false,
    };
    const contractOf = async (id: number) =>
      (
        await prisma.payslip.findUniqueOrThrow({
          where: { payslipId: id },
          select: { contractId: true },
        })
      ).contractId;
    const recalculate = async (id: number, status = 200) =>
      send('post', `/payslips/${id}/recalculate`, status, {
        updatedAt: (await get(id)).updatedAt,
      });

    it('초안(한 명) — 정직원 · 달 중간 입사여도 세 줄은 일할하지 않은 계약 금액, 지급 총액 = 실지급액 = 계산 항목 + 400,000, 이력은 「초안 생성」 한 줄', async () => {
      payslipIds.F = await create('F');
      const d = await get(payslipIds.F);
      expect(item(d, 'MEAL_ALLOWANCE')).toMatchObject(filled(200_000));
      expect(item(d, 'CAR_ALLOWANCE')).toMatchObject(filled(100_000));
      expect(item(d, 'CHILDCARE_ALLOWANCE')).toMatchObject(filled(100_000));
      expect(d.isWithholdingApplied).toBe(false);
      expect(d.items.map((i) => i.itemCode)).not.toContain(
        'BUSINESS_INCOME_TAX',
      );
      expect(d.grossPayAmount).toBe(calculatedTotal(d) + 400_000);
      expect(d.netPayAmount).toBe(d.grossPayAmount);
      expect(d.totalDeductionAmount).toBe(0);
      expect(d.logs.map((l) => l.summary)).toEqual(['초안 생성']);
    });

    it('기간 중 계약 변경 — 나누지 않고 뒤에 시작한 참조 계약 금액, 명세서 계약도 그 계약, 「기간 중 계약 변경」 사유는 붙는다', async () => {
      payslipIds.C = await create('C');
      const d = await get(payslipIds.C);
      expect(await contractOf(payslipIds.C)).toBe(contractIds.C2);
      expect(item(d, 'MEAL_ALLOWANCE')).toMatchObject(filled(200_000));
      expect(item(d, 'CAR_ALLOWANCE')).toMatchObject(EMPTY);
      expect(d.reviewReasons.map((r) => r.reviewReason)).toContain(
        'CONTRACT_CHANGED',
      );
    });

    it('시작일이 같은 두 계약이면 contractId 가 큰 쪽이 참조 계약이다', async () => {
      payslipIds.S = await create('S');
      expect(await contractOf(payslipIds.S)).toBe(contractIds.S2);
      expect(item(await get(payslipIds.S), 'MEAL_ALLOWANCE')).toMatchObject(
        filled(200_000),
      );
    });

    it('고용 형태가 바뀐 달 — 구간마다 한 장, 세 줄은 장마다 그 장 참조 계약 금액이고 계산 항목도 계산된다(PAY-25, WHALEERP-821)', async () => {
      const { payslipIds: ids } = (
        await send('post', '/payslips', 201, {
          staffMemberId: staffIds.M,
          month: MONTH,
        })
      ).body as { payslipIds: number[] };
      expect(ids).toHaveLength(2);
      const [part, full] = await Promise.all(ids.map((id) => get(id)));
      expect(await contractOf(ids[0])).toBe(contractIds.M1);
      expect(await contractOf(ids[1])).toBe(contractIds.M2);
      // 파트 장(11/1 ~ 11/14)은 M1 의 빈 칸 — 미입력, 정직원 장(11/15 ~)은 M2 식대
      expect(item(part, 'MEAL_ALLOWANCE')).toMatchObject(EMPTY);
      expect(item(full, 'MEAL_ALLOWANCE')).toMatchObject(filled(200_000));
      expect(item(full, 'BASE_PAY').isEntered).toBe(true);
      expect(full.grossPayAmount).toBe(calculatedTotal(full) + 200_000);
      payslipIds.M = ids[1];
    });

    it('일괄 초안 — 파트타이머도 똑같이 채운다: 빈 칸은 미입력, 0 은 0, 3.3% 켬이어도 지급 총액에 들어간다', async () => {
      const result = (
        await send('post', '/payslips/bulk', 200, { month: MONTH })
      ).body as {
        created: { payslipId: number; staffMemberId: number }[];
        skipped: { staffMemberId: number; reason: string }[];
      };
      const mine = result.created.find((c) => c.staffMemberId === staffIds.P);
      expect(mine).toBeDefined();
      expect(
        result.skipped
          .filter((s) => s.staffMemberId === staffIds.F)
          .map((s) => s.reason),
      ).toEqual(['EXISTS']);
      payslipIds.P = mine!.payslipId;
      const d = await get(payslipIds.P);
      expect(d.isWithholdingApplied).toBe(true);
      expect(item(d, 'MEAL_ALLOWANCE')).toMatchObject(EMPTY);
      expect(item(d, 'CAR_ALLOWANCE')).toMatchObject(filled(0));
      expect(item(d, 'CHILDCARE_ALLOWANCE')).toMatchObject(filled(150_000));
      expect(d.grossPayAmount).toBe(calculatedTotal(d) + 150_000);
      expect(d.netPayAmount).toBe(d.grossPayAmount);
    });

    it('출퇴근으로 다시 계산 — 미입력인 칸만 계약 금액으로 채우고, 관리자가 고친 값 · 0 은 덮지 않는다. 합계를 다시 셈하고 이력에 남긴다', async () => {
      const id = payslipIds.F!;
      // 이 기능 전에 만든 초안처럼 세 칸을 비운다
      await prisma.payslipItem.updateMany({
        where: {
          payslipId: id,
          payslipItemMaster: {
            itemCode: {
              in: ['MEAL_ALLOWANCE', 'CAR_ALLOWANCE', 'CHILDCARE_ALLOWANCE'],
            },
          },
        },
        data: { adjustedAmount: null, isEntered: false },
      });
      // 관리자가 식대 150,000 · 자가운전보조금 0 을 넣고 저장 — 육아수당은 비워 둔다
      const before = await get(id);
      const typed: Record<string, number> = {
        MEAL_ALLOWANCE: 150_000,
        CAR_ALLOWANCE: 0,
      };
      await send('put', `/payslips/${id}`, 200, {
        updatedAt: before.updatedAt,
        isPremiumApplied: before.isPremiumApplied,
        isWithholdingApplied: before.isWithholdingApplied,
        items: before.items.map((i) => ({
          payslipItemMasterId: i.payslipItemMasterId,
          amount: typed[i.itemCode] ?? value(i),
        })),
      });

      await recalculate(id);
      const d = await get(id);
      expect(item(d, 'MEAL_ALLOWANCE')).toMatchObject(filled(150_000));
      expect(item(d, 'CAR_ALLOWANCE')).toMatchObject(filled(0));
      expect(item(d, 'CHILDCARE_ALLOWANCE')).toMatchObject(filled(100_000));
      expect(d.grossPayAmount).toBe(calculatedTotal(d) + 250_000);
      expect(d.netPayAmount).toBe(d.grossPayAmount - d.totalDeductionAmount);
      const summary = d.logs.find((l) =>
        l.summary.startsWith('출퇴근으로 다시 계산'),
      )!.summary;
      expect(summary).toContain('육아수당 미입력 → 100,000원');
      expect(summary).not.toContain('식대');
      expect(summary).not.toContain('자가운전보조금');
    });

    it('다시 계산은 명세서에 저장된 참조 계약의 금액을 읽는다 — 계약 칸이 비면 미입력 그대로, 이력 없음', async () => {
      const id = payslipIds.C!;
      // 저장된 참조 계약을 앞 계약으로 돌리고 식대를 비운다 — 급여 기간의 계약을 새로 고르면 뒤 계약 200,000 이 들어간다
      await prisma.payslip.update({
        where: { payslipId: id },
        data: { contractId: contractIds.C1 },
      });
      await prisma.payslipItem.updateMany({
        where: {
          payslipId: id,
          payslipItemMaster: { itemCode: 'MEAL_ALLOWANCE' },
        },
        data: { adjustedAmount: null, isEntered: false },
      });
      await recalculate(id);
      const d = await get(id);
      expect(await contractOf(id)).toBe(contractIds.C1);
      expect(item(d, 'MEAL_ALLOWANCE')).toMatchObject(filled(100_000));
      expect(item(d, 'CAR_ALLOWANCE')).toMatchObject(EMPTY);
      expect(item(d, 'CHILDCARE_ALLOWANCE')).toMatchObject(EMPTY);
      const summary = d.logs.find((l) =>
        l.summary.startsWith('출퇴근으로 다시 계산'),
      )!.summary;
      expect(summary).toContain('식대 미입력 → 100,000원');
      expect(summary).not.toContain('자가운전보조금');
      expect(summary).not.toContain('육아수당');
    });

    it('초안이 채운 금액은 참조 계약 금액이 바뀌어도 다시 계산이 덮지 않는다 — 원래 금액 그대로, 이력에 「식대」 없음', async () => {
      const id = payslipIds.S!;
      expect(item(await get(id), 'MEAL_ALLOWANCE')).toMatchObject(
        filled(200_000),
      );
      await prisma.contract.update({
        where: { contractId: contractIds.S2 },
        data: { mealAllowanceAmount: 300_000 },
      });
      try {
        await recalculate(id);
        const d = await get(id);
        expect(item(d, 'MEAL_ALLOWANCE')).toMatchObject(filled(200_000));
        expect(d.logs.map((l) => l.summary).join('\n')).not.toContain('식대');
      } finally {
        await prisma.contract.update({
          where: { contractId: contractIds.S2 },
          data: { mealAllowanceAmount: 200_000 },
        });
      }
    });

    it('확정 · 발송 명세서는 다시 계산이 409 — 미입력인 세 줄 · 합계 · 이력이 바뀌지 않는다', async () => {
      const id = payslipIds.M!;
      await prisma.payslipItem.updateMany({
        where: {
          payslipId: id,
          payslipItemMaster: { itemCode: 'MEAL_ALLOWANCE' },
        },
        data: { adjustedAmount: null, isEntered: false },
      });
      for (const status of ['CONFIRMED', 'SENT'] as const) {
        await prisma.payslip.update({
          where: { payslipId: id },
          data: { status },
        });
        const before = await get(id);
        const res = await recalculate(id, 409);
        expect(res.body).toMatchObject({
          code: 'PAYSLIP_STATUS_CONFLICT',
          status,
        });
        const after = await get(id);
        expect(item(after, 'MEAL_ALLOWANCE')).toMatchObject(EMPTY);
        expect(after.grossPayAmount).toBe(before.grossPayAmount);
        expect(after.logs).toEqual(before.logs);
        expect(after.updatedAt).toBe(before.updatedAt);
      }
    });

    it('지난 명세서 불러오기는 지금처럼 지난 명세서의 세 줄도 싣는다(PAY-24)', async () => {
      const december = await create('P', '2026-12');
      const { previous } = (
        await send('get', `/payslips/${december}/previous-values`, 200)
      ).body as {
        previous: {
          payslipId: number;
          items: { itemCode: string; amount: number }[];
        } | null;
      };
      expect(previous?.payslipId).toBe(payslipIds.P);
      const codes = Object.fromEntries(
        previous!.items.map((i) => [i.itemCode, i.amount]),
      );
      expect(codes).toMatchObject({
        CAR_ALLOWANCE: 0,
        CHILDCARE_ALLOWANCE: 150_000,
      });
      expect(codes).not.toHaveProperty('MEAL_ALLOWANCE');
      expect(codes).not.toHaveProperty('BASE_PAY');
    });
  });

  // 고용 형태가 바뀐 직원의 동시 초안 · 나눈 두 장 확정(PAY-25, WHALEERP-821). 직원 행 잠금(SELECT … FOR UPDATE)은 e2e 로만 증명된다.
  // 위 직원들과 섞이지 않게 따로 점포 · 직원을 만들고 2026-10 명세서로 본다
  describe('고용 형태가 바뀐 달 — 동시 초안 · 두 장 확정(WHALEERP-821)', () => {
    const MONTH = '2026-10';
    let splitStoreId: number;
    let splitStaffId: number;
    const mine = () => ({ staffMemberId: splitStaffId });

    beforeAll(async () => {
      ({ storeId: splitStoreId } = await prisma.store.create({
        data: {
          storeCode: `ST${String((n + 2) % 1_000_000).padStart(6, '0')}`,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name: '나누기 점포',
          storeStatusCode: 'OPERATING',
        },
      }));
      ({ staffMemberId: splitStaffId } = await prisma.staffMember.create({
        data: {
          storeId: splitStoreId,
          name: '나누기',
          phone: `0107${n}`.slice(0, 11),
          employmentType: 'FULL_TIME',
          jobTitle: '홀',
        },
      }));
      // 파트 10/1 ~ 10/14 → 정직원 10/15 ~
      for (const [employmentType, startDate, endDate] of [
        ['PART_TIME', '2026-10-01', '2026-10-14'],
        ['FULL_TIME', '2026-10-15', null],
      ] as const)
        await prisma.contract.create({
          data: {
            staffMemberId: splitStaffId,
            storeId: splitStoreId,
            employmentType,
            contractMethod: 'PAPER',
            startDate: day(startDate),
            endDate: endDate ? day(endDate) : null,
            isHealthPensionInsured: false,
            isEmploymentInjuryInsured: false,
            wageAmount: 12_000,
            ...(employmentType === 'FULL_TIME' && { baseHours: 209 }),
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
    });

    afterAll(async () => {
      if (!prisma || splitStaffId === undefined) return;
      const payslip = { payslip: mine() };
      await prisma.payslipLog.deleteMany({ where: payslip });
      await prisma.payslipReviewReason.deleteMany({ where: payslip });
      await prisma.payslipItem.deleteMany({ where: payslip });
      await prisma.payslipWorkDay.deleteMany({ where: payslip });
      await prisma.payslipWorkWeek.deleteMany({ where: payslip });
      await prisma.payslip.deleteMany({ where: mine() });
      await prisma.contractWorkDay.deleteMany({ where: { contract: mine() } });
      await prisma.contract.deleteMany({ where: mine() });
      await prisma.staffMember.deleteMany({ where: mine() });
      await prisma.store.deleteMany({ where: { storeId: splitStoreId } });
    });

    const sheets = () =>
      prisma.payslip.findMany({
        where: mine(),
        orderBy: { periodStartDate: 'asc' },
        select: {
          payslipId: true,
          periodStartDate: true,
          periodEndDate: true,
        },
      });

    it('같은 직원 POST /payslips 를 동시에 두 번 — 201 · 409 PAYSLIP_EXISTS 하나씩, 그 달 장은 두 장 그대로 · 기간이 겹치지 않는다(직원 행 잠금)', async () => {
      const body = { staffMemberId: splitStaffId, month: MONTH };
      const results = await Promise.all(
        [0, 1].map(async () =>
          request(app.getHttpServer())
            .post('/payslips')
            .set('Authorization', `Bearer ${await token()}`)
            .send(body),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const created = results.find((r) => r.status === 201)!.body as {
        payslipIds: number[];
      };
      const refused = results.find((r) => r.status === 409)!.body as {
        code: string;
        payslipId?: number;
      };
      expect(created.payslipIds).toHaveLength(2);
      expect(refused.code).toBe('PAYSLIP_EXISTS');
      const rows = await sheets();
      expect(rows.map((r) => r.payslipId)).toEqual(created.payslipIds);
      // 409 는 기간이 가장 앞선 장
      expect(refused.payslipId).toBe(rows[0].payslipId);
      expect(
        rows.map((r) => [
          r.periodStartDate.toISOString().slice(0, 10),
          r.periodEndDate.toISOString().slice(0, 10),
        ]),
      ).toEqual([
        ['2026-10-01', '2026-10-14'],
        ['2026-10-15', '2026-10-31'],
      ]);
    });

    it('나눈 두 장 — 공제를 채우면 두 장 모두 확정 200', async () => {
      const rows = await sheets();
      expect(rows).toHaveLength(2);
      for (const { payslipId: id } of rows) {
        const d = (await send('get', `/payslips/${id}`, 200)).body as Omit<
          Detail,
          'items'
        > & {
          items: (Detail['items'][number] & { itemCategory: string })[];
        };
        await send('put', `/payslips/${id}`, 200, {
          updatedAt: d.updatedAt,
          isPremiumApplied: d.isPremiumApplied,
          isWithholdingApplied: d.isWithholdingApplied,
          items: d.items.map((i) => ({
            payslipItemMasterId: i.payslipItemMasterId,
            amount: i.isEntered
              ? (i.adjustedAmount ?? i.calculatedAmount)
              : i.itemCategory === 'EARNING'
                ? null
                : 0,
          })),
        });
      }
      for (const { payslipId: id } of rows) {
        const d = (await send('get', `/payslips/${id}`, 200)).body as Detail;
        const confirmed = (
          await send('post', `/payslips/${id}/confirm`, 200, {
            updatedAt: d.updatedAt,
          })
        ).body as Detail;
        expect(confirmed.status).toBe('CONFIRMED');
      }
    });
  });

  // 나눈 뒤 계약 바로잡기로 고용 형태 경계가 옮겨지면 다시 계산이 같은 형태의 이웃 장을 늘린다(WHALEERP-821 결정 기록 16). 그대로 새
  // 초안을 만들면 같은 달 정직원 장이 둘이 되고 식대 · 자가운전보조금(장마다 계약 월 금액, PAY-24)이 두 번 들어간다. 테스트마다 그 달
  // 장을 지우고 계약 경계를 되돌린 뒤 초안부터 다시 만든다
  describe('PR #359 PR Agent(5b8f6cc7) 재현 — 결정 16', () => {
    const MONTH = '2026-12';
    let mergeStoreId: number;
    let mergeStaffId: number;
    let partId: number;
    let fullId: number;
    const mine = () => ({ staffMemberId: mergeStaffId });
    type Sheet = Detail & {
      periodStartDate: string;
      periodEndDate: string;
      employmentType: string;
      needsSplit: boolean;
    };
    const get = async (id: number) =>
      (await send('get', `/payslips/${id}`, 200)).body as Sheet;
    const rows = async () =>
      (
        await prisma.payslip.findMany({
          where: mine(),
          orderBy: { periodStartDate: 'asc' },
          select: {
            payslipId: true,
            periodStartDate: true,
            periodEndDate: true,
            employmentType: true,
          },
        })
      ).map((r) => [
        r.periodStartDate.toISOString().slice(0, 10),
        r.periodEndDate.toISOString().slice(0, 10),
        r.employmentType,
      ]);
    /** 파트 ~ 경계 전날, 정직원 경계 ~ */
    const moveBoundary = async (fullStart: string) => {
      const end = new Date(day(fullStart).getTime() - 86_400_000);
      await prisma.contract.update({
        where: { contractId: partId },
        data: { endDate: end },
      });
      await prisma.contract.update({
        where: { contractId: fullId },
        data: { startDate: day(fullStart) },
      });
    };
    const clear = async () => {
      const payslip = { payslip: mine() };
      await prisma.payslipLog.deleteMany({ where: payslip });
      await prisma.payslipReviewReason.deleteMany({ where: payslip });
      await prisma.payslipItem.deleteMany({ where: payslip });
      await prisma.payslipWorkDay.deleteMany({ where: payslip });
      await prisma.payslipWorkWeek.deleteMany({ where: payslip });
      await prisma.payslip.deleteMany({ where: mine() });
    };
    /** 파트 12/1 ~ 14(A) · 정직원 12/15 ~ 31(B) 두 장 */
    const draft = async () => {
      await clear();
      await moveBoundary('2026-12-15');
      const { payslipIds } = (
        await send('post', '/payslips', 201, {
          staffMemberId: mergeStaffId,
          month: MONTH,
        })
      ).body as { payslipIds: number[] };
      expect(await rows()).toEqual([
        ['2026-12-01', '2026-12-14', 'PART_TIME'],
        ['2026-12-15', '2026-12-31', 'FULL_TIME'],
      ]);
      return payslipIds;
    };
    const recalculate = async (id: number, status = 200) =>
      send('post', `/payslips/${id}/recalculate`, status, {
        updatedAt: (await get(id)).updatedAt,
      });
    const item = (d: Detail, code: string) =>
      d.items.find((i) => i.itemCode === code)!;

    beforeAll(async () => {
      ({ storeId: mergeStoreId } = await prisma.store.create({
        data: {
          storeCode: `ST${String((n + 3) % 1_000_000).padStart(6, '0')}`,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name: '합침 점포',
          storeStatusCode: 'OPERATING',
        },
      }));
      ({ staffMemberId: mergeStaffId } = await prisma.staffMember.create({
        data: {
          storeId: mergeStoreId,
          name: '합침',
          phone: `0106${n}`.slice(0, 11),
          employmentType: 'FULL_TIME',
          jobTitle: '홀',
        },
      }));
      const contract = async (
        employmentType: 'PART_TIME' | 'FULL_TIME',
        startDate: string,
        endDate: string | null,
        allowance: number | null,
      ) =>
        (
          await prisma.contract.create({
            data: {
              staffMemberId: mergeStaffId,
              storeId: mergeStoreId,
              employmentType,
              contractMethod: 'PAPER',
              startDate: day(startDate),
              endDate: endDate ? day(endDate) : null,
              isHealthPensionInsured: false,
              isEmploymentInjuryInsured: false,
              wageAmount: 10_000,
              ...(employmentType === 'FULL_TIME' && { baseHours: 209 }),
              weeklyHoliday: 'SUN',
              status: 'SIGNED',
              createdBy: bmId,
              mealAllowanceAmount: allowance,
              carAllowanceAmount: allowance,
              contractWorkDays: {
                create: (['MON', 'WED', 'FRI'] as const).map((weekday) => ({
                  weekday,
                  startTime: time(10),
                  endTime: time(15),
                })),
              },
            },
          })
        ).contractId;
      partId = await contract('PART_TIME', '2026-11-01', '2026-12-14', null);
      fullId = await contract('FULL_TIME', '2026-12-15', null, 200_000);
    });

    afterAll(async () => {
      if (!prisma || mergeStaffId === undefined) return;
      await clear();
      await prisma.contractWorkDay.deleteMany({ where: { contract: mine() } });
      await prisma.contract.deleteMany({ where: mine() });
      await prisma.staffMember.deleteMany({ where: mine() });
      await prisma.store.deleteMany({ where: { storeId: mergeStoreId } });
    });

    it('T1 정직원 시작일을 12/15 → 12/10 으로 당긴 뒤 A(파트) 다시 계산 — 12/10 ~ 14 새 장 없이 B 를 12/10 ~ 31 로 늘려 함께 다시 계산, 정직원 식대 합 200,000', async () => {
      const [a, b] = await draft();
      const staleB = await get(b);
      await moveBoundary('2026-12-10');
      await recalculate(a);

      expect(await rows()).toEqual([
        ['2026-12-01', '2026-12-09', 'PART_TIME'],
        ['2026-12-10', '2026-12-31', 'FULL_TIME'],
      ]);
      const [partSheet, fullSheet] = [await get(a), await get(b)];
      // 같은 달 정직원 장 전부의 식대 합 — 계약 월 금액 한 번(새 장이 생겼으면 그 장 식대까지 더해진다)
      const fullIds = (
        await prisma.payslip.findMany({
          where: { ...mine(), employmentType: 'FULL_TIME' },
          select: { payslipId: true },
        })
      ).map((r) => r.payslipId);
      let meal = 0;
      for (const id of fullIds) {
        const m = item(await get(id), 'MEAL_ALLOWANCE');
        meal += m.adjustedAmount ?? m.calculatedAmount ?? 0;
      }
      expect(meal).toBe(200_000);
      expect(item(fullSheet, 'CAR_ALLOWANCE').adjustedAmount).toBe(200_000);
      expect(partSheet.needsSplit).toBe(false);
      expect(fullSheet.needsSplit).toBe(false);
      expect(item(partSheet, 'MEAL_ALLOWANCE').isEntered).toBe(false);
      // 기본급은 늘린 기간으로 다시 계산 — 그 달 역일 31일 중 22일
      expect(item(fullSheet, 'BASE_PAY').calculationText).toContain(
        '× 22일 / 31일',
      );
      expect(fullSheet.logs[0].summary).toMatch(
        /^명세서 합침 · 12\/15 ~ 12\/31 → 12\/10 ~ 12\/31\(12월 · 파트타이머\(12\/1 ~ 12\/9\)에서\) · 출퇴근으로 다시 계산/,
      );
      expect(partSheet.logs[0].summary).toMatch(
        /^명세서 나눔 · 12\/1 ~ 12\/14 → 12\/1 ~ 12\/9\(12\/10 ~ 12\/14 → 12월 · 정직원\(12\/10 ~ 12\/31\)에 합침\) · 출퇴근으로 다시 계산/,
      );
      // 늘린 장은 updatedAt 이 바뀐다 — 편집 중 화면의 다음 저장은 409 PAYSLIP_STALE
      expect(fullSheet.updatedAt).not.toBe(staleB.updatedAt);
      const refused = await send('put', `/payslips/${b}`, 409, {
        updatedAt: staleB.updatedAt,
        isPremiumApplied: staleB.isPremiumApplied,
        isWithholdingApplied: staleB.isWithholdingApplied,
        items: [],
      });
      expect((refused.body as { code: string }).code).toBe('PAYSLIP_STALE');
      // 두 장의 나눈 장 사유는 새 기간 목록
      for (const sheet of [partSheet, fullSheet])
        expect(
          sheet.reviewReasons.find((r) => r.reviewReason === 'CONTRACT_CHANGED')
            ?.detail,
        ).toContain('(파트타이머 12/1 ~ 12/9 · 정직원 12/10 ~ 12/31)');
    });

    it('T2 맞닿은 정직원 장 B 가 확정 · 발송이면 A 다시 계산은 422 SPLIT_NEIGHBOR_NOT_EDITABLE — A 기간 · 장 수 그대로', async () => {
      const [a, b] = await draft();
      await moveBoundary('2026-12-10');
      for (const status of ['CONFIRMED', 'SENT'] as const) {
        await prisma.payslip.update({
          where: { payslipId: b },
          data: { status },
        });
        const before = await get(a);
        const res = await recalculate(a, 422);
        expect(res.body).toMatchObject({
          code: 'SPLIT_NEIGHBOR_NOT_EDITABLE',
          message:
            '같은 달 정직원 명세서(12/15 ~ 12/31)가 확정 · 발송되어 있어 기간을 맞출 수 없습니다. 그 명세서를 확정 취소한 뒤 다시 계산해 주세요.',
        });
        expect(await rows()).toEqual([
          ['2026-12-01', '2026-12-14', 'PART_TIME'],
          ['2026-12-15', '2026-12-31', 'FULL_TIME'],
        ]);
        const after = await get(a);
        expect(after.updatedAt).toBe(before.updatedAt);
        expect(after.logs).toEqual(before.logs);
      }
    });

    it('T3 반대 방향 — 정직원 시작일을 12/15 → 12/20 으로 미룬 뒤 B(정직원) 다시 계산하면 A 가 12/1 ~ 19 로 는다', async () => {
      const [a, b] = await draft();
      await moveBoundary('2026-12-20');
      await recalculate(b);
      expect(await rows()).toEqual([
        ['2026-12-01', '2026-12-19', 'PART_TIME'],
        ['2026-12-20', '2026-12-31', 'FULL_TIME'],
      ]);
      expect((await get(a)).logs[0].summary).toMatch(
        /^명세서 합침 · 12\/1 ~ 12\/14 → 12\/1 ~ 12\/19\(12월 · 정직원\(12\/20 ~ 12\/31\)에서\) · 출퇴근으로 다시 계산/,
      );
      expect((await get(b)).logs[0].summary).toMatch(
        /^명세서 나눔 · 12\/15 ~ 12\/31 → 12\/20 ~ 12\/31\(12\/15 ~ 12\/19 → 12월 · 파트타이머\(12\/1 ~ 12\/19\)에 합침\) · 출퇴근으로 다시 계산/,
      );
    });

    it('T4 경계를 옮기지 않은 나눈 달에서 A 만 다시 계산 — 더 나누지 않고 장 둘 그대로, 두 장의 「기간 중 계약 변경」 사유가 같은 기간 목록', async () => {
      const [a, b] = await draft();
      await recalculate(a);
      expect(await rows()).toEqual([
        ['2026-12-01', '2026-12-14', 'PART_TIME'],
        ['2026-12-15', '2026-12-31', 'FULL_TIME'],
      ]);
      const [partSheet, fullSheet] = [await get(a), await get(b)];
      const detailOf = (sheet: Sheet) =>
        sheet.reviewReasons.find((r) => r.reviewReason === 'CONTRACT_CHANGED')
          ?.detail;
      expect(detailOf(partSheet)).toContain(
        '(파트타이머 12/1 ~ 12/14 · 정직원 12/15 ~ 12/31)',
      );
      expect(detailOf(partSheet)).toBe(detailOf(fullSheet));
      expect(partSheet.needsSplit).toBe(false);
      expect(fullSheet.needsSplit).toBe(false);
      expect(partSheet.logs[0].summary).toMatch(/^출퇴근으로 다시 계산/);
    });
  });
});
