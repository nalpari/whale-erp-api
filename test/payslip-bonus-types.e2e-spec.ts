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
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays } from '../src/staff-members/kst-date';
import { createBp, deleteBps } from './hq-bp';

// 급여명세서 상여 종류(WHALEERP-796)를 실제 DB 로 확인한다 — 상여 줄은 상여 종류(BP 공통코드 BONUS_TYPE)마다 한 줄이고 DB 고유
// 인덱스(명세서, 항목, 종류 코드) NULLS NOT DISTINCT 가 막는다. 상여 종류 목록은 명세서 점포 BP 의 사용 중인 코드, 임시저장이
// 붙이고 · 빼고, 빈 종류 있는 상여 줄은 확정 · 검토 대기에서 금액 미입력이다 — 종류 없는 옛 「상여」 줄은 세지 않는다(PAY-06 ·
// PAY-21, 2026-12-10). 배포 마이그레이션은 작성 중 · 검토 중의 미입력 옛 줄만 지운다.
describe('급여명세서 상여 종류 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const n = randomInt(100_000, 999_999);
  const bpCode = `BP${n}`;
  let bpCodeId: number;
  let storeId: number;
  let bmId: number;
  let staffMemberId: number;
  let contractId: number;
  let bonusMasterId: number;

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
        bpCode,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '상여 종류 BP',
      },
    }));
    // 이 BP 의 상여 종류 — 표시 순서가 코드 순서와 다르고, 사용 중지 · 지운 코드는 목록에 없다
    await prisma.codeItem.createMany({
      data: [
        ['INCENTIVE', '인센티브', 'ACTIVE', 2, false],
        ['PERFECT_ATTENDANCE', '만근상여', 'ACTIVE', 1, false],
        ['MANAGER_ALLOWANCE', '매니저수당', 'INACTIVE', 3, false],
        ['GONE', '지운 상여', 'ACTIVE', 4, true],
      ].map(([itemCode, label, status, sortOrder, isDeleted]) => ({
        groupCode: 'BONUS_TYPE',
        itemCode: itemCode as string,
        bpCode,
        label: label as string,
        manageOwnerCode: 'PLATFORM_PROVIDED',
        status: status as 'ACTIVE' | 'INACTIVE',
        sortOrder: sortOrder as number,
        isDeleted: isDeleted as boolean,
      })),
    });
    ({ storeId } = await prisma.store.create({
      data: {
        storeCode: `ST${n}`,
        bpCodeId,
        storeTypeCode: 'DIRECT',
        name: '상여 종류 점포',
        storeStatusCode: 'OPERATING',
      },
    }));
    const roleGroup = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    ({ adminAccountId: bmId } = await prisma.adminAccount.create({
      data: {
        loginId: `paybonus${n}`,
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
        name: '나상여',
        phone: `0108${n}`,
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
        startDate: day('2024-01-01'),
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        wageAmount: 10_000,
        weeklyHoliday: 'SUN',
        status: 'SIGNED',
        createdBy: bmId,
      },
    }));
    ({ payslipItemMasterId: bonusMasterId } =
      await prisma.payslipItemMaster.findUniqueOrThrow({
        where: { itemCode: 'BONUS' },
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
    // createBp 가 실패했으면(무작위 bpCode 가 기존 BP 와 겹침 등) 그 bpCode 의 코드는 남의 것이다
    if (bpCodeId !== undefined) {
      await prisma.codeItem.deleteMany({ where: { bpCode } });
      await deleteBps(prisma, { where: { bpCodeId } });
    }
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

  let month = 0;
  /** 명세서마다 다른 지난 달(2020-01 부터) — 같은 직원의 같은 기간 명세서는 하나뿐이다 */
  const ym = () =>
    `${2020 + Math.floor((month - 1) / 12)}-${String(((month - 1) % 12) + 1).padStart(2, '0')}`;
  /** 급여 기간이 지난 파트타이머 명세서 — 상여 아닌 지급 · 기본 공제 · 원천징수 줄(공제는 0 을 넣어 확정을 막지 않게) */
  const newPayslip = async (
    status: 'DRAFTING' | 'REVIEWING' | 'CONFIRMED' | 'SENT' = 'DRAFTING',
  ) => {
    month += 1;
    const start = day(`${ym()}-01`);
    const masters = await prisma.payslipItemMaster.findMany({
      where: {
        isActive: true,
        category: { in: ['EARNING', 'BASIC', 'WITHHOLDING'] },
        itemCode: { not: 'BONUS' },
      },
    });
    const { payslipId } = await prisma.payslip.create({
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
    });
    return payslipId;
  };
  const bonusRow = (
    payslipId: number,
    bonusTypeCode: string | null,
    adjustedAmount: number | null = null,
  ) => ({
    payslipId,
    itemCategory: 'EARNING' as const,
    payslipItemMasterId: bonusMasterId,
    itemName: bonusTypeCode ?? '상여',
    bonusTypeCode,
    adjustedAmount,
    isEntered: adjustedAmount !== null,
  });

  type Item = {
    payslipItemId: number;
    payslipItemMasterId: number;
    itemCode: string;
    itemName: string;
    isEntered: boolean;
    adjustedAmount: number | null;
    bonusTypeCode: string | null;
  };
  type Detail = {
    updatedAt: string;
    status: string;
    grossPayAmount: number;
    items: Item[];
    logs: { summary: string }[];
  };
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
  const detailOf = async (id: number) =>
    (await api('get', `/payslips/${id}`, 200)) as Detail;
  /** 상세의 줄을 임시저장 본문으로 — 화면처럼 모든 줄을 보낸다 */
  const itemsOf = (d: Detail) =>
    d.items.map((i) => ({
      payslipItemMasterId: i.payslipItemMasterId,
      amount: i.isEntered ? (i.adjustedAmount ?? 0) : null,
      ...(i.bonusTypeCode !== null && { bonusTypeCode: i.bonusTypeCode }),
    }));
  const saveBody = (d: Detail, items: object[]) => ({
    updatedAt: d.updatedAt,
    isPremiumApplied: true,
    isWithholdingApplied: false,
    items,
  });

  it('한 명세서에 상여 종류마다 한 줄 — 같은 종류 두 줄 · 종류 없는 줄 두 줄 · 상여 아닌 같은 항목 두 줄은 DB 가 막는다', async () => {
    const id = await newPayslip();
    await prisma.payslipItem.createMany({
      data: [
        bonusRow(id, 'PERFECT_ATTENDANCE'),
        bonusRow(id, 'INCENTIVE'),
        bonusRow(id, null),
      ],
    });
    const unique = expect.objectContaining({ code: 'P2002' }) as unknown;
    await expect(
      prisma.payslipItem.create({ data: bonusRow(id, 'INCENTIVE') }),
    ).rejects.toEqual(unique);
    await expect(
      prisma.payslipItem.create({ data: bonusRow(id, null) }),
    ).rejects.toEqual(unique);
    const meal = await prisma.payslipItemMaster.findUniqueOrThrow({
      where: { itemCode: 'MEAL_ALLOWANCE' },
    });
    await expect(
      prisma.payslipItem.create({
        data: {
          payslipId: id,
          itemCategory: 'EARNING',
          payslipItemMasterId: meal.payslipItemMasterId,
          itemName: '식대',
        },
      }),
    ).rejects.toEqual(unique);
    expect(
      await prisma.payslipItem.count({
        where: { payslipId: id, payslipItemMasterId: bonusMasterId },
      }),
    ).toBe(3);
  });

  it('상여 종류 목록 — 명세서 점포 BP 의 사용 중인 코드를 표시 순서대로, 상여 항목 id 와 함께', async () => {
    const id = await newPayslip();
    expect(await api('get', `/payslips/${id}/bonus-types`, 200)).toEqual({
      payslipItemMasterId: bonusMasterId,
      items: [
        { bonusTypeCode: 'PERFECT_ATTENDANCE', name: '만근상여' },
        { bonusTypeCode: 'INCENTIVE', name: '인센티브' },
      ],
    });
    await api('get', `/payslips/2147483647/bonus-types`, 404);
  });

  it('붙이기 · 금액 · 빼기는 임시저장으로, 빈 종류 있는 상여 줄은 금액 미입력 — 확정 422 · 검토 대기, 0 을 넣으면 확정된다', async () => {
    const id = await newPayslip();
    let d = await detailOf(id);
    expect(d.items.some((i) => i.itemCode === 'BONUS')).toBe(false);

    // 붙이기 — 만근상여 30,000 · 인센티브 빈 칸
    d = (await api(
      'put',
      `/payslips/${id}`,
      200,
      saveBody(d, [
        ...itemsOf(d),
        {
          payslipItemMasterId: bonusMasterId,
          bonusTypeCode: 'PERFECT_ATTENDANCE',
          amount: 30_000,
        },
        {
          payslipItemMasterId: bonusMasterId,
          bonusTypeCode: 'INCENTIVE',
          amount: null,
        },
      ]),
    )) as Detail;
    const bonuses = () =>
      d.items
        .filter((i) => i.itemCode === 'BONUS')
        .map((i) => [i.itemName, i.bonusTypeCode, i.adjustedAmount]);
    expect(bonuses()).toEqual([
      ['만근상여', 'PERFECT_ATTENDANCE', 30_000],
      ['인센티브', 'INCENTIVE', null],
    ]);
    expect(d.grossPayAmount).toBe(30_000);
    expect(d.logs[0].summary).toBe('상여 추가 만근상여 · 상여 추가 인센티브');

    // 사용 중지된 종류는 새로 붙이지 못한다
    await api(
      'put',
      `/payslips/${id}`,
      400,
      saveBody(d, [
        ...itemsOf(d),
        {
          payslipItemMasterId: bonusMasterId,
          bonusTypeCode: 'MANAGER_ALLOWANCE',
          amount: 1,
        },
      ]),
    );

    // 빈 인센티브 줄 — 확정 422, 목록 검토 대기(금액 미입력)
    const blocked = (await api('post', `/payslips/${id}/confirm`, 422, {
      updatedAt: d.updatedAt,
    })) as { code: string; items: { itemName: string }[] };
    expect(blocked.code).toBe('DEDUCTION_MISSING');
    expect(blocked.items.map((i) => i.itemName)).toEqual(['인센티브']);
    const list = (await api(
      'get',
      `/payslips?month=${ym()}&reviewPending=true`,
      200,
    )) as {
      items: { payslipId: number; pendingReviewReasons: string[] }[];
      reviewPendingCount: number;
    };
    expect(list.items).toEqual([
      expect.objectContaining({
        payslipId: id,
        pendingReviewReasons: ['DEDUCTION_MISSING'],
      }),
    ]);
    expect(list.reviewPendingCount).toBe(1);

    // 만근상여를 빼고 인센티브에 0 — 확정된다
    d = (await api(
      'put',
      `/payslips/${id}`,
      200,
      saveBody(
        d,
        itemsOf(d)
          .filter((i) => i.bonusTypeCode !== 'PERFECT_ATTENDANCE')
          .map((i) =>
            i.bonusTypeCode === 'INCENTIVE' ? { ...i, amount: 0 } : i,
          ),
      ),
    )) as Detail;
    expect(bonuses()).toEqual([['인센티브', 'INCENTIVE', 0]]);
    expect(d.logs[0].summary).toBe(
      '인센티브 미입력 → 0원 · 상여 삭제 만근상여',
    );
    const confirmed = (await api('post', `/payslips/${id}/confirm`, 200, {
      updatedAt: d.updatedAt,
    })) as Detail;
    expect(confirmed.status).toBe('CONFIRMED');
  });

  it('빈 옛 「상여」 줄(종류 없음)만 남은 검토 중 명세서는 금액 미입력이 아니다 — 검토 대기 아님, 확정 200(PAY-06 · PAY-21, 2026-12-10)', async () => {
    const id = await newPayslip('REVIEWING');
    // 배포 틈에 옛 인스턴스가 만든 초안처럼 — bonus_type_code NULL 인 빈 BONUS 줄
    await prisma.payslipItem.create({ data: bonusRow(id, null) });
    type List = {
      items: { payslipId: number; pendingReviewReasons: string[] }[];
      reviewPendingCount: number;
    };
    const pending = (await api(
      'get',
      `/payslips?month=${ym()}&reviewPending=true`,
      200,
    )) as List;
    expect(pending.items.map((i) => i.payslipId)).not.toContain(id);
    expect(pending.reviewPendingCount).toBe(0);
    const all = (await api('get', `/payslips?month=${ym()}`, 200)) as List;
    const row = all.items.find((i) => i.payslipId === id);
    expect(row).toBeDefined();
    expect(row!.pendingReviewReasons).not.toContain('DEDUCTION_MISSING');

    const d = await detailOf(id);
    expect(
      d.items.filter((i) => i.itemCode === 'BONUS').map((i) => i.isEntered),
    ).toEqual([false]);
    const confirmed = (await api('post', `/payslips/${id}/confirm`, 200, {
      updatedAt: d.updatedAt,
    })) as Detail;
    expect(confirmed.status).toBe('CONFIRMED');
  });

  it('배포 마이그레이션은 작성 중 · 검토 중 명세서의 종류 없는 미입력 옛 「상여」 줄만 지운다 — 금액 있는 옛 줄 · 종류 있는 줄 · 확정 · 발송은 그대로', async () => {
    const sql = readFileSync(
      join(
        __dirname,
        '../prisma/migrations/20261209135920_team3_payslip_bonus_types/migration.sql',
      ),
      'utf8',
    );
    // 이미 적용된 마이그레이션이라 지우기와 끝의 검사만 다시 돌린다 — 주석 줄을 빼고 DELETE 문과 DO $$ … $$ 블록을 꺼낸다
    const body = sql
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('--'))
      .join('\n');
    const del = /DELETE FROM "payslip_items"[\s\S]*?;/.exec(body)![0];
    const check = /DO \$\$[\s\S]*?\$\$;/.exec(body)![0];

    const statuses = ['DRAFTING', 'REVIEWING', 'CONFIRMED', 'SENT'] as const;
    const rows: Record<
      string,
      { empty: number; filled: number; typed: number }
    > = {};
    for (const status of statuses) {
      const id = await newPayslip(status);
      const make = async (code: string | null, amount: number | null) =>
        (await prisma.payslipItem.create({ data: bonusRow(id, code, amount) }))
          .payslipItemId;
      // 옛 줄은 명세서마다 한 줄이라 빈 옛 줄과 금액 있는 옛 줄은 다른 명세서에 둔다
      const other = await newPayslip(status);
      rows[status] = {
        empty: await make(null, null),
        filled: (
          await prisma.payslipItem.create({
            data: bonusRow(other, null, 50_000),
          })
        ).payslipItemId,
        typed: await make('INCENTIVE', null),
      };
    }
    // 지우기는 DB 전체를 보므로 트랜잭션 안에서 돌려 읽고 되돌린다 — 다른 시험의 행을 지우지 않게
    const rollback = new Error('rollback');
    let left: number[] = [];
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(del);
        await tx.$executeRawUnsafe(check);
        left = (
          await tx.payslipItem.findMany({
            where: {
              payslipItemId: {
                in: Object.values(rows).flatMap((r) => Object.values(r)),
              },
            },
            select: { payslipItemId: true },
          })
        ).map((r) => r.payslipItemId);
        throw rollback;
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
      });
    const kept = (status: string) =>
      Object.fromEntries(
        Object.entries(rows[status]).map(([k, v]) => [k, left.includes(v)]),
      );
    expect(kept('DRAFTING')).toEqual({
      empty: false,
      filled: true,
      typed: true,
    });
    expect(kept('REVIEWING')).toEqual({
      empty: false,
      filled: true,
      typed: true,
    });
    expect(kept('CONFIRMED')).toEqual({
      empty: true,
      filled: true,
      typed: true,
    });
    expect(kept('SENT')).toEqual({ empty: true, filled: true, typed: true });
  });
});
