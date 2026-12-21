import { InternalServerErrorException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { MyPayslipsService } from './my-payslips.service';
import { payslipInsurance, payslipInsuranceMany } from './payslip-insurance';

// 4대보험 가입 여부를 어느 계약에서 세는지는 payslip-insurance.spec 이 본다. 여기서는 기본으로 둘 다 가입(줄이 모두 보이는 예전
// 동작)이고, 미가입은 그 시험에서 바꾼다(WHALEERP-756)
jest.mock('./payslip-insurance', () => ({
  ...jest.requireActual<object>('./payslip-insurance'),
  payslipInsurance: jest.fn(),
  payslipInsuranceMany: jest.fn(),
}));
const BOTH_INSURED = {
  isHealthPensionInsured: true,
  isEmploymentInjuryInsured: true,
};
const insuranceOne = payslipInsurance as jest.Mock;
const insuranceMany = payslipInsuranceMany as jest.Mock;
beforeEach(() => {
  insuranceOne.mockReset().mockResolvedValue(BOTH_INSURED);
  insuranceMany.mockReset().mockResolvedValue(() => BOTH_INSURED);
});

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const NOW = new Date('2026-10-19T03:00:00.000Z');

const summary = (over: object = {}) => ({
  payslipId: 40,
  storeId: 5,
  periodStartDate: d('2026-09-01'),
  periodEndDate: d('2026-09-30'),
  employmentType: 'PART_TIME',
  status: 'SENT',
  grossPayAmount: 1_000_000,
  totalDeductionAmount: 33_000,
  netPayAmount: 967_000,
  createdAt: new Date('2026-10-01T00:00:00.000Z'),
  payslipLogs: [
    {
      payslipLogId: 12,
      logType: 'SEND',
      changedAt: new Date('2026-10-12T00:00:00.000Z'),
    },
    {
      payslipLogId: 11,
      logType: 'CANCEL_CONFIRMATION',
      changedAt: new Date('2026-10-11T00:00:00.000Z'),
    },
    {
      payslipLogId: 10,
      logType: 'SEND',
      changedAt: new Date('2026-10-10T00:00:00.000Z'),
    },
  ],
  ...over,
});

const item = {
  payslipItemId: 1,
  itemCategory: 'EARNING',
  itemName: '기본급',
  isTaxFree: false,
  calculatedAmount: 1_000_000,
  adjustedAmount: null,
  isEntered: true,
  workMinutes: 3_900,
  calculationText: '65.0시간 × 10,320원',
  payslipItemMaster: { itemCode: 'BASE_PAY' },
};

describe('MyPayslipsService', () => {
  let service: MyPayslipsService;
  let prisma: {
    payslip: { findMany: jest.Mock; findFirst: jest.Mock };
    store: { findMany: jest.Mock };
    publicHoliday: { findMany: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      // 일자별 근무 내역 비고의 공식 휴일(WHALEERP-825) — 기본은 없음
      publicHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      payslip: {
        findMany: jest.fn().mockResolvedValue([summary()]),
        findFirst: jest.fn().mockResolvedValue(
          summary({
            staffMemberId: 30,
            isWithholdingApplied: true,
            isPremiumApplied: true,
            payslipItems: [item],
            staffMember: { name: '유하람' },
            payslipWorkDays: [],
            payslipWorkWeeks: [],
          }),
        ),
      },
      store: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ storeId: 5, name: '웨일카페 강남역점' }]),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        MyPayslipsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(MyPayslipsService);
  });

  const firstArg = (mock: jest.Mock) =>
    (mock.mock.calls[0] as [Record<string, unknown>])[0];

  /** 발송된 것(발송 완료, 또는 보낸 뒤 확정 취소로 검토 중) · 본인 계정의 직원 레코드(재직 상태 무관 — 퇴직해도) · 만든 지 3년 안. */
  const MINE = {
    staffMember: { accountId: 3 },
    createdAt: { gt: new Date('2023-10-19T03:00:00.000Z') },
    OR: [{ status: 'SENT' }, { payslipLogs: { some: { logType: 'SEND' } } }],
  };

  const shown = {
    payslipId: 40,
    periodStartDate: '2026-09-01',
    periodEndDate: '2026-09-30',
    employmentType: 'PART_TIME',
    isSplit: false,
    status: 'SENT',
    correcting: false,
    grossPayAmount: 1_000_000,
    totalDeductionAmount: 33_000,
    netPayAmount: 967_000,
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    storeId: 5,
    storeName: '웨일카페 강남역점',
    sentAt: new Date('2026-10-12T00:00:00.000Z'),
    logs: [
      {
        payslipLogId: 12,
        logType: 'SEND',
        changedAt: new Date('2026-10-12T00:00:00.000Z'),
      },
      {
        payslipLogId: 11,
        logType: 'CANCEL_CONFIRMATION',
        changedAt: new Date('2026-10-11T00:00:00.000Z'),
      },
      {
        payslipLogId: 10,
        logType: 'SEND',
        changedAt: new Date('2026-10-10T00:00:00.000Z'),
      },
    ],
  };

  describe('list', () => {
    const stores = [
      { storeId: 5, name: '웨일카페 강남역점' },
      { storeId: 6, name: '웨일카페 홍대점' },
      { storeId: 7, name: '웨일베이커리 합정점' },
    ];
    const sent = (payslipLogId: number, at: string) => ({
      payslipLogId,
      logType: 'SEND',
      changedAt: new Date(at),
    });
    const ids = (r: { items: { payslipId: number }[] }) =>
      r.items.map((p) => p.payslipId);

    beforeEach(() => prisma.store.findMany.mockResolvedValue(stores));

    it('발송된 본인 명세서만, 보존 기간(3년) 안에서 — 퇴직 여부는 보지 않는다', async () => {
      await service.list(3, {}, NOW);
      expect(firstArg(prisma.payslip.findMany).where).toEqual(MINE);
    });

    it('3년 경계는 같은 시각까지 — 2월 29일은 setUTCFullYear 규칙(3월 1일)', async () => {
      await service.list(3, {}, new Date('2028-02-29T00:00:00.000Z'));
      expect(
        (firstArg(prisma.payslip.findMany).where as typeof MINE).createdAt,
      ).toEqual({ gt: new Date('2025-03-01T00:00:00.000Z') });
    });

    it('처리 이력은 발송 · 확정 취소만, 최근 것이 위', async () => {
      await service.list(3, {}, NOW);
      const select = firstArg(prisma.payslip.findMany).select as Record<
        string,
        unknown
      >;
      expect(select.payslipLogs).toEqual({
        where: { logType: { in: ['SEND', 'CANCEL_CONFIRMATION'] } },
        orderBy: [{ changedAt: 'desc' }, { payslipLogId: 'desc' }],
        select: { payslipLogId: true, logType: true, changedAt: true },
      });
    });

    it('목록 줄은 항목 없이 금액 · 근무지 · 받은 날(가장 최근 발송) · 이력을 담는다', async () => {
      expect((await service.list(3, {}, NOW)).items).toEqual([shown]);
    });

    it('급여 기간 최신순, 같은 달이면 받은 날 최신순 — 다시 보낸 지난달 명세서는 이번 달 아래, 같으면 id 큰 것이 위, 발송 이력이 없으면 그 달 맨 아래', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        summary({
          payslipId: 1,
          payslipLogs: [sent(1, '2026-09-05T01:00:00Z')],
        }),
        summary({
          payslipId: 2,
          periodStartDate: d('2026-07-01'),
          payslipLogs: [
            sent(3, '2026-09-20T01:00:00Z'),
            sent(2, '2026-08-03T01:00:00Z'),
          ],
        }),
        summary({
          payslipId: 3,
          payslipLogs: [sent(4, '2026-09-05T01:00:00Z')],
        }),
        summary({ payslipId: 4, payslipLogs: [] }),
      ]);
      expect(ids(await service.list(3, {}, NOW))).toEqual([3, 1, 4, 2]);
    });

    it('같은 달 같은 날(한국 날짜) 받은 나눈 두 장은 기간이 늦은 장이 위, 한 장만 나중에 다시 보내면 그 장이 위 — 나눈 장은 isSplit(PAY-25)', async () => {
      const pt = summary({
        payslipId: 10,
        periodStartDate: d('2026-09-01'),
        periodEndDate: d('2026-09-06'),
        payslipLogs: [sent(10, '2026-10-05T01:00:00Z')],
      });
      const ft = summary({
        payslipId: 9,
        periodStartDate: d('2026-09-07'),
        periodEndDate: d('2026-09-30'),
        employmentType: 'FULL_TIME',
        // 같은 한국 날짜 · 더 이른 시각
        payslipLogs: [sent(9, '2026-10-05T00:30:00Z')],
      });
      prisma.payslip.findMany.mockResolvedValue([pt, ft]);
      const result = await service.list(3, {}, NOW);
      expect(ids(result)).toEqual([9, 10]);
      expect(result.items.map((p) => p.isSplit)).toEqual([true, true]);

      prisma.payslip.findMany.mockResolvedValue([
        { ...pt, payslipLogs: [sent(11, '2026-10-08T01:00:00Z')] },
        ft,
      ]);
      expect(ids(await service.list(3, {}, NOW))).toEqual([10, 9]);
    });

    it('이번 달 합계는 한국 시간 이번 달에 받은 것 모두 — 근무지 · 필터와 관계없다', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        // 10월 1일 0시 30분(한국) 발송 — UTC 로는 9월 30일이지만 10월에 받았다
        summary({
          payslipId: 1,
          storeId: 5,
          netPayAmount: 844_430,
          payslipLogs: [sent(1, '2026-09-30T15:30:00Z')],
        }),
        summary({
          payslipId: 2,
          storeId: 6,
          netPayAmount: 312_000,
          payslipLogs: [sent(2, '2026-10-05T01:00:00Z')],
        }),
        summary({
          payslipId: 3,
          storeId: 6,
          netPayAmount: 100_000,
          payslipLogs: [sent(3, '2026-10-02T01:00:00Z')],
        }),
        // 9월 30일 23시(한국) — 9월에 받았다
        summary({
          payslipId: 4,
          storeId: 7,
          netPayAmount: 999_999,
          payslipLogs: [sent(4, '2026-09-30T14:00:00Z')],
        }),
      ]);
      const result = await service.list(3, { storeId: 7, year: 2025 }, NOW);
      expect(result.thisMonth).toEqual({
        month: '2026-10',
        count: 3,
        totalNetPayAmount: 1_256_430,
        storeNames: ['웨일카페 홍대점', '웨일카페 강남역점'],
      });
    });

    it('이번 달 점포 이름은 최근에 받은 것부터 — 목록이 급여 기간순이어도 다시 보낸 지난달분의 점포가 앞', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        summary({
          payslipId: 1,
          storeId: 5,
          periodStartDate: d('2026-10-01'),
          payslipLogs: [sent(1, '2026-10-05T01:00:00Z')],
        }),
        summary({
          payslipId: 2,
          storeId: 6,
          periodStartDate: d('2026-08-01'),
          payslipLogs: [sent(2, '2026-10-15T01:00:00Z')],
        }),
      ]);
      const result = await service.list(3, {}, NOW);
      expect(ids(result)).toEqual([1, 2]);
      expect(result.thisMonth.storeNames).toEqual([
        '웨일카페 홍대점',
        '웨일카페 강남역점',
      ]);
    });

    it('이번 달에 받은 것이 없으면 0건 · 0원', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        summary({ payslipLogs: [sent(1, '2026-09-10T01:00:00Z')] }),
      ]);
      expect((await service.list(3, {}, NOW)).thisMonth).toEqual({
        month: '2026-10',
        count: 0,
        totalNetPayAmount: 0,
        storeNames: [],
      });
    });

    it('점포 목록은 받은 적이 있는 곳 모두(필터 전), 이름순', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        summary({ payslipId: 1, storeId: 6 }),
        summary({ payslipId: 2, storeId: 7 }),
        summary({ payslipId: 3, storeId: 5 }),
        summary({ payslipId: 4, storeId: 6 }),
      ]);
      expect((await service.list(3, { storeId: 5 }, NOW)).stores).toEqual([
        { storeId: 7, storeName: '웨일베이커리 합정점' },
        { storeId: 5, storeName: '웨일카페 강남역점' },
        { storeId: 6, storeName: '웨일카페 홍대점' },
      ]);
    });

    it('점포 · 연도(급여 기간 기준)로 목록만 거른다 — 2025년 12월분을 2026년 1월에 받아도 2025년', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        summary({
          payslipId: 1,
          storeId: 5,
          periodStartDate: d('2025-12-01'),
          payslipLogs: [sent(1, '2026-01-10T01:00:00Z')],
        }),
        summary({
          payslipId: 2,
          storeId: 6,
          periodStartDate: d('2025-11-01'),
          payslipLogs: [sent(2, '2025-12-10T01:00:00Z')],
        }),
        summary({
          payslipId: 3,
          storeId: 5,
          periodStartDate: d('2026-01-01'),
          payslipLogs: [sent(3, '2026-02-10T01:00:00Z')],
        }),
      ]);
      expect(ids(await service.list(3, { year: 2025 }, NOW))).toEqual([1, 2]);
      expect(ids(await service.list(3, { storeId: 5 }, NOW))).toEqual([3, 1]);
      expect(
        ids(await service.list(3, { storeId: 5, year: 2026 }, NOW)),
      ).toEqual([3]);
      expect(ids(await service.list(3, { storeId: 9 }, NOW))).toEqual([]);
    });

    it('명세서가 없으면 점포를 묻지 않고 빈 목록', async () => {
      prisma.payslip.findMany.mockResolvedValue([]);
      await expect(service.list(3, {}, NOW)).resolves.toEqual({
        thisMonth: {
          month: '2026-10',
          count: 0,
          totalNetPayAmount: 0,
          storeNames: [],
        },
        stores: [],
        items: [],
      });
      expect(prisma.store.findMany).not.toHaveBeenCalled();
    });

    it('보낸 뒤 확정을 취소한 명세서는 목록에 남기고 검토 중으로 — 금액은 싣지 않고 이번 달 합계에서 뺀다', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        summary({ payslipId: 1, status: 'REVIEWING' }),
        summary({ payslipId: 2 }),
      ]);
      const result = await service.list(3, {}, NOW);
      expect(result.items.map((p) => [p.payslipId, p.correcting])).toEqual([
        [2, false],
        [1, true],
      ]);
      expect(result.items[1]).toMatchObject({
        status: 'REVIEWING',
        grossPayAmount: null,
        totalDeductionAmount: null,
        netPayAmount: null,
        sentAt: new Date('2026-10-12T00:00:00.000Z'),
      });
      expect(result.thisMonth).toMatchObject({
        count: 1,
        totalNetPayAmount: 967_000,
      });
    });

    it('점포를 찾지 못하면 500', async () => {
      prisma.store.findMany.mockResolvedValue([]);
      await expect(service.list(3, {}, NOW)).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });
  });

  describe('findOne', () => {
    it('목록과 같은 조건 안에서 찾는다 — 남의 것 · 발송 전 · 3년 지난 것은 null', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(service.findOne(3, 40, NOW)).resolves.toBeNull();
      expect(firstArg(prisma.payslip.findFirst).where).toEqual({
        payslipId: 40,
        ...MINE,
      });
    });

    it('항목은 급여 항목 순서로, 항목 코드를 붙여 담는다 — 시간 · 계산식도(WHALEERP-755)', async () => {
      await expect(service.findOne(3, 40, NOW)).resolves.toEqual({
        ...shown,
        isWithholdingApplied: true,
        isPremiumApplied: true,
        isHealthPensionInsured: true,
        isEmploymentInjuryInsured: true,
        items: [
          {
            payslipItemId: 1,
            itemCategory: 'EARNING',
            itemCode: 'BASE_PAY',
            itemName: '기본급',
            isTaxFree: false,
            calculatedAmount: 1_000_000,
            adjustedAmount: null,
            isEntered: true,
            workMinutes: 3_900,
            calculationText: '65.0시간 × 10,320원',
          },
        ],
        // 저장된 주 줄이 없다(정직원 · 옛 명세서 · 미계산)
        workBreakdown: null,
      });
      const select = firstArg(prisma.payslip.findFirst).select as Record<
        string,
        { orderBy?: unknown; select?: unknown }
      >;
      expect(select.payslipItems.select).toMatchObject({
        workMinutes: true,
        calculationText: true,
      });
      expect(select.isPremiumApplied).toBe(true);
      expect(select.payslipItems.orderBy).toEqual([
        { payslipItemMaster: { sortOrder: 'asc' } },
        { payslipItemId: 'asc' },
      ]);
    });

    it('가산을 끈 발송 명세서는 isPremiumApplied false — 앱 · PDF 가 지급 아래 안내 문장을 보인다(PAY-05, WHALEERP-813)', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        summary({
          staffMemberId: 30,
          isWithholdingApplied: true,
          isPremiumApplied: false,
          payslipItems: [item],
          staffMember: { name: '유하람' },
          payslipWorkDays: [],
          payslipWorkWeeks: [],
        }),
      );
      await expect(service.findOne(3, 40, NOW)).resolves.toMatchObject({
        correcting: false,
        isPremiumApplied: false,
      });
    });
  });

  describe('findOne — 일자별 근무 내역(WHALEERP-794)', () => {
    // 9/7(월) 6시간 30분(연장 1시간) · 10,000원 — 기본분 55,000 + 연장분 15,000. 그 주 주휴 330 ÷ 5 = 66분 → 11,000
    const rows = {
      payslipWorkDays: [
        {
          workDate: d('2026-09-07'),
          workedMinutes: 390,
          overtimeMinutes: 60,
          hourlyWage: 10_000,
          baseAmount: 55_000,
          overtimeAmount: 15_000,
          amount: 70_000,
        },
      ],
      payslipWorkWeeks: [
        {
          weekStartDate: d('2026-09-07'),
          workedMinutes: 390,
          priorMonthOvertimeMinutes: 0,
          priorMonthOvertimeHourlyWage: null,
          priorMonthOvertimeAmount: 0,
          weeklyHolidayStatus: 'PAID',
          priorMonthWorkedMinutes: 0,
          weeklyHolidayBaseMinutes: 330,
          weeklyHolidayHourlyWage: 10_000,
          weeklyHolidayAmount: 11_000,
        },
      ],
    };
    const earning = (itemCode: string, calculatedAmount: number) => ({
      ...item,
      itemName: itemCode,
      calculatedAmount,
      payslipItemMaster: { itemCode },
    });
    const found = (over: object = {}) =>
      summary({
        staffMemberId: 30,
        isWithholdingApplied: true,
        payslipItems: [
          earning('BASE_PAY', 55_000),
          earning('WEEKLY_HOLIDAY_PAY', 11_000),
          earning('OVERTIME_PAY', 15_000),
        ],
        staffMember: { name: '유하람' },
        ...rows,
        ...over,
      });

    it('발송된 명세서는 관리자와 같은 모양 · 같은 저장값으로 싣는다', async () => {
      prisma.payslip.findFirst.mockResolvedValue(found());
      const r = await service.findOne(3, 40, NOW);
      expect(r!.workBreakdown).toEqual({
        weeks: [
          {
            ...rows.payslipWorkWeeks[0],
            weekStartDate: '2026-09-07',
            days: [
              {
                ...rows.payslipWorkDays[0],
                workDate: '2026-09-07',
                weekday: 'MON',
              },
            ],
            amount: 70_000,
            weeklyHolidayMinutes: 66,
            totalAmount: 81_000,
          },
        ],
        totalAmount: 81_000,
        isDifferentFromItems: false,
        holidays: [],
      });
      const select = firstArg(prisma.payslip.findFirst).select as Record<
        string,
        { orderBy?: unknown }
      >;
      expect(select.payslipWorkDays.orderBy).toEqual({ workDate: 'asc' });
      expect(select.payslipWorkWeeks.orderBy).toEqual({
        weekStartDate: 'asc',
      });
    });

    it('급여 기간 안의 공식 휴일을 holidays 로 싣는다 — 비고의 「공휴일 · 이름」(WHALEERP-825)', async () => {
      prisma.payslip.findFirst.mockResolvedValue(found());
      // 기간(9/1 ~ 9/30) 밖 휴일이 섞여 와도 거른다
      prisma.publicHoliday.findMany.mockResolvedValue([
        { holidayDate: d('2026-09-25'), name: '추석' },
        { holidayDate: d('2026-10-03'), name: '개천절' },
      ]);
      const r = await service.findOne(3, 40, NOW);
      expect(r!.workBreakdown!.holidays).toEqual([
        { date: '2026-09-25', name: '추석' },
      ]);
      expect(prisma.publicHoliday.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            holidayDate: { gte: d('2026-09-01'), lte: d('2026-09-30') },
          },
        }),
      );
    });

    it('검토 중(확정 취소)이면 null — items 가 빈 목록인 것과 같이(PAY-20)', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        found({ status: 'REVIEWING' }),
      );
      await expect(service.findOne(3, 40, NOW)).resolves.toMatchObject({
        correcting: true,
        items: [],
        workBreakdown: null,
      });
    });
  });

  describe('findOne — 검토 중', () => {
    it('4대보험 가입 여부를 그 명세서의 직원 레코드 · 급여 기간으로 세어 싣는다 — 앱이 공제 줄을 보이고 감춘다(WHALEERP-756)', async () => {
      insuranceOne.mockResolvedValue({
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
      });
      await expect(service.findOne(3, 40, NOW)).resolves.toMatchObject({
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
      });
      expect(insuranceOne).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          staffMemberId: 30,
          periodStartDate: d('2026-09-01'),
        }),
      );
    });

    it('보낸 뒤 확정을 취소해 고치는 중이면 금액 · 항목 없이 준다 — 고치는 중인 값을 보이지 않게', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        summary({
          status: 'CONFIRMED',
          isWithholdingApplied: true,
          isPremiumApplied: false,
          payslipItems: [item],
          staffMember: { name: '유하람' },
        }),
      );
      // 가산 적용 값도 항목처럼 싣지 않는다 — 키는 두고 null(PAY-20, WHALEERP-813)
      await expect(service.findOne(3, 40, NOW)).resolves.toMatchObject({
        status: 'CONFIRMED',
        correcting: true,
        netPayAmount: null,
        isPremiumApplied: null,
        items: [],
      });
    });
  });

  describe('document (PDF 내보내기)', () => {
    it('상세와 같은 조건 · 같은 값에 직원 이름을 더한다 — 상세 응답에는 이름을 싣지 않는다', async () => {
      const found = await service.document(3, 40, NOW);
      expect(found!.staffName).toBe('유하람');
      expect(found!.detail).toEqual(await service.findOne(3, 40, NOW));
      expect(found!.detail).not.toHaveProperty('staffMember');
      expect(firstArg(prisma.payslip.findFirst).where).toEqual({
        payslipId: 40,
        ...MINE,
      });
    });

    it('없거나 볼 수 없는 명세서면 null', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(service.document(3, 40, NOW)).resolves.toBeNull();
    });
  });
});
