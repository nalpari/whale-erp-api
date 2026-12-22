import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  attendanceReviewReasons,
  confirmableFrom,
  MIXED_EMPLOYMENT_DETAIL,
  OLD_MIXED_EMPLOYMENT_DETAIL,
  periodContractIds,
} from './payslip-attendance-reasons';
import type { SplitSheet } from './payslip-split';
import { calculatePayslip, payInputOf } from './payslip-calculation';
import { CodesService } from '../codes/codes.service';
import { PayslipEditService } from './payslip-edit.service';
import { PayslipListService } from './payslip-list.service';
import { payslipInsurance, payslipInsuranceMany } from './payslip-insurance';
import { workBreakdownOf } from './payslip-shared';
import { createDraftSheet, loadDraftMasters } from './payslip-draft-sheet';
import {
  employmentBoundaries,
  loadSegments,
  loadSplitGroup,
  sheetNeedsSplit,
} from './payslip-split';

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
const NOT_INSURED = {
  isHealthPensionInsured: false,
  isEmploymentInjuryInsured: false,
};
const insuranceOne = payslipInsurance as jest.Mock;
const insuranceMany = payslipInsuranceMany as jest.Mock;
beforeEach(() => {
  insuranceOne.mockReset().mockResolvedValue(NOT_INSURED);
  insuranceMany.mockReset().mockResolvedValue(() => BOTH_INSURED);
});

// 여기서 흉내 내는 것(PAY-25): 구간 나누기(splitSegments)와 고용 형태 경계 · needsSplit · 같은 달 묶음 읽기(loadSplitGroup)는
// payslip-split.spec, loadSegments 와 재계약 하루 겹침 계산은 payslip-split-renewal.spec 이 본다.
// 기본은 나누지 않는 달 — 구간 하나 · 경계 없음 · 같은 달 다른 장 없음 · 섞이지 않음. 나누는 시험에서 바꾼다
jest.mock('./payslip-split', () => ({
  ...jest.requireActual<object>('./payslip-split'),
  loadSegments: jest.fn(),
  employmentBoundaries: jest.fn(),
  sheetNeedsSplit: jest.fn(),
  loadSplitGroup: jest.fn(),
}));
const segmentsOf = loadSegments as jest.Mock;
const boundariesOf = employmentBoundaries as jest.Mock;
const needsSplit = sheetNeedsSplit as jest.Mock;
const splitGroup = loadSplitGroup as jest.Mock;
const NO_BOUNDARY = { leadingBoundary: false, trailingBoundary: false };
beforeEach(() => {
  segmentsOf.mockReset().mockResolvedValue([]);
  boundariesOf.mockReset().mockResolvedValue(NO_BOUNDARY);
  needsSplit.mockReset().mockResolvedValue(false);
  splitGroup.mockReset().mockResolvedValue([]);
});

// 나머지 구간의 새 초안(다시 계산의 나누기)은 초안 작성과 같은 함수다 — 만드는 규칙은 payslip-draft.service.spec 이 본다
jest.mock('./payslip-draft-sheet', () => ({
  ...jest.requireActual<object>('./payslip-draft-sheet'),
  createDraftSheet: jest.fn(),
  loadDraftMasters: jest.fn(),
}));
const draftSheet = createDraftSheet as jest.Mock;
const draftMasters = loadDraftMasters as jest.Mock;
beforeEach(() => {
  draftSheet
    .mockReset()
    .mockResolvedValue({ payslipId: 41, hasMissingAttendance: false });
  draftMasters.mockReset().mockResolvedValue([]);
});

// 금액 계산(WHALEERP-227)은 pay-calculation.spec 이 본다. 여기서는 계산값이 줄 · 합계 · 이력으로 옮겨지는지만 본다.
jest.mock('./payslip-calculation', () => ({
  ...jest.requireActual<object>('./payslip-calculation'),
  calculatePayslip: jest.fn(),
  payInputOf: jest.fn(),
}));
const calculate = calculatePayslip as jest.Mock;
const payInput = payInputOf as jest.Mock;
jest.mock('./payslip-attendance-reasons', () => ({
  ...jest.requireActual<object>('./payslip-attendance-reasons'),
  attendanceReviewReasons: jest.fn(),
  // 확정할 수 있는 날의 판정(퇴직 · 계약 종료)은 payslip-attendance-reasons.spec 이 본다
  confirmableFrom: jest.fn(),
  // 고용형태가 섞인 경우는 payslip-attendance-reasons.spec · pay-calculation.spec 이 본다
  contractsEmploymentMixed: () => Promise.resolve(false),
  periodContractIds: jest.fn(),
}));
const attendanceReasons = attendanceReviewReasons as jest.Mock;
const contractIdsOf = periodContractIds as jest.Mock;
const confirmable = confirmableFrom as jest.Mock;
const pay = (over: object = {}) => ({
  basePay: 1_000_000,
  weeklyHolidayPay: 0,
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
  ...over,
});

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const UPDATED = '2026-10-19T01:00:00.000Z';

const located = (over: object = {}) => ({
  storeId: 5,
  contractId: 7,
  staffMemberId: 30,
  status: 'DRAFTING',
  employmentType: 'PART_TIME',
  periodStartDate: d('2026-10-01'),
  periodEndDate: d('2026-10-31'),
  isPremiumApplied: true,
  isWithholdingApplied: true,
  staffMember: { account: { isHqSharingConsented: false } },
  ...over,
});

const master = (id: number, itemCode: string, isSystemCalculated = false) => ({
  payslipItemMasterId: id,
  itemCode,
  isSystemCalculated,
});
const line = (
  id: number,
  category: string,
  itemName: string,
  m: ReturnType<typeof master>,
  over: object = {},
) => ({
  payslipItemId: id,
  itemCategory: category,
  payslipItemMasterId: m.payslipItemMasterId,
  itemName,
  calculatedAmount: null,
  adjustedAmount: null,
  isEntered: false,
  workMinutes: null,
  calculationText: null,
  bonusTypeCode: null,
  payslipItemMaster: m,
  ...over,
});

const BASE = master(1, 'BASE_PAY', true);
const BONUS = master(8, 'BONUS');
const MEAL = master(9, 'MEAL_ALLOWANCE');
const PENSION = master(12, 'NATIONAL_PENSION');
const INCOME_TAX = master(16, 'INCOME_TAX');
const SETTLEMENT = master(18, 'YEAR_END_SETTLEMENT');
const STOCK = master(27, 'STOCK_OPTION');
const BIZ_TAX = master(28, 'BUSINESS_INCOME_TAX');

// 새 초안에는 상여 줄이 없다(WHALEERP-796) — 상여 줄은 시험마다 붙인다
const lines = () => [
  line(101, 'EARNING', '기본급', BASE, {
    calculatedAmount: 1_000_000,
    isEntered: true,
  }),
  line(109, 'EARNING', '식대', MEAL),
  line(112, 'BASIC', '국민연금', PENSION),
  line(116, 'BASIC', '소득세', INCOME_TAX),
  line(128, 'WITHHOLDING', '사업소득세(3%)', BIZ_TAX),
  line(127, 'ADDITIONAL', '스톡옵션', STOCK, {
    adjustedAmount: 5_000,
    isEntered: true,
  }),
];
/** 배포 전에 만든 종류 없는 옛 「상여」 줄(미입력) */
const OLD_BONUS = () => line(108, 'EARNING', '상여', BONUS);
/** 종류를 골라 붙인 상여 줄 */
const bonusLine = (
  id: number,
  bonusTypeCode: string,
  itemName: string,
  over: object = {},
) => line(id, 'EARNING', itemName, BONUS, { bonusTypeCode, ...over });
/** 기본 줄에 상여 줄을 더한다 — 급여 항목 순서대로 기본급(1) 다음 · 식대(9) 앞(상여 8) */
const withLines = (...extra: ReturnType<typeof line>[]) => {
  const [base, ...rest] = lines();
  return [base, ...extra, ...rest];
};

describe('PayslipEditService', () => {
  let service: PayslipEditService;
  let scope: { getManageableStores: jest.Mock };
  let detail: { findOne: jest.Mock };
  let codes: { forBpId: jest.Mock };
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
    payslip: {
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      findMany: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
    };
    payslipItem: {
      findMany: jest.Mock;
      update: jest.Mock;
      create: jest.Mock;
      deleteMany: jest.Mock;
    };
    payslipItemMaster: { findMany: jest.Mock; findUniqueOrThrow: jest.Mock };
    store: { findUniqueOrThrow: jest.Mock };
    payslipReviewReason: {
      updateMany: jest.Mock;
      findMany: jest.Mock;
      deleteMany: jest.Mock;
      createMany: jest.Mock;
    };
    payslipLog: { create: jest.Mock };
    payslipWorkDay: {
      deleteMany: jest.Mock;
      createMany: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
    };
    payslipWorkWeek: {
      deleteMany: jest.Mock;
      createMany: jest.Mock;
      count: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
    };
    codeItem: { findMany: jest.Mock };
    staffMember: { findUniqueOrThrow: jest.Mock };
  };

  beforeEach(async () => {
    calculate.mockReset().mockResolvedValue(pay());
    payInput.mockReset();
    attendanceReasons.mockReset().mockResolvedValue([]);
    contractIdsOf.mockReset().mockResolvedValue([7]);
    confirmable.mockReset().mockResolvedValue('2026-11-01');
    scope = {
      getManageableStores: jest.fn().mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [
          { storeId: 5, storeTypeCode: 'DIRECT' },
          { storeId: 6, storeTypeCode: 'FRANCHISE' },
        ],
      }),
    };
    detail = { findOne: jest.fn().mockResolvedValue({ payslipId: 40 }) };
    // 명세서 점포(5)의 BP(2)가 쓰는 상여 종류 — CodesService 의 BP 공통코드 읽기(사용 중 · 표시 순서)
    codes = {
      forBpId: jest.fn().mockResolvedValue({
        BONUS_TYPE: [
          { value: 'PERFECT_ATTENDANCE', label: '만근상여', order: 1 },
          { value: 'INCENTIVE', label: '인센티브', order: 2 },
        ],
      }),
    };
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(0),
      // 다시 계산이 같은 달 장을 잠그는 SELECT … FOR UPDATE(결정 기록 16) — 잠금 쿼리가 실제 DB 에서 도는지는 e2e 가 본다(잠금 · 교착 자체는
      // 시험하지 않음)
      $queryRaw: jest.fn().mockResolvedValue([]),
      payslip: {
        findFirst: jest.fn().mockResolvedValue(located()),
        findUnique: jest.fn().mockResolvedValue({ status: 'DRAFTING' }),
        // 같은 달 장(다시 계산의 맞닿은 장 찾기 · 나눈 장 사유 기간 목록) — 기본은 다른 장 없음
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      payslipItem: {
        findMany: jest.fn().mockResolvedValue(lines()),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      payslipItemMaster: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...SETTLEMENT,
            name: '연말(중도)정산',
            category: 'ADDITIONAL',
            isTaxFree: false,
          },
        ]),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          payslipItemMasterId: 8,
          isTaxFree: false,
          isActive: true,
        }),
      },
      store: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ bpCodeId: 2 }),
      },
      payslipReviewReason: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      payslipLog: { create: jest.fn().mockResolvedValue({}) },
      // 저장된 일자별 근무 내역 — 기본은 표가 없다(주 줄 0, 옛 명세서 판정은 새 계산에 내역이 있을 때만). 주 줄 있는 명세서의 가산
      // 변경(WHALEERP-794 리뷰 ⑦)은 「일자별 근무 내역」에서 줄을 돌려준다
      payslipWorkDay: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      payslipWorkWeek: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      // 비과세 상한 공통코드 TAX_FREE_LIMIT(WHALEERP-817) — 식대 · 자가운전보조금 각 200,000원
      codeItem: {
        findMany: jest.fn().mockResolvedValue(
          ['MEAL_ALLOWANCE', 'CAR_ALLOWANCE'].map((itemCode) => ({
            itemCode,
            label: '200000',
            status: 'ACTIVE',
            isDeleted: false,
            codeGroup: { status: 'ACTIVE', isDeleted: false },
          })),
        ),
      },
      // 세 수당 일할(PAY-24, 결정 기록 17)의 재직 역일 — 기본은 입사일 · 퇴직일 없음(장 기간 전부 재직)
      staffMember: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ hiredDate: null, retiredDate: null }),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        PayslipEditService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminScopeService, useValue: scope },
        { provide: PayslipListService, useValue: detail },
        { provide: CodesService, useValue: codes },
      ],
    }).compile();
    service = module.get(PayslipEditService);
  });

  type Args = { where: unknown; data: Record<string, unknown> };
  const call = (mock: jest.Mock, i = 0) =>
    (mock.mock.calls as unknown[][])[i][0] as Args;
  const logSummary = () => call(prisma.payslipLog.create).data.summary;
  const save = (over: object = {}) =>
    service.save(9, 40, {
      updatedAt: UPDATED,
      isPremiumApplied: true,
      isWithholdingApplied: true,
      items: [],
      ...over,
    });

  describe('명세서 찾기(관리 범위 · 가림)', () => {
    it('범위 밖 · 없는 명세서는 404', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(save()).rejects.toBeInstanceOf(NotFoundException);
      expect(call(prisma.payslip.findFirst).where).toEqual({
        payslipId: 40,
        storeId: { in: [5, 6] },
      });
    });

    it('본사 역할에게 동의 없는 가맹 점포 직원 명세서는 404 — 상세와 같다', async () => {
      prisma.payslip.findFirst.mockResolvedValue(located({ storeId: 6 }));
      await expect(save()).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.confirm(9, 40, { updatedAt: UPDATED }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.previousValues(9, 40)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      // 가린 명세서의 계약 가입 여부는 읽지도 않는다(WHALEERP-756, 리뷰 M4)
      expect(insuranceOne).not.toHaveBeenCalled();
    });

    it('관리자 계정을 쓸 수 없으면 404', async () => {
      scope.getManageableStores.mockResolvedValue(null);
      await expect(save()).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('save (임시저장, WHALEERP-228)', () => {
    it('작성 중 · 검토 중만 — 확정 · 발송 완료는 409', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        located({ status: 'CONFIRMED' }),
      );
      await expect(save()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STATUS_CONFLICT', status: 'CONFIRMED' },
      });
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });

    it('정직원 명세서에 3.3% 를 켜면 400', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        located({ employmentType: 'FULL_TIME', isWithholdingApplied: false }),
      );
      await expect(save()).rejects.toBeInstanceOf(BadRequestException);
    });

    it('같은 항목을 두 번 실으면 400', async () => {
      await expect(
        save({
          items: [
            { payslipItemMasterId: 12, amount: 1 },
            { payslipItemMasterId: 12, amount: 2 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('읽은 updatedAt 과 상태를 조건으로 먼저 고친다 — 그사이 바뀌었으면 409 PAYSLIP_STALE', async () => {
      prisma.payslip.updateMany.mockResolvedValue({ count: 0 });
      await expect(save()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STALE' },
      });
      const { where, data } = call(prisma.payslip.updateMany);
      expect(where).toEqual({
        payslipId: 40,
        status: 'DRAFTING',
        updatedAt: {
          gte: new Date(UPDATED),
          lt: new Date(new Date(UPDATED).getTime() + 1),
        },
      });
      expect(data).toEqual({
        isPremiumApplied: true,
        isWithholdingApplied: true,
      });
    });

    it('지급 · 공제 값을 넣고 합계를 다시 셈한다 — 0 과 미입력을 가른다', async () => {
      prisma.payslipItem.findMany.mockResolvedValue(withLines(OLD_BONUS()));
      await save({
        isWithholdingApplied: false,
        items: [
          { payslipItemMasterId: 8, amount: 200_000 },
          { payslipItemMasterId: 9, amount: 0 },
          { payslipItemMasterId: 12, amount: 45_000 },
          { payslipItemMasterId: 16, amount: null },
          { payslipItemMasterId: 27, amount: 5_000 },
        ],
      });
      const updates = prisma.payslipItem.update.mock.calls.map(
        (c: [{ where: object; data: object }]) => c[0],
      );
      expect(updates).toEqual(
        expect.arrayContaining([
          {
            where: { payslipItemId: 108 },
            data: { adjustedAmount: 200_000, isEntered: true },
          },
          {
            where: { payslipItemId: 109 },
            data: { adjustedAmount: 0, isEntered: true },
          },
          {
            where: { payslipItemId: 112 },
            data: { adjustedAmount: 45_000, isEntered: true },
          },
        ]),
      );
      // 바뀌지 않은 줄(소득세 미입력 → 미입력, 스톡옵션 5,000 → 5,000)은 쓰지 않는다
      expect(updates).toHaveLength(3);
      // 지급 1,000,000 + 200,000 + 0, 공제 45,000 + 스톡옵션 5,000(원천징수는 꺼져 있어 세지 않음)
      expect(call(prisma.payslip.update)).toEqual({
        where: { payslipId: 40 },
        data: {
          grossPayAmount: 1_200_000,
          totalDeductionAmount: 50_000,
          netPayAmount: 1_150_000,
        },
      });
    });

    it('3.3% 를 켜면 소득세 · 지방소득세는 공제 합계에서 빠지고 원천징수 줄이 들어간다', async () => {
      prisma.payslipItem.findMany.mockResolvedValue(
        lines().map((l) =>
          l.payslipItemId === 116
            ? { ...l, adjustedAmount: 30_000, isEntered: true }
            : l.payslipItemId === 128
              ? { ...l, adjustedAmount: 33_000, isEntered: true }
              : l,
        ),
      );
      await save({ items: [{ payslipItemMasterId: 27, amount: 5_000 }] });
      expect(call(prisma.payslip.update).data).toEqual({
        grossPayAmount: 1_000_000,
        totalDeductionAmount: 38_000,
        netPayAmount: 962_000,
      });
    });

    it.each([
      // [미가입 국민연금 금액(null = 미입력), 공제 합계]
      [45_000, 50_000],
      [0, 5_000],
      [null, 5_000],
    ])(
      '미가입 국민연금 줄은 0 아닌 금액이면 보여 합계에 들고, 0 · 미입력이면 숨어 세지 않는다 — %s → 공제 %s(WHALEERP-756, 2026-11-24 사용자 결정)',
      async (pension, deduction) => {
        insuranceOne.mockResolvedValue(NOT_INSURED);
        prisma.payslipItem.findMany.mockResolvedValue(
          lines().map((l) =>
            l.payslipItemId === 112
              ? { ...l, adjustedAmount: pension, isEntered: pension !== null }
              : l,
          ),
        );
        await save({
          isWithholdingApplied: false,
          items: [{ payslipItemMasterId: 27, amount: 5_000 }],
        });
        // 스톡옵션 5,000 + (보이면) 국민연금 — 예전에 채워 확정한 금액이 줄 없이 빠지지 않게
        expect(call(prisma.payslip.update).data).toEqual({
          grossPayAmount: 1_000_000,
          totalDeductionAmount: deduction,
          netPayAmount: 1_000_000 - deduction,
        });
        expect(insuranceOne).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({
            staffMemberId: 30,
            periodStartDate: d('2026-10-01'),
            periodEndDate: d('2026-10-31'),
          }),
        );
      },
    );

    it('시스템 계산 항목은 고친 값이 계산값과 같거나 null 이면 계산값으로 돌린다', async () => {
      prisma.payslipItem.findMany.mockResolvedValue(
        lines().map((l) =>
          l.payslipItemId === 101 ? { ...l, adjustedAmount: 900_000 } : l,
        ),
      );
      await save({
        items: [
          { payslipItemMasterId: 1, amount: 1_000_000 },
          { payslipItemMasterId: 27, amount: 5_000 },
        ],
      });
      // 계산식은 다시 셈해 되살린다 — 고칠 때 「직접 입력」으로 덮어 남은 식이 없다(WHALEERP-755)
      expect(call(prisma.payslipItem.update)).toEqual({
        where: { payslipItemId: 101 },
        data: {
          adjustedAmount: null,
          isEntered: true,
          workMinutes: null,
          calculationText: null,
        },
      });
    });

    it('추가 공제는 실은 것이 곧 붙은 목록이다 — 새 항목은 이름 · 구분을 박아 붙이고, 빠진 것은 뗀다', async () => {
      await save({
        isWithholdingApplied: false,
        items: [{ payslipItemMasterId: 18, amount: null }],
      });
      expect(call(prisma.payslipItemMaster.findMany).where).toEqual({
        payslipItemMasterId: { in: [18] },
        isActive: true,
        category: 'ADDITIONAL',
      });
      expect(call(prisma.payslipItem.create)).toEqual({
        data: {
          payslipId: 40,
          payslipItemMasterId: 18,
          itemCategory: 'ADDITIONAL',
          itemName: '연말(중도)정산',
          isTaxFree: false,
          calculatedAmount: null,
          adjustedAmount: null,
          isEntered: false,
        },
      });
      expect(call(prisma.payslipItem.deleteMany)).toEqual({
        where: { payslipItemId: { in: [127] } },
      });
      expect(logSummary()).toBe(
        '3.3% 원천징수 해제 · 항목 추가 연말(중도)정산 · 항목 삭제 스톡옵션',
      );
    });

    it('붙일 수 없는 항목(사용 안 함 · 추가 공제가 아님 · 없는 항목)은 400', async () => {
      prisma.payslipItemMaster.findMany.mockResolvedValue([]);
      await expect(
        save({ items: [{ payslipItemMasterId: 99, amount: 1 }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    // 정산 추가 공제 7개만 마이너스(환급)를 받고, 음수 그대로 공제액계에 더한다 — 공제액계가 0원보다 작으면 400, 실지급액 음수는
    // 막지 않는다(WHALEERP-826, S-LXEEFW · 2026-12-21 사용자 결정)
    describe('정산 환급(마이너스 금액, WHALEERP-826)', () => {
      it('연말(중도)정산 −120,000원을 붙이면 공제액계에서 빼고 실지급액에 더한다', async () => {
        await save({
          isWithholdingApplied: false,
          items: [
            { payslipItemMasterId: 12, amount: 175_000 },
            { payslipItemMasterId: 27, amount: 5_000 },
            { payslipItemMasterId: 18, amount: -120_000 },
          ],
        });
        // 음수를 실은 항목만 급여 항목으로 가린다
        expect(call(prisma.payslipItemMaster.findMany)).toEqual({
          where: { payslipItemMasterId: { in: [18] } },
          select: { itemCode: true },
        });
        expect(prisma.payslipItem.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            payslipItemMasterId: 18,
            adjustedAmount: -120_000,
            isEntered: true,
          }) as object,
        });
        // 공제 175,000 + 5,000 − 120,000 = 60,000
        expect(call(prisma.payslip.update).data).toEqual({
          grossPayAmount: 1_000_000,
          totalDeductionAmount: 60_000,
          netPayAmount: 940_000,
        });
      });

      it('이미 붙은 정산 줄을 마이너스로 고치면 처리 이력에 「-120,000원」으로 남는다', async () => {
        prisma.payslipItem.findMany.mockResolvedValue([
          ...lines(),
          line(118, 'ADDITIONAL', '연말(중도)정산', SETTLEMENT),
        ]);
        await save({
          isWithholdingApplied: false,
          items: [
            { payslipItemMasterId: 12, amount: 175_000 },
            { payslipItemMasterId: 27, amount: 5_000 },
            { payslipItemMasterId: 18, amount: -120_000 },
          ],
        });
        expect(prisma.payslipItem.update).toHaveBeenCalledWith({
          where: { payslipItemId: 118 },
          data: { adjustedAmount: -120_000, isEntered: true },
        });
        expect(logSummary()).toContain('연말(중도)정산 미입력 → -120,000원');
        expect(call(prisma.payslip.update).data).toMatchObject({
          totalDeductionAmount: 60_000,
        });
      });

      it.each([
        [12, 'NATIONAL_PENSION'],
        [27, 'STOCK_OPTION'],
        [28, 'BUSINESS_INCOME_TAX'],
        [1, 'BASE_PAY'],
        [8, 'BONUS'],
        [25, 'LONG_TERM_CARE_ASSESSMENT'],
      ])(
        '정산이 아닌 칸(%s %s)의 마이너스는 400 NEGATIVE_AMOUNT_NOT_ALLOWED — 아무것도 고치지 않는다',
        async (payslipItemMasterId, itemCode) => {
          prisma.payslipItemMaster.findMany.mockResolvedValueOnce([
            { itemCode },
          ]);
          await expect(
            save({ items: [{ payslipItemMasterId, amount: -1 }] }),
          ).rejects.toMatchObject({
            response: {
              code: 'NEGATIVE_AMOUNT_NOT_ALLOWED',
              message: '정산 항목만 마이너스 금액을 넣을 수 있습니다.',
            },
          });
          expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
        },
      );

      it('정산 음수와 정산이 아닌 음수가 함께 오면 400 — 음수를 실은 항목을 모두 가린다', async () => {
        prisma.payslipItemMaster.findMany.mockResolvedValueOnce([
          { itemCode: 'YEAR_END_SETTLEMENT' },
          { itemCode: 'BASE_PAY' },
        ]);
        await expect(
          save({
            items: [
              { payslipItemMasterId: 18, amount: -120_000 },
              { payslipItemMasterId: 1, amount: -1 },
            ],
          }),
        ).rejects.toMatchObject({
          response: { code: 'NEGATIVE_AMOUNT_NOT_ALLOWED' },
        });
        expect(call(prisma.payslipItemMaster.findMany)).toMatchObject({
          where: { payslipItemMasterId: { in: [18, 1] } },
        });
        expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
      });

      it('JSON -0 은 0 으로 받는다 — 음수 검사를 부르지 않고 처리 이력도 「0원」', async () => {
        prisma.payslipItem.findMany.mockResolvedValue([
          ...lines(),
          line(118, 'ADDITIONAL', '연말(중도)정산', SETTLEMENT),
        ]);
        await save({
          isWithholdingApplied: false,
          items: [
            { payslipItemMasterId: 12, amount: 175_000 },
            { payslipItemMasterId: 27, amount: 5_000 },
            { payslipItemMasterId: 18, amount: -0 },
          ],
        });
        expect(prisma.payslipItemMaster.findMany).not.toHaveBeenCalled();
        expect(logSummary()).toContain('연말(중도)정산 미입력 → 0원');
        expect(logSummary()).not.toContain('-0원');
      });

      it('환급이 공제보다 커서 공제액계가 0원보다 작으면 400 NEGATIVE_DEDUCTION_TOTAL', async () => {
        await expect(
          save({
            isWithholdingApplied: false,
            items: [
              { payslipItemMasterId: 27, amount: 5_000 },
              { payslipItemMasterId: 18, amount: -120_000 },
            ],
          }),
        ).rejects.toMatchObject({
          response: {
            code: 'NEGATIVE_DEDUCTION_TOTAL',
            message: '공제액계는 0원보다 작을 수 없습니다.',
          },
        });
        expect(prisma.payslip.update).not.toHaveBeenCalled();
      });

      it('공제액계가 딱 0원이면 저장한다', async () => {
        await save({
          isWithholdingApplied: false,
          items: [
            { payslipItemMasterId: 12, amount: 115_000 },
            { payslipItemMasterId: 27, amount: 5_000 },
            { payslipItemMasterId: 18, amount: -120_000 },
          ],
        });
        expect(call(prisma.payslip.update).data).toEqual({
          grossPayAmount: 1_000_000,
          totalDeductionAmount: 0,
          netPayAmount: 1_000_000,
        });
      });

      it('실지급액이 0원보다 작아지는 것은 전과 같이 막지 않는다', async () => {
        await save({
          isWithholdingApplied: false,
          items: [
            { payslipItemMasterId: 12, amount: 1_200_000 },
            { payslipItemMasterId: 27, amount: 5_000 },
          ],
        });
        expect(call(prisma.payslip.update).data).toEqual({
          grossPayAmount: 1_000_000,
          totalDeductionAmount: 1_205_000,
          netPayAmount: -205_000,
        });
      });
    });

    // 식대 · 자가운전보조금은 월 비과세 상한(공통코드 TAX_FREE_LIMIT, 200,000원) 이하(WHALEERP-817). 고친 값만 본다 —
    // 근로계약에서 옮겨 온 기존 초과 값은 그대로 두고 다른 칸을 저장할 수 있다(2026-12-09 김민식, 기존 초과분 무시)
    describe('비과세 상한', () => {
      it('식대를 상한과 같게 고치면 저장한다', async () => {
        await save({ items: [{ payslipItemMasterId: 9, amount: 200_000 }] });
        expect(prisma.payslipItem.update).toHaveBeenCalledWith({
          where: { payslipItemId: 109 },
          data: { adjustedAmount: 200_000, isEntered: true },
        });
      });

      it('식대를 1원 넘게 고치면 400 이고 고치지 않는다', async () => {
        await expect(
          save({ items: [{ payslipItemMasterId: 9, amount: 200_001 }] }),
        ).rejects.toThrow('식대는 월 200,000원 이하로 입력하세요.');
        expect(prisma.payslip.update).not.toHaveBeenCalled();
      });

      // 계약에서 옮겨 온 금액은 adjustedAmount 에 들어 있다(PAY-24)
      it('이미 상한을 넘은 식대를 그대로 돌려보내면 보지 않는다', async () => {
        prisma.payslipItem.findMany.mockResolvedValue(
          lines().map((l) =>
            l.payslipItemId === 109
              ? { ...l, adjustedAmount: 250_000, isEntered: true }
              : l,
          ),
        );
        await save({
          items: [
            { payslipItemMasterId: 12, amount: 100_000 },
            { payslipItemMasterId: 9, amount: 250_000 },
          ],
        });
        expect(prisma.codeItem.findMany).not.toHaveBeenCalled();
        expect(prisma.payslip.update).toHaveBeenCalled();
      });

      it('식대 · 자가운전보조금을 고치지 않으면 공통코드를 읽지 않는다', async () => {
        await save({ items: [{ payslipItemMasterId: 12, amount: 100_000 }] });
        expect(prisma.codeItem.findMany).not.toHaveBeenCalled();
      });

      it('상한 공통코드를 쓸 수 없으면 식대를 고친 저장은 400', async () => {
        prisma.codeItem.findMany.mockResolvedValue([]);
        await expect(
          save({ items: [{ payslipItemMasterId: 9, amount: 1_000 }] }),
        ).rejects.toThrow(
          '비과세 상한 공통코드(TAX_FREE_LIMIT · MEAL_ALLOWANCE)',
        );
      });

      // 상여 줄은 비과세 상한 대상이 아니다 — 상한 검사가 상여 붙이기보다 먼저 돌고, 둘 다 동작한다(WHALEERP-796 · 817)
      it('상여 줄만 붙이면 공통코드를 읽지 않고, 식대가 넘으면 상여를 붙이기 전에 400', async () => {
        const bonus = {
          payslipItemMasterId: 8,
          bonusTypeCode: 'PERFECT_ATTENDANCE',
          amount: 300_000,
        };
        await save({ items: [bonus] });
        expect(prisma.codeItem.findMany).not.toHaveBeenCalled();
        expect(prisma.payslipItem.create).toHaveBeenCalledTimes(1);

        prisma.payslipItem.create.mockClear();
        await expect(
          save({
            items: [bonus, { payslipItemMasterId: 9, amount: 200_001 }],
          }),
        ).rejects.toThrow('식대는 월 200,000원 이하로 입력하세요.');
        expect(prisma.payslipItem.create).not.toHaveBeenCalled();
      });
    });

    it('바꾼 것을 처리 이력(수정)에 한 줄로 남긴다 — 상태는 그대로', async () => {
      prisma.payslipItem.findMany.mockResolvedValue(withLines(OLD_BONUS()));
      await save({
        isPremiumApplied: false,
        items: [
          { payslipItemMasterId: 8, amount: 128_000 },
          { payslipItemMasterId: 27, amount: 0 },
        ],
      });
      expect(call(prisma.payslipLog.create)).toEqual({
        data: {
          payslipId: 40,
          logType: 'EDIT',
          fromStatus: null,
          toStatus: null,
          summary:
            '가산 적용 해제 · 상여 미입력 → 128,000원 · 스톡옵션 5,000원 → 0원',
          changedBy: 9,
        },
      });
    });

    it('바뀐 것이 없으면 이력을 남기지 않는다', async () => {
      await save({ items: [{ payslipItemMasterId: 27, amount: 5_000 }] });
      expect(prisma.payslipLog.create).not.toHaveBeenCalled();
    });

    it('합계가 integer 범위를 넘으면 400', async () => {
      prisma.payslipItem.findMany.mockResolvedValue(
        Array.from({ length: 25 }, (_, i) =>
          line(200 + i, 'EARNING', `지급${i}`, master(300 + i, `E${i}`)),
        ),
      );
      await expect(
        save({
          items: Array.from({ length: 25 }, (_, i) => ({
            payslipItemMasterId: 300 + i,
            amount: 100_000_000,
          })),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('저장한 뒤 상세를 돌려준다 — 받은 대상 BP 로 다시 읽는다(WHALEERP-637)', async () => {
      await expect(save()).resolves.toEqual({ payslipId: 40 });
      expect(detail.findOne).toHaveBeenCalledWith(9, 40, undefined);
      const bp = { bpCodeId: 8, isPlatformCaller: false };
      await service.save(
        9,
        40,
        {
          updatedAt: UPDATED,
          isPremiumApplied: true,
          isWithholdingApplied: true,
          items: [],
        },
        bp,
      );
      expect(detail.findOne).toHaveBeenLastCalledWith(9, 40, bp);
    });

    describe('상여 줄 — 상여 종류마다 한 줄, 보낸 목록이 곧 붙은 목록(WHALEERP-796)', () => {
      const creates = () =>
        prisma.payslipItem.create.mock.calls.map(
          (c: [{ data: object }]) => c[0].data,
        );

      it('이 명세서에 없는 종류 코드는 명세서 BP 의 사용 중인 상여 종류면 지금 코드명으로 붙인다 — 붙일 때 금액은 이력에 따로 적지 않는다', async () => {
        // 트랜잭션 클라이언트를 구별할 수 있게 — 같은 mock 을 담은 다른 객체
        const tx = { ...prisma };
        prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
          fn(tx),
        );
        await save({
          items: [
            { payslipItemMasterId: 27, amount: 5_000 },
            {
              payslipItemMasterId: 8,
              bonusTypeCode: 'PERFECT_ATTENDANCE',
              amount: 30_000,
            },
            {
              payslipItemMasterId: 8,
              bonusTypeCode: 'INCENTIVE',
              amount: null,
            },
          ],
        });
        // 명세서 점포의 BP 로 읽는다 — 탭 BP 가 아니다
        expect(prisma.store.findUniqueOrThrow).toHaveBeenCalledWith({
          where: { storeId: 5 },
          select: { bpCodeId: true },
        });
        // 상여 종류도 저장 트랜잭션 안에서 읽는다 — 연결을 하나 더 빌리지 않게
        expect(codes.forBpId).toHaveBeenCalledWith(2, ['BONUS_TYPE'], tx);
        expect(creates()).toEqual([
          {
            payslipId: 40,
            payslipItemMasterId: 8,
            itemCategory: 'EARNING',
            itemName: '만근상여',
            isTaxFree: false,
            calculatedAmount: null,
            adjustedAmount: 30_000,
            isEntered: true,
            bonusTypeCode: 'PERFECT_ATTENDANCE',
          },
          {
            payslipId: 40,
            payslipItemMasterId: 8,
            itemCategory: 'EARNING',
            itemName: '인센티브',
            isTaxFree: false,
            calculatedAmount: null,
            adjustedAmount: null,
            isEntered: false,
            bonusTypeCode: 'INCENTIVE',
          },
        ]);
        // 상여는 지급 — 지급 총액에 든다(미입력은 0 으로 센다)
        expect(call(prisma.payslip.update).data).toMatchObject({
          grossPayAmount: 1_030_000,
        });
        expect(logSummary()).toBe('상여 추가 만근상여 · 상여 추가 인센티브');
        // 추가 공제 마스터로 찾지 않는다
        expect(prisma.payslipItemMaster.findMany).not.toHaveBeenCalled();
      });

      it('이미 붙은 상여 줄은 금액만 고친다 — 종류가 사용 중지 · 이름이 바뀌었어도 허용, 이름은 그대로', async () => {
        codes.forBpId.mockResolvedValue({ BONUS_TYPE: [] });
        prisma.payslipItem.findMany.mockResolvedValue(
          withLines(bonusLine(130, 'MANAGER_ALLOWANCE', '매니저수당')),
        );
        await save({
          items: [
            { payslipItemMasterId: 27, amount: 5_000 },
            {
              payslipItemMasterId: 8,
              bonusTypeCode: 'MANAGER_ALLOWANCE',
              amount: 50_000,
            },
          ],
        });
        expect(call(prisma.payslipItem.update)).toEqual({
          where: { payslipItemId: 130 },
          data: { adjustedAmount: 50_000, isEntered: true },
        });
        expect(prisma.payslipItem.create).not.toHaveBeenCalled();
        expect(prisma.payslipItem.deleteMany).not.toHaveBeenCalled();
        expect(logSummary()).toBe('매니저수당 미입력 → 50,000원');
      });

      it('안 보낸 상여 줄(종류 있는 줄 · 옛 줄)은 지운다 — 사용 중지된 종류도 뺄 수 있다', async () => {
        codes.forBpId.mockResolvedValue({ BONUS_TYPE: [] });
        prisma.payslipItem.findMany.mockResolvedValue(
          withLines(
            OLD_BONUS(),
            bonusLine(130, 'MANAGER_ALLOWANCE', '매니저수당', {
              adjustedAmount: 10_000,
              isEntered: true,
            }),
          ),
        );
        await save({ items: [{ payslipItemMasterId: 27, amount: 5_000 }] });
        expect(call(prisma.payslipItem.deleteMany)).toEqual({
          where: { payslipItemId: { in: [108, 130] } },
        });
        expect(logSummary()).toBe('상여 삭제 상여 · 상여 삭제 매니저수당');
        // 지운 줄은 합계에서 빠진다
        expect(call(prisma.payslip.update).data).toMatchObject({
          grossPayAmount: 1_000_000,
        });
      });

      it('남은 옛 「상여」 줄은 (BONUS, 코드 없음)으로 보내면 금액을 고친다', async () => {
        prisma.payslipItem.findMany.mockResolvedValue(
          withLines(
            OLD_BONUS(),
            bonusLine(130, 'INCENTIVE', '인센티브', {
              adjustedAmount: 1,
              isEntered: true,
            }),
          ),
        );
        await save({
          items: [
            { payslipItemMasterId: 27, amount: 5_000 },
            { payslipItemMasterId: 8, bonusTypeCode: null, amount: 70_000 },
            { payslipItemMasterId: 8, bonusTypeCode: 'INCENTIVE', amount: 1 },
          ],
        });
        expect(call(prisma.payslipItem.update)).toEqual({
          where: { payslipItemId: 108 },
          data: { adjustedAmount: 70_000, isEntered: true },
        });
        expect(prisma.payslipItem.update).toHaveBeenCalledTimes(1);
        expect(logSummary()).toBe('상여 미입력 → 70,000원');
      });

      it('같은 (항목, 종류)를 두 번 보내면 400 — 종류가 다르면 두 줄이다', async () => {
        await expect(
          save({
            items: [
              {
                payslipItemMasterId: 8,
                bonusTypeCode: 'INCENTIVE',
                amount: 1,
              },
              {
                payslipItemMasterId: 8,
                bonusTypeCode: 'INCENTIVE',
                amount: 2,
              },
            ],
          }),
        ).rejects.toThrow('같은 항목을 두 번 보냈습니다.');
        await expect(
          save({
            items: [
              { payslipItemMasterId: 12, amount: 1 },
              { payslipItemMasterId: 12, bonusTypeCode: null, amount: 2 },
            ],
          }),
        ).rejects.toThrow('같은 항목을 두 번 보냈습니다.');
      });

      it('상여가 아닌 항목에 상여 종류를 실으면 400', async () => {
        await expect(
          save({
            items: [
              {
                payslipItemMasterId: 12,
                bonusTypeCode: 'INCENTIVE',
                amount: 1,
              },
            ],
          }),
        ).rejects.toThrow('상여가 아닌 항목에는 상여 종류를 넣을 수 없습니다.');
        expect(prisma.payslipItem.create).not.toHaveBeenCalled();
      });

      it.each([
        ['사용 중지 · BP 에 없는 종류', 'MANAGER_ALLOWANCE'],
        ['없는 코드', 'NOPE'],
      ])('%s 를 새로 붙이려 하면 400', async (_, bonusTypeCode) => {
        await expect(
          save({
            items: [{ payslipItemMasterId: 8, bonusTypeCode, amount: 1 }],
          }),
        ).rejects.toThrow(
          '붙일 수 없는 상여 종류가 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
        );
        expect(prisma.payslipItem.create).not.toHaveBeenCalled();
      });

      describe('상여 급여 항목(BONUS)이 사용 중지면', () => {
        beforeEach(() => {
          prisma.payslipItemMaster.findUniqueOrThrow.mockResolvedValue({
            payslipItemMasterId: 8,
            isTaxFree: false,
            isActive: false,
          });
        });

        it('사용 중인 종류라도 새로 붙이면 400', async () => {
          await expect(
            save({
              items: [
                {
                  payslipItemMasterId: 8,
                  bonusTypeCode: 'INCENTIVE',
                  amount: 1,
                },
              ],
            }),
          ).rejects.toThrow(
            '붙일 수 없는 상여 종류가 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
          );
          expect(prisma.payslipItem.create).not.toHaveBeenCalled();
        });

        it('이미 붙은 상여 줄의 금액 수정 · 빼기는 허용한다', async () => {
          prisma.payslipItem.findMany.mockResolvedValue(
            withLines(
              bonusLine(130, 'INCENTIVE', '인센티브'),
              bonusLine(131, 'MANAGER_ALLOWANCE', '매니저수당', {
                adjustedAmount: 10_000,
                isEntered: true,
              }),
            ),
          );
          await save({
            items: [
              { payslipItemMasterId: 27, amount: 5_000 },
              {
                payslipItemMasterId: 8,
                bonusTypeCode: 'INCENTIVE',
                amount: 50_000,
              },
            ],
          });
          expect(call(prisma.payslipItem.update)).toEqual({
            where: { payslipItemId: 130 },
            data: { adjustedAmount: 50_000, isEntered: true },
          });
          expect(call(prisma.payslipItem.deleteMany)).toEqual({
            where: { payslipItemId: { in: [131] } },
          });
          expect(prisma.payslipItem.create).not.toHaveBeenCalled();
        });
      });

      it('명세서의 BP 가 없거나 지워졌으면 붙일 수 있는 종류가 없다(400)', async () => {
        codes.forBpId.mockResolvedValue(null);
        await expect(
          save({
            items: [
              {
                payslipItemMasterId: 8,
                bonusTypeCode: 'INCENTIVE',
                amount: 1,
              },
            ],
          }),
        ).rejects.toThrow('붙일 수 없는 상여 종류가 있습니다.');
      });

      it('이 명세서에 옛 줄이 없는데 (BONUS, 코드 없음)을 보내면 400 — 종류 없는 줄은 새로 못 붙인다', async () => {
        prisma.payslipItemMaster.findMany.mockResolvedValue([]);
        await expect(
          save({ items: [{ payslipItemMasterId: 8, amount: 1 }] }),
        ).rejects.toThrow(
          '붙일 수 없는 급여 항목이 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
        );
        expect(call(prisma.payslipItemMaster.findMany).where).toEqual({
          payslipItemMasterId: { in: [8] },
          isActive: true,
          category: 'ADDITIONAL',
        });
      });

      it('상여 종류를 싣지 않으면 상여 종류를 읽지 않는다', async () => {
        await save({ items: [{ payslipItemMasterId: 27, amount: 5_000 }] });
        expect(codes.forBpId).not.toHaveBeenCalled();
        expect(
          prisma.payslipItemMaster.findUniqueOrThrow,
        ).not.toHaveBeenCalled();
      });
    });

    it('가산 적용을 그대로 두면 다시 계산하지 않는다', async () => {
      await save();
      expect(calculate).not.toHaveBeenCalled();
    });

    describe('시간 · 계산식(WHALEERP-755)', () => {
      const OVERTIME = master(3, 'OVERTIME_PAY', true);
      const NIGHT = master(4, 'NIGHT_WORK_PAY');
      const HOLIDAY = master(5, 'HOLIDAY_WORK_PAY');
      const overtime = (over: object = {}) =>
        line(103, 'EARNING', '연장근로수당', OVERTIME, {
          calculatedAmount: 123_840,
          isEntered: true,
          workMinutes: 480,
          calculationText: '8.0시간 × 10,320원 × 1.5배',
          ...over,
        });
      const basis = (text: string, minutes: number | null = 480) => ({
        basePay: { minutes: null, text: null },
        weeklyHolidayPay: { minutes: null, text: null },
        overtimePay: { minutes, text },
      });
      const dataOf = (id: number) =>
        (prisma.payslipItem.update.mock.calls as [Args][])
          .map((c) => c[0])
          .find(
            (c) => (c.where as { payslipItemId: number }).payslipItemId === id,
          )?.data;

      it('계산값과 다른 금액으로 고치면 시간은 그대로, 식은 「직접 입력」 — 연장근로수당은 시간을 앞에, 기본급은 「직접 입력」만', async () => {
        prisma.payslipItem.findMany.mockResolvedValue([
          line(101, 'EARNING', '기본급', BASE, {
            calculatedAmount: 1_000_000,
            isEntered: true,
            workMinutes: 3_900,
            calculationText: '65.0시간 × 10,320원',
          }),
          overtime(),
        ]);
        await save({
          items: [
            { payslipItemMasterId: 1, amount: 990_000 },
            { payslipItemMasterId: 3, amount: 130_000 },
          ],
        });
        expect(dataOf(101)).toEqual({
          adjustedAmount: 990_000,
          isEntered: true,
          workMinutes: 3_900,
          calculationText: '직접 입력',
        });
        expect(dataOf(103)).toEqual({
          adjustedAmount: 130_000,
          isEntered: true,
          workMinutes: 480,
          calculationText: '8.0시간 · 직접 입력',
        });
        expect(calculate).not.toHaveBeenCalled();
      });

      it('계산값으로 되돌리면 지금 데이터로 식을 다시 만든다 — 다시 셈한 금액이 계산값과 다르면 식 대신 시간만(PR #317 재검사)', async () => {
        prisma.payslipItem.findMany.mockResolvedValue([
          overtime({
            adjustedAmount: 130_000,
            calculationText: '8.0시간 · 직접 입력',
          }),
        ]);
        calculate.mockResolvedValue(
          pay({
            overtimePay: 123_840,
            basis: basis('8.0시간 × 10,320원 × 1.5배'),
          }),
        );
        await save({ items: [{ payslipItemMasterId: 3, amount: 123_840 }] });
        expect(dataOf(103)).toEqual({
          adjustedAmount: null,
          isEntered: true,
          workMinutes: 480,
          calculationText: '8.0시간 × 10,320원 × 1.5배',
        });

        prisma.payslipItem.update.mockClear();
        calculate.mockResolvedValue(
          pay({ overtimePay: 150_000, basis: basis('9.7시간', 581) }),
        );
        await save({ items: [{ payslipItemMasterId: 3, amount: 123_840 }] });
        expect(dataOf(103)).toMatchObject({
          adjustedAmount: null,
          workMinutes: 480,
          calculationText: '8.0시간',
        });
      });

      it('가산을 끄면 연장근로수당 식도 새 계산의 「× 1배」로 — 고친 연장근로수당은 새 시간으로 「직접 입력」', async () => {
        prisma.payslipItem.findMany.mockResolvedValue([overtime()]);
        calculate.mockResolvedValue(
          pay({
            overtimePay: 82_560,
            basis: basis('8.0시간 × 10,320원 × 1배'),
          }),
        );
        await save({
          isPremiumApplied: false,
          items: [{ payslipItemMasterId: 3, amount: 123_840 }],
        });
        expect(dataOf(103)).toMatchObject({
          calculatedAmount: 82_560,
          adjustedAmount: null,
          workMinutes: 480,
          calculationText: '8.0시간 × 10,320원 × 1배',
        });

        prisma.payslipItem.update.mockClear();
        await save({
          isPremiumApplied: false,
          items: [{ payslipItemMasterId: 3, amount: 100_000 }],
        });
        expect(dataOf(103)).toMatchObject({
          calculatedAmount: 82_560,
          adjustedAmount: 100_000,
          calculationText: '8.0시간 · 직접 입력',
        });
      });

      it('야간 · 휴일근로수당은 넣은 시간을 남기고 식은 「2.0시간」 — 금액이 있는데 시간이 없으면 400', async () => {
        prisma.payslipItem.findMany.mockResolvedValue([
          line(104, 'EARNING', '야간근로수당', NIGHT),
          line(105, 'EARNING', '휴일근로수당', HOLIDAY),
        ]);
        await expect(
          save({
            items: [
              { payslipItemMasterId: 4, amount: 30_000, workMinutes: null },
            ],
          }),
        ).rejects.toThrow(
          '야간 · 휴일근로수당은 근무시간을 함께 입력해 주세요.',
        );
        await expect(
          save({
            items: [
              { payslipItemMasterId: 5, amount: 30_000, workMinutes: null },
            ],
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        // 0 시간도 시간이 없는 것이다(재영 리뷰)
        await expect(
          save({
            items: [{ payslipItemMasterId: 4, amount: 30_000, workMinutes: 0 }],
          }),
        ).rejects.toThrow(
          '야간 · 휴일근로수당은 근무시간을 함께 입력해 주세요.',
        );

        await save({
          items: [
            { payslipItemMasterId: 4, amount: 30_000, workMinutes: 120 },
            { payslipItemMasterId: 5, amount: 0, workMinutes: 0 },
          ],
        });
        expect(dataOf(104)).toEqual({
          adjustedAmount: 30_000,
          isEntered: true,
          workMinutes: 120,
          calculationText: '2.0시간',
        });
        // 0원은 시간 없이(0 시간도) 둘 수 있다
        expect(dataOf(105)).toEqual({
          adjustedAmount: 0,
          isEntered: true,
          workMinutes: 0,
          calculationText: '0.0시간',
        });
      });

      it('근무시간 키가 없으면(옛 관리자 화면) 저장된 시간을 그대로 두고 검사하지 않는다 — 금액만 고쳐도 저장된다(최종 게이트)', async () => {
        prisma.payslipItem.findMany.mockResolvedValue([
          line(104, 'EARNING', '야간근로수당', NIGHT, {
            adjustedAmount: 30_000,
            isEntered: true,
            workMinutes: 120,
            calculationText: '2.0시간',
          }),
          line(105, 'EARNING', '휴일근로수당', HOLIDAY, {
            adjustedAmount: 20_000,
            isEntered: true,
          }),
        ]);
        await save({
          items: [
            { payslipItemMasterId: 4, amount: 40_000 },
            { payslipItemMasterId: 5, amount: 20_000 },
          ],
        });
        // 금액만 바뀌고 시간 · 식은 쓰지 않는다. 시간 없는 휴일근로수당도 막지 않는다(확정이 막는다)
        expect(dataOf(104)).toEqual({
          adjustedAmount: 40_000,
          isEntered: true,
        });
        expect(dataOf(105)).toBeUndefined();
      });

      it('30분 단위는 야간 · 휴일근로수당만 본다 — 다른 줄에 실린 시간(연장근로수당 61분)은 무시하고 저장된다(PR #317 리뷰)', async () => {
        prisma.payslipItem.findMany.mockResolvedValue([
          overtime(),
          line(104, 'EARNING', '야간근로수당', NIGHT),
        ]);
        await expect(
          save({
            items: [
              { payslipItemMasterId: 4, amount: 30_000, workMinutes: 45 },
            ],
          }),
        ).rejects.toThrow(
          '야간 · 휴일근로수당 근무시간은 30분 단위로 입력해 주세요.',
        );

        prisma.payslipItem.update.mockClear();
        await save({
          items: [{ payslipItemMasterId: 3, amount: 130_000, workMinutes: 61 }],
        });
        // 연장근로수당의 시간은 계산 때 값(480분) 그대로 — 보낸 61분은 쓰지 않는다
        expect(dataOf(103)).toEqual({
          adjustedAmount: 130_000,
          isEntered: true,
          workMinutes: 480,
          calculationText: '8.0시간 · 직접 입력',
        });
      });
    });

    describe('가산 적용을 바꾸면', () => {
      const OVERTIME = master(3, 'OVERTIME_PAY', true);
      const withOvertime = (over: object = {}) => [
        line(101, 'EARNING', '기본급', BASE, {
          calculatedAmount: 1_000_000,
          adjustedAmount: 950_000,
          isEntered: true,
        }),
        line(103, 'EARNING', '연장근로수당', OVERTIME, {
          calculatedAmount: 30_000,
          isEntered: true,
          ...over,
        }),
      ];
      const updateOf = (id: number) =>
        (prisma.payslipItem.update.mock.calls as [{ where: object }][])
          .map((c) => c[0])
          .find(
            (c) => (c.where as { payslipItemId: number }).payslipItemId === id,
          );

      it('연장근로수당만 그 값으로 다시 계산한다 — 고친 기본급은 그대로, 바꾸기 전과 같은 값을 보낸 연장근로수당은 새 계산값(WHALEERP-227)', async () => {
        prisma.payslipItem.findMany.mockResolvedValue(withOvertime());
        calculate.mockResolvedValue(
          pay({ basePay: 1_100_000, overtimePay: 20_000 }),
        );
        await save({
          isPremiumApplied: false,
          items: [
            { payslipItemMasterId: 1, amount: 950_000 },
            { payslipItemMasterId: 3, amount: 30_000 },
          ],
        });
        expect(calculate).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({
            staffMemberId: 30,
            contractIds: [7],
            isPremiumApplied: false,
          }),
        );
        expect(updateOf(103)).toEqual({
          where: { payslipItemId: 103 },
          data: {
            calculatedAmount: 20_000,
            adjustedAmount: null,
            isEntered: true,
            workMinutes: null,
            calculationText: null,
          },
        });
        expect(updateOf(101)).toBeUndefined();
        expect(logSummary()).toBe(
          '가산 적용 해제 · 연장근로수당 30,000원 → 20,000원',
        );
      });

      it('관리자가 고친 연장근로수당은 남긴다', async () => {
        prisma.payslipItem.findMany.mockResolvedValue(withOvertime());
        calculate.mockResolvedValue(pay({ overtimePay: 20_000 }));
        await save({
          isPremiumApplied: false,
          items: [
            { payslipItemMasterId: 1, amount: 950_000 },
            { payslipItemMasterId: 3, amount: 45_000 },
          ],
        });
        expect(updateOf(103)!).toMatchObject({
          data: {
            calculatedAmount: 20_000,
            adjustedAmount: 45_000,
            isEntered: true,
          },
        });
      });

      it('앞서 고쳐 저장한 연장근로수당은 칸을 그대로 돌려보내도 지킨다 — 새 계산값이 없어도(고용형태 혼합) 미입력으로 돌아가지 않는다(PR #159 리뷰)', async () => {
        prisma.payslipItem.findMany.mockResolvedValue(
          withOvertime({ calculatedAmount: null, adjustedAmount: 50_000 }),
        );
        calculate.mockResolvedValue(pay({ overtimePay: null }));
        await save({
          isPremiumApplied: false,
          items: [
            { payslipItemMasterId: 1, amount: 950_000 },
            { payslipItemMasterId: 3, amount: 50_000 },
          ],
        });
        expect(updateOf(103)).toBeUndefined();
        expect(logSummary()).toBe('가산 적용 해제');

        prisma.payslipItem.update.mockClear();
        prisma.payslipItem.findMany.mockResolvedValue(
          withOvertime({ adjustedAmount: 45_000 }),
        );
        calculate.mockResolvedValue(pay({ overtimePay: 20_000 }));
        await save({
          isPremiumApplied: false,
          items: [
            { payslipItemMasterId: 1, amount: 950_000 },
            { payslipItemMasterId: 3, amount: 45_000 },
          ],
        });
        expect(updateOf(103)!).toMatchObject({
          data: { calculatedAmount: 20_000, adjustedAmount: 45_000 },
        });
      });
    });
  });

  describe('recalculate (출퇴근으로 다시 계산, WHALEERP-227)', () => {
    const recalculate = () =>
      service.recalculate(9, 40, { updatedAt: UPDATED });
    // 식대 · 자가운전보조금 · 육아수당의 참조 계약 금액(WHALEERP-815) — 기본은 모두 빈 칸(미입력 그대로)
    let contract: { findUnique: jest.Mock };
    beforeEach(() => {
      contract = {
        findUnique: jest.fn().mockResolvedValue({
          mealAllowanceAmount: null,
          carAllowanceAmount: null,
          childcareAllowanceAmount: null,
        }),
      };
      Object.assign(prisma, { contract });
    });

    it('작성 중 · 검토 중만 — 확정 · 발송 완료는 409', async () => {
      prisma.payslip.findFirst.mockResolvedValue(located({ status: 'SENT' }));
      await expect(recalculate()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STATUS_CONFLICT', status: 'SENT' },
      });
      expect(calculate).not.toHaveBeenCalled();
    });

    it('계산값으로 다시 채우고 고친 값은 버린다 — 합계를 다시 셈하고 이력을 남긴다', async () => {
      prisma.payslipItem.findMany.mockResolvedValue([
        line(101, 'EARNING', '기본급', BASE, {
          calculatedAmount: 1_000_000,
          adjustedAmount: 900_000,
          isEntered: true,
        }),
        line(127, 'ADDITIONAL', '스톡옵션', STOCK, {
          adjustedAmount: 5_000,
          isEntered: true,
        }),
      ]);
      calculate.mockResolvedValue(pay({ basePay: 1_050_000 }));
      await expect(recalculate()).resolves.toEqual({ payslipId: 40 });
      expect(call(prisma.payslip.updateMany).where).toMatchObject({
        payslipId: 40,
        status: 'DRAFTING',
      });
      expect(call(prisma.payslipItem.update)).toEqual({
        where: { payslipItemId: 101 },
        data: {
          calculatedAmount: 1_050_000,
          adjustedAmount: null,
          isEntered: true,
          workMinutes: null,
          calculationText: null,
        },
      });
      expect(call(prisma.payslip.update).data).toEqual({
        grossPayAmount: 1_050_000,
        totalDeductionAmount: 5_000,
        netPayAmount: 1_045_000,
      });
      expect(logSummary()).toBe(
        '출퇴근으로 다시 계산 · 기본급 900,000원 → 1,050,000원',
      );
    });

    it('다시 계산 뒤 공제액계가 0원보다 작으면 400 NEGATIVE_DEDUCTION_TOTAL — 합계 · 이력을 남기지 않는다(WHALEERP-826)', async () => {
      // 3.3% 를 켜며 소득세가 숨는 것처럼, 다시 계산 뒤 보이는 공제보다 정산 환급이 큰 장
      prisma.payslipItem.findMany.mockResolvedValue([
        line(101, 'EARNING', '기본급', BASE, {
          calculatedAmount: 1_000_000,
          isEntered: true,
        }),
        line(127, 'ADDITIONAL', '스톡옵션', STOCK, {
          adjustedAmount: 5_000,
          isEntered: true,
        }),
        line(118, 'ADDITIONAL', '연말(중도)정산', SETTLEMENT, {
          adjustedAmount: -120_000,
          isEntered: true,
        }),
      ]);
      calculate.mockResolvedValue(pay({ basePay: 1_050_000 }));
      // 어느 장 때문인지(고용 형태 · 기간)와 그 장 id 를 싣는다 — 고용 형태가 바뀌지 않았으니 이유 문장은 없다(S-LXEEFW 예외, 2026-12-22 재영)
      await expect(recalculate()).rejects.toMatchObject({
        response: {
          code: 'NEGATIVE_DEDUCTION_TOTAL',
          message:
            '10월 · 파트타이머(10/1 ~ 10/31) 명세서의 공제액계가 0원보다 작아져 다시 계산할 수 없습니다. 그 명세서의 정산 환급을 확인해 주세요.',
          payslipIds: [40],
        },
      });
      expect(prisma.payslip.update).not.toHaveBeenCalled();
      expect(prisma.payslipLog.create).not.toHaveBeenCalled();
    });

    it('상여 줄(종류 있는 줄 · 옛 줄)은 건드리지 않는다 — 비어 있어도 계약 금액으로 채우지 않는다(WHALEERP-796)', async () => {
      contract.findUnique.mockResolvedValue({
        mealAllowanceAmount: 200_000,
        carAllowanceAmount: 200_000,
        childcareAllowanceAmount: 200_000,
      });
      prisma.payslipItem.findMany.mockResolvedValue([
        line(101, 'EARNING', '기본급', BASE, {
          calculatedAmount: 1_000_000,
          isEntered: true,
        }),
        OLD_BONUS(),
        bonusLine(130, 'INCENTIVE', '인센티브', {
          adjustedAmount: 30_000,
          isEntered: true,
        }),
        bonusLine(131, 'PERFECT_ATTENDANCE', '만근상여'),
      ]);
      await recalculate();
      expect(prisma.payslipItem.update).not.toHaveBeenCalled();
      expect(prisma.payslipItem.deleteMany).not.toHaveBeenCalled();
      expect(call(prisma.payslip.update).data).toMatchObject({
        grossPayAmount: 1_030_000,
      });
      expect(logSummary()).toBe('출퇴근으로 다시 계산');
    });

    it('시간 · 계산식도 새 계산으로 바꾼다 — 「직접 입력」도 계산식으로 돌아간다(WHALEERP-755)', async () => {
      prisma.payslipItem.findMany.mockResolvedValue([
        line(101, 'EARNING', '기본급', BASE, {
          calculatedAmount: 1_000_000,
          isEntered: true,
          workMinutes: 3_900,
          calculationText: '직접 입력',
        }),
      ]);
      calculate.mockResolvedValue(
        pay({
          basis: {
            basePay: { minutes: 3_900, text: '65.0시간 × 10,320원' },
            weeklyHolidayPay: { minutes: null, text: null },
            overtimePay: { minutes: null, text: null },
          },
        }),
      );
      await recalculate();
      expect(call(prisma.payslipItem.update).data).toEqual({
        calculatedAmount: 1_000_000,
        adjustedAmount: null,
        isEntered: true,
        workMinutes: 3_900,
        calculationText: '65.0시간 × 10,320원',
      });
    });

    it('바뀐 것이 없어도 다시 계산한 줄은 이력에 남긴다', async () => {
      await recalculate();
      expect(prisma.payslipItem.update).not.toHaveBeenCalled();
      expect(logSummary()).toBe('출퇴근으로 다시 계산');
    });

    it('검토 대기 사유를 지금 데이터로 모두 새로 판정한다 — 확인한 표시도 지우고, 확인했던 종류도 다시 붙인다(WHALEERP-229, 2026-10-26)', async () => {
      prisma.payslipReviewReason.findMany.mockResolvedValue([
        { reviewReason: 'MISSING_ATTENDANCE' },
        { reviewReason: 'ATTENDANCE_NEEDS_REVIEW' },
      ]);
      attendanceReasons.mockResolvedValue([
        { reviewReason: 'AFTER_CONTRACT_END', detail: '만료 뒤 1일' },
        { reviewReason: 'ATTENDANCE_NEEDS_REVIEW', detail: '2건' },
      ]);
      await recalculate();
      expect(attendanceReasons).toHaveBeenCalledWith(prisma, {
        leadingBoundary: false,
        staffMemberId: 30,
        contractIds: [7],
        periodStartDate: d('2026-10-01'),
        periodEndDate: d('2026-10-31'),
      });
      const where = {
        payslipId: 40,
        reviewReason: {
          in: [
            'MISSING_ATTENDANCE',
            'AFTER_CONTRACT_END',
            'ATTENDANCE_NEEDS_REVIEW',
            'CONTRACT_CHANGED',
          ],
        },
      };
      // 확인 여부를 가리지 않고 지운다 — 공제 미입력은 건드리지 않는다(확정이 막는다)
      expect(call(prisma.payslipReviewReason.deleteMany).where).toEqual(where);
      expect(call(prisma.payslipReviewReason.createMany).data).toEqual([
        {
          reviewReason: 'AFTER_CONTRACT_END',
          detail: '만료 뒤 1일',
          payslipId: 40,
        },
        {
          reviewReason: 'ATTENDANCE_NEEDS_REVIEW',
          detail: '2건',
          payslipId: 40,
        },
      ]);
      expect(logSummary()).toBe(
        '출퇴근으로 다시 계산 · 출퇴근 누락 해소 · 계약 만료 후 기록 추가',
      );
    });

    it('급여 기간에 걸친 계약이 둘 이상이면 모든 계약으로 계산하고 「기간 중 계약 변경」을 다시 붙인다', async () => {
      contractIdsOf.mockResolvedValue([8, 7]);
      await recalculate();
      expect(contractIdsOf).toHaveBeenCalledWith(
        prisma,
        30,
        d('2026-10-01'),
        d('2026-10-31'),
      );
      expect(calculate).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ contractIds: [8, 7] }),
      );
      expect(call(prisma.payslipReviewReason.createMany).data).toEqual([
        {
          reviewReason: 'CONTRACT_CHANGED',
          detail:
            '급여 기간 중 적용된 근로계약이 2건이어서, 날짜별로 해당 계약을 기준으로 나누어 계산했습니다.',
          payslipId: 40,
        },
      ]);
      expect(logSummary()).toBe(
        '출퇴근으로 다시 계산 · 기간 중 계약 변경 추가',
      );
    });

    describe('식대 · 자가운전보조금 · 육아수당 — 미입력인 칸만 참조 계약 금액으로(PAY-24, WHALEERP-815)', () => {
      const CAR = master(10, 'CAR_ALLOWANCE');
      const CHILDCARE = master(11, 'CHILDCARE_ALLOWANCE');
      const allowanceLines = (meal: object = {}, car: object = {}) => [
        line(101, 'EARNING', '기본급', BASE, {
          calculatedAmount: 1_000_000,
          isEntered: true,
        }),
        line(109, 'EARNING', '식대', MEAL, meal),
        line(110, 'EARNING', '자가운전보조금', CAR, car),
        line(111, 'EARNING', '육아수당', CHILDCARE),
        line(112, 'BASIC', '국민연금', PENSION, {
          adjustedAmount: 45_000,
          isEntered: true,
        }),
      ];

      beforeEach(() => {
        contract.findUnique.mockResolvedValue({
          mealAllowanceAmount: 200_000,
          carAllowanceAmount: 100_000,
          childcareAllowanceAmount: null,
        });
        prisma.payslipItem.findMany.mockResolvedValue(allowanceLines());
      });

      it('명세서에 저장된 참조 계약(contractId)의 금액을 읽는다 — 급여 기간의 계약을 새로 고르지 않는다', async () => {
        contractIdsOf.mockResolvedValue([8, 7]);
        await recalculate();
        expect(
          (
            call(prisma.payslip.findFirst) as unknown as {
              select: Record<string, unknown>;
            }
          ).select.contractId,
        ).toBe(true);
        expect(contract.findUnique).toHaveBeenCalledWith({
          where: { contractId: 7 },
          select: {
            mealAllowanceAmount: true,
            carAllowanceAmount: true,
            childcareAllowanceAmount: true,
          },
        });
      });

      it('미입력인 줄을 계약 금액으로 채우고 합계를 다시 셈하고 이력에 남긴다 — 계약 칸이 비면 미입력 그대로, 이력 없음', async () => {
        await recalculate();
        const updates = prisma.payslipItem.update.mock.calls.map(
          (c: [Args]) => c[0],
        );
        expect(updates).toEqual([
          {
            where: { payslipItemId: 109 },
            data: { adjustedAmount: 200_000, isEntered: true },
          },
          {
            where: { payslipItemId: 110 },
            data: { adjustedAmount: 100_000, isEntered: true },
          },
        ]);
        expect(call(prisma.payslip.update).data).toEqual({
          grossPayAmount: 1_300_000,
          totalDeductionAmount: 45_000,
          netPayAmount: 1_255_000,
        });
        expect(logSummary()).toBe(
          '출퇴근으로 다시 계산 · 식대 미입력 → 200,000원 · 자가운전보조금 미입력 → 100,000원',
        );
      });

      it('관리자가 넣은 값(고친 값 · 0)은 덮지 않는다', async () => {
        prisma.payslipItem.findMany.mockResolvedValue(
          allowanceLines(
            { adjustedAmount: 150_000, isEntered: true },
            { adjustedAmount: 0, isEntered: true },
          ),
        );
        await recalculate();
        expect(prisma.payslipItem.update).not.toHaveBeenCalled();
        expect(call(prisma.payslip.update).data).toEqual({
          grossPayAmount: 1_150_000,
          totalDeductionAmount: 45_000,
          netPayAmount: 1_105_000,
        });
        expect(logSummary()).toBe('출퇴근으로 다시 계산');
      });

      it('계약 금액 0 은 0 으로 채운다', async () => {
        contract.findUnique.mockResolvedValue({
          mealAllowanceAmount: null,
          carAllowanceAmount: null,
          childcareAllowanceAmount: 0,
        });
        await recalculate();
        expect(call(prisma.payslipItem.update)).toEqual({
          where: { payslipItemId: 111 },
          data: { adjustedAmount: 0, isEntered: true },
        });
        expect(logSummary()).toBe(
          '출퇴근으로 다시 계산 · 육아수당 미입력 → 0원',
        );
      });

      it('계산 항목의 기존 동작(고친 값 버림)과 함께 — 이력은 줄 순서대로, 검토 사유 변경은 그 뒤', async () => {
        prisma.payslipItem.findMany.mockResolvedValue(
          allowanceLines().map((l) =>
            l.payslipItemId === 101 ? { ...l, adjustedAmount: 900_000 } : l,
          ),
        );
        calculate.mockResolvedValue(pay({ basePay: 1_050_000 }));
        prisma.payslipReviewReason.findMany.mockResolvedValue([
          { reviewReason: 'MISSING_ATTENDANCE' },
        ]);
        await recalculate();
        expect(call(prisma.payslipItem.update, 0)).toEqual({
          where: { payslipItemId: 101 },
          data: {
            calculatedAmount: 1_050_000,
            adjustedAmount: null,
            isEntered: true,
            workMinutes: null,
            calculationText: null,
          },
        });
        expect(logSummary()).toBe(
          '출퇴근으로 다시 계산 · 기본급 900,000원 → 1,050,000원 · 식대 미입력 → 200,000원 · 자가운전보조금 미입력 → 100,000원 · 출퇴근 누락 해소',
        );
      });

      it('확정 · 발송 명세서는 409 — 계약을 읽지도, 줄 · 합계 · 이력을 바꾸지도 않는다', async () => {
        for (const status of ['CONFIRMED', 'SENT']) {
          prisma.payslip.findFirst.mockResolvedValue(located({ status }));
          await expect(recalculate()).rejects.toMatchObject({
            response: { code: 'PAYSLIP_STATUS_CONFLICT', status },
          });
        }
        expect(contract.findUnique).not.toHaveBeenCalled();
        expect(prisma.payslipItem.update).not.toHaveBeenCalled();
        expect(prisma.payslip.update).not.toHaveBeenCalled();
        expect(prisma.payslipLog.create).not.toHaveBeenCalled();
      });
    });
  });

  describe('confirm (확정, WHALEERP-230)', () => {
    // 가드가 정한 대상 BP — 확정 뒤 상세도 이 BP 로 다시 읽는다(WHALEERP-637)
    const bp = { bpCodeId: 2, isPlatformCaller: false };
    const confirm = () => service.confirm(9, 40, { updatedAt: UPDATED }, bp);
    // 급여 기간(10월)이 끝난 뒤
    beforeEach(() =>
      jest.useFakeTimers({
        now: new Date('2026-10-31T15:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate'],
      }),
    );
    afterEach(() => jest.useRealTimers());

    it('확정할 수 있는 날(한국) 전이면 422 PERIOD_NOT_ENDED — 트랜잭션 안에서 막혀 상태를 바꾸지 않는다(운영 정책 PAY-06 v247 · v251)', async () => {
      jest.setSystemTime(new Date('2026-10-31T14:59:59Z')); // 한국 10/31 23:59:59
      await expect(confirm()).rejects.toMatchObject({
        response: {
          code: 'PERIOD_NOT_ENDED',
          message:
            '아직 확정할 수 없습니다. 2026-11-01 부터 확정할 수 있습니다 — 급여 기간 마지막 날(그 전에 퇴직하거나 계약이 끝나면 그날. 진행 중인 갱신 계약이 있으면 급여 기간 마지막 날)이 지나야 합니다.',
        },
      });
      // 트랜잭션 안에서 막혀 되돌린다 — 확정 이력 · 사유 확인을 남기지 않는다
      expect(prisma.payslipLog.create).not.toHaveBeenCalled();
      expect(prisma.payslipReviewReason.updateMany).not.toHaveBeenCalled();
      expect(confirmable).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          staffMemberId: 30,
          contractIds: [7],
          periodEndDate: d('2026-10-31'),
        }),
      );
    });

    it('기간 중 퇴직 · 계약 종료로 확정할 수 있는 날이 앞당겨지면 기간 중에도 확정한다(운영 정책 PAY-06 v251)', async () => {
      jest.setSystemTime(new Date('2026-10-15T15:00:00Z')); // 한국 10/16 00:00
      confirmable.mockResolvedValue('2026-10-16');
      prisma.payslipItem.findMany.mockResolvedValue(
        lines().map((l) =>
          l.itemCategory === 'EARNING'
            ? l
            : { ...l, adjustedAmount: 0, isEntered: true },
        ),
      );
      await expect(confirm()).resolves.toEqual({ payslipId: 40 });
      expect(detail.findOne).toHaveBeenLastCalledWith(9, 40, bp);
      jest.setSystemTime(new Date('2026-10-15T14:59:59Z')); // 한국 10/15 23:59:59
      await expect(confirm()).rejects.toMatchObject({
        response: { code: 'PERIOD_NOT_ENDED' },
      });
    });

    it('보이는 공제(기본 · 붙인 추가, 3.3% 를 켜면 소득세 · 지방소득세 대신 원천징수)가 비어 있으면 422 와 그 항목', async () => {
      const error = await confirm().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      // 3.3% 켜짐: 소득세는 빠지고 사업소득세가 비어 있다(4대보험 미가입이라 국민연금 줄은 보지 않는다 — 가입 계약은 3.3% 를 켤 수
      // 없다, PAY-03). 스톡옵션은 넣었다
      expect(error).toMatchObject({
        response: {
          code: 'DEDUCTION_MISSING',
          items: [{ payslipItemId: 128, itemName: '사업소득세(3%)' }],
        },
      });
    });

    it('빈 종류 있는 상여 줄도 금액 미입력 422 DEDUCTION_MISSING 과 그 항목 — 0 원은 넣은 것이다, 옛 「상여」 줄은 세지 않는다(WHALEERP-796, PAY-06 · PAY-21 2026-12-10)', async () => {
      const deductionsFilled = (l: ReturnType<typeof line>) =>
        l.itemCategory === 'EARNING'
          ? l
          : { ...l, adjustedAmount: 0, isEntered: true };
      prisma.payslipItem.findMany.mockResolvedValue(
        withLines(
          OLD_BONUS(),
          bonusLine(130, 'PERFECT_ATTENDANCE', '만근상여'),
          bonusLine(131, 'INCENTIVE', '인센티브', {
            adjustedAmount: 0,
            isEntered: true,
          }),
        ).map(deductionsFilled),
      );
      const error = await confirm().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        response: {
          statusCode: 422,
          error: 'Unprocessable Entity',
          code: 'DEDUCTION_MISSING',
          message:
            '비어 있는 금액이 있어 확정할 수 없습니다: 만근상여. 공제 대상이 아니면 0 을 넣고, 상여 줄은 금액을 넣거나 빼 주세요.',
          items: [{ payslipItemId: 130, itemName: '만근상여' }],
        },
      });
      expect(prisma.payslipLog.create).not.toHaveBeenCalled();

      prisma.payslipItem.findMany.mockResolvedValue(
        withLines(
          bonusLine(130, 'PERFECT_ATTENDANCE', '만근상여', {
            adjustedAmount: 0,
            isEntered: true,
          }),
        ).map(deductionsFilled),
      );
      await expect(confirm()).resolves.toEqual({ payslipId: 40 });
    });

    it('공제를 다 넣었으면 빈 옛 「상여」 줄만 남아도 확정한다 — 옛 줄은 「상여 추가」로 붙인 줄이 아니다(WHALEERP-796, PAY-06 · PAY-21 2026-12-10)', async () => {
      prisma.payslipItem.findMany.mockResolvedValue(
        withLines(OLD_BONUS()).map((l) =>
          l.itemCategory === 'EARNING'
            ? l
            : { ...l, adjustedAmount: 0, isEntered: true },
        ),
      );
      await expect(confirm()).resolves.toEqual({ payslipId: 40 });
      expect(prisma.payslipLog.create).toHaveBeenCalled();
    });

    it('금액이 있는 야간 · 휴일근로수당에 근무시간이 없으면 422 WORK_HOURS_MISSING 과 그 항목 — 0원 · 시간 있는 줄은 막지 않는다(WHALEERP-755)', async () => {
      const NIGHT = master(4, 'NIGHT_WORK_PAY');
      const HOLIDAY = master(5, 'HOLIDAY_WORK_PAY');
      const filled = lines().map((l) =>
        l.itemCategory === 'EARNING'
          ? l
          : { ...l, adjustedAmount: 0, isEntered: true },
      );
      prisma.payslipItem.findMany.mockResolvedValue([
        ...filled,
        line(104, 'EARNING', '야간근로수당', NIGHT, {
          adjustedAmount: 30_000,
          isEntered: true,
        }),
        line(105, 'EARNING', '휴일근로수당', HOLIDAY, {
          adjustedAmount: 0,
          isEntered: true,
        }),
      ]);
      const error = await confirm().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        response: {
          code: 'WORK_HOURS_MISSING',
          message:
            '근무시간이 없어 확정할 수 없습니다: 야간근로수당. 야간 · 휴일근로수당은 근무시간을 함께 입력해 주세요.',
          items: [{ payslipItemId: 104, itemName: '야간근로수당' }],
        },
      });
      expect(prisma.payslipLog.create).not.toHaveBeenCalled();

      // 0 시간도 막는다(재영 리뷰) — 0원 · 0 시간 줄은 막지 않는다
      prisma.payslipItem.findMany.mockResolvedValue([
        ...filled,
        line(104, 'EARNING', '야간근로수당', NIGHT, {
          adjustedAmount: 30_000,
          isEntered: true,
          workMinutes: 0,
        }),
        line(105, 'EARNING', '휴일근로수당', HOLIDAY, {
          adjustedAmount: 0,
          isEntered: true,
          workMinutes: 0,
        }),
      ]);
      await expect(confirm()).rejects.toMatchObject({
        response: {
          code: 'WORK_HOURS_MISSING',
          items: [{ payslipItemId: 104, itemName: '야간근로수당' }],
        },
      });

      prisma.payslipItem.findMany.mockResolvedValue([
        ...filled,
        line(104, 'EARNING', '야간근로수당', NIGHT, {
          adjustedAmount: 30_000,
          isEntered: true,
          workMinutes: 120,
        }),
      ]);
      await expect(confirm()).resolves.toEqual({ payslipId: 40 });
    });

    describe('4대보험 줄은 근로계약의 가입 체크대로 센다(WHALEERP-756)', () => {
      const INSURANCE_LINES = [
        line(112, 'BASIC', '국민연금', PENSION),
        line(113, 'BASIC', '건강보험', master(13, 'HEALTH_INSURANCE')),
        line(114, 'BASIC', '고용보험', master(14, 'EMPLOYMENT_INSURANCE')),
        line(
          115,
          'BASIC',
          '장기요양보험',
          master(15, 'LONG_TERM_CARE_INSURANCE'),
        ),
      ];
      // 소득세 · 지방소득세 · 붙인 추가 공제는 넣었고 4대보험 넷은 비웠다(3.3% 끔)
      beforeEach(() => {
        prisma.payslip.findFirst.mockResolvedValue(
          located({ isWithholdingApplied: false }),
        );
        prisma.payslipItem.findMany.mockResolvedValue([
          line(101, 'EARNING', '기본급', BASE, {
            calculatedAmount: 1_000_000,
            isEntered: true,
          }),
          ...INSURANCE_LINES,
          line(116, 'BASIC', '소득세', INCOME_TAX, {
            adjustedAmount: 0,
            isEntered: true,
          }),
          line(117, 'BASIC', '지방소득세', master(17, 'LOCAL_INCOME_TAX'), {
            adjustedAmount: 0,
            isEntered: true,
          }),
        ]);
      });
      const missingIds = async () => {
        const error = await confirm().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(UnprocessableEntityException);
        return (
          error as { getResponse(): { items: { payslipItemId: number }[] } }
        )
          .getResponse()
          .items.map((i) => i.payslipItemId);
      };

      it('두 칸 모두 미체크면 4대보험을 비운 채 확정된다', async () => {
        insuranceOne.mockResolvedValue(NOT_INSURED);
        await expect(confirm()).resolves.toEqual({ payslipId: 40 });
      });

      it('건강보험 · 국민연금만 — 국민연금 · 건강보험 · 장기요양보험이 비면 막고 고용보험은 보지 않는다', async () => {
        insuranceOne.mockResolvedValue({
          isHealthPensionInsured: true,
          isEmploymentInjuryInsured: false,
        });
        expect(await missingIds()).toEqual([112, 113, 115]);
      });

      it('고용보험 · 산재보험만 — 고용보험만 본다', async () => {
        insuranceOne.mockResolvedValue({
          isHealthPensionInsured: false,
          isEmploymentInjuryInsured: true,
        });
        expect(await missingIds()).toEqual([114]);
      });

      it('4대보험 가입 계약인데 3.3% 가 켜졌으면 공제를 다 넣었어도 422 WITHHOLDING_NOT_ALLOWED — 확정하지 않는다(PAY-03, WHALEERP-821)', async () => {
        prisma.payslip.findFirst.mockResolvedValue(
          located({ isWithholdingApplied: true }),
        );
        prisma.payslipItem.findMany.mockResolvedValue([
          ...INSURANCE_LINES.map((l) => ({
            ...l,
            adjustedAmount: 0,
            isEntered: true,
          })),
          line(128, 'WITHHOLDING', '사업소득세(3%)', BIZ_TAX, {
            adjustedAmount: 0,
            isEntered: true,
          }),
        ]);
        for (const insured of [
          BOTH_INSURED,
          { isHealthPensionInsured: true, isEmploymentInjuryInsured: false },
          { isHealthPensionInsured: false, isEmploymentInjuryInsured: true },
        ]) {
          insuranceOne.mockResolvedValue(insured);
          await expect(confirm()).rejects.toMatchObject({
            response: {
              statusCode: 422,
              code: 'WITHHOLDING_NOT_ALLOWED',
              message:
                '4대보험에 가입한 근로계약이라 3.3% 원천징수를 적용할 수 없습니다. 소득세 · 지방소득세로 공제해 주세요.',
            },
          });
        }
        expect(prisma.payslip.update).not.toHaveBeenCalled();
      });
    });

    it('공제가 모두 있으면 확정 — 검토 사유를 확인한 것으로 남기고 처리 이력(확정)', async () => {
      prisma.payslipItem.findMany.mockResolvedValue(
        lines().map((l) =>
          l.itemCategory === 'EARNING'
            ? l
            : { ...l, adjustedAmount: 0, isEntered: true },
        ),
      );
      prisma.payslipReviewReason.updateMany.mockResolvedValue({ count: 2 });
      await expect(confirm()).resolves.toEqual({ payslipId: 40 });
      const { where, data } = call(prisma.payslip.updateMany);
      expect(where).toMatchObject({ payslipId: 40, status: 'DRAFTING' });
      expect(data).toMatchObject({ status: 'CONFIRMED', confirmedBy: 9 });
      expect(data.confirmedAt).toBeInstanceOf(Date);
      expect(call(prisma.payslipReviewReason.updateMany)).toEqual({
        where: { payslipId: 40, acknowledgedAt: null },
        data: { acknowledgedAt: data.confirmedAt },
      });
      expect(call(prisma.payslipLog.create).data).toEqual({
        payslipId: 40,
        logType: 'CONFIRM',
        fromStatus: 'DRAFTING',
        toStatus: 'CONFIRMED',
        summary: '확정 · 검토 사유 2건 확인',
        changedBy: 9,
      });
    });

    it('이미 확정 · 발송이면 409, 그사이 고쳐졌으면 409 PAYSLIP_STALE', async () => {
      prisma.payslip.findFirst.mockResolvedValue(located({ status: 'SENT' }));
      await expect(confirm()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STATUS_CONFLICT' },
      });
      prisma.payslip.findFirst.mockResolvedValue(located());
      prisma.payslip.updateMany.mockResolvedValue({ count: 0 });
      await expect(confirm()).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('cancelConfirmation (확정 취소, WHALEERP-230)', () => {
    const bp = { bpCodeId: 2, isPlatformCaller: false };
    const cancel = () =>
      service.cancelConfirmation(9, 40, { updatedAt: UPDATED }, bp);

    it('확정 · 발송 완료에서 검토 중으로 — 확정 일시 · 관리자를 비우고 처리 이력(확정 취소)', async () => {
      for (const status of ['CONFIRMED', 'SENT']) {
        prisma.payslip.findFirst.mockResolvedValue(located({ status }));
        prisma.payslip.updateMany.mockClear();
        prisma.payslipLog.create.mockClear();
        await expect(cancel()).resolves.toEqual({ payslipId: 40 });
        expect(detail.findOne).toHaveBeenLastCalledWith(9, 40, bp);
        expect(call(prisma.payslip.updateMany)).toMatchObject({
          where: { payslipId: 40, status },
          data: { status: 'REVIEWING', confirmedAt: null, confirmedBy: null },
        });
        expect(call(prisma.payslipLog.create).data).toEqual({
          payslipId: 40,
          logType: 'CANCEL_CONFIRMATION',
          fromStatus: status,
          toStatus: 'REVIEWING',
          summary: '확정 취소',
          changedBy: 9,
        });
      }
    });

    it('확정이 확인한 검토 사유를 다시 확인 전으로 — 남은 사유로 다시 검토 대기(운영 정책 v221 PAY-06)', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        located({ status: 'CONFIRMED' }),
      );
      prisma.payslipReviewReason.updateMany.mockResolvedValue({ count: 2 });
      await expect(cancel()).resolves.toEqual({ payslipId: 40 });
      expect(call(prisma.payslipReviewReason.updateMany)).toEqual({
        where: { payslipId: 40, acknowledgedAt: { not: null } },
        data: { acknowledgedAt: null },
      });
      expect(call(prisma.payslipLog.create).data.summary).toBe(
        '확정 취소 · 검토 사유 2건 다시 검토 대기',
      );
    });

    it('작성 중 · 검토 중은 409', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        located({ status: 'REVIEWING' }),
      );
      await expect(cancel()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STATUS_CONFLICT' },
      });
    });

    // 마이그레이션 때 확정 · 발송이던 명세서의 옛 이름을 검토 중이 되며 맞춘다(PL-KMIP89 PAY-02, WHALEERP-811)
    const raws = () =>
      (
        prisma.$executeRaw.mock.calls as [TemplateStringsArray, ...unknown[]][]
      ).map(([sql, ...values]) => ({ sql: sql.join('?'), values }));
    it('확정 · 발송 완료 모두 같은 트랜잭션에서 그 명세서의 네 항목 코드 줄 이름 · 「기간 중 계약 변경」 사유 글자를 고친다(확인 표시를 풀기 전)', async () => {
      for (const status of ['CONFIRMED', 'SENT']) {
        prisma.payslip.findFirst.mockResolvedValue(located({ status }));
        prisma.$executeRaw.mockClear();
        prisma.payslipReviewReason.updateMany.mockClear();
        await expect(cancel()).resolves.toEqual({ payslipId: 40 });
        const [items, reasons, mixed] = raws();
        expect(raws()).toHaveLength(3);
        // 섞인 고용 형태 사유는 마이그레이션 20261217095935 와 같이 옛 글자만 지금 글자로(PAY-25)
        expect(mixed.sql).toContain('UPDATE "payslip_review_reasons"');
        expect(mixed.values).toEqual([
          MIXED_EMPLOYMENT_DETAIL,
          40,
          OLD_MIXED_EMPLOYMENT_DETAIL,
        ]);
        expect(items.values).toEqual([40]);
        expect(items.sql).toContain('UPDATE "payslip_items"');
        expect(items.sql).toContain('SET "item_name" = m."name"');
        expect(items.sql).toContain(
          `m."item_code" IN ('OVERTIME_PAY', 'NIGHT_WORK_PAY', 'HOLIDAY_WORK_PAY', 'EXTRA_WORK_PAY')`,
        );
        expect(reasons.values).toEqual([40]);
        expect(reasons.sql).toContain('UPDATE "payslip_review_reasons"');
        expect(reasons.sql).toContain(`"review_reason" = 'CONTRACT_CHANGED'`);
        expect(reasons.sql).toContain(
          `'기본급 · 주휴수당 · 연장수당은', '기본급 · 주휴수당 · 연장근로수당은'`,
        );
        expect(reasons.sql).toContain(
          `'연장수당을 계산하지', '연장근로수당을 계산하지'`,
        );
        const order = prisma.$executeRaw.mock.invocationCallOrder;
        expect(order[2]).toBeLessThan(
          prisma.payslipReviewReason.updateMany.mock.invocationCallOrder[0],
        );
        expect(
          prisma.payslip.updateMany.mock.invocationCallOrder.at(-1),
        ).toBeLessThan(order[0]);
      }
    });

    it('잡지 못하면(그사이 고침 409) 이름 · 사유를 고치지 않는다', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        located({ status: 'CONFIRMED' }),
      );
      prisma.payslip.updateMany.mockResolvedValueOnce({ count: 0 });
      prisma.payslip.findUnique.mockResolvedValueOnce({
        status: 'CONFIRMED',
        updatedAt: new Date(),
        sendingStartedAt: null,
      });
      await expect(cancel()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STALE' },
      });
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(prisma.payslipLog.create).not.toHaveBeenCalled();
    });
    it('발송 중(발송 중 표시가 5분 안)이면 409 PAYSLIP_SENDING — 취소된 금액이 메일 첨부로 나가지 않게(WHALEERP-766)', async () => {
      prisma.payslip.findFirst.mockResolvedValue(located({ status: 'SENT' }));
      prisma.payslip.updateMany.mockResolvedValueOnce({ count: 0 });
      prisma.payslip.findUnique.mockResolvedValueOnce({
        status: 'SENT',
        updatedAt: new Date(),
        sendingStartedAt: new Date(Date.now() - 10_000),
      });
      await expect(cancel()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_SENDING' },
      });
      // 잡는 조건에 발송 중이 아닌 것(표시 없음 · 5분 넘게 끊김)이 들어간다
      expect(call(prisma.payslip.updateMany).where).toHaveProperty('OR');
    });

    it('발송 중 표시가 5분을 넘겨 끊긴 것이면 막지 않는다 — 다른 이유(낡은 화면)면 PAYSLIP_STALE', async () => {
      prisma.payslip.findFirst.mockResolvedValue(located({ status: 'SENT' }));
      prisma.payslip.updateMany.mockResolvedValueOnce({ count: 0 });
      prisma.payslip.findUnique.mockResolvedValueOnce({
        status: 'SENT',
        updatedAt: new Date(),
        sendingStartedAt: new Date(Date.now() - 6 * 60_000),
      });
      await expect(cancel()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STALE' },
      });
    });
  });

  describe('previousValues (지난 명세서 불러오기, WHALEERP-228)', () => {
    it('같은 직원의 앞선 명세서 중 가장 늦은 것의 공제 · 관리자 입력 지급 값(넣은 것만)', async () => {
      prisma.payslip.findFirst
        .mockResolvedValueOnce(located())
        .mockResolvedValueOnce({
          payslipId: 39,
          periodStartDate: d('2026-09-01'),
          periodEndDate: d('2026-09-30'),
          payslipItems: [
            line(1, 'EARNING', '기본급', BASE, {
              calculatedAmount: 9,
              isEntered: true,
            }),
            line(2, 'EARNING', '상여', BONUS, {
              adjustedAmount: 100,
              isEntered: true,
            }),
            bonusLine(6, 'PERFECT_ATTENDANCE', '만근상여', {
              adjustedAmount: 30_000,
              isEntered: true,
            }),
            // 넣지 않은 상여 줄은 싣지 않는다
            bonusLine(7, 'INCENTIVE', '인센티브'),
            line(3, 'EARNING', '식대', MEAL),
            line(4, 'BASIC', '국민연금', PENSION, {
              adjustedAmount: 0,
              isEntered: true,
            }),
            line(5, 'ADDITIONAL', '스톡옵션', STOCK, {
              adjustedAmount: 7,
              isEntered: true,
            }),
          ],
        });
      expect(await service.previousValues(9, 40)).toEqual({
        previous: {
          payslipId: 39,
          periodStartDate: '2026-09-01',
          periodEndDate: '2026-09-30',
          items: [
            {
              payslipItemMasterId: 8,
              itemCode: 'BONUS',
              itemName: '상여',
              itemCategory: 'EARNING',
              amount: 100,
              bonusTypeCode: null,
            },
            {
              payslipItemMasterId: 8,
              itemCode: 'BONUS',
              itemName: '만근상여',
              itemCategory: 'EARNING',
              amount: 30_000,
              bonusTypeCode: 'PERFECT_ATTENDANCE',
            },
            {
              payslipItemMasterId: 12,
              itemCode: 'NATIONAL_PENSION',
              itemName: '국민연금',
              itemCategory: 'BASIC',
              amount: 0,
              bonusTypeCode: null,
            },
            {
              payslipItemMasterId: 27,
              itemCode: 'STOCK_OPTION',
              itemName: '스톡옵션',
              itemCategory: 'ADDITIONAL',
              amount: 7,
              bonusTypeCode: null,
            },
          ],
        },
      });
      // 같은 고용 형태 · 그 달 1일보다 앞선 것만 — 같은 달 다른 장 · 다른 형태 명세서의 공제를 끌어오지 않는다(PAY-25)
      expect(call(prisma.payslip.findFirst, 1).where).toEqual({
        staffMemberId: 30,
        employmentType: 'PART_TIME',
        periodStartDate: { lt: d('2026-10-01') },
      });
    });

    it('지난 명세서가 없으면 previous: null', async () => {
      prisma.payslip.findFirst
        .mockResolvedValueOnce(located())
        .mockResolvedValueOnce(null);
      expect(await service.previousValues(9, 40)).toEqual({ previous: null });
    });
  });

  describe('bonusTypes (상여 추가 팝업의 상여 종류, WHALEERP-796)', () => {
    it('명세서 점포 BP 의 사용 중인 상여 종류를 표시 순서대로, 상여 급여 항목 id 와 함께', async () => {
      const bp = { bpCodeId: 99, isPlatformCaller: false };
      expect(await service.bonusTypes(9, 40, bp)).toEqual({
        payslipItemMasterId: 8,
        items: [
          { bonusTypeCode: 'PERFECT_ATTENDANCE', name: '만근상여' },
          { bonusTypeCode: 'INCENTIVE', name: '인센티브' },
        ],
      });
      // 탭 BP(99)가 아니라 명세서 점포(5)의 BP(2)
      expect(prisma.store.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { storeId: 5 },
        select: { bpCodeId: true },
      });
      expect(codes.forBpId).toHaveBeenCalledWith(2, ['BONUS_TYPE'], prisma);
      expect(prisma.payslipItemMaster.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { itemCode: 'BONUS' },
        select: { payslipItemMasterId: true, isTaxFree: true, isActive: true },
      });
    });

    it('상여 급여 항목(BONUS)이 사용 중지면 종류는 빈 목록 — 항목 id 는 그대로', async () => {
      prisma.payslipItemMaster.findUniqueOrThrow.mockResolvedValue({
        payslipItemMasterId: 8,
        isTaxFree: false,
        isActive: false,
      });
      expect(await service.bonusTypes(9, 40)).toEqual({
        payslipItemMasterId: 8,
        items: [],
      });
    });

    it('명세서 상태와 관계없이 준다 · 사용 중인 종류가 없으면 빈 목록', async () => {
      prisma.payslip.findFirst.mockResolvedValue(located({ status: 'SENT' }));
      codes.forBpId.mockResolvedValue({ BONUS_TYPE: [] });
      expect(await service.bonusTypes(9, 40)).toEqual({
        payslipItemMasterId: 8,
        items: [],
      });
    });

    it('없음 · 범위 밖 · 가림은 상세와 같은 404', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(service.bonusTypes(9, 40)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      prisma.payslip.findFirst.mockResolvedValue(located({ storeId: 6 }));
      await expect(service.bonusTypes(9, 40)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(codes.forBpId).not.toHaveBeenCalled();
    });
  });

  it('additionalItems — 사용 중인 추가 공제 항목, 순서대로', async () => {
    prisma.payslipItemMaster.findMany.mockResolvedValue([
      {
        payslipItemMasterId: 18,
        itemCode: 'YEAR_END_SETTLEMENT',
        name: '연말(중도)정산',
      },
    ]);
    expect(await service.additionalItems()).toEqual({
      items: [
        {
          payslipItemMasterId: 18,
          itemCode: 'YEAR_END_SETTLEMENT',
          name: '연말(중도)정산',
        },
      ],
    });
    expect(call(prisma.payslipItemMaster.findMany)).toEqual({
      where: { isActive: true, category: 'ADDITIONAL' },
      orderBy: [{ sortOrder: 'asc' }, { payslipItemMasterId: 'asc' }],
      select: { payslipItemMasterId: true, itemCode: true, name: true },
    });
  });

  describe('일자별 근무 내역(WHALEERP-794, S-DOVWAR 「규칙」)', () => {
    // 다시 계산이 참조 계약의 식대 · 자가운전보조금 · 육아수당을 읽는다(WHALEERP-815) — 모두 빈 칸
    beforeEach(() => {
      Object.assign(prisma, {
        contract: {
          findUnique: jest.fn().mockResolvedValue({
            mealAllowanceAmount: null,
            carAllowanceAmount: null,
            childcareAllowanceAmount: null,
          }),
        },
      });
    });
    const BREAKDOWN = {
      days: [
        {
          workDate: '2026-10-05',
          workedMinutes: 420,
          overtimeMinutes: 120,
          hourlyWage: 10_000,
          baseAmount: 50_000,
          overtimeAmount: 30_000,
          amount: 80_000,
        },
      ],
      weeks: [
        {
          weekStartDate: '2026-10-05',
          workedMinutes: 420,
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
    const OVERTIME = master(3, 'OVERTIME_PAY', true);
    const untouched = () => {
      expect(prisma.payslipWorkDay.deleteMany).not.toHaveBeenCalled();
      expect(prisma.payslipWorkWeek.deleteMany).not.toHaveBeenCalled();
      expect(prisma.payslipWorkDay.createMany).not.toHaveBeenCalled();
      expect(prisma.payslipWorkWeek.createMany).not.toHaveBeenCalled();
    };
    const replaced = () => {
      expect(prisma.payslipWorkDay.deleteMany).toHaveBeenCalledWith({
        where: { payslipId: 40 },
      });
      expect(prisma.payslipWorkWeek.deleteMany).toHaveBeenCalledWith({
        where: { payslipId: 40 },
      });
      expect(prisma.payslipWorkDay.createMany).toHaveBeenCalledWith({
        data: [
          {
            ...BREAKDOWN.days[0],
            workDate: d('2026-10-05'),
            payslipId: 40,
          },
        ],
      });
      expect(prisma.payslipWorkWeek.createMany).toHaveBeenCalledWith({
        data: [
          {
            ...BREAKDOWN.weeks[0],
            weekStartDate: d('2026-10-05'),
            payslipId: 40,
          },
        ],
      });
    };

    it('출퇴근으로 다시 계산하면 같은 트랜잭션에서 지우고 새로 쓴다', async () => {
      calculate.mockResolvedValue(pay({ breakdown: BREAKDOWN }));
      await service.recalculate(9, 40, { updatedAt: UPDATED });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      replaced();
    });

    it('다시 계산한 내역이 없으면(정직원 · 고용 형태 섞임 · 시급 없음) 지우기만 한다', async () => {
      await service.recalculate(9, 40, { updatedAt: UPDATED });
      expect(prisma.payslipWorkDay.deleteMany).toHaveBeenCalled();
      expect(prisma.payslipWorkWeek.deleteMany).toHaveBeenCalled();
      expect(prisma.payslipWorkDay.createMany).not.toHaveBeenCalled();
      expect(prisma.payslipWorkWeek.createMany).not.toHaveBeenCalled();
    });

    it('주 줄 없는 옛 명세서만 가산 스위치를 바꾼 저장이 그 새 계산으로 새로 쓴다', async () => {
      // 기본 mock — 저장된 주 줄 0
      calculate.mockResolvedValue(
        pay({ overtimePay: 20_000, breakdown: BREAKDOWN }),
      );
      await save({ isPremiumApplied: false });
      replaced();
    });

    describe('주 줄 있는 명세서의 가산 변경 — 표는 그대로, 저장된 연장만 새 배율로 다시 셈(계산 규칙 9, 리뷰 ⑦)', () => {
      const WEEKLY = master(2, 'WEEKLY_HOLIDAY_PAY', true);
      /** 저장된 날짜 줄 — 기본분 50,000 · 연장 120분 × 10,000원 × 1.5배 = 30,000 */
      const storedDay = (over: object = {}) => ({
        payslipWorkDayId: 501,
        workDate: d('2026-10-05'),
        workedMinutes: 420,
        overtimeMinutes: 120,
        hourlyWage: 10_000,
        baseAmount: 50_000,
        overtimeAmount: 30_000,
        amount: 80_000,
        ...over,
      });
      const storedWeek = (over: object = {}) => ({
        payslipWorkWeekId: 601,
        ...BREAKDOWN.weeks[0],
        weekStartDate: d('2026-10-05'),
        ...over,
      });
      /** 저장된 지급 항목 — 기본급 · 연장근로수당 · 주휴수당 = 표 합 */
      const items = (over: object[] = []) => [
        line(101, 'EARNING', '기본급', BASE, {
          calculatedAmount: 50_000,
          isEntered: true,
          workMinutes: 300,
          calculationText: '5.0시간 × 10,000원',
          ...over[0],
        }),
        line(103, 'EARNING', '연장근로수당', OVERTIME, {
          calculatedAmount: 30_000,
          isEntered: true,
          workMinutes: 120,
          calculationText: '2.0시간 × 10,000원 × 1.5배',
          ...over[1],
        }),
        line(104, 'EARNING', '주휴수당', WEEKLY, {
          calculatedAmount: 0,
          isEntered: true,
          ...over[2],
        }),
      ];
      const arrange = ({
        from = true,
        days = [storedDay()],
        weeks = [storedWeek()],
        stored = items(),
      }: {
        from?: boolean;
        days?: object[];
        weeks?: object[];
        stored?: ReturnType<typeof line>[];
      }) => {
        prisma.payslip.findFirst.mockResolvedValue(
          located({ isPremiumApplied: from }),
        );
        prisma.payslipWorkDay.findMany.mockResolvedValue(days);
        prisma.payslipWorkWeek.findMany.mockResolvedValue(weeks);
        prisma.payslipItem.findMany.mockResolvedValue(stored);
        // 그사이 출퇴근이 바뀌어 새 계산은 다르다 — 부르면 안 된다
        calculate.mockResolvedValue(
          pay({
            basePay: 60_000,
            overtimePay: 25_000,
            weeklyHolidayPay: 10_000,
            breakdown: BREAKDOWN,
          }),
        );
        return {
          days,
          weeks,
          stored,
          save: (to: boolean) =>
            save({
              isPremiumApplied: to,
              items: stored.map((l) => ({
                payslipItemMasterId: l.payslipItemMasterId,
                amount: l.adjustedAmount ?? l.calculatedAmount,
              })),
            }),
        };
      };
      const updateOf = (mock: jest.Mock, key: string, id: number) =>
        (mock.mock.calls as Args[][])
          .map(([a]) => a)
          .find((a) => (a.where as Record<string, number>)[key] === id);
      const itemUpdate = (id: number) =>
        updateOf(prisma.payslipItem.update, 'payslipItemId', id);
      /** 저장된 줄 = 읽은 줄 + 고친 칸 */
      const savedItems = (stored: ReturnType<typeof line>[]) =>
        stored.map((l) => ({
          ...l,
          itemCode: l.payslipItemMaster.itemCode,
          ...itemUpdate(l.payslipItemId)?.data,
        })) as (ReturnType<typeof line> & {
          itemCode: string;
          calculatedAmount: number | null;
          adjustedAmount: number | null;
        })[];
      /** 갱신된 표 = 읽은 줄 + UPDATE 한 칸 → 응답의 workBreakdown */
      const savedBreakdown = (a: ReturnType<typeof arrange>) =>
        workBreakdownOf(
          {
            payslipWorkDays: (a.days as ReturnType<typeof storedDay>[]).map(
              (r) => ({
                ...r,
                ...updateOf(
                  prisma.payslipWorkDay.update,
                  'payslipWorkDayId',
                  r.payslipWorkDayId,
                )?.data,
              }),
            ),
            payslipWorkWeeks: (a.weeks as ReturnType<typeof storedWeek>[]).map(
              (r) => ({
                ...r,
                ...updateOf(
                  prisma.payslipWorkWeek.update,
                  'payslipWorkWeekId',
                  r.payslipWorkWeekId,
                )?.data,
              }),
            ),
          } as never,
          savedItems(a.stored),
          { hidden: false, holidays: [] },
        )!;
      const notRecalculated = () => {
        expect(calculate).not.toHaveBeenCalled();
        expect(payInput).not.toHaveBeenCalled();
        untouched();
      };

      it('출퇴근이 바뀐 뒤 가산만 바꾸면 표는 그대로, 연장만 바뀐다 · isDifferentFromItems false', async () => {
        const a = arrange({});
        await a.save(false);

        notRecalculated();
        expect(prisma.payslipWorkDay.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { payslipId: 40 } }),
        );
        // 120 × 10,000 × 1 ÷ 60 = 20,000 · 줄 금액 50,000 + 20,000
        expect(prisma.payslipWorkDay.update).toHaveBeenCalledTimes(1);
        expect(prisma.payslipWorkDay.update).toHaveBeenCalledWith({
          where: { payslipWorkDayId: 501 },
          data: { overtimeAmount: 20_000, amount: 70_000 },
        });
        // 앞 달 연장 0 분 — 0 그대로라 고치지 않는다
        expect(prisma.payslipWorkWeek.update).not.toHaveBeenCalled();
        expect(itemUpdate(103)).toEqual({
          where: { payslipItemId: 103 },
          data: {
            calculatedAmount: 20_000,
            adjustedAmount: null,
            isEntered: true,
            workMinutes: 120,
            calculationText: '2.0시간 × 10,000원 × 1배',
          },
        });
        // 기본급 · 주휴수당은 그대로(새 계산의 60,000 · 10,000 이 아니다)
        expect(itemUpdate(101)).toBeUndefined();
        expect(itemUpdate(104)).toBeUndefined();
        const b = savedBreakdown(a);
        expect(b.weeks[0].days[0]).toMatchObject({
          workedMinutes: 420,
          baseAmount: 50_000,
          overtimeAmount: 20_000,
          amount: 70_000,
        });
        expect(b.isDifferentFromItems).toBe(false);
        expect(logSummary()).toBe(
          '가산 적용 해제 · 연장근로수당 30,000원 → 20,000원',
        );
      });

      it('끔 → 켬 — 연장분 1.5배로, 연장근로수당 = 표 연장 합', async () => {
        const a = arrange({
          from: false,
          days: [storedDay({ overtimeAmount: 20_000, amount: 70_000 })],
          stored: items([
            {},
            {
              calculatedAmount: 20_000,
              calculationText: '2.0시간 × 10,000원 × 1배',
            },
          ]),
        });
        await a.save(true);

        notRecalculated();
        expect(prisma.payslipWorkDay.update).toHaveBeenCalledWith({
          where: { payslipWorkDayId: 501 },
          data: { overtimeAmount: 30_000, amount: 80_000 },
        });
        expect(itemUpdate(103)!.data).toMatchObject({
          calculatedAmount: 30_000,
          adjustedAmount: null,
          calculationText: '2.0시간 × 10,000원 × 1.5배',
        });
        expect(savedBreakdown(a).isDifferentFromItems).toBe(false);
        expect(logSummary()).toBe(
          '가산 적용 켬 · 연장근로수당 20,000원 → 30,000원',
        );
      });

      describe('앞 달 근무 연장 가산(주 줄 앞 달 60분 · 10,030원)', () => {
        // 켬: 앞 달 HALF_UP(60 × 10,030 × (3 − 2) ÷ 120) = HALF_UP(5,015) = 5,015 · 날짜 줄 30,000 → 연장근로수당 35,015
        // 끔: 앞 달 0 · 날짜 줄 20,000 → 20,000. 시간 = 날짜 줄 120 + 앞 달 60 = 180분, 식은 앞 달 몫이 맞지 않아 시간만
        const priorWeek = (amount: number) =>
          storedWeek({
            priorMonthOvertimeMinutes: 60,
            priorMonthOvertimeHourlyWage: 10_030,
            priorMonthOvertimeAmount: amount,
          });

        it('끄면 앞 달 가산 0 — 주 줄 UPDATE, 표 합 = 연장근로수당', async () => {
          const a = arrange({
            weeks: [priorWeek(5_015)],
            stored: items([{}, { calculatedAmount: 35_015 }]),
          });
          await a.save(false);

          notRecalculated();
          expect(prisma.payslipWorkWeek.update).toHaveBeenCalledWith({
            where: { payslipWorkWeekId: 601 },
            data: { priorMonthOvertimeAmount: 0 },
          });
          expect(itemUpdate(103)!.data).toMatchObject({
            calculatedAmount: 20_000,
            workMinutes: 180,
            calculationText: '3.0시간',
          });
          const b = savedBreakdown(a);
          expect(b.weeks[0].priorMonthOvertimeAmount).toBe(0);
          expect(b.isDifferentFromItems).toBe(false);
        });

        it('켜면 roundDiv(분 × 시급 × 1, 120) — 처음 값', async () => {
          const a = arrange({
            from: false,
            days: [storedDay({ overtimeAmount: 20_000, amount: 70_000 })],
            weeks: [priorWeek(0)],
            stored: items([{}, { calculatedAmount: 20_000 }]),
          });
          await a.save(true);

          notRecalculated();
          expect(prisma.payslipWorkWeek.update).toHaveBeenCalledWith({
            where: { payslipWorkWeekId: 601 },
            data: { priorMonthOvertimeAmount: 5_015 },
          });
          expect(itemUpdate(103)!.data).toMatchObject({
            calculatedAmount: 35_015,
            workMinutes: 180,
            calculationText: '3.0시간',
          });
          expect(savedBreakdown(a).isDifferentFromItems).toBe(false);
        });
      });

      it('연장근로수당을 고쳐 둔 명세서 — 고친 값은 지키고 계산값만 표 연장 합으로, 식 「2.0시간 · 직접 입력」, 안내 true', async () => {
        const a = arrange({
          stored: items([
            {},
            {
              adjustedAmount: 45_000,
              calculationText: '2.0시간 · 직접 입력',
            },
          ]),
        });
        await a.save(false);

        notRecalculated();
        expect(itemUpdate(103)).toEqual({
          where: { payslipItemId: 103 },
          data: {
            calculatedAmount: 20_000,
            adjustedAmount: 45_000,
            isEntered: true,
            workMinutes: 120,
            calculationText: '2.0시간 · 직접 입력',
          },
        });
        expect(savedBreakdown(a).isDifferentFromItems).toBe(true);
        expect(logSummary()).toBe('가산 적용 해제');
      });

      it('연장 0 분 — 금액 0 그대로(표 UPDATE 없음), 식은 기간 끝 계약 시급으로 배율 글자만 바뀐다', async () => {
        payInput.mockResolvedValue({
          periodEnd: '2026-10-31',
          contracts: [
            {
              start: '2026-01-01',
              end: null,
              hourlyWage: 10_320,
              baseHours: null,
              contractDays: {},
              includedOvertimeMinutes: 0,
            },
          ],
        });
        const a = arrange({
          days: [
            storedDay({
              workedMinutes: 300,
              overtimeMinutes: 0,
              overtimeAmount: 0,
              amount: 50_000,
            }),
          ],
          stored: items([
            {},
            {
              calculatedAmount: 0,
              workMinutes: 0,
              calculationText: '0.0시간 × 10,320원 × 1.5배',
            },
          ]),
        });
        await a.save(false);

        expect(calculate).not.toHaveBeenCalled();
        untouched();
        expect(payInput).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({ staffMemberId: 30, contractIds: [7] }),
        );
        expect(prisma.payslipWorkDay.update).not.toHaveBeenCalled();
        expect(prisma.payslipWorkWeek.update).not.toHaveBeenCalled();
        expect(itemUpdate(103)).toEqual({
          where: { payslipItemId: 103 },
          data: {
            calculatedAmount: 0,
            adjustedAmount: null,
            isEntered: true,
            workMinutes: 0,
            calculationText: '0.0시간 × 10,320원 × 1배',
          },
        });
        expect(savedBreakdown(a).isDifferentFromItems).toBe(false);
        expect(logSummary()).toBe('가산 적용 해제');
      });

      it.each([
        ['기간 끝 계약이 없으면', []],
        [
          '기간 끝 계약 시급이 null 이면',
          [
            {
              start: '2026-01-01',
              end: null,
              hourlyWage: null,
              baseHours: null,
              contractDays: {},
              includedOvertimeMinutes: 0,
            },
          ],
        ],
      ])(
        '연장 0 분 · %s 식 없이 시간만 「0.0시간」 — 저장은 그대로 된다(금액 0, 이력)',
        async (_, contracts) => {
          payInput.mockResolvedValue({ periodEnd: '2026-10-31', contracts });
          const a = arrange({
            days: [
              storedDay({
                workedMinutes: 300,
                overtimeMinutes: 0,
                overtimeAmount: 0,
                amount: 50_000,
              }),
            ],
            stored: items([
              {},
              {
                calculatedAmount: 0,
                workMinutes: 0,
                calculationText: '0.0시간 × 10,320원 × 1.5배',
              },
            ]),
          });
          await a.save(false);

          expect(calculate).not.toHaveBeenCalled();
          untouched();
          expect(prisma.payslipWorkDay.update).not.toHaveBeenCalled();
          expect(prisma.payslipWorkWeek.update).not.toHaveBeenCalled();
          expect(itemUpdate(103)).toEqual({
            where: { payslipItemId: 103 },
            data: {
              calculatedAmount: 0,
              adjustedAmount: null,
              isEntered: true,
              workMinutes: 0,
              calculationText: '0.0시간',
            },
          });
          expect(savedBreakdown(a).isDifferentFromItems).toBe(false);
          expect(logSummary()).toBe('가산 적용 해제');
        },
      );
    });

    it('금액만 고친 저장 · 고친 값을 계산값으로 되돌린 저장은 건드리지 않는다', async () => {
      await save({ items: [{ payslipItemMasterId: 1, amount: 900_000 }] });
      untouched();
      // 되돌리기 — 식을 다시 만들려고 셈하지만 계산값을 채우는 일이 아니다
      prisma.payslipItem.findMany.mockResolvedValue([
        line(103, 'EARNING', '연장근로수당', OVERTIME, {
          calculatedAmount: 30_000,
          adjustedAmount: 40_000,
          isEntered: true,
          workMinutes: 120,
          calculationText: '2.0시간 · 직접 입력',
        }),
      ]);
      calculate.mockResolvedValue(
        pay({ overtimePay: 30_000, breakdown: BREAKDOWN }),
      );
      await save({ items: [{ payslipItemMasterId: 3, amount: 30_000 }] });
      expect(calculate).toHaveBeenCalled();
      untouched();
    });

    it('확정 · 확정 취소는 건드리지 않는다', async () => {
      jest.useFakeTimers({
        now: new Date('2026-11-02T00:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate'],
      });
      try {
        prisma.payslipItem.findMany.mockResolvedValue([]);
        await service.confirm(9, 40, { updatedAt: UPDATED });
        prisma.payslip.findFirst.mockResolvedValue(
          located({ status: 'CONFIRMED' }),
        );
        await service.cancelConfirmation(9, 40, { updatedAt: UPDATED });
      } finally {
        jest.useRealTimers();
      }
      expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(2);
      untouched();
    });

    describe('저장된 주 줄이 없는 옛 명세서의 가산 변경 — 세 계산값 모두 새 계산(PAY-05, 2026-12-10 사용자 결정)', () => {
      // 손계산(시급 10,000원). 9/28(월)~10/4(일) 주 — 앞 달 날(9/28~9/30) 근무 2,220분, 이 달 10/1 근무 300분, 하루 연장 없음.
      // 주 합 2,520분이라 주 40시간 초과 120분이 앞 달 날에 매겨진다.
      //   옛 방식: 기본급 = 300 × 10,000 ÷ 60 − 120 × 10,000 × 1 ÷ 60 = 50,000 − 20,000 = 30,000
      //            연장 = 120 × 10,000 × 배율 ÷ 60 → 가산 켬 30,000 · 끔 20,000
      //   새 방식(PAY-23): 기본급 = Σ 이 달 날 기본분 = 300 × 10,000 ÷ 60 = 50,000(앞 달 날 연장을 빼지 않는다)
      //            연장 = Σ 앞 달 날 연장 가산분 = 120 × 10,000 × (배율 − 1) ÷ 60 → 켬 10,000 · 끔 0
      //            주휴 = min(2,220 + 300, 2,400) × 10,000 ÷ 300 = 80,000
      //   합: 끔 50,000 + 80,000 + 0 = 130,000 · 켬 50,000 + 80,000 + 10,000 = 140,000 — 옛 기본급 30,000 에 새 연장(끔 0)을
      //   섞으면 110,000 으로, 앞 달 연장 120분 × 시급 × 1 = 20,000 을 덜 준다
      const WEEKLY = master(2, 'WEEKLY_HOLIDAY_PAY', true);
      const legacyBreakdown = (premium: boolean) => ({
        days: [
          {
            workDate: '2026-10-01',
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
            weekStartDate: '2026-09-28',
            workedMinutes: 300,
            priorMonthOvertimeMinutes: 120,
            priorMonthOvertimeHourlyWage: 10_000,
            priorMonthOvertimeAmount: premium ? 10_000 : 0,
            weeklyHolidayStatus: 'PAID',
            priorMonthWorkedMinutes: 2_220,
            weeklyHolidayBaseMinutes: 2_400,
            weeklyHolidayHourlyWage: 10_000,
            weeklyHolidayAmount: 80_000,
          },
        ],
      });
      const legacyPay = (premium: boolean) =>
        pay({
          basePay: 50_000,
          weeklyHolidayPay: 80_000,
          overtimePay: premium ? 10_000 : 0,
          basis: {
            basePay: { minutes: 300, text: '300분 × 10,000원' },
            weeklyHolidayPay: {
              minutes: 480,
              text: '2,400분 × 10,000원 ÷ 300',
            },
            overtimePay: {
              minutes: 120,
              text: `2.0시간 × 10,000원 × ${premium ? '0.5' : '0'}`,
            },
          },
          breakdown: legacyBreakdown(premium),
        });
      /** 옛 방식으로 저장된 세 줄. 주휴는 새 계산과 다르게 둔다(옛 계산으로 저장된 값) */
      const legacyLines = (premium: boolean, over: object[] = []) => [
        line(101, 'EARNING', '기본급', BASE, {
          calculatedAmount: 30_000,
          isEntered: true,
          workMinutes: 180,
          calculationText: '옛 기본급 식',
          ...over[0],
        }),
        line(102, 'EARNING', '주휴수당', WEEKLY, {
          calculatedAmount: 72_000,
          isEntered: true,
          workMinutes: 432,
          calculationText: '옛 주휴 식',
          ...over[1],
        }),
        line(103, 'EARNING', '연장근로수당', OVERTIME, {
          calculatedAmount: premium ? 30_000 : 20_000,
          isEntered: true,
          workMinutes: 120,
          calculationText: '옛 연장 식',
          ...over[2],
        }),
      ];
      const sent = (ls: ReturnType<typeof line>[]) =>
        ls.map((l) => ({
          payslipItemMasterId: l.payslipItemMasterId,
          amount: l.adjustedAmount ?? l.calculatedAmount,
        }));
      const updateOf = (id: number) =>
        (prisma.payslipItem.update.mock.calls as Args[][])
          .map(([a]) => a)
          .find(
            (a) => (a.where as { payslipItemId: number }).payslipItemId === id,
          );
      /** 저장된 줄 = 읽은 줄 + 고친 칸 */
      const savedItems = (stored: ReturnType<typeof line>[]) =>
        stored.map((l) => ({
          ...l,
          itemCode: l.payslipItemMaster.itemCode,
          ...updateOf(l.payslipItemId)?.data,
        })) as (ReturnType<typeof line> & {
          itemCode: string;
          calculatedAmount: number | null;
          adjustedAmount: number | null;
        })[];
      const savedBreakdown = (stored: ReturnType<typeof line>[]) =>
        workBreakdownOf(
          {
            payslipWorkDays: call(prisma.payslipWorkDay.createMany)
              .data as never,
            payslipWorkWeeks: call(prisma.payslipWorkWeek.createMany)
              .data as never,
          },
          savedItems(stored),
          { hidden: false, holidays: [] },
        )!;

      it.each([
        ['켬 → 끔', true, false, '가산 적용 해제', 30_000, 0, 130_000],
        ['끔 → 켬', false, true, '가산 적용 켬', 20_000, 10_000, 140_000],
      ])(
        '가산 %s — 세 줄의 계산값 · 시간 · 식을 새 계산으로, 표를 새로 쓰고, 처리 이력에 한 마디',
        async (_, from, to, toggled, overtimeBefore, overtimeAfter, total) => {
          prisma.payslip.findFirst.mockResolvedValue(
            located({ isPremiumApplied: from }),
          );
          const stored = legacyLines(from);
          prisma.payslipItem.findMany.mockResolvedValue(stored);
          const p = legacyPay(to);
          calculate.mockResolvedValue(p);
          await save({ isPremiumApplied: to, items: sent(stored) });

          // 판정(주 줄 수)은 표를 지우기 전에 읽은 주 줄로 센다
          expect(prisma.payslipWorkWeek.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { payslipId: 40 } }),
          );
          expect(
            prisma.payslipWorkWeek.findMany.mock.invocationCallOrder[0],
          ).toBeLessThan(
            prisma.payslipWorkWeek.deleteMany.mock.invocationCallOrder[0],
          );
          expect(prisma.payslipWorkDay.deleteMany).toHaveBeenCalled();
          expect(prisma.payslipWorkDay.createMany).toHaveBeenCalled();
          expect(prisma.payslipWorkWeek.createMany).toHaveBeenCalled();
          for (const [id, amount, b] of [
            [101, 50_000, p.basis.basePay],
            [102, 80_000, p.basis.weeklyHolidayPay],
            [103, overtimeAfter, p.basis.overtimePay],
          ] as const)
            expect(updateOf(id)).toEqual({
              where: { payslipItemId: id },
              data: {
                calculatedAmount: amount,
                adjustedAmount: null,
                isEntered: true,
                workMinutes: b.minutes,
                calculationText: b.text,
              },
            });
          // 세 계산값 합 = 표(새 방식) 합, 안내 없음
          const items = savedItems(stored);
          const b = savedBreakdown(stored);
          expect(items.reduce((s, i) => s + (i.calculatedAmount ?? 0), 0)).toBe(
            total,
          );
          expect(b.totalAmount).toBe(total);
          expect(b.isDifferentFromItems).toBe(false);
          expect(logSummary()).toBe(
            `${toggled} · 옛 명세서라 기본급 · 주휴수당도 새로 계산 · 기본급 30,000원 → 50,000원 · 주휴수당 72,000원 → 80,000원 · 연장근로수당 ${overtimeBefore.toLocaleString('ko-KR')}원 → ${overtimeAfter.toLocaleString('ko-KR')}원`,
          );
        },
      );

      it('세 줄 모두 고친 값이 있으면 고친 값은 그대로, 계산값만 새 값 · 식은 「직접 입력」 — 금액 줄 없음, 표와 달라 isDifferentFromItems', async () => {
        const stored = legacyLines(true, [
          { adjustedAmount: 35_000 },
          { adjustedAmount: 75_000 },
          { adjustedAmount: 33_000 },
        ]);
        prisma.payslipItem.findMany.mockResolvedValue(stored);
        calculate.mockResolvedValue(legacyPay(false));
        await save({ isPremiumApplied: false, items: sent(stored) });

        for (const [id, calculated, adjusted, minutes, text] of [
          [101, 50_000, 35_000, 300, '직접 입력'],
          [102, 80_000, 75_000, 480, '직접 입력'],
          [103, 0, 33_000, 120, '2.0시간 · 직접 입력'],
        ] as const)
          expect(updateOf(id)).toEqual({
            where: { payslipItemId: id },
            data: {
              calculatedAmount: calculated,
              adjustedAmount: adjusted,
              isEntered: true,
              workMinutes: minutes,
              calculationText: text,
            },
          });
        expect(savedBreakdown(stored).isDifferentFromItems).toBe(true);
        expect(logSummary()).toBe(
          '가산 적용 해제 · 옛 명세서라 기본급 · 주휴수당도 새로 계산',
        );
      });

      it('주 줄 있는 명세서는 연장근로수당만 새 값 — 기본급 · 주휴수당은 그대로, 이력에 한 마디 없음', async () => {
        // 같은 입력이 주 줄로 저장돼 있으면 계산을 부르지 않고 저장된 표의 연장만 다시 셈한다(리뷰 ⑦) — 끄면 앞 달 가산 0
        const table = legacyBreakdown(true);
        prisma.payslipWorkDay.findMany.mockResolvedValue(
          table.days.map((r, i) => ({
            ...r,
            payslipWorkDayId: 501 + i,
            workDate: d(r.workDate),
          })),
        );
        prisma.payslipWorkWeek.findMany.mockResolvedValue(
          table.weeks.map((r, i) => ({
            ...r,
            payslipWorkWeekId: 601 + i,
            weekStartDate: d(r.weekStartDate),
          })),
        );
        const stored = legacyLines(true);
        prisma.payslipItem.findMany.mockResolvedValue(stored);
        calculate.mockResolvedValue(legacyPay(false));
        await save({ isPremiumApplied: false, items: sent(stored) });
        expect(calculate).not.toHaveBeenCalled();
        expect(prisma.payslipWorkWeek.update).toHaveBeenCalledWith({
          where: { payslipWorkWeekId: 601 },
          data: { priorMonthOvertimeAmount: 0 },
        });

        expect(updateOf(101)).toBeUndefined();
        expect(updateOf(102)).toBeUndefined();
        expect(updateOf(103)!.data).toMatchObject({
          calculatedAmount: 0,
          adjustedAmount: null,
        });
        expect(prisma.payslipWorkWeek.createMany).not.toHaveBeenCalled();
        expect(logSummary()).toBe(
          '가산 적용 해제 · 연장근로수당 30,000원 → 0원',
        );
      });

      it('내역이 없는 계산(옛 정직원 명세서 — breakdown null)은 주 줄이 없어도 지금 동작 그대로, 이력에 한 마디 없음', async () => {
        prisma.payslip.findFirst.mockResolvedValue(
          located({ employmentType: 'FULL_TIME', isWithholdingApplied: false }),
        );
        const stored = legacyLines(true);
        prisma.payslipItem.findMany.mockResolvedValue(stored);
        calculate.mockResolvedValue({ ...legacyPay(false), breakdown: null });
        await save({
          isPremiumApplied: false,
          isWithholdingApplied: false,
          items: sent(stored),
        });

        expect(prisma.payslipWorkWeek.count).not.toHaveBeenCalled();
        expect(updateOf(101)).toBeUndefined();
        expect(updateOf(102)).toBeUndefined();
        expect(updateOf(103)!.data).toMatchObject({ calculatedAmount: 0 });
        expect(prisma.payslipWorkWeek.createMany).not.toHaveBeenCalled();
        expect(logSummary()).toBe(
          '가산 적용 해제 · 연장근로수당 30,000원 → 0원',
        );
      });
    });
  });

  describe('고용 형태가 바뀐 달 · 4대보험과 3.3%(PAY-25 · PAY-03, WHALEERP-821)', () => {
    const WITHHOLDING_MESSAGE =
      '4대보험에 가입한 근로계약이라 3.3% 원천징수를 적용할 수 없습니다. 소득세 · 지방소득세로 공제해 주세요.';

    describe('임시저장 400 WITHHOLDING_NOT_ALLOWED', () => {
      it('4대보험 가입 계약(고용보험 · 산재만이어도)에 3.3% 를 켜면 400 — 고치지 않는다', async () => {
        insuranceOne.mockResolvedValue({
          isHealthPensionInsured: false,
          isEmploymentInjuryInsured: true,
        });
        await expect(save()).rejects.toMatchObject({
          response: {
            statusCode: 400,
            code: 'WITHHOLDING_NOT_ALLOWED',
            message: WITHHOLDING_MESSAGE,
          },
        });
        expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
        expect(insuranceOne).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({
            staffMemberId: 30,
            periodStartDate: d('2026-10-01'),
            periodEndDate: d('2026-10-31'),
          }),
        );
      });

      it('끄는 저장은 받는다 — 이미 켜진 옛 명세서도', async () => {
        insuranceOne.mockResolvedValue(BOTH_INSURED);
        await expect(save({ isWithholdingApplied: false })).resolves.toEqual({
          payslipId: 40,
        });
      });
    });

    describe('확정', () => {
      const bp = { bpCodeId: 2, isPlatformCaller: false };
      const confirm = () => service.confirm(9, 40, { updatedAt: UPDATED }, bp);
      const filled = () =>
        lines().map((l) =>
          l.itemCategory === 'EARNING'
            ? l
            : { ...l, adjustedAmount: 0, isEntered: true },
        );
      beforeEach(() => {
        jest.useFakeTimers({
          now: new Date('2026-11-01T15:00:00Z'),
          doNotFake: ['nextTick', 'setImmediate'],
        });
        prisma.payslipItem.findMany.mockResolvedValue(filled());
      });
      afterEach(() => jest.useRealTimers());

      it('나누지 않은 섞인 장은 422 PAYSLIP_NEEDS_SPLIT — 확정 가능일 전이어도 먼저, 상태는 그대로', async () => {
        needsSplit.mockResolvedValue(true);
        confirmable.mockResolvedValue('2026-12-01');
        await expect(confirm()).rejects.toMatchObject({
          response: {
            statusCode: 422,
            code: 'PAYSLIP_NEEDS_SPLIT',
            message:
              '근로계약과 고용 형태가 맞지 않아 확정할 수 없습니다. 「출퇴근으로 다시 계산」으로 계약에 맞춰 주세요(고용 형태가 바뀐 달이면 명세서를 나눕니다).',
          },
        });
        expect(needsSplit).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({ staffMemberId: 30, status: 'DRAFTING' }),
        );
        expect(prisma.payslipLog.create).not.toHaveBeenCalled();
      });

      it('나눈 장은 같은 달 마지막 장의 확정할 수 있는 날부터 — 그 전이면 나눈 장 문구', async () => {
        prisma.payslip.findFirst
          .mockResolvedValueOnce(
            located({
              periodEndDate: d('2026-10-06'),
              isWithholdingApplied: false,
            }),
          )
          .mockResolvedValueOnce({
            periodStartDate: d('2026-10-07'),
            periodEndDate: d('2026-10-31'),
            employmentType: 'FULL_TIME',
          });
        confirmable.mockResolvedValue('2026-11-03');
        await expect(confirm()).rejects.toMatchObject({
          response: {
            code: 'PERIOD_NOT_ENDED',
            message:
              '아직 확정할 수 없습니다. 2026-11-03 부터 확정할 수 있습니다 — 고용 형태가 바뀌어 나눈 명세서는 같은 달 마지막 장(10월 · 정직원(10/7 ~ 10/31))의 확정할 수 있는 날부터 함께 확정합니다.',
          },
        });
        // 마지막 장의 기간 계약 · 기간 끝으로 판정한다
        expect(contractIdsOf).toHaveBeenCalledWith(
          prisma,
          30,
          d('2026-10-07'),
          d('2026-10-31'),
        );
        expect(confirmable).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({ periodEndDate: d('2026-10-31') }),
        );
      });

      it('4대보험 미가입이면 3.3% 켠 채 확정한다', async () => {
        await expect(confirm()).resolves.toEqual({ payslipId: 40 });
      });
    });

    describe('다시 계산 때 나누기', () => {
      const recalculate = () =>
        service.recalculate(9, 40, { updatedAt: UPDATED });
      /** 같은 달 장 한 줄(다시 계산이 읽는 칸) */
      const sibling = (
        payslipId: number,
        employmentType: string,
        start: string,
        end: string,
        status = 'DRAFTING',
      ) => ({
        payslipId,
        staffMemberId: 30,
        contractId: employmentType === 'FULL_TIME' ? 8 : 7,
        status,
        updatedAt: new Date(UPDATED),
        employmentType,
        periodStartDate: d(start),
        periodEndDate: d(end),
        isPremiumApplied: true,
        isWithholdingApplied: employmentType === 'PART_TIME',
      });
      let contract: { findUnique: jest.Mock };
      beforeEach(() => {
        contract = {
          findUnique: jest.fn().mockResolvedValue({
            mealAllowanceAmount: 200_000,
            carAllowanceAmount: null,
            childcareAllowanceAmount: null,
          }),
        };
        Object.assign(prisma, { contract });
        // 10/1 ~ 10/31 섞인 장(참조 계약 = 파트 7) — 파트 10/1 ~ 10/6 · 정직원 10/7 ~ 10/31
        segmentsOf.mockResolvedValue([
          {
            start: '2026-10-01',
            end: '2026-10-06',
            employmentType: 'PART_TIME',
            contractId: 7,
            contractIds: [7],
          },
          {
            start: '2026-10-07',
            end: '2026-10-31',
            employmentType: 'FULL_TIME',
            contractId: 8,
            contractIds: [8],
          },
        ]);
      });

      it('이 장은 참조 계약의 구간으로 줄이고 나머지 구간은 같은 트랜잭션에서 새 초안 — 이력 「명세서 나눔」', async () => {
        await expect(recalculate()).resolves.toEqual({ payslipId: 40 });
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(segmentsOf).toHaveBeenCalledWith(
          prisma,
          30,
          d('2026-10-01'),
          d('2026-10-31'),
          'PART_TIME',
        );
        expect(prisma.payslip.update).toHaveBeenCalledWith({
          where: { payslipId: 40 },
          data: {
            periodStartDate: d('2026-10-01'),
            periodEndDate: d('2026-10-06'),
            attendanceStartDate: d('2026-10-01'),
            attendanceEndDate: d('2026-10-06'),
          },
        });
        // 줄인 기간으로 계산 · 검토 사유
        expect(calculate).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({
            periodStartDate: d('2026-10-01'),
            periodEndDate: d('2026-10-06'),
            employmentType: 'PART_TIME',
          }),
        );
        expect(attendanceReasons).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({ periodEndDate: d('2026-10-06') }),
        );
        expect(logSummary()).toMatch(
          /^명세서 나눔 · 10\/1 ~ 10\/31 → 10\/1 ~ 10\/6 · 출퇴근으로 다시 계산/,
        );
        const split = [
          {
            start: '2026-10-01',
            end: '2026-10-06',
            employmentType: 'PART_TIME',
          },
          {
            start: '2026-10-07',
            end: '2026-10-31',
            employmentType: 'FULL_TIME',
          },
        ];
        expect(draftSheet).toHaveBeenCalledTimes(1);
        expect(draftSheet).toHaveBeenCalledWith(prisma, 9, [], {
          staffMemberId: 30,
          storeId: 5,
          segment: expect.objectContaining({
            start: '2026-10-07',
            employmentType: 'FULL_TIME',
            contractId: 8,
          }) as unknown,
          allowances: {
            mealAllowanceAmount: 200_000,
            carAllowanceAmount: null,
            childcareAllowanceAmount: null,
          },
          // 그 달 정직원 장은 이 새 초안 하나 — 월 금액(PAY-24, 결정 기록 17)
          prorateAllowances: false,
          monthStart: d('2026-10-01'),
          split,
          summary:
            '초안 생성 · 명세서 나눔(10월 · 파트타이머(10/1 ~ 10/6)에서)',
        });
        expect(contract.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({ where: { contractId: 8 } }),
        );
        // 이 장의 「기간 중 계약 변경」도 같은 달 장들을 적는다
        expect(prisma.payslipReviewReason.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              payslipId: 40,
              reviewReason: 'CONTRACT_CHANGED',
              detail: expect.stringContaining(
                '고용 형태가 바뀌어 명세서를 나눴습니다(파트타이머 10/1 ~ 10/6 · 정직원 10/7 ~ 10/31)',
              ) as unknown,
            }),
          ],
        });
      });

      it('이미 나눈 묶음에 장이 늘면 같은 달 다른 작성 중 · 검토 중 장의 나눈 장 사유 기간 목록도 새 기간으로(계약 수 문장은 그대로, 리뷰)', async () => {
        // 이 장(정직원 10/7 ~ 10/31)에 10/20 파트 계약 — 같은 달 파트 장(10/1 ~ 10/6)이 이미 있다
        prisma.payslip.findFirst.mockResolvedValue(
          located({
            contractId: 8,
            employmentType: 'FULL_TIME',
            periodStartDate: d('2026-10-07'),
          }),
        );
        segmentsOf.mockResolvedValue([
          {
            start: '2026-10-07',
            end: '2026-10-19',
            employmentType: 'FULL_TIME',
            contractId: 8,
            contractIds: [8],
          },
          {
            start: '2026-10-20',
            end: '2026-10-31',
            employmentType: 'PART_TIME',
            contractId: 9,
            contractIds: [9],
          },
        ]);
        prisma.payslip.findMany.mockResolvedValue([
          sibling(39, 'PART_TIME', '2026-10-01', '2026-10-06'),
          sibling(40, 'FULL_TIME', '2026-10-07', '2026-10-31'),
        ]);
        const tail =
          ' 이 명세서 기간에 적용된 근로계약이 2건이어서, 날짜별로 해당 계약을 기준으로 나누어 계산했습니다.';
        const update = jest.fn();
        Object.assign(prisma.payslipReviewReason, { update });
        prisma.payslipReviewReason.findMany.mockImplementation(
          ({ where }: { where: { payslip?: object } }) =>
            Promise.resolve(
              where.payslip
                ? [
                    {
                      payslipReviewReasonId: 77,
                      detail:
                        '급여 기간 중 고용 형태가 바뀌어 명세서를 나눴습니다(파트타이머 10/1 ~ 10/6 · 정직원 10/7 ~ 10/31). 공제는 [합계로 나눠 넣기]에 그달 합계를 넣어 나눠 주세요.' +
                        tail,
                    },
                  ]
                : [],
            ),
        );
        await recalculate();
        expect(prisma.payslipReviewReason.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              reviewReason: 'CONTRACT_CHANGED',
              payslip: expect.objectContaining({
                staffMemberId: 30,
                payslipId: { not: 40 },
                status: { in: ['DRAFTING', 'REVIEWING'] },
              }) as unknown,
            },
          }),
        );
        expect(update).toHaveBeenCalledWith({
          where: { payslipReviewReasonId: 77 },
          data: {
            detail:
              '급여 기간 중 고용 형태가 바뀌어 명세서를 나눴습니다(파트타이머 10/1 ~ 10/6 · 정직원 10/7 ~ 10/19 · 파트타이머 10/20 ~ 10/31). 공제는 [합계로 나눠 넣기]에 그달 합계를 넣어 나눠 주세요.' +
              tail,
          },
        });
      });

      describe('나머지 구간이 같은 달 · 같은 형태 장과 맞닿으면 새 초안 대신 그 장을 늘린다(결정 기록 16)', () => {
        // 파트 10/1 ~ 14(40) · 정직원 10/15 ~ 31(41)로 나눈 뒤 정직원 시작일을 10/10 으로 당겼다 — 40 의 구간은 파트 10/1 ~ 9 · 정직원 10/10 ~ 14
        beforeEach(() => {
          prisma.payslip.findFirst.mockResolvedValue(
            located({ periodEndDate: d('2026-10-14') }),
          );
          segmentsOf.mockImplementation((_db, _staff, start: Date) =>
            Promise.resolve(
              start.getTime() === d('2026-10-01').getTime()
                ? [
                    {
                      start: '2026-10-01',
                      end: '2026-10-09',
                      employmentType: 'PART_TIME',
                      contractId: 7,
                      contractIds: [7],
                    },
                    {
                      start: '2026-10-10',
                      end: '2026-10-14',
                      employmentType: 'FULL_TIME',
                      contractId: 8,
                      contractIds: [8],
                    },
                  ]
                : [
                    {
                      start: '2026-10-10',
                      end: '2026-10-31',
                      employmentType: 'FULL_TIME',
                      contractId: 8,
                      contractIds: [8],
                    },
                  ],
            ),
          );
        });

        it('41 을 10/10 ~ 31 로 늘려 같은 트랜잭션에서 다시 계산 — 새 초안 없음, 41 은 작성 중 · 검토 중 조건으로 updatedAt 을 올리고 이력 「명세서 합침」', async () => {
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-10-01', '2026-10-14'),
            sibling(41, 'FULL_TIME', '2026-10-15', '2026-10-31'),
          ]);
          await expect(recalculate()).resolves.toEqual({ payslipId: 40 });
          expect(prisma.$transaction).toHaveBeenCalledTimes(1);
          expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
          expect(draftSheet).not.toHaveBeenCalled();
          // 합친 뒤 그 형태(정직원) 장은 41 하나 · 파트도 40 하나 — 세 수당은 월 금액(PAY-24, 결정 기록 17), 재직 역일을 읽지 않는다
          expect(prisma.staffMember.findUniqueOrThrow).not.toHaveBeenCalled();
          expect(prisma.payslip.updateMany).toHaveBeenCalledWith({
            where: {
              payslipId: 41,
              status: { in: ['DRAFTING', 'REVIEWING'] },
              updatedAt: {
                gte: new Date(UPDATED),
                lt: new Date(new Date(UPDATED).getTime() + 1),
              },
            },
            data: { updatedAt: expect.any(Date) as unknown },
          });
          expect(prisma.payslip.update).toHaveBeenCalledWith({
            where: { payslipId: 41 },
            data: {
              periodStartDate: d('2026-10-10'),
              periodEndDate: d('2026-10-31'),
              attendanceStartDate: d('2026-10-10'),
              attendanceEndDate: d('2026-10-31'),
            },
          });
          // 늘린 기간으로 계산
          expect(calculate).toHaveBeenCalledWith(
            prisma,
            expect.objectContaining({
              periodStartDate: d('2026-10-10'),
              periodEndDate: d('2026-10-31'),
              employmentType: 'FULL_TIME',
              contractIds: [8],
            }),
          );
          const summaries = (
            prisma.payslipLog.create.mock.calls as [
              { data: { payslipId: number; summary: string } },
            ][]
          ).map(([a]) => [a.data.payslipId, a.data.summary]);
          expect(summaries).toEqual([
            [
              40,
              expect.stringMatching(
                /^명세서 나눔 · 10\/1 ~ 10\/14 → 10\/1 ~ 10\/9\(10\/10 ~ 10\/14 → 10월 · 정직원\(10\/10 ~ 10\/31\)에 합침\) · 출퇴근으로 다시 계산/,
              ),
            ],
            [
              41,
              expect.stringMatching(
                /^명세서 합침 · 10\/15 ~ 10\/31 → 10\/10 ~ 10\/31\(10월 · 파트타이머\(10\/1 ~ 10\/9\)에서\) · 출퇴근으로 다시 계산/,
              ),
            ],
          ]);
        });

        it('늘린 이웃 장이 그 형태 둘째 장이면 빈 식대를 늘린 기간으로 일할 — 정직원 12/1 ~ 5 · 파트 12/6 ~ 14(이 장) · 정직원 12/15 ~ 31 에서 정직원 재계약을 12/10 으로 → 200,000 × 22 ÷ 31 = 141,935(결정 기록 16 · 17)', async () => {
          prisma.payslip.findFirst.mockResolvedValue(
            located({
              periodStartDate: d('2026-12-06'),
              periodEndDate: d('2026-12-14'),
            }),
          );
          segmentsOf.mockImplementation((_db, _staff, start: Date) =>
            Promise.resolve(
              start.getTime() === d('2026-12-06').getTime()
                ? [
                    {
                      start: '2026-12-06',
                      end: '2026-12-09',
                      employmentType: 'PART_TIME',
                      contractId: 7,
                      contractIds: [7],
                    },
                    {
                      start: '2026-12-10',
                      end: '2026-12-14',
                      employmentType: 'FULL_TIME',
                      contractId: 8,
                      contractIds: [8],
                    },
                  ]
                : [
                    {
                      start: '2026-12-10',
                      end: '2026-12-31',
                      employmentType: 'FULL_TIME',
                      contractId: 8,
                      contractIds: [8],
                    },
                  ],
            ),
          );
          prisma.payslip.findMany.mockResolvedValue([
            sibling(39, 'FULL_TIME', '2026-12-01', '2026-12-05', 'CONFIRMED'),
            sibling(40, 'PART_TIME', '2026-12-06', '2026-12-14'),
            sibling(41, 'FULL_TIME', '2026-12-15', '2026-12-31'),
          ]);
          // 41 의 식대 줄은 209(비어 있음) — 이 장(40) 식대 줄 109 와 가른다
          prisma.payslipItem.findMany.mockImplementation(
            ({ where }: { where: { payslipId?: number } }) =>
              Promise.resolve(
                where.payslipId === 41
                  ? [line(209, 'EARNING', '식대', MEAL)]
                  : lines(),
              ),
          );
          await recalculate();
          expect(draftSheet).not.toHaveBeenCalled();
          expect(prisma.payslip.update).toHaveBeenCalledWith({
            where: { payslipId: 41 },
            data: expect.objectContaining({
              periodStartDate: d('2026-12-10'),
              periodEndDate: d('2026-12-31'),
            }) as unknown,
          });
          const meals = new Map(
            (prisma.payslipItem.update.mock.calls as [Args][])
              .map(([a]) => a)
              .filter((a) =>
                [109, 209].includes(
                  (a.where as { payslipItemId: number }).payslipItemId,
                ),
              )
              .map((a) => [
                (a.where as { payslipItemId: number }).payslipItemId,
                a.data,
              ]),
          );
          // 41: 합친 뒤 정직원 장은 39 · 41 둘 — 늘린 기간 12/10 ~ 31(22일)로 일할. 40: 파트 장은 하나라 월 금액
          expect(meals.get(209)).toEqual({
            adjustedAmount: 141_935,
            isEntered: true,
          });
          expect(meals.get(109)).toEqual({
            adjustedAmount: 200_000,
            isEntered: true,
          });
          expect(prisma.staffMember.findUniqueOrThrow).toHaveBeenCalledTimes(1);
        });

        it('반대 방향 — 이 장(정직원 10/10 ~ 20) 앞 구간이 파트면 앞 파트 장(10/1 ~ 9)을 10/14 까지 늘린다', async () => {
          prisma.payslip.findFirst.mockResolvedValue(
            located({
              contractId: 8,
              employmentType: 'FULL_TIME',
              periodStartDate: d('2026-10-10'),
              periodEndDate: d('2026-10-20'),
            }),
          );
          segmentsOf.mockResolvedValue([
            {
              start: '2026-10-10',
              end: '2026-10-14',
              employmentType: 'PART_TIME',
              contractId: 7,
              contractIds: [7],
            },
            {
              start: '2026-10-15',
              end: '2026-10-20',
              employmentType: 'FULL_TIME',
              contractId: 8,
              contractIds: [8],
            },
          ]);
          prisma.payslip.findMany.mockResolvedValue([
            sibling(39, 'PART_TIME', '2026-10-01', '2026-10-09'),
            sibling(40, 'FULL_TIME', '2026-10-10', '2026-10-20'),
          ]);
          await recalculate();
          expect(draftSheet).not.toHaveBeenCalled();
          expect(prisma.payslip.update).toHaveBeenCalledWith({
            where: { payslipId: 39 },
            data: expect.objectContaining({
              periodStartDate: d('2026-10-01'),
              periodEndDate: d('2026-10-14'),
            }) as unknown,
          });
          // 이웃 장은 늘린 기간 · 그 장 형태로 구간을 다시 읽는다
          expect(segmentsOf).toHaveBeenCalledWith(
            prisma,
            30,
            d('2026-10-01'),
            d('2026-10-14'),
            'PART_TIME',
          );
          const summaries = new Map(
            (
              prisma.payslipLog.create.mock.calls as [
                { data: { payslipId: number; summary: string } },
              ][]
            ).map(([a]) => [a.data.payslipId, a.data.summary]),
          );
          expect(summaries.get(39)).toMatch(
            /^명세서 합침 · 10\/1 ~ 10\/9 → 10\/1 ~ 10\/14\(10월 · 정직원\(10\/15 ~ 10\/20\)에서\) · 출퇴근으로 다시 계산/,
          );
          expect(summaries.get(40)).toMatch(
            /^명세서 나눔 · 10\/10 ~ 10\/20 → 10\/15 ~ 10\/20\(10\/10 ~ 10\/14 → 10월 · 파트타이머\(10\/1 ~ 10\/14\)에 합침\) · 출퇴근으로 다시 계산/,
          );
        });

        describe('늘린 이웃 장의 3.3% 세액(재영 머지 블로커 2026-12-17)', () => {
          // 이 장(정직원 10/10 ~ 20, 40)의 앞 구간 10/10 ~ 14 가 파트로 바뀌어 앞 파트 장(39, 10/1 ~ 9)을 10/14 까지 늘린다
          const LOCAL_TAX = master(29, 'LOCAL_BUSINESS_INCOME_TAX');
          const neighborLines = () => [
            line(201, 'EARNING', '기본급', BASE, {
              calculatedAmount: 1_000_000,
              isEntered: true,
            }),
            line(228, 'WITHHOLDING', '사업소득세(3%)', BIZ_TAX, {
              adjustedAmount: 30_000,
              isEntered: true,
            }),
            line(229, 'WITHHOLDING', '지방소득세(0.3%)', LOCAL_TAX, {
              adjustedAmount: 3_000,
              isEntered: true,
            }),
          ];
          const arrange = (neighborWithholding: boolean) => {
            prisma.payslip.findFirst.mockResolvedValue(
              located({
                contractId: 8,
                employmentType: 'FULL_TIME',
                isWithholdingApplied: false,
                periodStartDate: d('2026-10-10'),
                periodEndDate: d('2026-10-20'),
              }),
            );
            segmentsOf.mockResolvedValue([
              {
                start: '2026-10-10',
                end: '2026-10-14',
                employmentType: 'PART_TIME',
                contractId: 7,
                contractIds: [7],
              },
              {
                start: '2026-10-15',
                end: '2026-10-20',
                employmentType: 'FULL_TIME',
                contractId: 8,
                contractIds: [8],
              },
            ]);
            prisma.payslip.findMany.mockResolvedValue([
              {
                ...sibling(39, 'PART_TIME', '2026-10-01', '2026-10-09'),
                isWithholdingApplied: neighborWithholding,
              },
              sibling(40, 'FULL_TIME', '2026-10-10', '2026-10-20'),
            ]);
            prisma.payslipItem.findMany.mockImplementation(
              ({ where }: { where: { payslipId?: number } }) =>
                Promise.resolve(
                  where.payslipId === 39 ? neighborLines() : lines(),
                ),
            );
          };
          const taxUpdates = () =>
            (
              prisma.payslipItem.update.mock.calls as [
                { where: { payslipItemId: number }; data: object },
              ][]
            )
              .map(([a]) => a)
              .filter((a) => [228, 229, 128].includes(a.where.payslipItemId));
          const summaryOf = (payslipId: number) =>
            (
              prisma.payslipLog.create.mock.calls as [
                { data: { payslipId: number; summary: string } },
              ][]
            )
              .map(([a]) => a.data)
              .find((a) => a.payslipId === payslipId)?.summary;

          it('3.3% 적용 중인 이웃 장은 원천징수 두 줄을 미입력으로 되돌리고 이력에 남긴다 — 이 장의 줄은 그대로', async () => {
            arrange(true);
            await recalculate();
            expect(taxUpdates()).toEqual([
              {
                where: { payslipItemId: 228 },
                data: { adjustedAmount: null, isEntered: false },
              },
              {
                where: { payslipItemId: 229 },
                data: { adjustedAmount: null, isEntered: false },
              },
            ]);
            expect(summaryOf(39)).toMatch(
              /출퇴근으로 다시 계산.* · 사업소득세\(3%\) 30,000원 → 미입력 · 지방소득세\(0\.3%\) 3,000원 → 미입력/,
            );
            expect(summaryOf(40)).not.toMatch(/→ 미입력/);
          });

          it('늘린 이웃 장에 정산 환급이 있어 원천징수를 비우면 공제액계가 0원 밑 — 400 에 그 이웃 장(저장된 기간)과 3.3% 를 되돌린 이유를 싣고 그 장 이력은 남기지 않는다(트랜잭션째 되돌아감)(S-LXEEFW 예외, 2026-12-22 재영)', async () => {
            arrange(true);
            prisma.payslipItem.findMany.mockImplementation(
              ({ where }: { where: { payslipId?: number } }) =>
                Promise.resolve(
                  where.payslipId === 39
                    ? [
                        ...neighborLines(),
                        line(218, 'ADDITIONAL', '연말(중도)정산', SETTLEMENT, {
                          adjustedAmount: -30_000,
                          isEntered: true,
                        }),
                      ]
                    : lines(),
                ),
            );
            await expect(recalculate()).rejects.toMatchObject({
              response: {
                code: 'NEGATIVE_DEDUCTION_TOTAL',
                message:
                  '10월 · 파트타이머(10/1 ~ 10/9) 명세서의 공제액계가 0원보다 작아져 다시 계산할 수 없습니다(고용 형태가 바뀐 구간을 합치면서 3.3% 원천징수를 미입력으로 되돌려 공제가 줄었습니다). 그 명세서의 정산 환급을 확인해 주세요.',
                payslipIds: [39],
              },
            });
            expect(summaryOf(39)).toBeUndefined();
          });

          it('늘린 이웃 장에서 되돌린 3.3% 줄이 0원이었으면 공제가 그대로라 400 에 이유를 붙이지 않는다', async () => {
            arrange(true);
            prisma.payslipItem.findMany.mockImplementation(
              ({ where }: { where: { payslipId?: number } }) =>
                Promise.resolve(
                  where.payslipId === 39
                    ? [
                        ...neighborLines().map((l) =>
                          l.itemCategory === 'WITHHOLDING'
                            ? { ...l, adjustedAmount: 0 }
                            : l,
                        ),
                        line(218, 'ADDITIONAL', '연말(중도)정산', SETTLEMENT, {
                          adjustedAmount: -30_000,
                          isEntered: true,
                        }),
                      ]
                    : lines(),
                ),
            );
            await expect(recalculate()).rejects.toMatchObject({
              response: {
                code: 'NEGATIVE_DEDUCTION_TOTAL',
                message:
                  '10월 · 파트타이머(10/1 ~ 10/9) 명세서의 공제액계가 0원보다 작아져 다시 계산할 수 없습니다. 그 명세서의 정산 환급을 확인해 주세요.',
                payslipIds: [39],
              },
            });
          });

          it('3.3% 를 끈 이웃 장은 원천징수 줄을 건드리지 않는다', async () => {
            arrange(false);
            await recalculate();
            expect(taxUpdates()).toEqual([]);
            expect(summaryOf(39)).not.toMatch(/→ 미입력/);
          });
        });

        it('하루라도 비면 맞닿지 않는다 — 같은 정직원 장이 10/16 ~ 31 이면 10/10 ~ 14 는 합치지 않고 새 초안', async () => {
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-10-01', '2026-10-14'),
            sibling(41, 'FULL_TIME', '2026-10-16', '2026-10-31'),
          ]);
          await recalculate();
          expect(draftSheet).toHaveBeenCalledTimes(1);
          expect(draftSheet).toHaveBeenCalledWith(
            prisma,
            9,
            [],
            expect.objectContaining({
              segment: expect.objectContaining({
                start: '2026-10-10',
                end: '2026-10-14',
                employmentType: 'FULL_TIME',
              }) as unknown,
              summary:
                '초안 생성 · 명세서 나눔(10월 · 파트타이머(10/1 ~ 10/9)에서)',
            }),
          );
          // 41 은 건드리지 않는다 — updateMany 는 이 장 claim 한 번
          expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(1);
          expect(prisma.payslip.update).not.toHaveBeenCalledWith(
            expect.objectContaining({ where: { payslipId: 41 } }),
          );
        });

        it('이웃 장 updatedAt 조건 갱신이 0건이면 409 PAYSLIP_STALE — 이웃 장 기간 · 이력 · 새 초안 없음', async () => {
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-10-01', '2026-10-14'),
            sibling(41, 'FULL_TIME', '2026-10-15', '2026-10-31'),
          ]);
          prisma.payslip.updateMany
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValueOnce({ count: 0 });
          await expect(recalculate()).rejects.toMatchObject({
            response: { statusCode: 409, code: 'PAYSLIP_STALE' },
          });
          expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(2);
          expect(prisma.payslip.update).not.toHaveBeenCalledWith(
            expect.objectContaining({ where: { payslipId: 41 } }),
          );
          expect(prisma.payslipLog.create).not.toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({ payslipId: 41 }) as unknown,
            }),
          );
          expect(draftSheet).not.toHaveBeenCalled();
        });

        it.each(['CONFIRMED', 'SENT'])(
          '맞닿은 장이 %s 면 422 SPLIT_NEIGHBOR_NOT_EDITABLE — 기간 · 줄 · 이력 · 새 초안 아무것도 쓰기 전에 멈춘다',
          async (status) => {
            prisma.payslip.findMany.mockResolvedValue([
              sibling(40, 'PART_TIME', '2026-10-01', '2026-10-14'),
              sibling(41, 'FULL_TIME', '2026-10-15', '2026-10-31', status),
            ]);
            await expect(recalculate()).rejects.toMatchObject({
              response: {
                statusCode: 422,
                code: 'SPLIT_NEIGHBOR_NOT_EDITABLE',
                message:
                  '같은 달 정직원 명세서(10/15 ~ 10/31)가 확정 · 발송되어 있어 기간을 맞출 수 없습니다. 그 명세서를 확정 취소한 뒤 다시 계산해 주세요.',
              },
            });
            expect(prisma.payslip.update).not.toHaveBeenCalled();
            expect(prisma.payslipItem.update).not.toHaveBeenCalled();
            expect(prisma.payslipLog.create).not.toHaveBeenCalled();
            expect(draftSheet).not.toHaveBeenCalled();
          },
        );

        it('맞닿은 같은 형태 장이 없으면 지금처럼 새 초안(뒤 장이 다른 형태)', async () => {
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-10-01', '2026-10-14'),
            sibling(41, 'PART_TIME', '2026-10-15', '2026-10-31'),
          ]);
          await recalculate();
          expect(draftSheet).toHaveBeenCalledTimes(1);
          expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(1);
        });

        it('늘린 기간의 구간 참조 계약이 다르면(정직원 재계약 9) 늘린 장의 참조 계약을 바꾸고 이력에 「참조 계약 변경」', async () => {
          segmentsOf.mockImplementation((_db, _staff, start: Date) =>
            Promise.resolve(
              start.getTime() === d('2026-10-01').getTime()
                ? [
                    {
                      start: '2026-10-01',
                      end: '2026-10-09',
                      employmentType: 'PART_TIME',
                      contractId: 7,
                      contractIds: [7],
                    },
                    {
                      start: '2026-10-10',
                      end: '2026-10-14',
                      employmentType: 'FULL_TIME',
                      contractId: 9,
                      contractIds: [9],
                    },
                  ]
                : [
                    {
                      start: '2026-10-10',
                      end: '2026-10-31',
                      employmentType: 'FULL_TIME',
                      contractId: 9,
                      contractIds: [9],
                    },
                  ],
            ),
          );
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-10-01', '2026-10-14'),
            sibling(41, 'FULL_TIME', '2026-10-15', '2026-10-31'),
          ]);
          await recalculate();
          expect(prisma.payslip.update).toHaveBeenCalledWith({
            where: { payslipId: 41 },
            data: {
              periodStartDate: d('2026-10-10'),
              periodEndDate: d('2026-10-31'),
              attendanceStartDate: d('2026-10-10'),
              attendanceEndDate: d('2026-10-31'),
              contractId: 9,
              employmentType: 'FULL_TIME',
            },
          });
          expect(calculate).toHaveBeenCalledWith(
            prisma,
            expect.objectContaining({
              periodStartDate: d('2026-10-10'),
              contractId: 9,
              contractIds: [9],
            }),
          );
          const summary = (
            prisma.payslipLog.create.mock.calls as [
              { data: { payslipId: number; summary: string } },
            ][]
          ).find(([a]) => a.data.payslipId === 41)?.[0].data.summary;
          expect(summary).toMatch(
            /^명세서 합침 · 10\/15 ~ 10\/31 → 10\/10 ~ 10\/31\(10월 · 파트타이머\(10\/1 ~ 10\/9\)에서\) · 참조 계약 변경 · 계약 8 → 9\(정직원\) · 출퇴근으로 다시 계산/,
          );
        });

        it('늘린 장이 원래 섞인 장이면(늘린 기간의 구간이 둘) 참조 계약을 바꾸지 않고 기간만 늘려 기간 계약 전부로 다시 계산한다(needsSplit 은 남음)', async () => {
          segmentsOf.mockImplementation((_db, _staff, start: Date) =>
            Promise.resolve(
              start.getTime() === d('2026-10-01').getTime()
                ? [
                    {
                      start: '2026-10-01',
                      end: '2026-10-09',
                      employmentType: 'PART_TIME',
                      contractId: 7,
                      contractIds: [7],
                    },
                    {
                      start: '2026-10-10',
                      end: '2026-10-14',
                      employmentType: 'FULL_TIME',
                      contractId: 8,
                      contractIds: [8],
                    },
                  ]
                : [
                    {
                      start: '2026-10-10',
                      end: '2026-10-24',
                      employmentType: 'FULL_TIME',
                      contractId: 8,
                      contractIds: [8],
                    },
                    {
                      start: '2026-10-25',
                      end: '2026-10-31',
                      employmentType: 'PART_TIME',
                      contractId: 9,
                      contractIds: [9],
                    },
                  ],
            ),
          );
          contractIdsOf.mockResolvedValue([8, 9]);
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-10-01', '2026-10-14'),
            sibling(41, 'FULL_TIME', '2026-10-15', '2026-10-31'),
          ]);
          await recalculate();
          expect(draftSheet).not.toHaveBeenCalled();
          // 기간만 — contractId · employmentType 은 쓰지 않는다
          expect(prisma.payslip.update).toHaveBeenCalledWith({
            where: { payslipId: 41 },
            data: {
              periodStartDate: d('2026-10-10'),
              periodEndDate: d('2026-10-31'),
              attendanceStartDate: d('2026-10-10'),
              attendanceEndDate: d('2026-10-31'),
            },
          });
          expect(calculate).toHaveBeenCalledWith(
            prisma,
            expect.objectContaining({
              periodStartDate: d('2026-10-10'),
              periodEndDate: d('2026-10-31'),
              contractId: 8,
              employmentType: 'FULL_TIME',
              contractIds: [8, 9],
            }),
          );
          const summary = (
            prisma.payslipLog.create.mock.calls as [
              { data: { payslipId: number; summary: string } },
            ][]
          ).find(([a]) => a.data.payslipId === 41)?.[0].data.summary;
          expect(summary).toMatch(
            /^명세서 합침 · 10\/15 ~ 10\/31 → 10\/10 ~ 10\/31\(10월 · 파트타이머\(10\/1 ~ 10\/9\)에서\) · 출퇴근으로 다시 계산/,
          );
          expect(summary).not.toContain('참조 계약 변경');
        });
      });

      it('이미 나눈 달의 장을 더 나누지 않고 다시 계산하면(구간 하나) 같은 달 장 기간 그대로의 목록으로 나눈 장 사유를 새로 한다', async () => {
        prisma.payslip.findFirst.mockResolvedValue(
          located({ periodEndDate: d('2026-10-14') }),
        );
        segmentsOf.mockResolvedValue([
          {
            start: '2026-10-01',
            end: '2026-10-14',
            employmentType: 'PART_TIME',
            contractId: 7,
            contractIds: [7],
          },
        ]);
        prisma.payslip.findMany.mockResolvedValue([
          sibling(40, 'PART_TIME', '2026-10-01', '2026-10-14'),
          sibling(41, 'FULL_TIME', '2026-10-15', '2026-10-31'),
        ]);
        const refresh = jest.spyOn(
          service as unknown as { refreshReviewReasons: () => unknown },
          'refreshReviewReasons',
        );
        await recalculate();
        const split = [
          {
            start: '2026-10-01',
            end: '2026-10-14',
            employmentType: 'PART_TIME',
          },
          {
            start: '2026-10-15',
            end: '2026-10-31',
            employmentType: 'FULL_TIME',
          },
        ];
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(refresh).toHaveBeenCalledWith(
          prisma,
          40,
          expect.objectContaining({ periodEndDate: d('2026-10-14') }),
          [7],
          split,
        );
        expect(prisma.payslipReviewReason.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              payslipId: 40,
              reviewReason: 'CONTRACT_CHANGED',
              detail: expect.stringContaining(
                '고용 형태가 바뀌어 명세서를 나눴습니다(파트타이머 10/1 ~ 10/14 · 정직원 10/15 ~ 10/31)',
              ) as unknown,
            }),
          ],
        });
        // 기간 · 다른 장은 그대로, 새 초안 없음, 이력에 나눔 · 합침 없음
        expect(prisma.payslip.update).not.toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              periodStartDate: expect.anything() as unknown,
            }) as unknown,
          }),
        );
        expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(1);
        expect(draftSheet).not.toHaveBeenCalled();
        expect(logSummary()).toMatch(/^출퇴근으로 다시 계산/);
      });

      it('참조 계약이 어느 구간에도 없으면(더는 기간에 효력이 없음) 같은 형태의 마지막 구간으로 정하고 참조 계약을 그 구간 것으로 바꿔 이력에 남긴다(리뷰)', async () => {
        prisma.payslip.findFirst.mockResolvedValue(located({ contractId: 99 }));
        await recalculate();
        expect(prisma.payslip.update).toHaveBeenCalledWith({
          where: { payslipId: 40 },
          data: {
            periodStartDate: d('2026-10-01'),
            periodEndDate: d('2026-10-06'),
            attendanceStartDate: d('2026-10-01'),
            attendanceEndDate: d('2026-10-06'),
            contractId: 7,
            employmentType: 'PART_TIME',
          },
        });
        expect(logSummary()).toMatch(
          /^명세서 나눔 · 10\/1 ~ 10\/31 → 10\/1 ~ 10\/6 · 참조 계약 변경 · 계약 99 → 7\(파트타이머\) · 출퇴근으로 다시 계산/,
        );
        // 식대 등은 바꾼 참조 계약에서
        expect(contract.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({ where: { contractId: 7 } }),
        );
      });

      describe('구간 형태 · 참조 계약이 저장값과 다르면 맞춘다 — 원천징수 구성도 초안 규칙으로(결정 기록 10)', () => {
        const WITHHOLDING_LINES = [
          { payslipItemMasterId: 28, itemName: '사업소득세' },
          { payslipItemMasterId: 29, itemName: '지방소득세(사업)' },
        ];
        const updateData = () =>
          (
            prisma.payslip.update.mock.calls as [
              { where: object; data: Record<string, unknown> },
            ][]
          )[0][0].data;
        let createMany: jest.Mock;
        beforeEach(() => {
          createMany = jest.fn().mockResolvedValue({ count: 2 });
          Object.assign(prisma.payslipItem, { createMany });
        });

        it('파트 초안 뒤 1일자 정직원 재계약(구간은 정직원 하나) — 참조 계약 · 형태를 정직원으로, 3.3% 끔 · 원천징수 줄 삭제, 기간 그대로', async () => {
          segmentsOf.mockResolvedValue([
            {
              start: '2026-10-01',
              end: '2026-10-31',
              employmentType: 'FULL_TIME',
              contractId: 8,
              contractIds: [8],
            },
          ]);
          prisma.payslipItem.findMany.mockImplementation(
            ({ where }: { where: { itemCategory?: string } }) =>
              Promise.resolve(
                where.itemCategory === 'WITHHOLDING' ? WITHHOLDING_LINES : [],
              ),
          );
          await recalculate();
          expect(updateData()).toEqual({
            contractId: 8,
            employmentType: 'FULL_TIME',
            isWithholdingApplied: false,
          });
          expect(prisma.payslipItem.deleteMany).toHaveBeenCalledWith({
            where: { payslipId: 40, itemCategory: 'WITHHOLDING' },
          });
          expect(draftSheet).not.toHaveBeenCalled();
          expect(logSummary()).toBe(
            '참조 계약 변경 · 계약 7 → 8(정직원) · 원천징수 줄 삭제(사업소득세 · 지방소득세(사업)) · 3.3% 원천징수 켬 → 끔 · 출퇴근으로 다시 계산',
          );
          expect(calculate).toHaveBeenCalledWith(
            prisma,
            expect.objectContaining({
              employmentType: 'FULL_TIME',
              contractIds: [8],
            }),
          );
        });

        // 고용 형태가 바뀌어 다시 계산이 공제액계 음수로 되돌아가면 장 이름은 저장된 형태 · 기간(되돌아가 그대로 남는 장)이고, 바뀌며
        // 지운 3.3% 줄에 금액이 있었을 때만 이유를 붙인다 — 3.3% 가 꺼져 있었으면(줄이 숨어 있었음) 또는 0원이었으면 공제가 그대로다
        // (S-LXEEFW 예외, 2026-12-22 재영)
        it.each([
          [
            '3.3% 켬 · 3.3% 줄 30,000원',
            true,
            30_000,
            '(고용 형태가 바뀌어 3.3% 원천징수 구성이 달라지면서 공제가 줄었습니다)',
          ],
          ['3.3% 켬 · 3.3% 줄 0원', true, 0, ''],
          ['3.3% 끔 · 3.3% 줄 30,000원', false, 30_000, ''],
        ])(
          '파트(%s) → 정직원 재계약 뒤 정산 환급이 공제를 넘으면 400 — 저장된 장 이름 · 이유 여부',
          async (_label, withholding, bizTax, reason) => {
            prisma.payslip.findFirst.mockResolvedValue(
              located({ isWithholdingApplied: withholding }),
            );
            segmentsOf.mockResolvedValue([
              {
                start: '2026-10-01',
                end: '2026-10-31',
                employmentType: 'FULL_TIME',
                contractId: 8,
                contractIds: [8],
              },
            ]);
            const settlement = line(
              118,
              'ADDITIONAL',
              '연말(중도)정산',
              SETTLEMENT,
              { adjustedAmount: -120_000, isEntered: true },
            );
            // 첫 줄 읽기는 형태를 바꾸기 전(3.3% 줄 있음), 그다음은 3.3% 줄을 지운 뒤
            let reads = 0;
            prisma.payslipItem.findMany.mockImplementation(
              ({ where }: { where: { itemCategory?: string } }) =>
                Promise.resolve(
                  where.itemCategory === 'WITHHOLDING'
                    ? WITHHOLDING_LINES
                    : reads++ === 0
                      ? [
                          settlement,
                          line(128, 'WITHHOLDING', '사업소득세(3%)', BIZ_TAX, {
                            adjustedAmount: bizTax,
                            isEntered: true,
                          }),
                        ]
                      : [settlement],
                ),
            );
            await expect(recalculate()).rejects.toMatchObject({
              response: {
                code: 'NEGATIVE_DEDUCTION_TOTAL',
                message: `10월 · 파트타이머(10/1 ~ 10/31) 명세서의 공제액계가 0원보다 작아져 다시 계산할 수 없습니다${reason}. 그 명세서의 정산 환급을 확인해 주세요.`,
                payslipIds: [40],
              },
            });
            expect(prisma.payslipLog.create).not.toHaveBeenCalled();
          },
        );

        it('파트(3.3% 켬) → 정직원에서 3.3% 줄 30,000원이 빠져도 숨어 있던 소득세 40,000원이 다시 보여 공제가 늘었으면 400 에 이유를 붙이지 않는다', async () => {
          segmentsOf.mockResolvedValue([
            {
              start: '2026-10-01',
              end: '2026-10-31',
              employmentType: 'FULL_TIME',
              contractId: 8,
              contractIds: [8],
            },
          ]);
          const settlement = line(
            118,
            'ADDITIONAL',
            '연말(중도)정산',
            SETTLEMENT,
            { adjustedAmount: -50_000, isEntered: true },
          );
          const incomeTax = line(116, 'BASIC', '소득세', INCOME_TAX, {
            adjustedAmount: 40_000,
            isEntered: true,
          });
          // 저장된 공제액계가 이미 음수인 장(826 이전 데이터)이라야 공제가 늘어도 400 이 난다 — 그때 이유를 잘못 붙이지 않는지 본다.
          // 첫 줄 읽기는 형태를 바꾸기 전(3.3% 줄 있음, 소득세는 3.3% 로 숨음), 그다음은 3.3% 줄을 지운 뒤(소득세가 다시 보임)
          let reads = 0;
          prisma.payslipItem.findMany.mockImplementation(
            ({ where }: { where: { itemCategory?: string } }) =>
              Promise.resolve(
                where.itemCategory === 'WITHHOLDING'
                  ? WITHHOLDING_LINES
                  : reads++ === 0
                    ? [
                        settlement,
                        incomeTax,
                        line(128, 'WITHHOLDING', '사업소득세(3%)', BIZ_TAX, {
                          adjustedAmount: 30_000,
                          isEntered: true,
                        }),
                      ]
                    : [settlement, incomeTax],
              ),
          );
          await expect(recalculate()).rejects.toMatchObject({
            response: {
              code: 'NEGATIVE_DEDUCTION_TOTAL',
              message:
                '10월 · 파트타이머(10/1 ~ 10/31) 명세서의 공제액계가 0원보다 작아져 다시 계산할 수 없습니다. 그 명세서의 정산 환급을 확인해 주세요.',
              payslipIds: [40],
            },
          });
        });

        // 거꾸로 정직원 → 파트(3.3% 켬)면 소득세 · 지방소득세가 숨는다 — 숨은 소득세에 금액이 있었을 때만 이유를 붙인다(S-LXEEFW 예외)
        it.each([
          [
            '소득세 30,000원',
            30_000,
            '(고용 형태가 바뀌어 3.3% 원천징수 구성이 달라지면서 공제가 줄었습니다)',
          ],
          ['소득세 0원', 0, ''],
        ])(
          '정직원(%s) → 파트(3.3% 켬) 재계약 뒤 정산 환급이 공제를 넘으면 400 — 저장된 장 이름 · 이유 여부',
          async (_label, incomeTax, reason) => {
            prisma.payslip.findFirst
              .mockResolvedValueOnce(
                located({
                  contractId: 8,
                  employmentType: 'FULL_TIME',
                  isWithholdingApplied: false,
                }),
              )
              // 그 달 1일보다 앞선 명세서 — 파트 · 3.3% 켬(초안 규칙으로 3.3% 가 켜진다)
              .mockResolvedValueOnce({
                isPremiumApplied: true,
                isWithholdingApplied: true,
                employmentType: 'PART_TIME',
              });
            segmentsOf.mockResolvedValue([
              {
                start: '2026-10-01',
                end: '2026-10-31',
                employmentType: 'PART_TIME',
                contractId: 7,
                contractIds: [7],
              },
            ]);
            prisma.payslipItem.findMany.mockImplementation(
              ({ where }: { where: { itemCategory?: string } }) =>
                Promise.resolve(
                  where.itemCategory === 'WITHHOLDING'
                    ? WITHHOLDING_LINES
                    : [
                        line(116, 'BASIC', '소득세', INCOME_TAX, {
                          adjustedAmount: incomeTax,
                          isEntered: true,
                        }),
                        line(118, 'ADDITIONAL', '연말(중도)정산', SETTLEMENT, {
                          adjustedAmount: -10_000,
                          isEntered: true,
                        }),
                      ],
                ),
            );
            await expect(recalculate()).rejects.toMatchObject({
              response: {
                code: 'NEGATIVE_DEDUCTION_TOTAL',
                message: `10월 · 정직원(10/1 ~ 10/31) 명세서의 공제액계가 0원보다 작아져 다시 계산할 수 없습니다${reason}. 그 명세서의 정산 환급을 확인해 주세요.`,
                payslipIds: [40],
              },
            });
          },
        );

        it('거꾸로(정직원 초안 → 1일자 파트 재계약) — 파트로, 원천징수 줄을 미입력으로 붙이고 3.3% 는 초안 규칙(앞선 파트 명세서 값)', async () => {
          prisma.payslip.findFirst
            .mockResolvedValueOnce(
              located({
                contractId: 8,
                employmentType: 'FULL_TIME',
                isWithholdingApplied: false,
              }),
            )
            // 그 달 1일보다 앞선 명세서 — 파트 · 3.3% 끔
            .mockResolvedValueOnce({
              isPremiumApplied: true,
              isWithholdingApplied: false,
              employmentType: 'PART_TIME',
            });
          segmentsOf.mockResolvedValue([
            {
              start: '2026-10-01',
              end: '2026-10-31',
              employmentType: 'PART_TIME',
              contractId: 7,
              contractIds: [7],
            },
          ]);
          draftMasters.mockResolvedValue([
            {
              payslipItemMasterId: 28,
              itemCode: 'BUSINESS_INCOME_TAX',
              name: '사업소득세',
              category: 'WITHHOLDING',
              isTaxFree: false,
            },
            {
              payslipItemMasterId: 12,
              itemCode: 'NATIONAL_PENSION',
              name: '국민연금',
              category: 'BASIC',
              isTaxFree: false,
            },
          ]);
          prisma.payslipItem.findMany.mockResolvedValue([]);
          await recalculate();
          expect(updateData()).toEqual({
            contractId: 7,
            employmentType: 'PART_TIME',
            isWithholdingApplied: false,
          });
          expect(createMany).toHaveBeenCalledWith({
            data: [
              {
                payslipId: 40,
                payslipItemMasterId: 28,
                itemCategory: 'WITHHOLDING',
                itemName: '사업소득세',
                isTaxFree: false,
              },
            ],
          });
          expect(logSummary()).toBe(
            '참조 계약 변경 · 계약 8 → 7(파트타이머) · 원천징수 줄 추가(사업소득세) · 출퇴근으로 다시 계산',
          );
        });

        it('나눌 때(구간 둘) 이 장 구간의 형태가 저장값과 다르면 같은 구성 맞춤 — 저장은 정직원인데 참조 계약 7 은 파트 구간', async () => {
          prisma.payslip.findFirst
            .mockResolvedValueOnce(
              located({
                employmentType: 'FULL_TIME',
                isWithholdingApplied: false,
              }),
            )
            .mockResolvedValueOnce(null);
          draftMasters.mockResolvedValue([
            {
              payslipItemMasterId: 28,
              itemCode: 'BUSINESS_INCOME_TAX',
              name: '사업소득세',
              category: 'WITHHOLDING',
              isTaxFree: false,
            },
          ]);
          prisma.payslipItem.findMany.mockResolvedValue([]);
          await recalculate();
          expect(updateData()).toEqual({
            periodStartDate: d('2026-10-01'),
            periodEndDate: d('2026-10-06'),
            attendanceStartDate: d('2026-10-01'),
            attendanceEndDate: d('2026-10-06'),
            contractId: 7,
            employmentType: 'PART_TIME',
            // 앞선 명세서 없음 · 미가입 — 켬
            isWithholdingApplied: true,
          });
          expect(createMany).toHaveBeenCalled();
          expect(logSummary()).toMatch(
            /^명세서 나눔 · 10\/1 ~ 10\/31 → 10\/1 ~ 10\/6 · 참조 계약 변경 · 계약 7 → 7\(파트타이머\) · 원천징수 줄 추가\(사업소득세\) · 3\.3% 원천징수 끔 → 켬 · 출퇴근으로 다시 계산/,
          );
        });
      });

      it('참조 계약이 든 구간이면 참조 계약 · 고용 형태를 바꾸지 않는다', async () => {
        await recalculate();
        const data = (
          prisma.payslip.update.mock.calls as [{ data: object }][]
        )[0][0].data;
        expect(data).not.toHaveProperty('contractId');
        expect(logSummary()).not.toContain('참조 계약 변경');
      });

      it('나눌 때 넣은 줄(공제 · 야간 등 isEntered)은 그대로 남는다 — 지우거나 덮지 않는다', async () => {
        const NIGHT = master(4, 'NIGHT_WORK_PAY');
        prisma.payslipItem.findMany.mockResolvedValue([
          line(112, 'BASIC', '국민연금', PENSION, {
            adjustedAmount: 50_000,
            isEntered: true,
          }),
          line(104, 'EARNING', '야간근로수당', NIGHT, {
            adjustedAmount: 30_000,
            isEntered: true,
            workMinutes: 120,
          }),
        ]);
        await recalculate();
        const touched = (
          prisma.payslipItem.update.mock.calls as [
            { where: { payslipItemId: number } },
          ][]
        ).map(([a]) => a.where.payslipItemId);
        expect(touched).not.toContain(112);
        expect(touched).not.toContain(104);
        expect(prisma.payslipItem.deleteMany).not.toHaveBeenCalled();
      });

      it('나눈 직후 이 장의 계약 목록은 그 구간의 계약 — 기간 전체 계약(periodContractIds)을 다시 넣지 않는다(재계약 첫날 겹침, 2026-12-11 대조)', async () => {
        contractIdsOf.mockResolvedValue([8, 7]);
        await recalculate();
        expect(calculate).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({ contractIds: [7] }),
        );
        expect(attendanceReasons).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({ contractIds: [7] }),
        );
      });

      it('나누지 않는 장(구간 하나)은 그 구간의 계약 목록으로 계산한다', async () => {
        segmentsOf.mockResolvedValue([
          {
            start: '2026-10-01',
            end: '2026-10-31',
            employmentType: 'PART_TIME',
            contractId: 7,
            contractIds: [7],
          },
        ]);
        contractIdsOf.mockResolvedValue([8, 7]);
        await recalculate();
        expect(draftSheet).not.toHaveBeenCalled();
        expect(calculate).toHaveBeenCalledWith(
          prisma,
          expect.objectContaining({ contractIds: [7] }),
        );
      });

      it('참조 계약이 든 구간이 이 장 — 참조 계약이 정직원이면 뒤 구간으로 줄이고 앞 구간을 새로 만든다', async () => {
        prisma.payslip.findFirst.mockResolvedValue(
          located({ contractId: 8, employmentType: 'FULL_TIME' }),
        );
        await recalculate();
        expect(call(prisma.payslip.update).data).toMatchObject({
          periodStartDate: d('2026-10-07'),
          periodEndDate: d('2026-10-31'),
        });
        expect(draftSheet).toHaveBeenCalledWith(
          prisma,
          9,
          [],
          expect.objectContaining({
            segment: expect.objectContaining({
              start: '2026-10-01',
              end: '2026-10-06',
              employmentType: 'PART_TIME',
            }) as unknown,
            summary: '초안 생성 · 명세서 나눔(10월 · 정직원(10/7 ~ 10/31)에서)',
          }),
        );
      });

      it('구간이 하나면 기간을 바꾸지 않고 새 장도 만들지 않는다', async () => {
        segmentsOf.mockResolvedValue([]);
        await recalculate();
        expect(draftSheet).not.toHaveBeenCalled();
        expect(prisma.payslip.update).not.toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              attendanceStartDate: expect.anything() as unknown,
            }) as unknown,
          }),
        );
        expect(logSummary()).toMatch(/^출퇴근으로 다시 계산/);
      });

      describe('같은 달 같은 형태 장이 둘 이상이면 미입력 세 수당을 재직 역일로 일할(PAY-24, 결정 기록 17)', () => {
        const CAR = master(10, 'CAR_ALLOWANCE');
        const CHILDCARE = master(11, 'CHILDCARE_ALLOWANCE');
        const allowanceLines = (meal: object = {}) => [
          line(101, 'EARNING', '기본급', BASE, {
            calculatedAmount: 1_000_000,
            isEntered: true,
          }),
          line(109, 'EARNING', '식대', MEAL, meal),
          line(110, 'EARNING', '자가운전보조금', CAR),
          line(111, 'EARNING', '육아수당', CHILDCARE),
        ];
        const allowanceUpdates = () =>
          (prisma.payslipItem.update.mock.calls as [Args][])
            .map(([a]) => a)
            .filter((a) =>
              [109, 110, 111].includes(
                (a.where as { payslipItemId: number }).payslipItemId,
              ),
            );
        beforeEach(() => {
          // 정직원 계약 — 식대 200,000 · 자가운전보조금 200,000 · 육아수당 100,000
          contract.findUnique.mockResolvedValue({
            mealAllowanceAmount: 200_000,
            carAllowanceAmount: 200_000,
            childcareAllowanceAmount: 100_000,
          });
          // 원천징수 줄 읽기(형태가 바뀔 때)는 없음, 나머지는 이 장 줄
          Object.assign(prisma.payslipItem, {
            createMany: jest.fn().mockResolvedValue({ count: 0 }),
          });
          prisma.payslipItem.findMany.mockImplementation(
            ({ where }: { where: { itemCategory?: string } }) =>
              Promise.resolve(where.itemCategory ? [] : allowanceLines()),
          );
        });

        it('형태만 바뀜(결정 10) — 파트 12/1 ~ 6 · 정직원 12/7 ~ 31 에서 12/1 정직원 재계약 → 앞 장 빈 칸은 × 6 ÷ 31(38,710), 뒤 장의 월 금액은 그대로(값이 있는 칸 — 2026-12-15 사용자 결정 「spec 그대로」)', async () => {
          prisma.payslip.findFirst.mockResolvedValue(
            located({
              periodStartDate: d('2026-12-01'),
              periodEndDate: d('2026-12-06'),
            }),
          );
          segmentsOf.mockResolvedValue([
            {
              start: '2026-12-01',
              end: '2026-12-06',
              employmentType: 'FULL_TIME',
              contractId: 10,
              contractIds: [10],
            },
          ]);
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-12-01', '2026-12-06'),
            sibling(41, 'FULL_TIME', '2026-12-07', '2026-12-31'),
          ]);
          await recalculate();
          expect(contract.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { contractId: 10 } }),
          );
          expect(prisma.staffMember.findUniqueOrThrow).toHaveBeenCalledWith({
            where: { staffMemberId: 30 },
            select: { hiredDate: true, retiredDate: true },
          });
          expect(allowanceUpdates()).toEqual([
            {
              where: { payslipItemId: 109 },
              data: { adjustedAmount: 38_710, isEntered: true },
            },
            {
              where: { payslipItemId: 110 },
              data: { adjustedAmount: 38_710, isEntered: true },
            },
            {
              where: { payslipItemId: 111 },
              data: { adjustedAmount: 19_355, isEntered: true },
            },
          ]);
          // 뒤 장(41)은 다시 계산하지 않는다 — 이미 들어 있는 월 금액 200,000 그대로(남는 중복은 관리자가 고친다)
          expect(prisma.payslip.update).not.toHaveBeenCalledWith(
            expect.objectContaining({ where: { payslipId: 41 } }),
          );
          expect(prisma.payslip.updateMany).not.toHaveBeenCalledWith(
            expect.objectContaining({
              where: expect.objectContaining({ payslipId: 41 }) as unknown,
            }),
          );
          expect(logSummary()).toContain('식대 미입력 → 38,710원');
        });

        it.each(['CONFIRMED', 'SENT'])(
          '같은 형태 장 수는 상태를 가리지 않는다 — 형태만 바뀜에서 뒤 정직원 장이 %s 여도 앞 장 빈 칸은 × 6 ÷ 31(38,710)',
          async (status) => {
            prisma.payslip.findFirst.mockResolvedValue(
              located({
                periodStartDate: d('2026-12-01'),
                periodEndDate: d('2026-12-06'),
              }),
            );
            segmentsOf.mockResolvedValue([
              {
                start: '2026-12-01',
                end: '2026-12-06',
                employmentType: 'FULL_TIME',
                contractId: 10,
                contractIds: [10],
              },
            ]);
            prisma.payslip.findMany.mockResolvedValue([
              sibling(40, 'PART_TIME', '2026-12-01', '2026-12-06'),
              sibling(41, 'FULL_TIME', '2026-12-07', '2026-12-31', status),
            ]);
            await recalculate();
            // 같은 달 묶음 조회(직원 + 그 달 기간)는 상태로 거르지 않는다 — 그 조회 하나만 골라 본다
            const groupWhere = (prisma.payslip.findMany.mock.calls as [Args][])
              .map(([a]) => a.where as Record<string, unknown>)
              .filter(
                (w) =>
                  w.staffMemberId === 30 &&
                  JSON.stringify(w.periodStartDate) ===
                    JSON.stringify({
                      gte: d('2026-12-01'),
                      lt: d('2027-01-01'),
                    }),
              );
            expect(groupWhere).toHaveLength(1);
            expect(groupWhere[0]).not.toHaveProperty('status');
            expect(allowanceUpdates()).toEqual([
              {
                where: { payslipItemId: 109 },
                data: { adjustedAmount: 38_710, isEntered: true },
              },
              {
                where: { payslipItemId: 110 },
                data: { adjustedAmount: 38_710, isEntered: true },
              },
              {
                where: { payslipItemId: 111 },
                data: { adjustedAmount: 19_355, isEntered: true },
              },
            ]);
            // 확정 · 발송 장(41)은 건드리지 않는다
            expect(prisma.payslip.update).not.toHaveBeenCalledWith(
              expect.objectContaining({ where: { payslipId: 41 } }),
            );
          },
        );

        it('형태만 바뀌어 장이 다른 형태 하나씩(파트 · 정직원)이면 월 금액 — 재직 역일을 읽지 않는다', async () => {
          prisma.payslip.findFirst.mockResolvedValue(
            located({
              periodStartDate: d('2026-12-01'),
              periodEndDate: d('2026-12-06'),
            }),
          );
          segmentsOf.mockResolvedValue([
            {
              start: '2026-12-01',
              end: '2026-12-06',
              employmentType: 'FULL_TIME',
              contractId: 10,
              contractIds: [10],
            },
          ]);
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-12-01', '2026-12-06'),
            sibling(41, 'PART_TIME', '2026-12-07', '2026-12-31'),
          ]);
          await recalculate();
          expect(allowanceUpdates()[0]).toEqual({
            where: { payslipItemId: 109 },
            data: { adjustedAmount: 200_000, isEntered: true },
          });
          expect(prisma.staffMember.findUniqueOrThrow).not.toHaveBeenCalled();
        });

        it('나누지도 형태를 바꾸지도 않는 다시 계산 — 파트 12/1 ~ 9(이 장) · 정직원 12/10 ~ 19 · 파트 12/20 ~ 31 이면 이 장 빈 식대는 100,000 × 9 ÷ 31 = 29,032', async () => {
          contract.findUnique.mockResolvedValue({
            mealAllowanceAmount: 100_000,
            carAllowanceAmount: null,
            childcareAllowanceAmount: null,
          });
          prisma.payslip.findFirst.mockResolvedValue(
            located({
              periodStartDate: d('2026-12-01'),
              periodEndDate: d('2026-12-09'),
            }),
          );
          segmentsOf.mockResolvedValue([
            {
              start: '2026-12-01',
              end: '2026-12-09',
              employmentType: 'PART_TIME',
              contractId: 7,
              contractIds: [7],
            },
          ]);
          prisma.payslip.findMany.mockResolvedValue([
            sibling(40, 'PART_TIME', '2026-12-01', '2026-12-09'),
            sibling(41, 'FULL_TIME', '2026-12-10', '2026-12-19'),
            sibling(42, 'PART_TIME', '2026-12-20', '2026-12-31'),
          ]);
          await recalculate();
          // 기간 · 참조 계약 · 형태가 그대로라 이 장 행은 합계만 고친다
          expect(prisma.payslip.update).not.toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                periodStartDate: expect.anything() as unknown,
              }) as unknown,
            }),
          );
          expect(allowanceUpdates()).toEqual([
            {
              where: { payslipItemId: 109 },
              data: { adjustedAmount: 29_032, isEntered: true },
            },
          ]);
        });

        describe('나눔 + 새 초안 — 정직원 A(12/1 ~ 9) · 파트 12/10 ~ 19 · 정직원 B(12/20 ~)', () => {
          beforeEach(() => {
            prisma.payslip.findFirst.mockResolvedValue(
              located({
                contractId: 8,
                employmentType: 'FULL_TIME',
                isWithholdingApplied: false,
                periodStartDate: d('2026-12-01'),
                periodEndDate: d('2026-12-31'),
              }),
            );
            segmentsOf.mockResolvedValue([
              {
                start: '2026-12-01',
                end: '2026-12-09',
                employmentType: 'FULL_TIME',
                contractId: 8,
                contractIds: [8],
              },
              {
                start: '2026-12-10',
                end: '2026-12-19',
                employmentType: 'PART_TIME',
                contractId: 9,
                contractIds: [9],
              },
              {
                start: '2026-12-20',
                end: '2026-12-31',
                employmentType: 'FULL_TIME',
                contractId: 10,
                contractIds: [10],
              },
            ]);
            prisma.payslip.findMany.mockResolvedValue([
              sibling(40, 'FULL_TIME', '2026-12-01', '2026-12-31'),
            ]);
          });

          it('이 장(12/1 ~ 9) 빈 칸은 × 9 ÷ 31(식대 58,065 · 육아수당 29,032), 새 정직원 초안은 일할 표시 · 파트 초안(그 형태 하나)은 월 금액', async () => {
            await recalculate();
            expect(allowanceUpdates()).toEqual([
              {
                where: { payslipItemId: 109 },
                data: { adjustedAmount: 58_065, isEntered: true },
              },
              {
                where: { payslipItemId: 110 },
                data: { adjustedAmount: 58_065, isEntered: true },
              },
              {
                where: { payslipItemId: 111 },
                data: { adjustedAmount: 29_032, isEntered: true },
              },
            ]);
            // 일할은 줄인 기간(12/1 ~ 9)으로
            expect(prisma.payslip.update).toHaveBeenCalledWith({
              where: { payslipId: 40 },
              data: expect.objectContaining({
                periodEndDate: d('2026-12-09'),
              }) as unknown,
            });
            const drafts = (
              draftSheet.mock.calls as [
                unknown,
                unknown,
                unknown,
                {
                  segment: { employmentType: string };
                  prorateAllowances: boolean;
                },
              ][]
            ).map(([, , , input]) => [
              input.segment.employmentType,
              input.prorateAllowances,
            ]);
            expect(drafts).toEqual([
              ['PART_TIME', false],
              ['FULL_TIME', true],
            ]);
          });

          it('관리자가 넣은 값(식대 150,000)은 그대로 — 빈 칸만 일할', async () => {
            prisma.payslipItem.findMany.mockImplementation(
              ({ where }: { where: { itemCategory?: string } }) =>
                Promise.resolve(
                  where.itemCategory
                    ? []
                    : allowanceLines({
                        adjustedAmount: 150_000,
                        isEntered: true,
                      }),
                ),
            );
            await recalculate();
            expect(
              allowanceUpdates().map(
                (a) => (a.where as { payslipItemId: number }).payslipItemId,
              ),
            ).toEqual([110, 111]);
          });
        });
      });
    });

    describe('[합계로 나눠 넣기] splitDeductions', () => {
      const lineOf = (
        payslipItemId: number,
        m: ReturnType<typeof master>,
        itemName: string,
        over: object = {},
      ) => ({
        payslipItemId,
        payslipItemMasterId: m.payslipItemMasterId,
        itemCategory: 'BASIC' as const,
        itemName,
        isTaxFree: false,
        isEntered: false,
        adjustedAmount: null,
        calculatedAmount: null,
        payslipItemMaster: { itemCode: m.itemCode },
        ...over,
      });
      const PT_UPDATED = new Date('2026-11-02T01:00:00.000Z');
      const FT_UPDATED = new Date('2026-11-02T02:00:00.000Z');
      const sheet = (over: Partial<SplitSheet> = {}) =>
        ({
          payslipId: 40,
          staffMemberId: 30,
          periodStartDate: d('2026-10-01'),
          periodEndDate: d('2026-10-06'),
          employmentType: 'PART_TIME',
          status: 'DRAFTING',
          isWithholdingApplied: false,
          grossPayAmount: 1_000_000,
          totalDeductionAmount: 0,
          netPayAmount: 1_000_000,
          updatedAt: PT_UPDATED,
          payslipItems: [
            lineOf(112, PENSION, '국민연금'),
            lineOf(116, INCOME_TAX, '소득세'),
          ],
          taxableGrossAmount: 1_000_000,
          insurance: BOTH_INSURED,
          ...over,
        }) as SplitSheet;
      const ftSheet = (over: Partial<SplitSheet> = {}) =>
        sheet({
          payslipId: 41,
          periodStartDate: d('2026-10-07'),
          periodEndDate: d('2026-10-31'),
          employmentType: 'FULL_TIME',
          grossPayAmount: 2_200_000,
          netPayAmount: 2_200_000,
          updatedAt: FT_UPDATED,
          payslipItems: [
            lineOf(212, PENSION, '국민연금', {
              isEntered: true,
              adjustedAmount: 30_000,
            }),
            lineOf(216, INCOME_TAX, '소득세'),
          ],
          // 식대 200,000 은 비과세라 과세 지급액에 들지 않는다 — 비율은 1 : 2 그대로
          taxableGrossAmount: 2_000_000,
          ...over,
        });
      const sheets = [
        { payslipId: 40, updatedAt: PT_UPDATED.toISOString() },
        { payslipId: 41, updatedAt: FT_UPDATED.toISOString() },
      ];
      const body = (over: object = {}) => ({
        sheets,
        totals: [
          { payslipItemMasterId: 12, amount: 150_000 },
          { payslipItemMasterId: 16, amount: 74_350 },
        ],
        ...over,
      });
      const split = (over: object = {}) =>
        service.splitDeductions(9, 40, body(over));
      const AFTER = new Date('2026-11-02T03:00:00.000Z');

      beforeEach(() => {
        prisma.payslip.findFirst.mockResolvedValue(
          located({
            periodEndDate: d('2026-10-06'),
            isWithholdingApplied: false,
          }),
        );
        splitGroup.mockResolvedValue([sheet(), ftSheet()]);
        Object.assign(prisma.payslip, {
          findMany: jest.fn().mockResolvedValue([
            { payslipId: 40, updatedAt: AFTER },
            { payslipId: 41, updatedAt: AFTER },
          ]),
        });
        Object.assign(prisma.payslipItemMaster, {
          findMany: jest
            .fn()
            .mockResolvedValue([{ payslipItemMasterId: 14, name: '고용보험' }]),
        });
      });

      it('dryRun — 과세 지급액 비율로 나눈 결과만, 아무것도 저장하지 않는다', async () => {
        const result = await split({ dryRun: true });
        expect(result).toEqual({
          dryRun: true,
          taxableGrossTotal: 3_000_000,
          sheets: [
            {
              payslipId: 40,
              periodStartDate: '2026-10-01',
              periodEndDate: '2026-10-06',
              employmentType: 'PART_TIME',
              taxableGrossAmount: 1_000_000,
              updatedAt: PT_UPDATED,
            },
            {
              payslipId: 41,
              periodStartDate: '2026-10-07',
              periodEndDate: '2026-10-31',
              employmentType: 'FULL_TIME',
              taxableGrossAmount: 2_000_000,
              updatedAt: FT_UPDATED,
            },
          ],
          allocations: [
            {
              payslipItemMasterId: 12,
              itemCode: 'NATIONAL_PENSION',
              itemName: '국민연금',
              total: 150_000,
              shares: [
                {
                  payslipId: 40,
                  amount: 50_000,
                  previousAmount: null,
                  isRemainder: false,
                },
                {
                  payslipId: 41,
                  amount: 100_000,
                  previousAmount: 30_000,
                  isRemainder: true,
                },
              ],
            },
            {
              payslipItemMasterId: 16,
              itemCode: 'INCOME_TAX',
              itemName: '소득세',
              total: 74_350,
              shares: [
                {
                  payslipId: 40,
                  amount: 24_783,
                  previousAmount: null,
                  isRemainder: false,
                },
                {
                  payslipId: 41,
                  amount: 49_567,
                  previousAmount: null,
                  isRemainder: true,
                },
              ],
            },
          ],
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
        expect(prisma.payslipItem.update).not.toHaveBeenCalled();
        expect(prisma.payslipLog.create).not.toHaveBeenCalled();
        expect(splitGroup).toHaveBeenCalledWith(prisma, 30, d('2026-10-01'));
      });

      it('저장 — 장마다 updatedAt 으로 잡고 공제 칸 · 합계를 고치고, 장마다 처리 이력(값이 같은 항목은 적지 않는다)', async () => {
        const result = await split();
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(2);
        expect(call(prisma.payslip.updateMany, 0).where).toEqual({
          payslipId: 40,
          status: { in: ['DRAFTING', 'REVIEWING'] },
          updatedAt: {
            gte: PT_UPDATED,
            lt: new Date(PT_UPDATED.getTime() + 1),
          },
        });
        expect(
          (prisma.payslipItem.update.mock.calls as Args[][]).map(([a]) => [
            a.where,
            a.data,
          ]),
        ).toEqual([
          [{ payslipItemId: 112 }, { adjustedAmount: 50_000, isEntered: true }],
          [{ payslipItemId: 116 }, { adjustedAmount: 24_783, isEntered: true }],
          [
            { payslipItemId: 212 },
            { adjustedAmount: 100_000, isEntered: true },
          ],
          [{ payslipItemId: 216 }, { adjustedAmount: 49_567, isEntered: true }],
        ]);
        expect(
          (prisma.payslipLog.create.mock.calls as Args[][]).map(([a]) => [
            a.data.payslipId,
            a.data.logType,
            a.data.summary,
          ]),
        ).toEqual([
          [
            40,
            'EDIT',
            '합계로 나눠 넣기 · 국민연금 미입력 → 50,000원 · 소득세 미입력 → 24,783원',
          ],
          [
            41,
            'EDIT',
            '합계로 나눠 넣기 · 국민연금 30,000원 → 100,000원 · 소득세 미입력 → 49,567원',
          ],
        ]);
        // 장마다 합계 · 실지급액을 다시 셈한다
        expect(
          (prisma.payslip.update.mock.calls as Args[][]).map(([a]) => a.where),
        ).toEqual([{ payslipId: 40 }, { payslipId: 41 }]);
        expect(result.dryRun).toBe(false);
        expect(result.sheets.map((x) => x.updatedAt)).toEqual([AFTER, AFTER]);
      });

      it('계약 사례 4 — 4대보험 150,000 · 소득세 74,350 · 지방소득세 7,430 을 넣으면 장마다 공제 총액 · 실지급 922,741 / 1,845,479(합 2,768,220)', async () => {
        const LOCAL_TAX = master(17, 'LOCAL_INCOME_TAX');
        const deductions = (base: number) => [
          lineOf(base + 12, PENSION, '국민연금'),
          lineOf(base + 16, INCOME_TAX, '소득세'),
          lineOf(base + 17, LOCAL_TAX, '지방소득세'),
        ];
        splitGroup.mockResolvedValue([
          sheet({ payslipItems: deductions(100) }),
          ftSheet({
            grossPayAmount: 2_000_000,
            netPayAmount: 2_000_000,
            payslipItems: deductions(200),
            taxableGrossAmount: 2_000_000,
          }),
        ]);
        // 저장된 줄 — 나눠 넣은 칸이 반영된 채 합계를 다시 센다
        const stored: Record<number, ReturnType<typeof line>[]> = {
          40: [
            line(101, 'EARNING', '기본급', BASE, {
              calculatedAmount: 1_000_000,
              isEntered: true,
            }),
            line(112, 'BASIC', '국민연금', PENSION),
            line(116, 'BASIC', '소득세', INCOME_TAX),
            line(117, 'BASIC', '지방소득세', LOCAL_TAX),
          ],
          41: [
            line(201, 'EARNING', '기본급', BASE, {
              calculatedAmount: 2_000_000,
              isEntered: true,
            }),
            line(212, 'BASIC', '국민연금', PENSION),
            line(216, 'BASIC', '소득세', INCOME_TAX),
            line(217, 'BASIC', '지방소득세', LOCAL_TAX),
          ],
        };
        prisma.payslipItem.update.mockImplementation(
          ({
            where,
            data,
          }: {
            where: { payslipItemId: number };
            data: object;
          }) => {
            for (const list of Object.values(stored))
              for (const l of list)
                if (l.payslipItemId === where.payslipItemId)
                  Object.assign(l, data);
            return Promise.resolve({});
          },
        );
        prisma.payslipItem.findMany.mockImplementation(
          ({ where }: { where: { payslipId: number } }) =>
            Promise.resolve(stored[where.payslipId] ?? []),
        );
        await split({
          totals: [
            { payslipItemMasterId: 12, amount: 150_000 },
            { payslipItemMasterId: 16, amount: 74_350 },
            { payslipItemMasterId: 17, amount: 7_430 },
          ],
        });
        const totals = (prisma.payslip.update.mock.calls as Args[][]).map(
          ([a]) => [a.where, a.data],
        );
        expect(totals).toEqual([
          [
            { payslipId: 40 },
            {
              grossPayAmount: 1_000_000,
              totalDeductionAmount: 77_259,
              netPayAmount: 922_741,
            },
          ],
          [
            { payslipId: 41 },
            {
              grossPayAmount: 2_000_000,
              totalDeductionAmount: 154_521,
              netPayAmount: 1_845_479,
            },
          ],
        ]);
        expect(922_741 + 1_845_479).toBe(2_768_220);
      });

      it('sheets 를 거꾸로 보내도 payslipId 오름차순으로 잡는다(교착 방지)', async () => {
        await split({ sheets: [...sheets].reverse() });
        expect(
          (
            prisma.payslip.updateMany.mock.calls as [
              { where: { payslipId: number } },
            ][]
          ).map(([a]) => a.where.payslipId),
        ).toEqual([40, 41]);
      });

      it('이미 같은 값이 들어 있는 항목은 이력에 적지 않고, 모두 같으면 그 장 이력도 남기지 않는다', async () => {
        splitGroup.mockResolvedValue([
          sheet({
            payslipItems: [
              lineOf(112, PENSION, '국민연금', {
                isEntered: true,
                adjustedAmount: 50_000,
              }),
            ],
          }),
          ftSheet({
            payslipItems: [
              lineOf(212, PENSION, '국민연금', {
                isEntered: true,
                adjustedAmount: 100_000,
              }),
            ],
          }),
        ]);
        await split({ totals: [{ payslipItemMasterId: 12, amount: 150_000 }] });
        expect(prisma.payslipItem.update).not.toHaveBeenCalled();
        expect(prisma.payslipLog.create).not.toHaveBeenCalled();
      });

      it('한 장이라도 그사이 바뀌었으면 409 PAYSLIP_STALE — 어느 장도 고치지 않는다', async () => {
        prisma.payslip.updateMany
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 0 });
        await expect(split()).rejects.toMatchObject({
          response: { code: 'PAYSLIP_STALE' },
        });
        expect(prisma.payslipItem.update).not.toHaveBeenCalled();
        expect(prisma.payslipLog.create).not.toHaveBeenCalled();
      });

      it('같은 항목 두 번 400 SPLIT_ITEM_DUPLICATED · 나눈 장이 아니면 422 NOT_SPLIT_PAYSLIP', async () => {
        await expect(
          split({
            totals: [
              { payslipItemMasterId: 12, amount: 1 },
              { payslipItemMasterId: 12, amount: 2 },
            ],
          }),
        ).rejects.toMatchObject({
          response: {
            statusCode: 400,
            code: 'SPLIT_ITEM_DUPLICATED',
            message: '같은 항목을 두 번 보냈습니다.',
          },
        });
        prisma.payslip.findFirst.mockResolvedValue(located());
        await expect(split()).rejects.toMatchObject({
          response: {
            statusCode: 422,
            code: 'NOT_SPLIT_PAYSLIP',
            message: '고용 형태가 바뀌어 나눈 명세서에서만 쓸 수 있습니다.',
          },
        });
      });

      it('같은 달에 확정 · 발송한 장이 있으면 409 SPLIT_SHEET_NOT_EDITABLE(payslipIds) — dryRun 도', async () => {
        splitGroup.mockResolvedValue([
          sheet(),
          ftSheet({ status: 'CONFIRMED' }),
        ]);
        await expect(split({ dryRun: true })).rejects.toMatchObject({
          response: {
            statusCode: 409,
            code: 'SPLIT_SHEET_NOT_EDITABLE',
            message:
              '같은 달 명세서 가운데 확정 · 발송한 장이 있어 나눠 넣을 수 없습니다. 확정 취소 뒤 다시 나눠 넣어 주세요.',
            payslipIds: [41],
          },
        });
      });

      it('정산 환급이 있는 장의 몫이 줄어 공제액계가 0원보다 작아지면 400 NEGATIVE_DEDUCTION_TOTAL(payslipIds) — dryRun 도, 아무것도 저장하지 않는다(WHALEERP-826)', async () => {
        // 파트 장: 국민연금 100,000 + 연말정산 환급 −90,000 → 저장된 공제액계 10,000. 국민연금 150,000 을 나누면 이 장 몫 50,000 → −40,000
        splitGroup.mockResolvedValue([
          sheet({
            totalDeductionAmount: 10_000,
            payslipItems: [
              lineOf(112, PENSION, '국민연금', {
                isEntered: true,
                adjustedAmount: 100_000,
              }),
              lineOf(116, INCOME_TAX, '소득세'),
            ],
          }),
          ftSheet({ totalDeductionAmount: 30_000 }),
        ]);
        const totals = [{ payslipItemMasterId: 12, amount: 150_000 }];
        for (const dryRun of [true, false])
          await expect(split({ dryRun, totals })).rejects.toMatchObject({
            response: {
              statusCode: 400,
              code: 'NEGATIVE_DEDUCTION_TOTAL',
              message:
                '10월 · 파트타이머(10/1 ~ 10/6) 명세서의 공제액계가 0원보다 작아집니다. 그 명세서의 정산 환급을 확인해 주세요.',
              payslipIds: [40],
            },
          });
        expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
        expect(prisma.payslipItem.update).not.toHaveBeenCalled();
      });

      it('sheets 가 같은 달 장 목록과 다르면 409 SPLIT_SHEETS_MISMATCH', async () => {
        await expect(split({ sheets: [sheets[0]] })).rejects.toMatchObject({
          response: {
            statusCode: 409,
            code: 'SPLIT_SHEETS_MISMATCH',
            message:
              '같은 달 명세서 목록이 바뀌었습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
          },
        });
        await expect(
          split({ sheets: [...sheets, { payslipId: 99, updatedAt: UPDATED }] }),
        ).rejects.toMatchObject({
          response: { code: 'SPLIT_SHEETS_MISMATCH' },
        });
      });

      it('나눠 넣을 수 없는 항목이면 400 SPLIT_ITEM_NOT_ALLOWED 와 이름 — 파트 장 3.3% 켬 · 미가입이면 참여 장이 하나라 4대보험 · 소득세도', async () => {
        await expect(
          split({ totals: [{ payslipItemMasterId: 14, amount: 1 }] }),
        ).rejects.toMatchObject({
          response: {
            statusCode: 400,
            code: 'SPLIT_ITEM_NOT_ALLOWED',
            message: '나눠 넣을 수 없는 항목입니다: 고용보험.',
          },
        });
        splitGroup.mockResolvedValue([
          sheet({
            isWithholdingApplied: true,
            insurance: NOT_INSURED,
          }),
          ftSheet(),
        ]);
        prisma.payslipItemMaster.findMany.mockResolvedValue([
          { payslipItemMasterId: 12, name: '국민연금' },
          { payslipItemMasterId: 16, name: '소득세' },
        ]);
        await expect(split()).rejects.toMatchObject({
          response: {
            code: 'SPLIT_ITEM_NOT_ALLOWED',
            message: '나눠 넣을 수 없는 항목입니다: 국민연금, 소득세.',
          },
        });
      });

      it('참여 장 과세 지급액 합계가 0원이면 422 TAXABLE_TOTAL_ZERO', async () => {
        splitGroup.mockResolvedValue([
          sheet({ taxableGrossAmount: 0 }),
          ftSheet({ taxableGrossAmount: 0 }),
        ]);
        await expect(split({ dryRun: true })).rejects.toMatchObject({
          response: {
            statusCode: 422,
            code: 'TAXABLE_TOTAL_ZERO',
            message: '과세 지급액 합계가 0원이라 나눌 수 없습니다.',
          },
        });
      });
    });
  });
});
