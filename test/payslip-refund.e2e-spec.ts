import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminSessionService } from '../src/admin-session/admin-session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays } from '../src/staff-members/kst-date';
import { createBp, deleteBps } from './hq-bp';

// 정산 환급(WHALEERP-826, S-LXEEFW)을 실제 DB 로 확인한다 — 정산 추가 공제 7개만 마이너스 금액을 받고 공제액계에 음수 그대로 더한다.
// 공제액계가 0원보다 작으면 400 이고 저장한 것이 없다(트랜잭션). 정산이 아닌 칸의 음수도 400. 확정 · 목록은 저장된 합계를 그대로 쓴다.
describe('급여명세서 정산 환급 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const n = randomInt(100_000, 999_999);
  let bpCodeId: number;
  let storeId: number;
  let bmId: number;
  let staffMemberId: number;
  let contractId: number;
  let payslipId: number;
  const masterIds: Record<string, number> = {};

  const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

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
        tradeName: '정산 환급 BP',
      },
    }));
    ({ storeId } = await prisma.store.create({
      data: {
        storeCode: `ST${n}`,
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name: '정산 환급 점포',
        storeStatusCode: 'OPERATING',
      },
    }));
    const roleGroup = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    ({ adminAccountId: bmId } = await prisma.adminAccount.create({
      data: {
        loginId: `payrefund${n}`,
        bpCodeId,
        passwordHash: '!',
        roleTypeCode: 'BM',
        roleGroupId: roleGroup.roleGroupId,
        joinPathCode: 'PLATFORM_REGISTERED',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));
    ({ staffMemberId } = await prisma.staffMember.create({
      data: {
        storeId,
        name: '나환급',
        phone: `0107${n}`,
        employmentType: 'PART_TIME',
        jobTitle: '홀',
        joinStatus: 'DRAFT',
      },
    }));
    ({ contractId } = await prisma.contract.create({
      data: {
        staffMemberId,
        storeId,
        employmentType: 'PART_TIME',
        contractMethod: 'PAPER',
        startDate: day('2020-01-01'),
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        wageAmount: 10_000,
        weeklyHoliday: 'SUN',
        status: 'SIGNED',
        createdBy: bmId,
      },
    }));
    for (const m of await prisma.payslipItemMaster.findMany({
      select: { itemCode: true, payslipItemMasterId: true },
    }))
      masterIds[m.itemCode] = m.payslipItemMasterId;

    // 급여 기간이 지난 파트타이머 명세서(2020-03) — 상여 아닌 지급 · 기본 공제 · 원천징수 줄, 공제는 0 을 넣어 확정을 막지 않게
    const masters = await prisma.payslipItemMaster.findMany({
      where: {
        isActive: true,
        category: { in: ['EARNING', 'BASIC', 'WITHHOLDING'] },
        itemCode: { not: 'BONUS' },
      },
    });
    const start = day('2020-03-01');
    ({ payslipId } = await prisma.payslip.create({
      data: {
        staffMemberId,
        storeId,
        contractId,
        periodStartDate: start,
        periodEndDate: addDays(start, 30),
        employmentType: 'PART_TIME',
        attendanceStartDate: start,
        attendanceEndDate: addDays(start, 30),
        status: 'DRAFTING',
        isWithholdingApplied: false,
        payslipItems: {
          createMany: {
            data: masters.map((m) => ({
              itemCategory: m.category,
              payslipItemMasterId: m.payslipItemMasterId,
              itemName: m.name,
              isTaxFree: m.isTaxFree,
              ...(m.category === 'EARNING'
                ? {}
                : { adjustedAmount: 0, isEntered: true }),
            })),
          },
        },
      },
    }));
  });

  afterAll(async () => {
    if (!prisma) return;
    // 직원을 만들기 전에 멈췄으면 지울 명세서도 없다 — undefined 조건은 Prisma 가 「조건 없음」으로 읽어 남의 행까지 지운다
    if (staffMemberId !== undefined) {
      const mine = { staffMemberId };
      const payslip = { payslip: mine };
      await prisma.payslipLog.deleteMany({ where: payslip });
      await prisma.payslipReviewReason.deleteMany({ where: payslip });
      await prisma.payslipItem.deleteMany({ where: payslip });
      await prisma.payslip.deleteMany({ where: mine });
      await prisma.contract.deleteMany({ where: mine });
      await prisma.staffMember.deleteMany({ where: mine });
    }
    if (bmId !== undefined) {
      await prisma.adminSession.deleteMany({ where: { adminAccountId: bmId } });
      await prisma.adminAccount.deleteMany({ where: { adminAccountId: bmId } });
    }
    if (storeId !== undefined)
      await prisma.store.deleteMany({ where: { storeId } });
    if (bpCodeId !== undefined)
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
  const api = async (
    method: 'get' | 'put' | 'post',
    path: string,
    status: number,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await token()}`);
    return (await (body ? req.send(body) : req).expect(status)).body as unknown;
  };

  type Detail = {
    updatedAt: string;
    status: string;
    grossPayAmount: number;
    totalDeductionAmount: number;
    netPayAmount: number;
    items: {
      payslipItemMasterId: number;
      itemCode: string;
      isEntered: boolean;
      adjustedAmount: number | null;
    }[];
    logs: { summary: string }[];
  };
  const detail = async () =>
    (await api('get', `/payslips/${payslipId}`, 200)) as Detail;
  /** 화면처럼 모든 줄을 보낸다 — over 는 항목 코드 → 금액(없는 추가 공제는 붙인다) */
  const saveBody = (d: Detail, over: Record<string, number | null>) => {
    const items = d.items.map((i) => ({
      payslipItemMasterId: i.payslipItemMasterId,
      amount:
        i.itemCode in over
          ? over[i.itemCode]
          : i.isEntered
            ? (i.adjustedAmount ?? 0)
            : null,
    }));
    for (const [code, amount] of Object.entries(over))
      if (!d.items.some((i) => i.itemCode === code))
        items.push({ payslipItemMasterId: masterIds[code], amount });
    return {
      updatedAt: d.updatedAt,
      isPremiumApplied: true,
      isWithholdingApplied: false,
      items,
    };
  };
  const errorOf = (body: unknown) => body as { code: string; message: string };

  it('연말(중도)정산 −120,000원 — 공제 180,000 → 공제액계 60,000 · 실지급액 1,940,000, 확정 · 목록도 같은 값', async () => {
    let d = (await api(
      'put',
      `/payslips/${payslipId}`,
      200,
      saveBody(await detail(), {
        BASE_PAY: 2_000_000,
        INCOME_TAX: 180_000,
        YEAR_END_SETTLEMENT: -120_000,
      }),
    )) as Detail;
    expect([d.grossPayAmount, d.totalDeductionAmount, d.netPayAmount]).toEqual([
      2_000_000, 60_000, 1_940_000,
    ]);
    expect(
      d.items.find((i) => i.itemCode === 'YEAR_END_SETTLEMENT')!.adjustedAmount,
    ).toBe(-120_000);

    // 이미 붙은 정산 줄을 고치면 처리 이력에 「-…원」
    d = (await api(
      'put',
      `/payslips/${payslipId}`,
      200,
      saveBody(d, { YEAR_END_SETTLEMENT: -100_000 }),
    )) as Detail;
    expect(d.logs[0].summary).toBe('연말(중도)정산 -120,000원 → -100,000원');
    expect(d.totalDeductionAmount).toBe(80_000);

    const confirmed = (await api(
      'post',
      `/payslips/${payslipId}/confirm`,
      200,
      {
        updatedAt: d.updatedAt,
      },
    )) as Detail;
    expect(confirmed.status).toBe('CONFIRMED');
    // 직원 앱 · PDF · 일괄 저장이 읽는 저장된 합계
    expect(
      await prisma.payslip.findUniqueOrThrow({
        where: { payslipId },
        select: {
          grossPayAmount: true,
          totalDeductionAmount: true,
          netPayAmount: true,
        },
      }),
    ).toEqual({
      grossPayAmount: 2_000_000,
      totalDeductionAmount: 80_000,
      netPayAmount: 1_920_000,
    });
    // 뒤 시험을 위해 확정 취소
    await api('post', `/payslips/${payslipId}/cancel-confirmation`, 200, {
      updatedAt: confirmed.updatedAt,
    });
  });

  it('환급이 공제보다 커 공제액계가 0원보다 작으면 400 NEGATIVE_DEDUCTION_TOTAL — 아무것도 저장하지 않는다', async () => {
    const before = await detail();
    const body = await api(
      'put',
      `/payslips/${payslipId}`,
      400,
      saveBody(before, { YEAR_END_SETTLEMENT: -200_000 }),
    );
    expect(errorOf(body)).toMatchObject({
      code: 'NEGATIVE_DEDUCTION_TOTAL',
      message: '공제액계는 0원보다 작을 수 없습니다.',
    });
    // 요청 전후가 같다 — 앞 시험이 남긴 값에 기대지 않고, 정산 줄이 새로 붙지도 않았는지 함께 본다
    const after = await detail();
    expect(after.updatedAt).toBe(before.updatedAt);
    const settlement = (d: Detail) =>
      d.items
        .filter((i) => i.itemCode === 'YEAR_END_SETTLEMENT')
        .map((i) => i.adjustedAmount);
    expect(settlement(after)).toEqual(settlement(before));
  });

  it.each(['INCOME_TAX', 'BASE_PAY', 'STOCK_OPTION', 'RETIREMENT_RESERVE'])(
    '정산이 아닌 칸(%s)의 마이너스는 400 NEGATIVE_AMOUNT_NOT_ALLOWED',
    async (code) => {
      const body = await api(
        'put',
        `/payslips/${payslipId}`,
        400,
        saveBody(await detail(), { [code]: -1 }),
      );
      expect(errorOf(body)).toMatchObject({
        code: 'NEGATIVE_AMOUNT_NOT_ALLOWED',
        message: '정산 항목만 마이너스 금액을 넣을 수 있습니다.',
      });
    },
  );

  it('한 줄 금액은 −1억 원까지 — 그보다 작으면 400(DTO), 공제액계가 양수여도 막힌다', async () => {
    // 소득세 1억 + 지방소득세 10,000 을 함께 넣어 공제액계가 양수로 남게 한다 — 400 이 공제액계 검사가 아니라 한 줄 하한(DTO)에서 난 것을 가른다
    const over = { INCOME_TAX: 100_000_000, LOCAL_INCOME_TAX: 10_000 };
    const body = await api(
      'put',
      `/payslips/${payslipId}`,
      400,
      saveBody(await detail(), { ...over, YEAR_END_SETTLEMENT: -100_000_001 }),
    );
    // DTO 검증(class-validator) 400 은 code 없이 message 가 배열이다 — 공제액계 등 서비스 400 과 가른다
    expect(errorOf(body).code).toBeUndefined();
    expect(Array.isArray((body as { message: unknown }).message)).toBe(true);
    const saved = (await api(
      'put',
      `/payslips/${payslipId}`,
      200,
      saveBody(await detail(), { ...over, YEAR_END_SETTLEMENT: -100_000_000 }),
    )) as Detail;
    expect(saved.totalDeductionAmount).toBe(10_000);
  });
});
