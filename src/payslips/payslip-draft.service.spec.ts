import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  attendanceReviewReasons,
  NO_ATTENDANCE_DETAIL,
} from './payslip-attendance-reasons';
import { calculatePayslip } from './payslip-calculation';
import { payslipInsurance } from './payslip-insurance';
import { employmentBoundaries } from './payslip-split';
import { PayslipDraftService } from './payslip-draft.service';
import { workBreakdownRows } from './payslip-shared';
import type { PayBreakdown } from './pay-calculation';
import { HQ_SHARING_CONSENTED } from '../admin-scope/hq-sharing';

// 금액 계산(WHALEERP-227)은 pay-calculation.spec 이 본다. 여기서는 계산값이 항목 · 합계로 옮겨지는지만 본다 — 기본은 계산할 수 없음.
jest.mock('./payslip-calculation', () => ({
  ...jest.requireActual<object>('./payslip-calculation'),
  calculatePayslip: jest.fn(),
}));
const calculate = calculatePayslip as jest.Mock;
// 출퇴근 검토 대기 사유(WHALEERP-229)는 payslip-attendance-reasons.spec 이 본다. 여기서는 사유가 명세서에 붙는 순서만 본다.
jest.mock('./payslip-attendance-reasons', () => ({
  ...jest.requireActual<object>('./payslip-attendance-reasons'),
  attendanceReviewReasons: jest.fn(),
  // 고용형태가 섞인 경우는 payslip-attendance-reasons.spec · pay-calculation.spec 이 본다
  contractsEmploymentMixed: () => Promise.resolve(false),
}));
const attendanceReasons = attendanceReviewReasons as jest.Mock;
// 고용 형태 경계(employmentBoundaries — 앞 · 뒤 날이 다른 형태)는 payslip-split.spec, 재계약 달의 경계 · 계산은 payslip-split-renewal.spec
// 이 본다 — 기본은 경계 없음(PAY-25). 구간 나누기(splitSegments)는 흉내 내지 않고 실제 함수다
jest.mock('./payslip-split', () => ({
  ...jest.requireActual<object>('./payslip-split'),
  employmentBoundaries: jest.fn(),
}));
const boundaries = employmentBoundaries as jest.Mock;
const NO_BOUNDARY = { leadingBoundary: false, trailingBoundary: false };
// 4대보험 가입(3.3% 를 켤 수 없음, PAY-03)은 payslip-insurance.spec 이 어느 계약에서 세는지 본다 — 기본은 미가입
jest.mock('./payslip-insurance', () => ({
  ...jest.requireActual<object>('./payslip-insurance'),
  payslipInsurance: jest.fn(),
}));
const insurance = payslipInsurance as jest.Mock;
const NOT_INSURED = {
  isHealthPensionInsured: false,
  isEmploymentInjuryInsured: false,
};
const NOTHING = {
  basePay: null,
  weeklyHolidayPay: null,
  overtimePay: null,
  workedMinutes: 0,
  overtimeMinutes: 0,
  weeklyHolidayWeeks: 0,
  basis: {
    basePay: { minutes: null, text: null },
    weeklyHolidayPay: { minutes: null, text: null },
    overtimePay: { minutes: null, text: null },
  },
  breakdown: null,
};

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** 파트타이머 일자별 근무 내역(WHALEERP-794) — 하루 · 한 주 */
const BREAKDOWN: PayBreakdown = {
  days: [
    {
      workDate: '2026-10-05',
      workedMinutes: 300,
      overtimeMinutes: 0,
      hourlyWage: 10_000,
      baseAmount: 50_000,
      overtimeAmount: 0,
      amount: 50_000,
    },
  ],
  weeks: [
    {
      weekStartDate: '2026-10-05',
      workedMinutes: 300,
      priorMonthOvertimeMinutes: 0,
      priorMonthOvertimeHourlyWage: null,
      priorMonthOvertimeAmount: 0,
      weeklyHolidayStatus: 'UNDER_15_HOURS',
      priorMonthWorkedMinutes: 0,
      weeklyHolidayBaseMinutes: 0,
      weeklyHolidayHourlyWage: null,
      weeklyHolidayAmount: 0,
    },
  ],
};

/** 근로계약의 식대 · 자가운전보조금 · 육아수당 칸이 빈 계약(ContractAllowances) — 구간 나누기가 읽는 시작 · 끝 칸도(기간 내내 효력) */
const NO_ALLOWANCES = {
  mealAllowanceAmount: null,
  carAllowanceAmount: null,
  childcareAllowanceAmount: null,
  startDate: null,
  endDate: null,
  status: 'SIGNED',
  contractStatusHistories: [],
};

const staff = (over: object = {}) => ({
  staffMemberId: 30,
  storeId: 5,
  name: '서지안',
  employmentType: 'FULL_TIME',
  retiredDate: null,
  contracts: [{ contractId: 7, employmentType: 'PART_TIME', ...NO_ALLOWANCES }],
  payslips: [],
  ...over,
});

const MASTERS = [
  {
    payslipItemMasterId: 1,
    itemCode: 'BASE_PAY',
    name: '기본급',
    category: 'EARNING',
    isTaxFree: false,
  },
  {
    payslipItemMasterId: 9,
    itemCode: 'MEAL_ALLOWANCE',
    name: '식대',
    category: 'EARNING',
    isTaxFree: true,
  },
  {
    payslipItemMasterId: 12,
    itemCode: 'NATIONAL_PENSION',
    name: '국민연금',
    category: 'BASIC',
    isTaxFree: false,
  },
  {
    payslipItemMasterId: 28,
    itemCode: 'BUSINESS_INCOME_TAX',
    name: '사업소득세(3%)',
    category: 'WITHHOLDING',
    isTaxFree: false,
  },
];

/** pg 어댑터 모양의 P2002 — 제약 이름(index)은 driverAdapterError.cause.constraint 에 담긴다 */
const uniqueViolation = (
  constraint: { index?: string; fields?: string[] } = {
    index: 'payslips_staff_member_id_period_start_date_period_end_date_key',
  },
) =>
  new Prisma.PrismaClientKnownRequestError('unique', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { driverAdapterError: { cause: { constraint } } },
  });
/** 일자별 근무 내역의 (payslip_id, work_date) 키 위반 — 명세서 중복이 아니다 */
const workDayViolation = () =>
  uniqueViolation({ index: 'payslip_work_days_payslip_id_work_date_key' });

describe('PayslipDraftService', () => {
  let service: PayslipDraftService;
  let scope: { getManageableStores: jest.Mock };
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    staffMember: { findMany: jest.Mock; findUniqueOrThrow: jest.Mock };
    attendanceRecord: { findMany: jest.Mock; groupBy: jest.Mock };
    payslipItemMaster: { findMany: jest.Mock };
    payslip: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock };
    store: { findMany: jest.Mock };
  };

  beforeEach(async () => {
    calculate.mockReset().mockResolvedValue(NOTHING);
    boundaries.mockReset().mockResolvedValue(NO_BOUNDARY);
    insurance.mockReset().mockResolvedValue(NOT_INSURED);
    attendanceReasons.mockReset().mockResolvedValue([]);
    scope = {
      getManageableStores: jest.fn().mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [
          { storeId: 5, storeTypeCode: 'DIRECT' },
          { storeId: 6, storeTypeCode: 'FRANCHISE' },
        ],
      }),
    };
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      // 트랜잭션 안의 직원 행 잠금(SELECT … FOR UPDATE)
      $queryRaw: jest.fn().mockResolvedValue([]),
      staffMember: {
        findMany: jest.fn().mockResolvedValue([staff()]),
        // 세 수당 일할(PAY-24, 결정 기록 17)의 재직 역일 — 기본은 입사일 · 퇴직일 없음
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ hiredDate: null, retiredDate: null }),
      },
      attendanceRecord: {
        findMany: jest.fn().mockResolvedValue([{ staffMemberId: 30 }]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      payslipItemMaster: { findMany: jest.fn().mockResolvedValue(MASTERS) },
      payslip: {
        findFirst: jest.fn().mockResolvedValue(null),
        // 트랜잭션 안에서 다시 보는 그 달 장 — 기본은 없음
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ payslipId: 100 }),
      },
      store: {
        findMany: jest.fn().mockResolvedValue([
          { storeId: 5, name: '모리커피 서초점', isHq: false },
          // 본사 점포 — 화면은 「[본사] 상호」로 보인다
          { storeId: 6, name: '모리커피 청담점', isHq: true },
        ]),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        PayslipDraftService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminScopeService, useValue: scope },
      ],
    }).compile();
    service = module.get(PayslipDraftService);
  });

  const staffWhere = () =>
    (prisma.staffMember.findMany.mock.calls as unknown[][])[0][0] as {
      where: { AND: Prisma.StaffMemberWhereInput[] };
      select: {
        contracts: { where: Prisma.ContractWhereInput; orderBy: unknown };
        payslips: { where: Prisma.PayslipWhereInput };
      };
    };
  const created = () =>
    (prisma.payslip.create.mock.calls as unknown[][])[0][0] as {
      data: Record<string, unknown> & {
        payslipItems: { createMany: { data: Record<string, unknown>[] } };
        payslipReviewReasons: {
          createMany: { data: Record<string, unknown>[] };
        };
        payslipLogs: { create: Record<string, unknown> };
      };
    };

  describe('candidates', () => {
    it('관리자 계정이 사용 중이 아니면 null', async () => {
      scope.getManageableStores.mockResolvedValue(null);
      expect(await service.candidates(9, '2026-10')).toBeNull();
    });

    it('관리 범위가 비면 직원을 읽지 않고 빈 목록', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'FM',
        stores: [],
      });
      expect(await service.candidates(9, '2026-10')).toEqual({
        periodStartDate: '2026-10-01',
        periodEndDate: '2026-10-31',
        items: [],
      });
      expect(prisma.staffMember.findMany).not.toHaveBeenCalled();
    });

    it('급여 기간은 그 달 1일 ~ 말일이고, 유효한 계약 · 이미 있는 명세서 · 출퇴근 기록을 함께 준다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff(),
        staff({
          staffMemberId: 31,
          storeId: 6,
          name: '이도윤',
          retiredDate: d('2026-02-14'),
          contracts: [],
          payslips: [{ payslipId: 55 }],
        }),
      ]);
      const result = await service.candidates(9, '2026-02');
      expect(result).toEqual({
        periodStartDate: '2026-02-01',
        periodEndDate: '2026-02-28',
        items: [
          {
            staffMemberId: 30,
            staffName: '서지안',
            storeId: 5,
            storeName: '모리커피 서초점',
            storeIsHq: false,
            employmentType: 'PART_TIME',
            contractId: 7,
            payslipId: null,
            hasAttendance: true,
            retiredDate: null,
            // 만들 장 — 고용 형태가 바뀌지 않은 달은 그 달 전체 한 장(PAY-25)
            segments: [
              {
                periodStartDate: '2026-02-01',
                periodEndDate: '2026-02-28',
                employmentType: 'PART_TIME',
                contractId: 7,
              },
            ],
          },
          {
            staffMemberId: 31,
            staffName: '이도윤',
            storeId: 6,
            storeName: '모리커피 청담점',
            storeIsHq: true,
            employmentType: 'FULL_TIME',
            contractId: null,
            payslipId: 55,
            hasAttendance: false,
            // 퇴직일(YYYY-MM-DD) — 화면이 「퇴직 · 퇴직 예정」을 보인다(WHALEERP-764)
            retiredDate: '2026-02-14',
            segments: [],
          },
        ],
      });
    });

    it('유효한 계약은 체결 완료이거나 체결 완료에서 종료된 것이고 급여 기간과 겹치는 것, 가장 늦게 시작한 것부터 — 종료된 계약은 종료 처리한 날까지(api #150 · #152 리뷰)', async () => {
      await service.candidates(9, '2026-10');
      const { contracts } = staffWhere().select;
      expect(contracts.where).toEqual({
        startDate: { lte: d('2026-10-31') },
        // 급여 기간 시작 전에 퇴직한 레코드는 빠진다 — 말일 퇴직의 계약을 다음 날 0시에 닫아도 다음 달에 잡히지 않게(WHALEERP-820)
        staffMember: {
          OR: [
            { retiredDate: null },
            { retiredDate: { gte: d('2026-10-01') } },
          ],
        },
        OR: [
          {
            status: 'SIGNED',
            OR: [{ endDate: { gte: d('2026-10-01') } }, { endDate: null }],
          },
          {
            status: 'ENDED',
            OR: [{ endDate: { gte: d('2026-10-01') } }, { endDate: null }],
            // 종료일과 종료 처리한 날 가운데 이른 쪽이 끝 — 대체로 닫힌 계약은 원래 종료일이 남아 있다. 급여 기간 시작(한국 0시)
            // 뒤에 체결 완료에서 종료됐으면 그달에 효력이 있었다
            contractStatusHistories: {
              some: {
                fromStatus: 'SIGNED',
                toStatus: 'ENDED',
                changedAt: { gte: new Date('2026-09-30T15:00:00Z') },
              },
            },
          },
        ],
      });
      expect(contracts.orderBy).toEqual([
        { startDate: 'desc' },
        { contractId: 'desc' },
      ]);
    });

    it('직원 레코드의 퇴직일을 읽는다(WHALEERP-764)', async () => {
      await service.candidates(9, '2026-10');
      expect(
        (staffWhere().select as unknown as Record<string, unknown>).retiredDate,
      ).toBe(true);
    });

    it('이미 있는 명세서는 목록과 같이 급여 기간 시작일이 그 달인 것이다', async () => {
      await service.candidates(9, '2026-10');
      expect(staffWhere().select.payslips.where).toEqual({
        periodStartDate: { gte: d('2026-10-01'), lt: d('2026-11-01') },
      });
    });

    it('재직 중이거나, 그 달 유효한 계약 · 명세서가 있는 직원만 — 오래전 퇴직자는 빠진다', async () => {
      await service.candidates(9, '2026-10');
      expect(staffWhere().where.AND).toContainEqual({
        OR: [
          { employmentStatus: 'EMPLOYED' },
          {
            contracts: {
              some: expect.objectContaining({
                OR: expect.any(Array) as unknown,
              }) as unknown,
            },
          },
          { payslips: { some: expect.any(Object) as unknown } },
        ],
      });
    });

    it('본사 역할에게 가맹 점포는 본사 제공 동의한 직원만 — 동의 없는 직원은 작성 대상에서 빠진다', async () => {
      await service.candidates(9, '2026-10');
      expect(staffWhere().where.AND[0]).toEqual({
        OR: [
          { storeId: { in: [5] } },
          {
            storeId: { in: [6] },
            account: HQ_SHARING_CONSENTED.account,
          },
        ],
      });
    });

    it('본사 역할에게 폐점한 가맹 점포는 동의한 직원도 작성 대상에서 빠진다 — 그 점포뿐이면 아무도 없다(ATT-30 v227)', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [
          { storeId: 5, storeTypeCode: 'DIRECT', storeStatusCode: 'OPERATING' },
          {
            storeId: 6,
            storeTypeCode: 'FRANCHISE',
            storeStatusCode: 'OPERATING',
          },
          { storeId: 7, storeTypeCode: 'FRANCHISE', storeStatusCode: 'CLOSED' },
        ],
      });
      await service.candidates(9, '2026-10');
      expect(staffWhere().where.AND[0]).toEqual({
        OR: [
          { storeId: { in: [5] } },
          {
            storeId: { in: [6] },
            account: HQ_SHARING_CONSENTED.account,
          },
        ],
      });
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [
          { storeId: 7, storeTypeCode: 'FRANCHISE', storeStatusCode: 'CLOSED' },
        ],
      });
      await service.candidates(9, '2026-10');
      expect(
        (
          prisma.staffMember.findMany.mock.calls.at(-1) as [
            { where: { AND: unknown[] } },
          ]
        )[0].where.AND[0],
      ).toEqual({ OR: [] });
    });

    it('가맹 역할은 관리 범위 전체를 가리지 않는다', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'FM',
        stores: [{ storeId: 6, storeTypeCode: 'FRANCHISE' }],
      });
      await service.candidates(9, '2026-10');
      expect(staffWhere().where.AND[0]).toEqual({
        OR: [{ storeId: { in: [6] } }],
      });
    });

    it('출퇴근 기록은 한국 시간 그 달 1일 0시부터 다음 달 1일 0시 전까지 본다', async () => {
      await service.candidates(9, '2026-10');
      expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith({
        where: {
          staffMemberId: { in: [30] },
          recordedAt: {
            gte: new Date('2026-09-30T15:00:00.000Z'),
            lt: new Date('2026-10-31T15:00:00.000Z'),
          },
        },
        distinct: ['staffMemberId'],
        select: { staffMemberId: true },
      });
    });
  });

  describe('create', () => {
    it('관리자 계정이 사용 중이 아니면 null', async () => {
      scope.getManageableStores.mockResolvedValue(null);
      expect(await service.create(9, 30, '2026-10')).toBeNull();
      expect(prisma.payslip.create).not.toHaveBeenCalled();
    });

    it('관리 범위 밖 · 가려지는 · 없는 직원은 404', async () => {
      prisma.staffMember.findMany.mockResolvedValue([]);
      await expect(service.create(9, 30, '2026-10')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      // 직원 하나만 찾을 때는 재직 · 계약 조건으로 거르지 않는다 — 퇴직자는 404 가 아니라 계약 없음(422)이다
      expect(staffWhere().where.AND).toEqual([
        expect.anything(),
        { staffMemberId: 30 },
      ]);
    });

    it('이 달 명세서가 이미 있으면 409 PAYSLIP_EXISTS 와 그 ID', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({ payslips: [{ payslipId: 55 }] }),
      ]);
      await expect(service.create(9, 30, '2026-10')).rejects.toMatchObject({
        response: { code: 'PAYSLIP_EXISTS', payslipId: 55 },
      });
      expect(prisma.payslip.create).not.toHaveBeenCalled();
    });

    it('급여 기간에 유효한 근로계약이 없으면 422 NO_VALID_CONTRACT', async () => {
      prisma.staffMember.findMany.mockResolvedValue([staff({ contracts: [] })]);
      const error = await service
        .create(9, 30, '2026-10')
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({ response: { code: 'NO_VALID_CONTRACT' } });
      expect(prisma.payslip.create).not.toHaveBeenCalled();
    });

    it('초안 — 작성 중 · 금액 0 · 계약 · 기간 · 출퇴근 참조 기간, 처리 이력 「초안 생성」', async () => {
      expect(await service.create(9, 30, '2026-10')).toEqual({
        payslipId: 100,
        payslipIds: [100],
      });
      const { data } = created();
      expect(data).toMatchObject({
        staffMemberId: 30,
        storeId: 5,
        contractId: 7,
        periodStartDate: d('2026-10-01'),
        periodEndDate: d('2026-10-31'),
        attendanceStartDate: d('2026-10-01'),
        attendanceEndDate: d('2026-10-31'),
        employmentType: 'PART_TIME',
        status: 'DRAFTING',
        grossPayAmount: 0,
        totalDeductionAmount: 0,
        netPayAmount: 0,
      });
      expect(data.payslipLogs.create).toEqual({
        logType: 'DRAFT',
        fromStatus: null,
        toStatus: 'DRAFTING',
        summary: '초안 생성',
        changedBy: 9,
      });
      expect(created().data.payslipReviewReasons.createMany.data).toEqual([]);
    });

    it('기본급 · 주휴 · 연장은 계산값을 넣고 넣은 것으로 본다 — 지급 총액 = 실지급액, 계산은 그 가산 값으로(WHALEERP-227)', async () => {
      calculate.mockResolvedValue({ ...NOTHING, basePay: 650_000 });
      await service.create(9, 30, '2026-10');
      expect(calculate).toHaveBeenCalledWith(prisma, {
        staffMemberId: 30,
        contractIds: [7],
        employmentType: 'PART_TIME',
        periodStartDate: d('2026-10-01'),
        periodEndDate: d('2026-10-31'),
        isPremiumApplied: true,
        boundaries: NO_BOUNDARY,
      });
      const { data } = created();
      expect(data).toMatchObject({
        grossPayAmount: 650_000,
        totalDeductionAmount: 0,
        netPayAmount: 650_000,
      });
      expect(data.payslipItems.createMany.data[0]).toMatchObject({
        payslipItemMasterId: 1,
        calculatedAmount: 650_000,
        adjustedAmount: null,
        isEntered: true,
      });
      expect(data.payslipItems.createMany.data[1]).toMatchObject({
        payslipItemMasterId: 9,
        calculatedAmount: null,
        isEntered: false,
      });
    });

    it('계산 항목은 시간 · 계산식도 함께 넣고, 나머지 줄은 비운다(WHALEERP-755)', async () => {
      calculate.mockResolvedValue({
        ...NOTHING,
        basePay: 650_000,
        basis: {
          ...NOTHING.basis,
          basePay: { minutes: 3_900, text: '65.0시간 × 10,000원' },
        },
      });
      await service.create(9, 30, '2026-10');
      const items = created().data.payslipItems.createMany.data;
      expect(items[0]).toMatchObject({
        payslipItemMasterId: 1,
        workMinutes: 3_900,
        calculationText: '65.0시간 × 10,000원',
      });
      expect(items[1]).toMatchObject({
        payslipItemMasterId: 9,
        workMinutes: null,
        calculationText: null,
      });
    });

    it('일자별 근무 내역은 항목과 같은 트랜잭션에서 명세서와 함께 저장한다(WHALEERP-794)', async () => {
      calculate.mockResolvedValue({
        ...NOTHING,
        basePay: 50_000,
        weeklyHolidayPay: 0,
        overtimePay: 0,
        breakdown: BREAKDOWN,
      });
      await service.create(9, 30, '2026-10');
      const rows = workBreakdownRows(BREAKDOWN);
      expect(created().data).toMatchObject({
        payslipWorkDays: { createMany: { data: rows.days } },
        payslipWorkWeeks: { createMany: { data: rows.weeks } },
      });
    });

    it('내역이 없으면(정직원 · 세 금액 미계산) 두 표에 쓰지 않는다', async () => {
      await service.create(9, 30, '2026-10');
      expect(created().data).not.toHaveProperty('payslipWorkDays');
      expect(created().data).not.toHaveProperty('payslipWorkWeeks');
    });

    it('항목은 사용 중인 급여 항목의 지급 · 기본 공제(파트타이머는 원천징수도), 금액 없이 미입력으로 만든다 — 상여(BONUS) 줄은 만들지 않는다(상여 추가로 붙인다, WHALEERP-796)', async () => {
      await service.create(9, 30, '2026-10');
      expect(prisma.payslipItemMaster.findMany).toHaveBeenCalledWith({
        where: {
          isActive: true,
          category: { in: ['EARNING', 'BASIC', 'WITHHOLDING'] },
          itemCode: { not: 'BONUS' },
        },
        orderBy: [{ sortOrder: 'asc' }, { payslipItemMasterId: 'asc' }],
        select: {
          payslipItemMasterId: true,
          itemCode: true,
          name: true,
          category: true,
          isTaxFree: true,
        },
      });
      expect(created().data.payslipItems.createMany.data).toEqual([
        {
          payslipItemMasterId: 1,
          itemCategory: 'EARNING',
          itemName: '기본급',
          isTaxFree: false,
          calculatedAmount: null,
          adjustedAmount: null,
          isEntered: false,
          workMinutes: null,
          calculationText: null,
        },
        expect.objectContaining({ payslipItemMasterId: 9, isTaxFree: true }),
        expect.objectContaining({
          payslipItemMasterId: 12,
          itemCategory: 'BASIC',
        }),
        expect.objectContaining({
          payslipItemMasterId: 28,
          itemCategory: 'WITHHOLDING',
        }),
      ]);
    });

    it('정직원은 원천징수 항목을 만들지 않고 3.3% 를 끈 채로 시작한다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            { contractId: 7, employmentType: 'FULL_TIME', ...NO_ALLOWANCES },
          ],
        }),
      ]);
      await service.create(9, 30, '2026-10');
      const { data } = created();
      expect(data.isWithholdingApplied).toBe(false);
      expect(
        data.payslipItems.createMany.data.map((i) => i.itemCategory),
      ).toEqual(['EARNING', 'EARNING', 'BASIC']);
    });

    it('계약 유형이 비어 있으면 직원 레코드의 고용 형태를 쓴다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            { contractId: 7, employmentType: null, ...NO_ALLOWANCES },
          ],
        }),
      ]);
      await service.create(9, 30, '2026-10');
      expect(created().data.employmentType).toBe('FULL_TIME');
    });

    it('지난 명세서가 없으면 가산 적용 · 파트타이머 3.3% 적용으로 시작한다(PAY-05 · PAY-03)', async () => {
      await service.create(9, 30, '2026-10');
      expect(created().data).toMatchObject({
        isPremiumApplied: true,
        isWithholdingApplied: true,
      });
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith({
        where: { staffMemberId: 30, periodStartDate: { lt: d('2026-10-01') } },
        orderBy: [{ periodStartDate: 'desc' }, { payslipId: 'desc' }],
        select: {
          isPremiumApplied: true,
          isWithholdingApplied: true,
          employmentType: true,
        },
      });
    });

    it('같은 직원의 지난 명세서 값을 가져온다', async () => {
      prisma.payslip.findFirst.mockResolvedValue({
        isPremiumApplied: false,
        isWithholdingApplied: false,
        employmentType: 'PART_TIME',
      });
      await service.create(9, 30, '2026-10');
      expect(created().data).toMatchObject({
        isPremiumApplied: false,
        isWithholdingApplied: false,
      });
    });

    it('지난 명세서가 정직원 것이면 3.3% 는 가져오지 않고 적용으로 시작한다', async () => {
      prisma.payslip.findFirst.mockResolvedValue({
        isPremiumApplied: false,
        isWithholdingApplied: false,
        employmentType: 'FULL_TIME',
      });
      await service.create(9, 30, '2026-10');
      expect(created().data).toMatchObject({
        isPremiumApplied: false,
        isWithholdingApplied: true,
      });
    });

    it('출퇴근 검토 대기 사유를 그 직원 · 계약 · 급여 기간으로 만들어 붙이고 그래도 만든다(WHALEERP-229)', async () => {
      const missing = {
        reviewReason: 'MISSING_ATTENDANCE',
        detail: '이번 급여 기간에 등록된 출퇴근 기록이 없습니다.',
      };
      attendanceReasons.mockResolvedValue([missing]);
      expect(await service.create(9, 30, '2026-10')).toEqual({
        payslipId: 100,
        payslipIds: [100],
      });
      expect(attendanceReasons).toHaveBeenCalledWith(prisma, {
        staffMemberId: 30,
        contractIds: [7],
        periodStartDate: d('2026-10-01'),
        periodEndDate: d('2026-10-31'),
        leadingBoundary: false,
      });
      expect(created().data.payslipReviewReasons.createMany.data).toEqual([
        missing,
      ]);
      expect(created().data.status).toBe('DRAFTING');
    });

    it('사유 순서 — 출퇴근 누락 · 기간 중 계약 변경 · 계약 만료 후 기록 · 확인 필요 기록 포함', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            { contractId: 8, employmentType: 'PART_TIME', ...NO_ALLOWANCES },
            { contractId: 7, employmentType: 'PART_TIME', ...NO_ALLOWANCES },
          ],
        }),
      ]);
      attendanceReasons.mockResolvedValue([
        { reviewReason: 'MISSING_ATTENDANCE', detail: 'a' },
        { reviewReason: 'AFTER_CONTRACT_END', detail: 'b' },
        { reviewReason: 'ATTENDANCE_NEEDS_REVIEW', detail: 'c' },
      ]);
      await service.create(9, 30, '2026-10');
      expect(
        created().data.payslipReviewReasons.createMany.data.map(
          (r) => r.reviewReason,
        ),
      ).toEqual([
        'MISSING_ATTENDANCE',
        'CONTRACT_CHANGED',
        'AFTER_CONTRACT_END',
        'ATTENDANCE_NEEDS_REVIEW',
      ]);
    });

    it('급여 기간에 걸친 계약이 둘 이상이면 가장 늦게 시작한 계약을 참조하고, 계산은 모든 계약으로 하고, 「기간 중 계약 변경」 사유를 붙인다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            { contractId: 8, employmentType: 'PART_TIME', ...NO_ALLOWANCES },
            { contractId: 7, employmentType: 'PART_TIME', ...NO_ALLOWANCES },
          ],
        }),
      ]);
      await service.create(9, 30, '2026-10');
      expect(created().data.contractId).toBe(8);
      expect(calculate).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ contractIds: [8, 7] }),
      );
      expect(created().data.payslipReviewReasons.createMany.data).toEqual([
        {
          reviewReason: 'CONTRACT_CHANGED',
          detail:
            '급여 기간 중 적용된 근로계약이 2건이어서, 날짜별로 해당 계약을 기준으로 나누어 계산했습니다.',
        },
      ]);
    });

    it('동시에 같은 명세서를 만들어 유일 제약에 걸리면 409 — 먼저 만든 그 달 장(기간이 가장 앞선 장) payslipId 를 다시 읽어 싣는다', async () => {
      prisma.payslip.create.mockRejectedValue(uniqueViolation());
      const findFirst = jest.fn().mockResolvedValue({ payslipId: 77 });
      Object.assign(prisma.payslip, { findFirst });
      await expect(service.create(9, 30, '2026-10')).rejects.toMatchObject({
        response: { code: 'PAYSLIP_EXISTS', payslipId: 77 },
      });
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ staffMemberId: 30 }) as unknown,
          orderBy: [{ periodStartDate: 'asc' }, { payslipId: 'asc' }],
        }),
      );
    });

    it('제약 이름이 없으면 칸(staff_member_id · period_start_date)으로 본다 — 409', async () => {
      prisma.payslip.create.mockRejectedValue(
        uniqueViolation({
          fields: ['staff_member_id', 'period_start_date', 'period_end_date'],
        }),
      );
      await expect(service.create(9, 30, '2026-10')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('일자별 근무 내역 키 위반은 명세서 중복이 아니다 — 그대로 던진다', async () => {
      const e = workDayViolation();
      prisma.payslip.create.mockRejectedValue(e);
      await expect(service.create(9, 30, '2026-10')).rejects.toBe(e);
    });
  });

  describe('식대 · 자가운전보조금 · 육아수당 — 참조 계약 금액(PAY-24, WHALEERP-815)', () => {
    const ALLOWANCE_MASTERS = [
      MASTERS[0],
      MASTERS[1],
      {
        payslipItemMasterId: 10,
        itemCode: 'CAR_ALLOWANCE',
        name: '자가운전보조금',
        category: 'EARNING',
        isTaxFree: true,
      },
      {
        payslipItemMasterId: 11,
        itemCode: 'CHILDCARE_ALLOWANCE',
        name: '육아수당',
        category: 'EARNING',
        isTaxFree: true,
      },
      ...MASTERS.slice(2),
    ];
    const contract = (over: object = {}) => ({
      ...NO_ALLOWANCES,
      contractId: 7,
      employmentType: 'FULL_TIME',
      mealAllowanceAmount: 200_000,
      carAllowanceAmount: 100_000,
      childcareAllowanceAmount: 100_000,
      ...over,
    });
    const itemOf = (id: number) =>
      created().data.payslipItems.createMany.data.find(
        (i) => i.payslipItemMasterId === id,
      );

    beforeEach(() => {
      prisma.payslipItemMaster.findMany.mockResolvedValue(ALLOWANCE_MASTERS);
      prisma.staffMember.findMany.mockResolvedValue([
        staff({ contracts: [contract()] }),
      ]);
      calculate.mockResolvedValue({ ...NOTHING, basePay: 650_000 });
    });

    it('작성 대상을 읽을 때 계약의 세 금액을 함께 읽는다 — 쿼리가 늘지 않는다', async () => {
      await service.create(9, 30, '2026-10');
      expect(
        (staffWhere().select.contracts as unknown as { select: object }).select,
      ).toEqual({
        contractId: true,
        employmentType: true,
        // 구간 나누기(PAY-25)가 읽는 시작 · 끝
        startDate: true,
        endDate: true,
        status: true,
        contractStatusHistories: {
          where: { fromStatus: 'SIGNED', toStatus: 'ENDED' },
          orderBy: { changedAt: 'desc' },
          take: 1,
          select: { changedAt: true },
        },
        mealAllowanceAmount: true,
        carAllowanceAmount: true,
        childcareAllowanceAmount: true,
      });
    });

    it('세 줄을 계약 금액으로 채운다 — 고친 값 칸에, 넣은 것으로, 계산값 · 시간 · 계산식 없이. 지급 총액 = 실지급액 = 계산 항목 + 세 금액', async () => {
      await service.create(9, 30, '2026-10');
      const filled = (id: number, amount: number) => ({
        payslipItemMasterId: id,
        itemCategory: 'EARNING',
        itemName: expect.any(String) as unknown,
        isTaxFree: true,
        calculatedAmount: null,
        adjustedAmount: amount,
        isEntered: true,
        workMinutes: null,
        calculationText: null,
      });
      expect(itemOf(9)).toEqual(filled(9, 200_000));
      expect(itemOf(10)).toEqual(filled(10, 100_000));
      expect(itemOf(11)).toEqual(filled(11, 100_000));
      // 계산 항목은 그대로
      expect(itemOf(1)).toMatchObject({
        calculatedAmount: 650_000,
        adjustedAmount: null,
        isEntered: true,
      });
      expect(created().data).toMatchObject({
        grossPayAmount: 1_050_000,
        totalDeductionAmount: 0,
        netPayAmount: 1_050_000,
      });
      // 처리 이력은 「초안 생성」 한 줄뿐 — 계약에서 가져왔다는 줄을 따로 두지 않는다
      expect(created().data.payslipLogs.create).toMatchObject({
        summary: '초안 생성',
      });
    });

    it('계약 칸이 비면(null) 미입력, 0 이면 0 을 넣은 것으로 — 합계에는 넣은 금액만', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            contract({
              mealAllowanceAmount: null,
              carAllowanceAmount: 0,
              childcareAllowanceAmount: 150_000,
            }),
          ],
        }),
      ]);
      await service.create(9, 30, '2026-10');
      expect(itemOf(9)).toMatchObject({
        calculatedAmount: null,
        adjustedAmount: null,
        isEntered: false,
      });
      expect(itemOf(10)).toMatchObject({
        calculatedAmount: null,
        adjustedAmount: 0,
        isEntered: true,
      });
      expect(itemOf(11)).toMatchObject({
        adjustedAmount: 150_000,
        isEntered: true,
      });
      expect(created().data).toMatchObject({
        grossPayAmount: 800_000,
        netPayAmount: 800_000,
      });
    });

    it('기간 중 계약 변경이면 나누지 않고 참조 계약(가장 늦게 시작한 계약) 금액 — 「기간 중 계약 변경」 사유는 붙는다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            contract({ contractId: 8, mealAllowanceAmount: 200_000 }),
            contract({ contractId: 7, mealAllowanceAmount: 100_000 }),
          ],
        }),
      ]);
      await service.create(9, 30, '2026-10');
      expect(created().data.contractId).toBe(8);
      expect(itemOf(9)).toMatchObject({ adjustedAmount: 200_000 });
      expect(
        created().data.payslipReviewReasons.createMany.data.map(
          (r) => r.reviewReason,
        ),
      ).toEqual(['CONTRACT_CHANGED']);
    });

    it('정직원 — 원천징수 줄 없이 3.3% 꺼짐, 세 줄은 채운다', async () => {
      await service.create(9, 30, '2026-10');
      const { data } = created();
      expect(data.isWithholdingApplied).toBe(false);
      expect(
        data.payslipItems.createMany.data.map((i) => i.itemCategory),
      ).not.toContain('WITHHOLDING');
      expect(itemOf(9)).toMatchObject({ adjustedAmount: 200_000 });
    });

    it('파트타이머 — 고용 형태로 가르지 않고 똑같이 채우고, 3.3% 켬이어도 지급 총액에 세 금액이 들어간다(PAY-03)', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({ contracts: [contract({ employmentType: 'PART_TIME' })] }),
      ]);
      await service.create(9, 30, '2026-10');
      const { data } = created();
      expect(data).toMatchObject({
        employmentType: 'PART_TIME',
        isWithholdingApplied: true,
        grossPayAmount: 1_050_000,
        netPayAmount: 1_050_000,
      });
      expect(itemOf(11)).toMatchObject({ adjustedAmount: 100_000 });
      expect(itemOf(28)).toMatchObject({ isEntered: false });
    });

    it('계산 항목을 셈할 수 없어도(고용 형태가 섞인 기간 등) 세 줄은 계약 금액으로 채운다', async () => {
      calculate.mockResolvedValue(NOTHING);
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            contract({ contractId: 8, employmentType: 'PART_TIME' }),
            contract({ contractId: 7, employmentType: 'FULL_TIME' }),
          ],
        }),
      ]);
      await service.create(9, 30, '2026-10');
      expect(itemOf(1)).toMatchObject({ isEntered: false });
      expect(itemOf(9)).toMatchObject({ adjustedAmount: 200_000 });
      expect(created().data).toMatchObject({
        grossPayAmount: 400_000,
        netPayAmount: 400_000,
      });
    });

    it('계산 항목 + 세 금액이 Int 범위를 넘으면 400 「금액 합계가 너무 큽니다.」 — 만들지 않는다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            contract({
              mealAllowanceAmount: 2_147_483_647 - 650_000 - 200_000 + 1,
            }),
          ],
        }),
      ]);
      const result = service.create(9, 30, '2026-10');
      await expect(result).rejects.toBeInstanceOf(BadRequestException);
      await expect(result).rejects.toThrow('금액 합계가 너무 큽니다.');
      expect(prisma.payslip.create).not.toHaveBeenCalled();
    });

    it('합계가 정확히 Int 최댓값이면 만든다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            contract({
              mealAllowanceAmount: 2_147_483_647 - 650_000 - 200_000,
            }),
          ],
        }),
      ]);
      await service.create(9, 30, '2026-10');
      expect(created().data).toMatchObject({
        grossPayAmount: 2_147_483_647,
        netPayAmount: 2_147_483_647,
      });
    });

    it('일괄 초안도 같은 값으로 만든다', async () => {
      await service.bulkCreate(9, '2026-10');
      expect(itemOf(9)).toMatchObject({
        adjustedAmount: 200_000,
        isEntered: true,
      });
      expect(itemOf(10)).toMatchObject({ adjustedAmount: 100_000 });
      expect(itemOf(11)).toMatchObject({ adjustedAmount: 100_000 });
      expect(created().data).toMatchObject({
        grossPayAmount: 1_050_000,
        netPayAmount: 1_050_000,
      });
    });

    it('일괄 초안도 합계가 Int 범위를 넘으면 400 — 건너뛰지 않는다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            contract({
              mealAllowanceAmount: 2_147_483_647 - 650_000 - 200_000 + 1,
            }),
          ],
        }),
      ]);
      const result = service.bulkCreate(9, '2026-10');
      await expect(result).rejects.toBeInstanceOf(BadRequestException);
      await expect(result).rejects.toThrow('금액 합계가 너무 큽니다.');
      expect(prisma.payslip.create).not.toHaveBeenCalled();
    });
  });

  describe('고용 형태가 바뀐 달 — 구간마다 한 장(PAY-25, WHALEERP-821)', () => {
    // 12/1 ~ 12/6 파트타이머 계약(7), 12/7 ~ 정직원 계약(8)
    const mixed = () =>
      staff({
        contracts: [
          {
            ...NO_ALLOWANCES,
            contractId: 8,
            employmentType: 'FULL_TIME',
            startDate: d('2026-12-07'),
            mealAllowanceAmount: 200_000,
          },
          {
            ...NO_ALLOWANCES,
            contractId: 7,
            employmentType: 'PART_TIME',
            startDate: d('2026-11-01'),
            endDate: d('2026-12-06'),
          },
        ],
      });
    const call = (i: number) =>
      (prisma.payslip.create.mock.calls as unknown[][])[i][0] as {
        data: Record<string, unknown> & {
          payslipReviewReasons: { createMany: { data: unknown[] } };
          payslipItems: { createMany: { data: Record<string, unknown>[] } };
        };
      };
    const SPLIT_REASON = {
      reviewReason: 'CONTRACT_CHANGED',
      detail:
        '급여 기간 중 고용 형태가 바뀌어 명세서를 나눴습니다(파트타이머 12/1 ~ 12/6 · 정직원 12/7 ~ 12/31). 공제는 [합계로 나눠 넣기]에 그달 합계를 넣어 나눠 주세요.',
    };

    beforeEach(() => {
      prisma.staffMember.findMany.mockResolvedValue([mixed()]);
      prisma.payslip.create
        .mockResolvedValueOnce({ payslipId: 100 })
        .mockResolvedValueOnce({ payslipId: 101 });
    });

    it('작성 대상의 segments 는 구간마다 한 줄 — 기간 · 형태 · 참조 계약', async () => {
      const result = await service.candidates(9, '2026-12');
      expect(result!.items[0]).toMatchObject({
        employmentType: 'FULL_TIME',
        contractId: 8,
        segments: [
          {
            periodStartDate: '2026-12-01',
            periodEndDate: '2026-12-06',
            employmentType: 'PART_TIME',
            contractId: 7,
          },
          {
            periodStartDate: '2026-12-07',
            periodEndDate: '2026-12-31',
            employmentType: 'FULL_TIME',
            contractId: 8,
          },
        ],
      });
    });

    it('한 트랜잭션에서 직원 행을 잠그고 그 달 장이 없는지 다시 본 뒤 두 장을 만든다 — payslipIds 는 기간 순', async () => {
      expect(await service.create(9, 30, '2026-12')).toEqual({
        payslipId: 100,
        payslipIds: [100, 101],
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            staffMemberId: 30,
            periodStartDate: { gte: d('2026-12-01'), lt: d('2027-01-01') },
          },
        }),
      );
      expect(call(0).data).toMatchObject({
        contractId: 7,
        employmentType: 'PART_TIME',
        periodStartDate: d('2026-12-01'),
        periodEndDate: d('2026-12-06'),
        attendanceStartDate: d('2026-12-01'),
        attendanceEndDate: d('2026-12-06'),
      });
      expect(call(1).data).toMatchObject({
        contractId: 8,
        employmentType: 'FULL_TIME',
        periodStartDate: d('2026-12-07'),
        periodEndDate: d('2026-12-31'),
        isWithholdingApplied: false,
      });
      // 참조 계약의 식대(PAY-24) — 정직원 장만 계약 8 의 금액
      const meal = (i: number) =>
        call(i).data.payslipItems.createMany.data.find(
          (x) => x.payslipItemMasterId === 9,
        );
      expect(meal(0)).toMatchObject({ adjustedAmount: null });
      expect(meal(1)).toMatchObject({ adjustedAmount: 200_000 });
      // 장마다 「기간 중 계약 변경」에 같은 달 장들을 적는다
      expect(call(0).data.payslipReviewReasons.createMany.data).toEqual([
        SPLIT_REASON,
      ]);
      expect(call(1).data.payslipReviewReasons.createMany.data).toEqual([
        SPLIT_REASON,
      ]);
      // 장마다 그 장 기간 계약으로 계산한다
      expect(calculate).toHaveBeenNthCalledWith(
        1,
        prisma,
        expect.objectContaining({
          contractIds: [7],
          employmentType: 'PART_TIME',
          periodEndDate: d('2026-12-06'),
        }),
      );
      expect(calculate).toHaveBeenNthCalledWith(
        2,
        prisma,
        expect.objectContaining({
          contractIds: [8],
          employmentType: 'FULL_TIME',
          periodStartDate: d('2026-12-07'),
        }),
      );
    });

    it('트랜잭션 안에서 그 달 장이 보이면 409 PAYSLIP_EXISTS(기간이 가장 앞선 장) — 만들지 않는다', async () => {
      prisma.payslip.findMany.mockResolvedValue([{ payslipId: 77 }]);
      await expect(service.create(9, 30, '2026-12')).rejects.toMatchObject({
        response: { code: 'PAYSLIP_EXISTS', payslipId: 77 },
      });
      expect(prisma.payslip.create).not.toHaveBeenCalled();
    });

    it('일괄 작성은 장마다 한 줄 — 기간 · 형태 · isSplit', async () => {
      expect(await service.bulkCreate(9, '2026-12')).toEqual({
        created: [
          {
            payslipId: 100,
            staffMemberId: 30,
            staffName: '서지안',
            hasMissingAttendance: false,
            periodStartDate: '2026-12-01',
            periodEndDate: '2026-12-06',
            employmentType: 'PART_TIME',
            isSplit: true,
          },
          {
            payslipId: 101,
            staffMemberId: 30,
            staffName: '서지안',
            hasMissingAttendance: false,
            periodStartDate: '2026-12-07',
            periodEndDate: '2026-12-31',
            employmentType: 'FULL_TIME',
            isSplit: true,
          },
        ],
        skipped: [],
      });
    });

    it('일괄 작성 중 트랜잭션 안에서 그 달 장이 보이면 이미 있음으로 건너뛴다', async () => {
      prisma.payslip.findMany.mockResolvedValue([{ payslipId: 77 }]);
      expect(await service.bulkCreate(9, '2026-12')).toEqual({
        created: [],
        skipped: [{ staffMemberId: 30, staffName: '서지안', reason: 'EXISTS' }],
      });
    });
  });

  describe('같은 달 같은 고용 형태 장이 둘 이상이면 세 수당을 재직 역일로 일할(PAY-24, 결정 기록 17)', () => {
    const ALLOWANCE_MASTERS = [
      MASTERS[0],
      MASTERS[1],
      {
        payslipItemMasterId: 10,
        itemCode: 'CAR_ALLOWANCE',
        name: '자가운전보조금',
        category: 'EARNING',
        isTaxFree: true,
      },
      {
        payslipItemMasterId: 11,
        itemCode: 'CHILDCARE_ALLOWANCE',
        name: '육아수당',
        category: 'EARNING',
        isTaxFree: true,
      },
      ...MASTERS.slice(2),
    ];
    /** 파트(7, 식대 100,000) 12/1 ~ 9 → 정직원(8) 12/10 ~ 19 → 파트(9, 식대 100,000) 12/20 ~ — 늦게 시작한 것부터 */
    const threeWay = (front: object = {}, back: object = {}) =>
      staff({
        contracts: [
          {
            ...NO_ALLOWANCES,
            contractId: 9,
            employmentType: 'PART_TIME',
            startDate: d('2026-12-20'),
            mealAllowanceAmount: 100_000,
            ...back,
          },
          {
            ...NO_ALLOWANCES,
            contractId: 8,
            employmentType: 'FULL_TIME',
            startDate: d('2026-12-10'),
            endDate: d('2026-12-19'),
            mealAllowanceAmount: 200_000,
            carAllowanceAmount: 200_000,
            childcareAllowanceAmount: 100_000,
          },
          {
            ...NO_ALLOWANCES,
            contractId: 7,
            employmentType: 'PART_TIME',
            startDate: d('2026-11-01'),
            endDate: d('2026-12-09'),
            mealAllowanceAmount: 100_000,
            ...front,
          },
        ],
      });
    const sheetItem = (i: number, id: number) =>
      (
        (prisma.payslip.create.mock.calls as unknown[][])[i][0] as {
          data: {
            payslipItems: { createMany: { data: Record<string, unknown>[] } };
          };
        }
      ).data.payslipItems.createMany.data.find(
        (x) => x.payslipItemMasterId === id,
      );
    const sheetData = (i: number) =>
      (
        (prisma.payslip.create.mock.calls as unknown[][])[i][0] as {
          data: Record<string, unknown>;
        }
      ).data;

    beforeEach(() => {
      prisma.payslipItemMaster.findMany.mockResolvedValue(ALLOWANCE_MASTERS);
      prisma.staffMember.findMany.mockResolvedValue([threeWay()]);
      prisma.payslip.create
        .mockResolvedValueOnce({ payslipId: 100 })
        .mockResolvedValueOnce({ payslipId: 101 })
        .mockResolvedValueOnce({ payslipId: 102 });
    });

    it('파트 → 정직원 → 파트 — 파트 장 둘은 식대 29,032(100,000 × 9 ÷ 31) · 38,710(× 12 ÷ 31), 정직원 장(그 형태 하나)은 월 금액', async () => {
      await service.create(9, 30, '2026-12');
      expect(sheetData(0)).toMatchObject({
        employmentType: 'PART_TIME',
        periodStartDate: d('2026-12-01'),
        periodEndDate: d('2026-12-09'),
        grossPayAmount: 29_032,
      });
      expect(sheetItem(0, 9)).toMatchObject({
        adjustedAmount: 29_032,
        isEntered: true,
      });
      expect(sheetData(1)).toMatchObject({
        employmentType: 'FULL_TIME',
        periodStartDate: d('2026-12-10'),
        periodEndDate: d('2026-12-19'),
        grossPayAmount: 500_000,
      });
      expect(sheetItem(1, 9)).toMatchObject({ adjustedAmount: 200_000 });
      expect(sheetItem(1, 10)).toMatchObject({ adjustedAmount: 200_000 });
      expect(sheetItem(1, 11)).toMatchObject({ adjustedAmount: 100_000 });
      expect(sheetData(2)).toMatchObject({
        employmentType: 'PART_TIME',
        periodStartDate: d('2026-12-20'),
        periodEndDate: d('2026-12-31'),
      });
      expect(sheetItem(2, 9)).toMatchObject({ adjustedAmount: 38_710 });
      // 재직 역일은 그 직원 레코드의 입사일 · 퇴직일로(일할하는 장만 읽는다)
      expect(prisma.staffMember.findUniqueOrThrow).toHaveBeenCalledTimes(2);
      expect(prisma.staffMember.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { staffMemberId: 30 },
        select: { hiredDate: true, retiredDate: true },
      });
    });

    it('파트 계약 칸이 비면 그 장 칸은 미입력, 0 이면 0', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        threeWay({ mealAllowanceAmount: null }, { mealAllowanceAmount: 0 }),
      ]);
      await service.create(9, 30, '2026-12');
      expect(sheetItem(0, 9)).toMatchObject({
        adjustedAmount: null,
        isEntered: false,
      });
      expect(sheetItem(2, 9)).toMatchObject({
        adjustedAmount: 0,
        isEntered: true,
      });
    });

    it('재직 역일 — 입사일 12/3 이면 앞 파트 장 × 7 ÷ 31 = 22,581, 퇴직일 12/25 면 뒤 파트 장 × 6 ÷ 31 = 19,355(계약 효력으로 자르지 않음)', async () => {
      prisma.staffMember.findUniqueOrThrow.mockResolvedValue({
        hiredDate: d('2026-12-03'),
        retiredDate: d('2026-12-25'),
      });
      await service.create(9, 30, '2026-12');
      expect(sheetItem(0, 9)).toMatchObject({ adjustedAmount: 22_581 });
      expect(sheetItem(2, 9)).toMatchObject({ adjustedAmount: 19_355 });
      // 정직원 장(그 형태 하나)은 퇴직 · 입사와 관계없이 월 금액(PAY-24)
      expect(sheetItem(1, 9)).toMatchObject({ adjustedAmount: 200_000 });
    });

    it('계약 사이 빈 날도 재직 역일 — 파트 12/1 ~ 5 · (빈 날 12/6 ~ 9) · 정직원 12/10 ~ 19 · 파트 12/20 ~ 이면 앞 파트 장은 12/1 ~ 9(빈 날은 앞 구간), 식대 100,000 × 9 ÷ 31 = 29,032', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        threeWay({ endDate: d('2026-12-05') }),
      ]);
      await service.create(9, 30, '2026-12');
      // 장 기간은 계약 기간(12/1 ~ 5)이 아니라 다음 형태 계약 시작 전날까지
      expect(sheetData(0)).toMatchObject({
        employmentType: 'PART_TIME',
        periodStartDate: d('2026-12-01'),
        periodEndDate: d('2026-12-09'),
      });
      expect(sheetItem(0, 9)).toMatchObject({
        adjustedAmount: 29_032,
        isEntered: true,
      });
      expect(sheetItem(2, 9)).toMatchObject({ adjustedAmount: 38_710 });
    });

    it('끝수는 원 단위 HALF_UP(roundDiv) — 11월(30일) 파트 11/1 ~ 15 식대 100,001 × 15 ÷ 30 = 50,000.5 → 50,001', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            {
              ...NO_ALLOWANCES,
              contractId: 9,
              employmentType: 'PART_TIME',
              startDate: d('2026-11-21'),
            },
            {
              ...NO_ALLOWANCES,
              contractId: 8,
              employmentType: 'FULL_TIME',
              startDate: d('2026-11-16'),
              endDate: d('2026-11-20'),
            },
            {
              ...NO_ALLOWANCES,
              contractId: 7,
              employmentType: 'PART_TIME',
              startDate: d('2026-10-01'),
              endDate: d('2026-11-15'),
              mealAllowanceAmount: 100_001,
            },
          ],
        }),
      ]);
      await service.create(9, 30, '2026-11');
      expect(sheetData(0)).toMatchObject({
        periodStartDate: d('2026-11-01'),
        periodEndDate: d('2026-11-15'),
      });
      expect(sheetItem(0, 9)).toMatchObject({ adjustedAmount: 50_001 });
    });

    it('일할한 금액으로 Int 범위를 본다 — 월 금액 합은 넘어도 일할 합이 넘지 않으면 만든다', async () => {
      // 기본급 1,800,000,000 + 식대 월 1,000,000,000 은 넘지만 × 9 ÷ 31 = 290,322,581 이면 넘지 않는다
      calculate.mockResolvedValue({ ...NOTHING, basePay: 1_800_000_000 });
      prisma.staffMember.findMany.mockResolvedValue([
        threeWay({ mealAllowanceAmount: 1_000_000_000 }),
      ]);
      await service.create(9, 30, '2026-12');
      expect(sheetItem(0, 9)).toMatchObject({ adjustedAmount: 290_322_581 });
      expect(sheetData(0)).toMatchObject({ grossPayAmount: 2_090_322_581 });
    });

    it('고용 형태가 다른 장끼리(파트 하나 · 정직원 하나)는 월 금액 — 재직 역일을 읽지 않는다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff({
          contracts: [
            {
              ...NO_ALLOWANCES,
              contractId: 8,
              employmentType: 'FULL_TIME',
              startDate: d('2026-12-10'),
              mealAllowanceAmount: 200_000,
            },
            {
              ...NO_ALLOWANCES,
              contractId: 7,
              employmentType: 'PART_TIME',
              startDate: d('2026-11-01'),
              endDate: d('2026-12-09'),
              mealAllowanceAmount: 100_000,
            },
          ],
        }),
      ]);
      await service.create(9, 30, '2026-12');
      expect(sheetItem(0, 9)).toMatchObject({ adjustedAmount: 100_000 });
      expect(sheetItem(1, 9)).toMatchObject({ adjustedAmount: 200_000 });
      expect(prisma.staffMember.findUniqueOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('3.3% 시작값(PAY-03, WHALEERP-821)', () => {
    it('4대보험 가입 계약인 파트타이머 장은 지난 명세서 값과 관계없이 꺼진 채로 시작한다', async () => {
      insurance.mockResolvedValue({
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: true,
      });
      prisma.payslip.findFirst.mockResolvedValue({
        isPremiumApplied: true,
        isWithholdingApplied: true,
        employmentType: 'PART_TIME',
      });
      await service.create(9, 30, '2026-10');
      expect(created().data.isWithholdingApplied).toBe(false);
      expect(insurance).toHaveBeenCalledWith(prisma, {
        staffMemberId: 30,
        periodStartDate: d('2026-10-01'),
        periodEndDate: d('2026-10-31'),
        employmentType: 'PART_TIME',
      });
    });
  });

  describe('bulkCreate', () => {
    it('관리자 계정이 사용 중이 아니면 null', async () => {
      scope.getManageableStores.mockResolvedValue(null);
      expect(await service.bulkCreate(9, '2026-10')).toBeNull();
    });

    it('관리 범위의 작성 대상 모두 — 만든 것과 건너뛴 것(이미 있음 · 계약 없음)을 나눠 준다', async () => {
      prisma.staffMember.findMany.mockResolvedValue([
        staff(),
        staff({
          staffMemberId: 31,
          name: '이도윤',
          payslips: [{ payslipId: 55 }],
        }),
        staff({ staffMemberId: 32, name: '박서윤', contracts: [] }),
        staff({ staffMemberId: 33, name: '최하준' }),
      ]);
      prisma.payslip.create
        .mockResolvedValueOnce({ payslipId: 100 })
        .mockResolvedValueOnce({ payslipId: 101 });
      // 최하준은 그 장 기간에 출퇴근 기록이 없다 — 「출퇴근 누락」(기록 없음) 사유
      attendanceReasons.mockImplementation(
        (_db, b: { staffMemberId: number }) =>
          Promise.resolve(
            b.staffMemberId === 33
              ? [
                  {
                    reviewReason: 'MISSING_ATTENDANCE',
                    detail: NO_ATTENDANCE_DETAIL,
                  },
                ]
              : [],
          ),
      );
      const month = {
        periodStartDate: '2026-10-01',
        periodEndDate: '2026-10-31',
        employmentType: 'PART_TIME',
        isSplit: false,
      };
      expect(await service.bulkCreate(9, '2026-10')).toEqual({
        created: [
          {
            payslipId: 100,
            staffMemberId: 30,
            staffName: '서지안',
            hasMissingAttendance: false,
            ...month,
          },
          {
            payslipId: 101,
            staffMemberId: 33,
            staffName: '최하준',
            hasMissingAttendance: true,
            ...month,
          },
        ],
        skipped: [
          { staffMemberId: 31, staffName: '이도윤', reason: 'EXISTS' },
          { staffMemberId: 32, staffName: '박서윤', reason: 'NO_CONTRACT' },
        ],
      });
      // 직원마다 따로 트랜잭션 — 한 명이 실패해도 앞서 만든 초안은 남는다
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(prisma.payslipItemMaster.findMany).toHaveBeenCalledTimes(1);
    });

    it('일괄 작성도 일자별 근무 내역을 명세서와 함께 저장한다(WHALEERP-794)', async () => {
      calculate.mockResolvedValue({ ...NOTHING, breakdown: BREAKDOWN });
      await service.bulkCreate(9, '2026-10');
      expect(created().data).toMatchObject({
        payslipWorkDays: {
          createMany: { data: workBreakdownRows(BREAKDOWN).days },
        },
      });
      expect(prisma.payslipItemMaster.findMany).toHaveBeenCalledTimes(1);
    });

    it('그사이 다른 요청이 같은 명세서를 만들었으면 이미 있음으로 건너뛴다', async () => {
      prisma.payslip.create.mockRejectedValue(uniqueViolation());
      expect(await service.bulkCreate(9, '2026-10')).toEqual({
        created: [],
        skipped: [{ staffMemberId: 30, staffName: '서지안', reason: 'EXISTS' }],
      });
    });

    it('일자별 근무 내역 키 위반은 건너뛰지 않고 던진다', async () => {
      const e = workDayViolation();
      prisma.payslip.create.mockRejectedValue(e);
      await expect(service.bulkCreate(9, '2026-10')).rejects.toBe(e);
    });

    it('유일 제약 밖의 오류는 그대로 던진다', async () => {
      prisma.payslip.create.mockRejectedValue(new Error('boom'));
      await expect(service.bulkCreate(9, '2026-10')).rejects.toThrow('boom');
    });
  });
});
