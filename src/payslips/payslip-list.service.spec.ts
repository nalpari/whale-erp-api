import { InternalServerErrorException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import {
  encryptPersonalData,
  staffTaxProfileAad,
} from '../common/personal-data-cipher';
import { PERSONAL_DATA_KEY } from '../common/personal-data-key.provider';
import { PrismaService } from '../prisma/prisma.service';
import { PayslipListService } from './payslip-list.service';
import {
  HQ_SHARING_CONSENTED,
  HQ_SHARING_CONSENT_VERSION,
} from '../admin-scope/hq-sharing';
import {
  insuredPayslipIds,
  payslipInsurance,
  payslipInsuranceMany,
} from './payslip-insurance';
import { loadSplitGroup, sheetNeedsSplit } from './payslip-split';

// 4대보험 가입 여부를 어느 계약에서 세는지는 payslip-insurance.spec 이 본다. 여기서는 기본으로 둘 다 가입(줄이 모두 보이는 예전
// 동작)이고, 미가입은 그 시험에서 바꾼다(WHALEERP-756)
jest.mock('./payslip-insurance', () => ({
  ...jest.requireActual<object>('./payslip-insurance'),
  payslipInsurance: jest.fn(),
  payslipInsuranceMany: jest.fn(),
  insuredPayslipIds: jest.fn(),
}));
const BOTH_INSURED = {
  isHealthPensionInsured: true,
  isEmploymentInjuryInsured: true,
};
const insuranceOne = payslipInsurance as jest.Mock;
const insuranceMany = payslipInsuranceMany as jest.Mock;
// 금액 미입력의 4대보험 가입은 장 기간 계약으로 미리 가른 명세서 id 다(어느 계약에서 세는지는 payslip-insurance.spec)
const insuredIds = insuredPayslipIds as jest.Mock;
const INSURED_IDS = {
  isHealthPensionInsured: [40],
  isEmploymentInjuryInsured: [41],
};
beforeEach(() => {
  insuredIds.mockReset().mockResolvedValue(INSURED_IDS);
  insuranceOne.mockReset().mockResolvedValue(BOTH_INSURED);
  insuranceMany.mockReset().mockResolvedValue(() => BOTH_INSURED);
});

// 나누지 않은 섞인 장 판정(sheetNeedsSplit) · 같은 달 묶음 읽기(loadSplitGroup — 과세 지급액 · 장마다 4대보험)는 payslip-split.spec 이
// 본다. 기본은 섞이지 않은 장 · 묶음 없음(PAY-25)
jest.mock('./payslip-split', () => ({
  ...jest.requireActual<object>('./payslip-split'),
  sheetNeedsSplit: jest.fn(),
  loadSplitGroup: jest.fn(),
}));
const needsSplit = sheetNeedsSplit as jest.Mock;
const splitGroup = loadSplitGroup as jest.Mock;
beforeEach(() => {
  needsSplit.mockReset().mockResolvedValue(false);
  splitGroup.mockReset().mockResolvedValue([]);
});

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const KEY = randomBytes(32);

const row = (over: object = {}) => ({
  payslipId: 40,
  staffMemberId: 30,
  storeId: 5,
  periodStartDate: d('2026-09-01'),
  periodEndDate: d('2026-09-30'),
  employmentType: 'PART_TIME',
  status: 'SENT',
  staffMember: { name: '서지안', account: { isHqSharingConsented: false } },
  payslipReviewReasons: [],
  isWithholdingApplied: false,
  payslipItems: [],
  payslipDispatches: [{ sentAt: new Date('2026-10-10T01:00:00.000Z') }],
  ...over,
});

const detailRow = (over: object = {}) => ({
  payslipId: 40,
  staffMemberId: 30,
  storeId: 5,
  contractId: 7,
  periodStartDate: d('2026-09-01'),
  periodEndDate: d('2026-09-30'),
  employmentType: 'PART_TIME',
  attendanceStartDate: d('2026-08-26'),
  attendanceEndDate: d('2026-09-25'),
  status: 'REVIEWING',
  isPremiumApplied: true,
  isWithholdingApplied: true,
  grossPayAmount: 1_000_000,
  totalDeductionAmount: 33_000,
  netPayAmount: 967_000,
  confirmedAt: null,
  createdAt: new Date('2026-10-01T00:00:00.000Z'),
  updatedAt: new Date('2026-10-02T00:00:00.000Z'),
  staffMember: {
    name: '서지안',
    retiredDate: null,
    account: { isHqSharingConsented: false },
  },
  contract: { contractId: 7, status: 'SIGNED', wageAmount: 10_320 },
  payslipItems: [
    {
      payslipItemId: 1,
      itemCategory: 'EARNING',
      payslipItemMasterId: 1,
      itemName: '기본급',
      isTaxFree: false,
      calculatedAmount: 1_000_000,
      adjustedAmount: null,
      isEntered: true,
      bonusTypeCode: null,
      payslipItemMaster: { itemCode: 'BASE_PAY' },
    },
    {
      payslipItemId: 2,
      itemCategory: 'EARNING',
      payslipItemMasterId: 8,
      itemName: '만근상여',
      isTaxFree: false,
      calculatedAmount: null,
      adjustedAmount: 30_000,
      isEntered: true,
      bonusTypeCode: 'PERFECT_ATTENDANCE',
      payslipItemMaster: { itemCode: 'BONUS' },
    },
  ],
  payslipReviewReasons: [
    {
      payslipReviewReasonId: 3,
      reviewReason: 'MISSING_ATTENDANCE',
      detail: '출퇴근 기록 2일 누락',
      acknowledgedAt: null,
    },
  ],
  payslipLogs: [
    {
      payslipLogId: 9,
      logType: 'EDIT',
      fromStatus: null,
      toStatus: null,
      summary: '연장근로수당 96,000원 → 128,000원',
      changedBy: 77,
      changedAt: new Date('2026-10-02T00:00:00.000Z'),
    },
    {
      payslipLogId: 8,
      logType: 'DRAFT',
      fromStatus: null,
      toStatus: 'DRAFTING',
      summary: '초안 생성',
      changedBy: null,
      changedAt: new Date('2026-10-01T00:00:00.000Z'),
    },
  ],
  payslipDispatches: [],
  payslipWorkDays: [],
  payslipWorkWeeks: [],
  ...over,
});

/** 일자별 근무 내역 두 표 행(WHALEERP-794) — 9/7(월) 5시간 · 10,000원, 그 주 15시간 미만 */
const workRows = () => ({
  payslipWorkDays: [
    {
      workDate: d('2026-09-07'),
      workedMinutes: 300,
      overtimeMinutes: 0,
      hourlyWage: 10_000,
      baseAmount: 50_000,
      overtimeAmount: 0,
      amount: 50_000,
    },
  ],
  payslipWorkWeeks: [
    {
      weekStartDate: d('2026-09-07'),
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
});
const earning = (id: number, itemCode: string, calculatedAmount: number) => ({
  payslipItemId: id,
  itemCategory: 'EARNING',
  payslipItemMasterId: id,
  itemName: itemCode,
  isTaxFree: false,
  calculatedAmount,
  adjustedAmount: null,
  isEntered: true,
  payslipItemMaster: { itemCode },
});

describe('PayslipListService', () => {
  let service: PayslipListService;
  let scope: {
    getManageableStores: jest.Mock;
    canManageStaffAccount: jest.Mock;
  };
  let prisma: {
    $transaction: jest.Mock;
    payslip: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      count: jest.Mock;
      groupBy: jest.Mock;
    };
    contract: { findMany: jest.Mock; count: jest.Mock };
    staffMember: { findUniqueOrThrow: jest.Mock };
    store: { findMany: jest.Mock };
    staffTaxProfile: { findUnique: jest.Mock };
    codeItem: { findFirst: jest.Mock };
    adminAccount: { findMany: jest.Mock; findFirst: jest.Mock };
    roleGroupMenu: { count: jest.Mock };
    publicHoliday: { findMany: jest.Mock };
  };

  beforeEach(async () => {
    scope = {
      getManageableStores: jest.fn().mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [
          { storeId: 5, storeTypeCode: 'DIRECT' },
          { storeId: 6, storeTypeCode: 'FRANCHISE' },
        ],
      }),
      // 급여 계좌를 볼 수 있는가 — 기본은 볼 수 없음(신고 정보를 읽지 않는다)
      canManageStaffAccount: jest.fn().mockResolvedValue(false),
    };
    prisma = {
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      // 일자별 근무 내역 비고의 공식 휴일(WHALEERP-825) — 기본은 없음
      publicHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      payslip: {
        findMany: jest.fn().mockResolvedValue([row()]),
        findFirst: jest.fn().mockResolvedValue({
          storeId: 5,
          staffMember: { account: { isHqSharingConsented: false } },
        }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(detailRow()),
        count: jest.fn().mockResolvedValue(1),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      // 상세의 확정 가능일(confirmableFrom) — 급여 기간 계약 · 퇴직일 · 보낸 갱신
      contract: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      staffMember: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ retiredDate: null }),
      },
      store: {
        findMany: jest.fn().mockResolvedValue([
          { storeId: 5, name: '모리커피 서초점', isHq: false },
          // 본사 점포 — 화면은 「[본사] 상호」로 보인다
          { storeId: 6, name: '모리커피 청담점', isHq: true },
        ]),
      },
      adminAccount: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ adminAccountId: 77, name: '김관리' }]),
        // 근로계약 관리 조회 권한(급여 계좌) — 사용 중인 관리자, 권한 그룹 3
        findFirst: jest.fn().mockResolvedValue({ roleGroupId: 3 }),
      },
      // 기본은 근로계약 관리 조회 권한 있음
      roleGroupMenu: { count: jest.fn().mockResolvedValue(1) },
      staffTaxProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      codeItem: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const module = await Test.createTestingModule({
      providers: [
        PayslipListService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminScopeService, useValue: scope },
        { provide: PERSONAL_DATA_KEY, useValue: KEY },
      ],
    }).compile();
    service = module.get(PayslipListService);
  });

  const firstArg = (mock: jest.Mock) =>
    (mock.mock.calls[0] as [Record<string, unknown>])[0];
  const where = () =>
    firstArg(prisma.payslip.findMany).where as { AND: unknown[] };
  const month = '2026-09';
  const SEPTEMBER = {
    periodStartDate: { gte: d('2026-09-01'), lt: d('2026-10-01') },
  };

  describe('list', () => {
    it('사용 중인 관리자가 아니면 null', async () => {
      scope.getManageableStores.mockResolvedValue(null);
      await expect(service.list(9, { month })).resolves.toBeNull();
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();
    });

    it('관리 점포가 없으면 쿼리 없이 빈 목록 · 건수 0', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'PM',
        stores: [],
      });
      await expect(service.list(9, { month })).resolves.toEqual({
        items: [],
        total: 0,
        statusCounts: { DRAFTING: 0, REVIEWING: 0, CONFIRMED: 0, SENT: 0 },
        reviewPendingCount: 0,
      });
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();
    });

    it('급여 기간(그 달에 시작하는 명세서)과 관리 범위로 거른다 — 점포를 고르지 않으면 범위 전체', async () => {
      await service.list(9, { month });
      expect(where().AND).toContainEqual(SEPTEMBER);
      expect(where().AND).toContainEqual({ storeId: { in: [5, 6] } });
    });

    it('12월은 다음 해 1월 1일 전까지다', async () => {
      await service.list(9, { month: '2026-12' });
      expect(where().AND).toContainEqual({
        periodStartDate: { gte: d('2026-12-01'), lt: d('2027-01-01') },
      });
    });

    it('명세서 상태로 거른다', async () => {
      await service.list(9, { month, status: ['REVIEWING', 'CONFIRMED'] });
      expect(where().AND).toContainEqual({
        status: { in: ['REVIEWING', 'CONFIRMED'] },
      });
    });

    it('상태 필터가 있으면 BM · BA 에게 가맹 점포의 동의 안 한 직원 명세서를 뺀다 — 가린 줄의 상태가 드러나지 않게', async () => {
      await service.list(9, { month, status: ['SENT'] });
      expect(where().AND).toContainEqual({
        OR: [
          { storeId: { in: [5] } },
          {
            storeId: { in: [6] },
            staffMember: {
              account: HQ_SHARING_CONSENTED.account,
            },
          },
        ],
      });
    });

    it('상태 필터가 있으면 폐점한 가맹 점포의 명세서는 동의한 직원 것도 뺀다 — 어느 갈래에도 없다(ATT-30 v227)', async () => {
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
      await service.list(9, { month, status: ['SENT'] });
      expect(where().AND).toContainEqual({
        OR: [
          { storeId: { in: [5] } },
          {
            storeId: { in: [6] },
            staffMember: {
              account: HQ_SHARING_CONSENTED.account,
            },
          },
        ],
      });
    });

    it('네 상태를 모두 고르면 필터가 없는 것과 같아 가린 줄을 빼지 않는다', async () => {
      await service.list(9, {
        month,
        status: ['DRAFTING', 'REVIEWING', 'CONFIRMED', 'SENT'],
      });
      expect(where().AND).toContainEqual({ storeId: { in: [5, 6] } });
    });

    it('가맹 관리자(FM)는 상태로 걸러도 점포 전체를 본다', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'FM',
        stores: [{ storeId: 6, storeTypeCode: 'FRANCHISE' }],
      });
      await service.list(9, { month, status: ['SENT'] });
      expect(where().AND).toContainEqual({ storeId: { in: [6] } });
    });

    it('페이지 · 정렬 · count 가 같은 where 를 쓴다. 기본은 20건', async () => {
      await service.list(9, { month, page: 3, pageSize: 50 });
      const args = firstArg(prisma.payslip.findMany);
      expect(args.skip).toBe(100);
      expect(args.take).toBe(50);
      // 같은 직원의 같은 달 장(나눈 장, PAY-25)은 기간 순으로 붙는다
      expect(args.orderBy).toEqual([
        { staffMember: { name: 'asc' } },
        { staffMemberId: 'asc' },
        { periodStartDate: 'asc' },
        { payslipId: 'asc' },
      ]);
      expect(prisma.payslip.count).toHaveBeenCalledWith({ where: args.where });

      prisma.payslip.findMany.mockClear();
      await service.list(9, { month });
      expect(firstArg(prisma.payslip.findMany).skip).toBe(0);
      expect(firstArg(prisma.payslip.findMany).take).toBe(20);
    });

    it('상태 건수는 상태 필터와 상관없이 그 달 · 관리 범위 전체로 센다 — 가린 줄도 센다', async () => {
      prisma.payslip.groupBy.mockResolvedValue([
        { status: 'REVIEWING', _count: { _all: 2 } },
        { status: 'SENT', _count: { _all: 5 } },
      ]);
      const result = await service.list(9, { month, status: ['SENT'] });
      expect(prisma.payslip.groupBy).toHaveBeenCalledWith({
        by: ['status'],
        where: { storeId: { in: [5, 6] }, ...SEPTEMBER },
        _count: { _all: true },
        orderBy: { status: 'asc' },
      });
      expect(result!.statusCounts).toEqual({
        DRAFTING: 0,
        REVIEWING: 2,
        CONFIRMED: 0,
        SENT: 5,
      });
    });

    it('점포 유형(상단 점포 범위)으로 거른다 — 폐점 점포는 뺀다', async () => {
      prisma.store.findMany.mockResolvedValueOnce([{ storeId: 6 }]);
      await service.list(9, { month, storeTypes: ['FRANCHISE'] });
      expect(prisma.store.findMany).toHaveBeenNthCalledWith(1, {
        where: { storeId: { in: [6] }, storeStatusCode: { not: 'CLOSED' } },
        select: { storeId: true },
      });
      expect(where().AND).toContainEqual({ storeId: { in: [6] } });

      prisma.store.findMany.mockResolvedValueOnce([]);
      prisma.payslip.findMany.mockClear();
      await expect(
        service.list(9, { month, storeTypes: ['FRANCHISE'] }),
      ).resolves.toMatchObject({ items: [], total: 0 });
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();
    });

    it('점포로 거른다 — 관리 범위 밖의 점포 ID 는 조용히 빠지고, 남는 게 없으면 쿼리 없이 0건', async () => {
      await service.list(9, { month, storeIds: [6, 99] });
      expect(where().AND).toContainEqual({ storeId: { in: [6] } });
      expect(prisma.payslip.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { storeId: { in: [6] }, ...SEPTEMBER },
        }),
      );

      prisma.payslip.findMany.mockClear();
      await expect(service.list(9, { month, storeIds: [99] })).resolves.toEqual(
        {
          items: [],
          total: 0,
          statusCounts: { DRAFTING: 0, REVIEWING: 0, CONFIRMED: 0, SENT: 0 },
          reviewPendingCount: 0,
        },
      );
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();
    });

    it('직원명 부분 일치(LIKE 와일드카드는 글자 그대로)로 거르고, BM · BA 에게 가린 줄은 뺀다 — 이름 검색이 가린 직원을 드러내지 않게', async () => {
      await service.list(9, { month, staffName: '서_지' });
      const masked = {
        OR: [
          { storeId: { in: [5] } },
          {
            storeId: { in: [6] },
            staffMember: {
              account: HQ_SHARING_CONSENTED.account,
            },
          },
        ],
      };
      const name = {
        staffMember: { name: { contains: '서\\_지', mode: 'insensitive' } },
      };
      expect(where().AND).toContainEqual(masked);
      expect(where().AND).toContainEqual(name);
      // 상태 건수도 같은 이름 · 가림 조건으로 센다 — 건수로 가린 직원의 명세서가 있는지 드러나지 않게
      expect(prisma.payslip.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({ where: { AND: [masked, SEPTEMBER, name] } }),
      );
    });

    it('가맹 관리자(FM)는 이름으로 걸러도 점포 전체에서 찾는다', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'FM',
        stores: [{ storeId: 6, storeTypeCode: 'FRANCHISE' }],
      });
      await service.list(9, { month, staffName: '서지안' });
      expect(where().AND).toContainEqual({ storeId: { in: [6] } });
    });

    it('목록 줄: 급여 기간 · 직원명 · 근무지 · 계약 유형 · 출퇴근 확인 여부 · 상태 · 발송일', async () => {
      const result = await service.list(9, { month });
      expect(result!.items).toEqual([
        {
          payslipId: 40,
          isMasked: false,
          staffName: '서지안',
          storeId: 5,
          storeName: '모리커피 서초점',
          storeIsHq: false,
          periodStartDate: '2026-09-01',
          periodEndDate: '2026-09-30',
          employmentType: 'PART_TIME',
          isSplit: false,
          isAttendanceConfirmed: true,
          status: 'SENT',
          lastSentAt: new Date('2026-10-10T01:00:00.000Z'),
          pendingReviewReasons: [],
        },
      ]);
      expect(result!.total).toBe(1);
    });

    it('나눈 장(기간이 그 달 1일 ~ 말일이 아님)은 isSplit · 실제 기간(PAY-25)', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        row({ periodEndDate: d('2026-09-06') }),
        row({ payslipId: 41, periodStartDate: d('2026-09-07') }),
      ]);
      const result = await service.list(9, { month });
      expect(
        result!.items.map((i) => [
          i.periodStartDate,
          i.periodEndDate,
          i.isSplit,
        ]),
      ).toEqual([
        ['2026-09-01', '2026-09-06', true],
        ['2026-09-07', '2026-09-30', true],
      ]);
    });

    it('가린 직원의 나눈 두 장은 두 줄 모두 그 달 1일 ~ 말일 · isSplit false · 형태 null — 바뀐 날이 드러나지 않게(결정 기록 9). 동의 직원은 실제 기간 · true', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        // 가맹 점포(6) 동의 안 함 — BM 에게 가려진다
        row({ payslipId: 41, storeId: 6, periodEndDate: d('2026-09-06') }),
        row({ payslipId: 42, storeId: 6, periodStartDate: d('2026-09-07') }),
        row({ payslipId: 43, periodEndDate: d('2026-09-06') }),
        row({ payslipId: 44, periodStartDate: d('2026-09-07') }),
      ]);
      const result = await service.list(9, { month });
      expect(
        result!.items.map((i) => [
          i.isMasked,
          i.periodStartDate,
          i.periodEndDate,
          i.isSplit,
          i.employmentType,
        ]),
      ).toEqual([
        [true, '2026-09-01', '2026-09-30', false, null],
        [true, '2026-09-01', '2026-09-30', false, null],
        [false, '2026-09-01', '2026-09-06', true, 'PART_TIME'],
        [false, '2026-09-07', '2026-09-30', true, 'PART_TIME'],
      ]);
    });

    it('발송일은 성공한 발송 중 가장 늦은 것 하나만 읽는다', async () => {
      await service.list(9, { month });
      const select = firstArg(prisma.payslip.findMany).select as Record<
        string,
        unknown
      >;
      expect(select.payslipDispatches).toEqual({
        where: { status: 'SUCCEEDED' },
        orderBy: [{ sentAt: 'desc' }, { payslipDispatchId: 'desc' }],
        take: 1,
        select: { sentAt: true },
      });
    });

    it.each([
      [[], true],
      [[{ reviewReason: 'CONTRACT_CHANGED' }], true],
      [[{ reviewReason: 'MISSING_ATTENDANCE' }], false],
    ])('확인 안 한 사유 %j → 출퇴근 확인 %s', async (reasons, confirmed) => {
      prisma.payslip.findMany.mockResolvedValue([
        row({ payslipReviewReasons: reasons, payslipDispatches: [] }),
      ]);
      const result = await service.list(9, { month });
      expect(result!.items[0].isAttendanceConfirmed).toBe(confirmed);
      expect(result!.items[0].lastSentAt).toBeNull();
    });

    it('줄마다 확인하지 않은 검토 사유를 정해진 순서로 한 번씩 — 확인 안 한 사유만 읽는다(WHALEERP-234)', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        row({
          status: 'DRAFTING',
          payslipReviewReasons: [
            { reviewReason: 'ATTENDANCE_NEEDS_REVIEW' },
            { reviewReason: 'MISSING_ATTENDANCE' },
            { reviewReason: 'ATTENDANCE_NEEDS_REVIEW' },
            { reviewReason: 'DEDUCTION_MISSING' },
          ],
        }),
      ]);
      const result = await service.list(9, { month });
      expect(result!.items[0].pendingReviewReasons).toEqual([
        'MISSING_ATTENDANCE',
        'ATTENDANCE_NEEDS_REVIEW',
      ]);
      const select = firstArg(prisma.payslip.findMany).select as Record<
        string,
        unknown
      >;
      expect(select.payslipReviewReasons).toEqual({
        where: { acknowledgedAt: null },
        select: { reviewReason: true },
      });
    });

    it.each([
      // [3.3% 적용, 넣지 않은 공제 줄, 공제 미입력]
      [false, [{ itemCategory: 'BASIC', code: 'INCOME_TAX' }], true],
      [false, [{ itemCategory: 'ADDITIONAL', code: 'ADVANCE' }], true],
      [false, [{ itemCategory: 'WITHHOLDING', code: 'BUSINESS_TAX' }], false],
      [true, [{ itemCategory: 'BASIC', code: 'INCOME_TAX' }], false],
      [true, [{ itemCategory: 'BASIC', code: 'NATIONAL_PENSION' }], true],
      [true, [{ itemCategory: 'WITHHOLDING', code: 'BUSINESS_TAX' }], true],
      // 종류 있는 상여 줄이 비면 금액 미입력, 종류 없는 옛 「상여」 줄은 세지 않는다(WHALEERP-796, PAY-06 · PAY-21 2026-12-10)
      [
        false,
        [{ itemCategory: 'EARNING', code: 'BONUS', bonus: 'FULL_ATTEND' }],
        true,
      ],
      [
        true,
        [{ itemCategory: 'EARNING', code: 'BONUS', bonus: 'FULL_ATTEND' }],
        true,
      ],
      [false, [{ itemCategory: 'EARNING', code: 'BONUS', bonus: null }], false],
      [true, [{ itemCategory: 'EARNING', code: 'BONUS', bonus: null }], false],
      [false, [], false],
    ])(
      '금액 미입력은 공제 칸 · 종류 있는 상여 줄로 판정한다 — 3.3% %s · 빈 줄 %j → %s(운영 정책 PAY-06, WHALEERP-796)',
      async (withholding, empty, missing) => {
        prisma.payslip.findMany.mockResolvedValue([
          row({
            status: 'REVIEWING',
            isWithholdingApplied: withholding,
            payslipReviewReasons: [{ reviewReason: 'CONTRACT_CHANGED' }],
            payslipItems: empty.map((l: Record<string, unknown>) => ({
              itemCategory: l.itemCategory,
              payslipItemMaster: { itemCode: l.code },
              bonusTypeCode: l.bonus ?? null,
            })),
          }),
        ]);
        const result = await service.list(9, { month });
        expect(result!.items[0].pendingReviewReasons).toEqual(
          missing
            ? ['CONTRACT_CHANGED', 'DEDUCTION_MISSING']
            : ['CONTRACT_CHANGED'],
        );
        const select = firstArg(prisma.payslip.findMany).select as Record<
          string,
          unknown
        >;
        expect(select.payslipItems).toEqual({
          where: {
            isEntered: false,
            OR: [
              { itemCategory: { not: 'EARNING' } },
              {
                bonusTypeCode: { not: null },
                payslipItemMaster: { itemCode: 'BONUS' },
              },
            ],
          },
          select: {
            itemCategory: true,
            bonusTypeCode: true,
            isEntered: true,
            adjustedAmount: true,
            calculatedAmount: true,
            payslipItemMaster: { select: { itemCode: true } },
          },
        });
      },
    );

    it('확정 · 발송된 명세서는 공제가 비어도 검토 대기가 아니다', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        row({
          status: 'CONFIRMED',
          payslipItems: [
            {
              itemCategory: 'BASIC',
              payslipItemMaster: { itemCode: 'INCOME_TAX' },
            },
          ],
        }),
      ]);
      const result = await service.list(9, { month });
      expect(result!.items[0].pendingReviewReasons).toEqual([]);
    });

    it('확정 · 발송된 명세서는 남은 사유가 있어도 검토 대기 배지를 달지 않는다 — 필터 · 건수와 같은 기준', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        row({
          status: 'SENT',
          payslipReviewReasons: [{ reviewReason: 'AFTER_CONTRACT_END' }],
        }),
      ]);
      const result = await service.list(9, { month });
      expect(result!.items[0].pendingReviewReasons).toEqual([]);
    });

    it.each([
      // [건강보험 · 국민연금, 고용보험 · 산재보험, 넣지 않은 기본 공제, 공제 미입력]
      [false, false, ['NATIONAL_PENSION', 'EMPLOYMENT_INSURANCE'], false],
      [true, false, ['EMPLOYMENT_INSURANCE'], false],
      [true, false, ['LONG_TERM_CARE_INSURANCE'], true],
      [false, true, ['HEALTH_INSURANCE'], false],
      [false, true, ['EMPLOYMENT_INSURANCE'], true],
    ])(
      '보이지 않는 4대보험 줄이 비어 있어도 공제 미입력이 아니다 — 가입 %s · %s, 빈 줄 %j → %s(WHALEERP-756)',
      async (health, employment, codes, missing) => {
        insuranceMany.mockResolvedValue(() => ({
          isHealthPensionInsured: health,
          isEmploymentInjuryInsured: employment,
        }));
        prisma.payslip.findMany.mockResolvedValue([
          row({
            status: 'DRAFTING',
            payslipItems: codes.map((itemCode) => ({
              itemCategory: 'BASIC',
              payslipItemMaster: { itemCode },
            })),
          }),
        ]);
        const result = await service.list(9, { month });
        expect(result!.items[0].pendingReviewReasons).toEqual(
          missing ? ['DEDUCTION_MISSING'] : [],
        );
      },
    );

    it('가입 여부는 쪽 전체를 한 번에 읽는다 — 가린 줄 · 확정 · 발송된 줄은 읽지 않는다(WHALEERP-756)', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        row({ payslipId: 40, staffMemberId: 30, status: 'DRAFTING' }),
        row({ payslipId: 41, staffMemberId: 31, status: 'REVIEWING' }),
        row({ payslipId: 42, staffMemberId: 32, status: 'SENT' }),
        // 가맹 점포의 동의 안 한 직원 — BM 에게 가린다
        row({
          payslipId: 43,
          staffMemberId: 33,
          storeId: 6,
          status: 'DRAFTING',
        }),
      ]);
      await service.list(9, { month });
      expect(insuranceMany).toHaveBeenCalledTimes(1);
      const [db, asked] = insuranceMany.mock.calls[0] as [
        unknown,
        { payslipId: number }[],
      ];
      expect(db).toBe(prisma);
      expect(asked.map((r) => r.payslipId)).toEqual([40, 41]);
    });

    // 공제 미입력 where 조각(WHALEERP-756) — 9월 명세서의 급여 기간은 9/1 ~ 9/30 이다
    const unentered = (line: object) => ({
      payslipItems: { some: { isEntered: false, ...line } },
    });
    const basic = (codes: string[]) => ({
      itemCategory: 'BASIC',
      payslipItemMaster: { itemCode: { in: codes } },
    });
    const insured = (field: keyof typeof INSURED_IDS) => ({
      payslipId: { in: INSURED_IDS[field] },
    });

    it('검토 대기만 — 확인 안 한 사유 넷 중 하나가 남았거나 보이는 공제가 빈 명세서, BM · BA 에게 가린 줄은 뺀다 · 건수도 가린 줄을 뺀다', async () => {
      prisma.payslip.count.mockResolvedValueOnce(1).mockResolvedValueOnce(8);
      const result = await service.list(9, { month, reviewPending: true });
      const pending = {
        status: { in: ['DRAFTING', 'REVIEWING'] },
        OR: [
          {
            payslipReviewReasons: {
              some: {
                acknowledgedAt: null,
                reviewReason: {
                  in: [
                    'MISSING_ATTENDANCE',
                    'AFTER_CONTRACT_END',
                    'CONTRACT_CHANGED',
                    'ATTENDANCE_NEEDS_REVIEW',
                  ],
                },
              },
            },
          },
          // 공제 미입력 — 추가 공제, 3.3% 를 켜면 원천징수 · 끄면 소득세 · 지방소득세, 4대보험은 그 달에 효력이 있던 계약에서 가입한
          // 것만(운영 정책 v221 PAY-06, WHALEERP-756)
          {
            OR: [
              unentered({ itemCategory: 'ADDITIONAL' }),
              {
                isWithholdingApplied: true,
                ...unentered({ itemCategory: 'WITHHOLDING' }),
              },
              {
                isWithholdingApplied: false,
                ...unentered(basic(['INCOME_TAX', 'LOCAL_INCOME_TAX'])),
              },
              {
                AND: [
                  insured('isHealthPensionInsured'),
                  unentered(
                    basic([
                      'NATIONAL_PENSION',
                      'HEALTH_INSURANCE',
                      'LONG_TERM_CARE_INSURANCE',
                    ]),
                  ),
                ],
              },
              {
                AND: [
                  insured('isEmploymentInjuryInsured'),
                  unentered(basic(['EMPLOYMENT_INSURANCE'])),
                ],
              },
              unentered({
                itemCategory: 'BASIC',
                payslipItemMaster: {
                  itemCode: {
                    notIn: [
                      'INCOME_TAX',
                      'LOCAL_INCOME_TAX',
                      'NATIONAL_PENSION',
                      'HEALTH_INSURANCE',
                      'LONG_TERM_CARE_INSURANCE',
                      'EMPLOYMENT_INSURANCE',
                    ],
                  },
                },
              }),
              // 종류 있는 상여 줄만 — 종류 없는 옛 「상여」 줄은 세지 않는다(WHALEERP-796, PAY-06 · PAY-21 2026-12-10). 카테고리는 보지 않는다(`isAmountMissing` 과 같은 식)
              unentered({
                bonusTypeCode: { not: null },
                payslipItemMaster: { itemCode: 'BONUS' },
              }),
            ],
          },
        ],
      };
      const consentedOnly = {
        OR: [
          { storeId: { in: [5] } },
          {
            storeId: { in: [6] },
            staffMember: {
              account: HQ_SHARING_CONSENTED.account,
            },
          },
        ],
      };
      expect(where().AND).toContainEqual(pending);
      expect(where().AND).toContainEqual(consentedOnly);
      // 건수도 가린 줄을 뺀다 — 목록과의 차이로 가린 직원의 검토 대기 여부가 드러나지 않게(ATT-30, 운영 정책 v218)
      expect(prisma.payslip.count).toHaveBeenLastCalledWith({
        where: { AND: [consentedOnly, SEPTEMBER, pending] },
      });
      expect(result!.reviewPendingCount).toBe(8);
    });

    it('직원명과 검토 대기만을 같이 걸면 검토 대기 건수도 그 이름으로 센다', async () => {
      await service.list(9, {
        month,
        staffName: '서지안',
        reviewPending: true,
      });
      const consentedOnly = {
        OR: [
          { storeId: { in: [5] } },
          {
            storeId: { in: [6] },
            staffMember: {
              account: HQ_SHARING_CONSENTED.account,
            },
          },
        ],
      };
      const name = {
        staffMember: { name: { contains: '서지안', mode: 'insensitive' } },
      };
      expect(prisma.payslip.count).toHaveBeenLastCalledWith({
        where: {
          AND: [
            consentedOnly,
            SEPTEMBER,
            name,
            expect.objectContaining({
              status: { in: ['DRAFTING', 'REVIEWING'] },
            }),
          ],
        },
      });
    });

    it('검토 대기 false 는 거르지 않는다', async () => {
      await service.list(9, { month, reviewPending: false });
      expect(where().AND).toEqual([{ storeId: { in: [5, 6] } }, SEPTEMBER]);
    });

    it('BM · BA 에게 가맹 점포의 동의 안 한 직원 줄은 근무지 · 급여 기간만 남기고 가린다', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        row({ payslipId: 41, storeId: 6 }),
      ]);
      const result = await service.list(9, { month });
      expect(result!.items).toEqual([
        {
          payslipId: null,
          isMasked: true,
          staffName: null,
          storeId: 6,
          storeName: '모리커피 청담점',
          storeIsHq: true,
          periodStartDate: '2026-09-01',
          periodEndDate: '2026-09-30',
          employmentType: null,
          isSplit: false,
          isAttendanceConfirmed: null,
          status: null,
          lastSentAt: null,
          pendingReviewReasons: null,
        },
      ]);
    });

    it('동의한 가맹 점포 직원 · 직영 점포 직원 · 가맹 관리자에게는 가리지 않는다', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        row({
          storeId: 6,
          staffMember: {
            name: '이도윤',
            account: {
              isHqSharingConsented: true,
              hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
            },
          },
        }),
      ]);
      expect((await service.list(9, { month }))!.items[0].isMasked).toBe(false);
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'FM',
        stores: [{ storeId: 6, storeTypeCode: 'FRANCHISE' }],
      });
      prisma.payslip.findMany.mockResolvedValue([row({ storeId: 6 })]);
      expect((await service.list(9, { month }))!.items[0].isMasked).toBe(false);
    });

    it('점포를 찾지 못하면 빈 칸으로 내보내지 않고 500', async () => {
      prisma.store.findMany.mockResolvedValue([]);
      await expect(service.list(9, { month })).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });
  });

  describe('summary', () => {
    const zero = { count: 0, grossPayAmount: 0 };

    it('사용 중인 관리자가 아니면 null', async () => {
      scope.getManageableStores.mockResolvedValue(null);
      await expect(
        service.summary(9, { month, storeId: 5 }),
      ).resolves.toBeNull();
    });

    it('고용형태별 건수 · 지급 합계와 그 합을 준다', async () => {
      prisma.payslip.groupBy.mockResolvedValue([
        {
          employmentType: 'FULL_TIME',
          _count: { _all: 2 },
          _sum: { grossPayAmount: 5_000_000 },
        },
        {
          employmentType: 'PART_TIME',
          _count: { _all: 3 },
          _sum: { grossPayAmount: 1_200_000 },
        },
      ]);
      await expect(service.summary(9, { month, storeId: 5 })).resolves.toEqual({
        month,
        total: { count: 5, grossPayAmount: 6_200_000 },
        fullTime: { count: 2, grossPayAmount: 5_000_000 },
        partTime: { count: 3, grossPayAmount: 1_200_000 },
      });
      // 직영 점포는 가리지 않는다 — 상태 조건 없이 그 점포 · 그 달 전부.
      expect(firstArg(prisma.payslip.groupBy).where).toEqual({
        storeId: 5,
        ...SEPTEMBER,
      });
    });

    it('명세서가 없는 고용형태는 0', async () => {
      prisma.payslip.groupBy.mockResolvedValue([
        {
          employmentType: 'PART_TIME',
          _count: { _all: 1 },
          _sum: { grossPayAmount: 300_000 },
        },
      ]);
      await expect(
        service.summary(9, { month, storeId: 5 }),
      ).resolves.toMatchObject({
        total: { count: 1, grossPayAmount: 300_000 },
        fullTime: zero,
      });
    });

    it('본사 역할에게 가려지는 가맹 점포는 본사 제공 동의한 직원만 센다', async () => {
      await service.summary(9, { month, storeId: 6 });
      expect(firstArg(prisma.payslip.groupBy).where).toEqual({
        storeId: 6,
        ...SEPTEMBER,
        staffMember: {
          account: HQ_SHARING_CONSENTED.account,
        },
      });
    });

    it('본사 역할에게 폐점한 가맹 점포는 동의한 직원 것도 세지 않는다 — 0건, 묻지도 않는다(ATT-30 v227)', async () => {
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
      await expect(
        service.summary(9, { month, storeId: 7 }),
      ).resolves.toMatchObject({ total: { count: 0, grossPayAmount: 0 } });
      expect(prisma.payslip.groupBy).not.toHaveBeenCalled();
    });

    it('가맹 쪽 역할은 가맹 점포도 모두 센다', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'FM',
        stores: [{ storeId: 6, storeTypeCode: 'FRANCHISE' }],
      });
      await service.summary(9, { month, storeId: 6 });
      expect(firstArg(prisma.payslip.groupBy).where).toEqual({
        storeId: 6,
        ...SEPTEMBER,
      });
    });

    it('관리 범위 밖 점포는 읽지 않고 0건', async () => {
      await expect(service.summary(9, { month, storeId: 99 })).resolves.toEqual(
        { month, total: zero, fullTime: zero, partTime: zero },
      );
      expect(prisma.payslip.groupBy).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('관리 범위 안에서만 찾는다', async () => {
      await service.findOne(9, 40);
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith({
        where: { payslipId: 40, storeId: { in: [5, 6] } },
        select: {
          storeId: true,
          staffMember: {
            select: {
              account: {
                select: {
                  isHqSharingConsented: true,
                  hqSharingConsentVersion: true,
                },
              },
            },
          },
        },
      });
    });

    it('사용 중인 관리자가 아니거나 없거나 범위 밖이면 null', async () => {
      scope.getManageableStores.mockResolvedValueOnce(null);
      await expect(service.findOne(9, 40)).resolves.toBeNull();
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(service.findOne(9, 40)).resolves.toBeNull();
      expect(prisma.payslip.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('가려지는 명세서는 나머지를 읽기 전에 null — 목록과 같은 기준', async () => {
      prisma.payslip.findFirst.mockResolvedValue({
        storeId: 6,
        staffMember: { account: { isHqSharingConsented: false } },
      });
      await expect(service.findOne(9, 41)).resolves.toBeNull();
      expect(prisma.payslip.findUniqueOrThrow).not.toHaveBeenCalled();
      // 가입 여부도 읽지 않는다 — 가린 명세서의 계약 체크가 새지 않게(WHALEERP-756)
      expect(insuranceOne).not.toHaveBeenCalled();
    });

    it('확인한 출퇴근 누락 사유만 남았으면 상세도 출퇴근 확인(true) — 목록과 같은 판정(확정 뒤, PR #169 리뷰)', async () => {
      prisma.payslip.findUniqueOrThrow.mockResolvedValue(
        detailRow({
          payslipReviewReasons: [
            {
              payslipReviewReasonId: 3,
              reviewReason: 'MISSING_ATTENDANCE',
              detail: '출퇴근 기록 2일 누락',
              acknowledgedAt: new Date('2026-10-05T00:00:00.000Z'),
            },
          ],
        }),
      );
      const result = await service.findOne(9, 40);
      expect(result!.isAttendanceConfirmed).toBe(true);
    });

    it('4대보험 가입 여부를 그 명세서의 직원 레코드 · 급여 기간으로 세어 싣는다(WHALEERP-756)', async () => {
      insuranceOne.mockResolvedValue({
        isHealthPensionInsured: true,
        isEmploymentInjuryInsured: false,
      });
      const result = await service.findOne(9, 40);
      expect(result).toMatchObject({
        isHealthPensionInsured: true,
        isEmploymentInjuryInsured: false,
      });
      expect(insuranceOne).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          staffMemberId: 30,
          periodStartDate: d('2026-09-01'),
          periodEndDate: d('2026-09-30'),
        }),
      );
    });

    it('지급 · 공제 항목 · 실지급액 · 검토 대기 사유 · 처리 이력 · 발송 이력을 담는다', async () => {
      const result = await service.findOne(9, 40);
      expect(result).toEqual({
        payslipId: 40,
        staffMemberId: 30,
        staffName: '서지안',
        retiredDate: null,
        storeId: 5,
        storeName: '모리커피 서초점',
        storeIsHq: false,
        contractId: 7,
        periodStartDate: '2026-09-01',
        periodEndDate: '2026-09-30',
        employmentType: 'PART_TIME',
        status: 'REVIEWING',
        isPremiumApplied: true,
        isWithholdingApplied: true,
        isSplit: false,
        taxableGrossAmount: 1_000_000,
        needsSplit: false,
        siblings: [],
        splitTotals: null,
        deductionSplit: null,
        // 검토 중 — 발송할 수 없어 0(PAY-25, 결정 기록 18)
        sendTogetherCount: 0,
        isHealthPensionInsured: true,
        isEmploymentInjuryInsured: true,
        grossPayAmount: 1_000_000,
        totalDeductionAmount: 33_000,
        netPayAmount: 967_000,
        attendanceStartDate: '2026-08-26',
        attendanceEndDate: '2026-09-25',
        isAttendanceConfirmed: false,
        confirmedAt: null,
        confirmableFrom: '2026-10-01',
        createdAt: new Date('2026-10-01T00:00:00.000Z'),
        updatedAt: new Date('2026-10-02T00:00:00.000Z'),
        contract: { contractId: 7, status: 'SIGNED', wageAmount: 10_320 },
        items: [
          {
            payslipItemId: 1,
            itemCategory: 'EARNING',
            payslipItemMasterId: 1,
            itemCode: 'BASE_PAY',
            itemName: '기본급',
            isTaxFree: false,
            calculatedAmount: 1_000_000,
            adjustedAmount: null,
            isEntered: true,
            bonusTypeCode: null,
          },
          // 상여 줄 — 종류 코드와 붙일 때 이름(WHALEERP-796)
          {
            payslipItemId: 2,
            itemCategory: 'EARNING',
            payslipItemMasterId: 8,
            itemCode: 'BONUS',
            itemName: '만근상여',
            isTaxFree: false,
            calculatedAmount: null,
            adjustedAmount: 30_000,
            isEntered: true,
            bonusTypeCode: 'PERFECT_ATTENDANCE',
          },
        ],
        reviewReasons: [
          {
            payslipReviewReasonId: 3,
            reviewReason: 'MISSING_ATTENDANCE',
            detail: '출퇴근 기록 2일 누락',
            acknowledgedAt: null,
          },
        ],
        logs: [
          {
            payslipLogId: 9,
            logType: 'EDIT',
            fromStatus: null,
            toStatus: null,
            summary: '연장근로수당 96,000원 → 128,000원',
            changedBy: 77,
            changedByName: '김관리',
            changedAt: new Date('2026-10-02T00:00:00.000Z'),
          },
          {
            payslipLogId: 8,
            logType: 'DRAFT',
            fromStatus: null,
            toStatus: 'DRAFTING',
            summary: '초안 생성',
            changedBy: null,
            changedByName: null,
            changedAt: new Date('2026-10-01T00:00:00.000Z'),
          },
        ],
        dispatches: [],
        canViewPayrollAccount: false,
        payrollAccount: null,
        payrollAccountUnavailable: false,
        // 저장된 주 줄이 없다(정직원 · 옛 명세서 · 미계산)
        workBreakdown: null,
      });
      const select = (
        prisma.payslip.findUniqueOrThrow.mock.calls[0] as [
          { select: { payslipItems: { select: Record<string, unknown> } } },
        ]
      )[0].select;
      expect(select.payslipItems.select.bonusTypeCode).toBe(true);
    });

    it('일자별 근무 내역(WHALEERP-794) — 저장된 두 표를 날짜 · 주 순으로 읽어 주에 넣고 소계 · 안내 여부를 셈한다', async () => {
      prisma.payslip.findUniqueOrThrow.mockResolvedValue(
        detailRow({
          ...workRows(),
          payslipItems: [
            earning(1, 'BASE_PAY', 50_000),
            earning(2, 'WEEKLY_HOLIDAY_PAY', 0),
            earning(3, 'OVERTIME_PAY', 0),
          ],
        }),
      );
      const result = await service.findOne(9, 40);
      expect(result!.workBreakdown).toEqual({
        weeks: [
          {
            ...workRows().payslipWorkWeeks[0],
            weekStartDate: '2026-09-07',
            days: [
              {
                ...workRows().payslipWorkDays[0],
                workDate: '2026-09-07',
                weekday: 'MON',
              },
            ],
            amount: 50_000,
            weeklyHolidayMinutes: 0,
            totalAmount: 50_000,
          },
        ],
        totalAmount: 50_000,
        isDifferentFromItems: false,
        holidays: [],
      });
      const args = firstArg(prisma.payslip.findUniqueOrThrow) as {
        select: Record<string, { orderBy?: unknown }>;
      };
      expect(args.select.payslipWorkDays.orderBy).toEqual({ workDate: 'asc' });
      expect(args.select.payslipWorkWeeks.orderBy).toEqual({
        weekStartDate: 'asc',
      });
    });

    it('일자별 근무 내역 — 급여 기간 안의 공식 휴일을 holidays 로 싣는다(WHALEERP-825)', async () => {
      prisma.payslip.findUniqueOrThrow.mockResolvedValue(
        detailRow({ ...workRows() }),
      );
      // 기간(9/1 ~ 9/30) 밖 휴일이 섞여 와도 거른다
      prisma.publicHoliday.findMany.mockResolvedValue([
        { holidayDate: d('2026-09-25'), name: '추석' },
        { holidayDate: d('2026-10-03'), name: '개천절' },
      ]);
      const result = await service.findOne(9, 40);
      expect(result!.workBreakdown!.holidays).toEqual([
        { date: '2026-09-25', name: '추석' },
      ]);
    });

    it('일자별 근무 내역 — 기본급을 고쳤으면 isDifferentFromItems', async () => {
      prisma.payslip.findUniqueOrThrow.mockResolvedValue(
        detailRow({
          ...workRows(),
          payslipItems: [
            { ...earning(1, 'BASE_PAY', 50_000), adjustedAmount: 55_000 },
            earning(2, 'WEEKLY_HOLIDAY_PAY', 0),
            earning(3, 'OVERTIME_PAY', 0),
          ],
        }),
      );
      const result = await service.findOne(9, 40);
      expect(result!.workBreakdown!.isDifferentFromItems).toBe(true);
    });

    describe('급여 계좌(2026-11-30) — 직원 상세 근로계약 요약과 같은 판정 · 같은 읽기', () => {
      const sealed = (plain: string, staffId = 30) =>
        encryptPersonalData(
          KEY,
          plain,
          staffTaxProfileAad('payroll_account_number_encrypted', staffId),
        );

      it('볼 수 없으면(본사 역할의 가맹 직원) 신고 정보를 읽지 않고 줄을 숨기게 false · null', async () => {
        await expect(service.findOne(9, 40)).resolves.toMatchObject({
          canViewPayrollAccount: false,
          payrollAccount: null,
          payrollAccountUnavailable: false,
        });
        expect(scope.canManageStaffAccount).toHaveBeenCalledWith(
          9,
          30,
          undefined,
        );
        expect(prisma.staffTaxProfile.findUnique).not.toHaveBeenCalled();
      });

      it('볼 수 있으면 그 명세서 직원의 은행 이름 · 계좌번호 전체', async () => {
        scope.canManageStaffAccount.mockResolvedValue(true);
        prisma.staffTaxProfile.findUnique.mockResolvedValue({
          bankCode: 'B004',
          payrollAccountNumberEncrypted: sealed('12345678901234'),
        });
        prisma.codeItem.findFirst.mockResolvedValue({ label: 'KB국민은행' });
        await expect(service.findOne(9, 40)).resolves.toMatchObject({
          canViewPayrollAccount: true,
          payrollAccount: {
            bankName: 'KB국민은행',
            accountNumber: '12345678901234',
          },
          payrollAccountUnavailable: false,
        });
        expect(firstArg(prisma.staffTaxProfile.findUnique)).toMatchObject({
          where: { staffMemberId: 30 },
        });
      });

      it('볼 수 있어도 신고 정보가 없으면 null', async () => {
        scope.canManageStaffAccount.mockResolvedValue(true);
        await expect(service.findOne(9, 40)).resolves.toMatchObject({
          canViewPayrollAccount: true,
          payrollAccount: null,
          payrollAccountUnavailable: false,
        });
      });

      it('풀 수 없으면(다른 직원의 AAD 로 봉인됨) 계좌만 null · payrollAccountUnavailable — 명세서는 그대로 준다', async () => {
        scope.canManageStaffAccount.mockResolvedValue(true);
        prisma.staffTaxProfile.findUnique.mockResolvedValue({
          bankCode: 'B004',
          payrollAccountNumberEncrypted: sealed('12345678901234', 31),
        });
        await expect(service.findOne(9, 40)).resolves.toMatchObject({
          payslipId: 40,
          canViewPayrollAccount: true,
          payrollAccount: null,
          payrollAccountUnavailable: true,
        });
      });

      it('근로계약 관리 조회 권한이 없으면 급여명세서 권한만으로는 보지 않는다 — 범위도 묻지 않고 신고 정보도 읽지 않는다', async () => {
        prisma.roleGroupMenu.count.mockResolvedValue(0);
        scope.canManageStaffAccount.mockResolvedValue(true);
        await expect(service.findOne(9, 40)).resolves.toMatchObject({
          canViewPayrollAccount: false,
          payrollAccount: null,
          payrollAccountUnavailable: false,
        });
        expect(scope.canManageStaffAccount).not.toHaveBeenCalled();
        expect(prisma.staffTaxProfile.findUnique).not.toHaveBeenCalled();
        expect(firstArg(prisma.adminAccount.findFirst)).toMatchObject({
          where: { adminAccountId: 9 },
        });
        // 급여명세서가 아니라 근로계약 관리 메뉴의 조회 권한을 묻는다 — 계좌를 보는 사람 범위가 넓어지지 않게(2026-11-30 사용자 결정)
        expect(firstArg(prisma.roleGroupMenu.count)).toMatchObject({
          where: {
            roleGroupId: 3,
            OR: [{ isReadable: true }],
            menu: { url: '/contracts' },
          },
        });
      });

      it('가려지는 명세서(404)는 볼 수 있는지 묻지도 않는다', async () => {
        prisma.payslip.findFirst.mockResolvedValue(null);
        await expect(service.findOne(9, 40)).resolves.toBeNull();
        expect(scope.canManageStaffAccount).not.toHaveBeenCalled();
      });
    });

    it('그 명세서 직원 레코드의 퇴직일을 YYYY-MM-DD 로 준다 — 화면이 「퇴직 · 퇴직 예정」을 보인다(WHALEERP-764)', async () => {
      prisma.payslip.findUniqueOrThrow.mockResolvedValue(
        detailRow({
          staffMember: { name: '서지안', retiredDate: d('2026-09-14') },
        }),
      );
      await expect(service.findOne(9, 40)).resolves.toMatchObject({
        retiredDate: '2026-09-14',
      });
      const args = firstArg(prisma.payslip.findUniqueOrThrow) as {
        select: { staffMember: unknown };
      };
      expect(args.select.staffMember).toEqual({
        select: { name: true, retiredDate: true },
      });
    });

    it('항목은 급여 항목 순서, 이력은 최근 것이 위, 발송 이력은 보낸 순서로 읽는다', async () => {
      await service.findOne(9, 40);
      const args = firstArg(prisma.payslip.findUniqueOrThrow) as {
        where: unknown;
        select: Record<string, { orderBy?: unknown }>;
      };
      expect(args.where).toEqual({ payslipId: 40 });
      expect(args.select.payslipItems.orderBy).toEqual([
        { payslipItemMaster: { sortOrder: 'asc' } },
        { payslipItemId: 'asc' },
      ]);
      expect(args.select.payslipLogs.orderBy).toEqual([
        { changedAt: 'desc' },
        { payslipLogId: 'desc' },
      ]);
      expect(args.select.payslipDispatches.orderBy).toEqual([
        { sentAt: 'asc' },
        { payslipDispatchId: 'asc' },
      ]);
    });

    describe('고용 형태가 바뀌어 나눈 장(PAY-25, WHALEERP-821)', () => {
      const line = (
        payslipItemId: number,
        itemCode: string,
        over: object = {},
      ) => ({
        payslipItemId,
        payslipItemMasterId: payslipItemId,
        itemCategory: 'BASIC',
        itemName: itemCode,
        isTaxFree: false,
        isEntered: false,
        adjustedAmount: null,
        calculatedAmount: null,
        payslipItemMaster: { itemCode },
        ...over,
      });
      const sheet = (over: object) => ({
        payslipId: 40,
        staffMemberId: 30,
        periodStartDate: d('2026-09-01'),
        periodEndDate: d('2026-09-06'),
        employmentType: 'PART_TIME',
        status: 'REVIEWING',
        isWithholdingApplied: false,
        grossPayAmount: 500_000,
        totalDeductionAmount: 0,
        netPayAmount: 500_000,
        updatedAt: new Date('2026-10-02T00:00:00.000Z'),
        payslipItems: [line(1, 'INCOME_TAX')],
        taxableGrossAmount: 500_000,
        insurance: {
          isHealthPensionInsured: false,
          isEmploymentInjuryInsured: false,
        },
        ...over,
      });
      const group = [
        sheet({}),
        sheet({
          payslipId: 41,
          periodStartDate: d('2026-09-07'),
          periodEndDate: d('2026-09-30'),
          employmentType: 'FULL_TIME',
          grossPayAmount: 1_200_000,
          netPayAmount: 1_200_000,
          taxableGrossAmount: 1_000_000,
          payslipItems: [line(1, 'INCOME_TAX', { payslipItemId: 2 })],
        }),
      ];

      beforeEach(() => {
        prisma.payslip.findUniqueOrThrow.mockResolvedValue(
          detailRow({
            periodEndDate: d('2026-09-06'),
            isWithholdingApplied: false,
          }),
        );
        splitGroup.mockResolvedValue(group);
        // 범위 확인(첫 읽기)과 같은 달 마지막 장 읽기(확정할 수 있는 날)
        prisma.payslip.findFirst.mockImplementation(
          (args: { select: Record<string, unknown> }) =>
            Promise.resolve(
              args.select.periodEndDate
                ? {
                    periodStartDate: d('2026-09-07'),
                    periodEndDate: d('2026-09-30'),
                    employmentType: 'FULL_TIME',
                  }
                : {
                    storeId: 5,
                    staffMember: { account: { isHqSharingConsented: false } },
                  },
            ),
        );
      });

      it('같은 달 장 카드 · 합계 · 나눌 수 있는 공제를 준다 — 상세의 과세 지급액은 비과세 지급 줄을 뺀 값', async () => {
        const result = await service.findOne(9, 40);
        expect(splitGroup).toHaveBeenCalledWith(prisma, 30, d('2026-09-01'));
        expect(result).toMatchObject({
          isSplit: true,
          needsSplit: false,
          siblings: [
            {
              payslipId: 40,
              periodStartDate: '2026-09-01',
              periodEndDate: '2026-09-06',
              employmentType: 'PART_TIME',
              status: 'REVIEWING',
              taxableGrossAmount: 500_000,
            },
            {
              payslipId: 41,
              periodStartDate: '2026-09-07',
              periodEndDate: '2026-09-30',
              employmentType: 'FULL_TIME',
              taxableGrossAmount: 1_000_000,
            },
          ],
          splitTotals: {
            taxableGrossAmount: 1_500_000,
            grossPayAmount: 1_700_000,
            totalDeductionAmount: 0,
            netPayAmount: 1_700_000,
          },
          deductionSplit: {
            items: [
              {
                payslipItemMasterId: 1,
                itemCode: 'INCOME_TAX',
                itemName: 'INCOME_TAX',
                payslipIds: [40, 41],
              },
            ],
            isStale: false,
          },
        });
      });

      it('참여 장이 모두 넣었고 지금 과세 지급액으로 다시 나눈 몫과 다르면 isStale — 같으면 false', async () => {
        const entered = (a: number, b: number) => [
          {
            ...group[0],
            payslipItems: [
              line(1, 'INCOME_TAX', { isEntered: true, adjustedAmount: a }),
            ],
          },
          {
            ...group[1],
            payslipItems: [
              line(1, 'INCOME_TAX', {
                payslipItemId: 2,
                isEntered: true,
                adjustedAmount: b,
              }),
            ],
          },
        ];
        splitGroup.mockResolvedValue(entered(10_000, 20_000));
        expect((await service.findOne(9, 40))!.deductionSplit?.isStale).toBe(
          false,
        );
        splitGroup.mockResolvedValue(entered(15_000, 15_000));
        expect((await service.findOne(9, 40))!.deductionSplit?.isStale).toBe(
          true,
        );
      });

      it('확정할 수 있는 날은 같은 달 마지막 장 기준 — 모든 장이 같은 값', async () => {
        await expect(service.findOne(9, 40)).resolves.toMatchObject({
          confirmableFrom: '2026-10-01',
        });
      });

      it('나누지 않은 섞인 장이면 needsSplit — 확정과 같은 함수', async () => {
        prisma.payslip.findUniqueOrThrow.mockResolvedValue(detailRow());
        needsSplit.mockResolvedValue(true);
        await expect(service.findOne(9, 40)).resolves.toMatchObject({
          isSplit: false,
          needsSplit: true,
          siblings: [],
          splitTotals: null,
          deductionSplit: null,
        });
        expect(needsSplit).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({ payslipId: 40, status: 'REVIEWING' }),
        );
        expect(splitGroup).not.toHaveBeenCalled();
      });
    });

    it('확정할 수 있는 첫날 — 기간 중 퇴직하면 퇴직 다음 날, 작성 중도 준다(WHALEERP-690)', async () => {
      prisma.staffMember.findUniqueOrThrow.mockResolvedValue({
        retiredDate: d('2026-09-14'),
      });
      prisma.payslip.findUniqueOrThrow.mockResolvedValue(
        detailRow({ status: 'DRAFTING' }),
      );
      await expect(service.findOne(9, 40)).resolves.toMatchObject({
        confirmableFrom: '2026-09-15',
      });
    });

    it('확정할 수 있는 첫날 — 급여 기간 계약이 기간 중 끝나면 종료 다음 날, 확정과 같은 계약 · 기간으로 판정한다', async () => {
      prisma.contract.findMany
        .mockResolvedValueOnce([{ contractId: 7 }])
        .mockResolvedValueOnce([
          {
            status: 'SIGNED',
            endDate: d('2026-09-20'),
            contractStatusHistories: [],
          },
        ]);
      await expect(service.findOne(9, 40)).resolves.toMatchObject({
        confirmableFrom: '2026-09-21',
      });
      type Where = { where: Record<string, unknown> };
      const [periodQuery, endQuery] = prisma.contract.findMany.mock
        .calls as Where[][];
      expect(periodQuery[0].where).toMatchObject({ staffMemberId: 30 });
      expect(endQuery[0].where).toEqual({ contractId: { in: [7] } });
      const [[renewalQuery]] = prisma.contract.count.mock.calls as Where[][];
      expect(renewalQuery.where).toMatchObject({
        staffMemberId: 30,
        previousContractId: { in: [7] },
      });
    });

    it('확정할 수 없는 상태면 확정 가능일은 null 이고 계산하지 않는다', async () => {
      for (const status of ['CONFIRMED', 'SENT']) {
        prisma.payslip.findUniqueOrThrow.mockResolvedValue(
          detailRow({ status }),
        );
        prisma.contract.findMany.mockClear();
        await expect(service.findOne(9, 40)).resolves.toMatchObject({
          confirmableFrom: null,
        });
        expect(prisma.contract.findMany).not.toHaveBeenCalled();
      }
    });

    describe('sendTogetherCount — 지금 [발송]하면 나갈 장 수(결정 기록 18, 발송과 같은 함수)', () => {
      /** 같은 달 장 한 줄(발송 묶음 판정이 읽는 칸) */
      const groupRow = (payslipId: number, status: string, sent: boolean) => ({
        payslipId,
        staffMemberId: 30,
        status,
        periodStartDate: d(payslipId === 39 ? '2026-09-01' : '2026-09-07'),
        periodEndDate: d(payslipId === 39 ? '2026-09-06' : '2026-09-30'),
        employmentType: payslipId === 39 ? 'PART_TIME' : 'FULL_TIME',
        payslipDispatches: sent ? [{ payslipDispatchId: 1 }] : [],
      });
      const countFor = async (
        status: string,
        group: object[],
        period: object = {
          periodStartDate: d('2026-09-07'),
          periodEndDate: d('2026-09-30'),
        },
      ) => {
        prisma.payslip.findUniqueOrThrow.mockResolvedValue(
          detailRow({ status, employmentType: 'FULL_TIME', ...period }),
        );
        prisma.payslip.findMany.mockResolvedValue(group);
        return (await service.findOne(9, 40))!.sendTogetherCount;
      };

      it('확정 · 처음 보냄 · 같은 달 다른 장도 확정이면 2 — 그 직원 · 그 달 장을 읽는다', async () => {
        await expect(
          countFor('CONFIRMED', [
            groupRow(39, 'CONFIRMED', false),
            groupRow(40, 'CONFIRMED', false),
          ]),
        ).resolves.toBe(2);
        expect(prisma.payslip.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              staffMemberId: { in: [30] },
              periodStartDate: { gte: d('2026-09-01'), lt: d('2026-10-01') },
            },
          }),
        );
      });

      it('처음 보냄인데 다른 장이 검토 중이면 0(발송 422)', async () => {
        await expect(
          countFor('CONFIRMED', [
            groupRow(39, 'REVIEWING', false),
            groupRow(40, 'CONFIRMED', false),
          ]),
        ).resolves.toBe(0);
      });

      it('모두 보낸 뒤 두 장을 확정 취소 → 다시 확정했으면 1(이 장만 감)', async () => {
        await expect(
          countFor('CONFIRMED', [
            groupRow(39, 'CONFIRMED', true),
            groupRow(40, 'CONFIRMED', true),
          ]),
        ).resolves.toBe(1);
      });

      it('나누지 않은 확정 장은 1', async () => {
        await expect(
          countFor('CONFIRMED', [groupRow(40, 'CONFIRMED', false)], {
            periodStartDate: d('2026-09-01'),
            periodEndDate: d('2026-09-30'),
          }),
        ).resolves.toBe(1);
      });

      it('확정이 아니면 발송 묶음을 읽지 않고 0', async () => {
        for (const status of ['DRAFTING', 'REVIEWING', 'SENT']) {
          prisma.payslip.findMany.mockClear();
          // 나누지 않은 장(그 달 전체)
          await expect(
            countFor(status, [], {
              periodStartDate: d('2026-09-01'),
              periodEndDate: d('2026-09-30'),
            }),
          ).resolves.toBe(0);
          // 발송 묶음 읽기(sendGroups — 직원 목록 조건) 없음. 확정 가능일의 같은 달 장 읽기는 따로다
          expect(prisma.payslip.findMany).not.toHaveBeenCalledWith(
            expect.objectContaining({
              where: expect.objectContaining({
                staffMemberId: { in: [30] },
              }) as unknown,
            }),
          );
        }
      });
    });

    it('점포를 찾지 못하면 500', async () => {
      prisma.store.findMany.mockResolvedValue([]);
      await expect(service.findOne(9, 40)).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });
  });
});
