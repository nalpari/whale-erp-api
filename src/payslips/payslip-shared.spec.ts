import type { PayBreakdown } from './pay-calculation';
import {
  isAmountMissing,
  isShown,
  pickedStores,
  publicHolidaysOf,
  REFUNDABLE_ITEM_CODES,
  replaceWorkBreakdown,
  workBreakdownOf,
  workBreakdownRows,
} from './payslip-shared';

describe('pickedStores — 상단 점포 범위 유형(storeTypes)', () => {
  const manageable = [
    { storeId: 1, storeTypeCode: 'DIRECT', isHq: false },
    { storeId: 2, storeTypeCode: 'FRANCHISE', isHq: false },
    { storeId: 3, storeTypeCode: 'DIRECT', isHq: true },
  ];
  let prisma: { store: { findMany: jest.Mock } };

  beforeEach(() => {
    // 폐점 점포는 없다 — 넘긴 점포를 모두 운영 중으로 돌려준다
    prisma = {
      store: {
        findMany: jest.fn(
          ({ where }: { where: { storeId: { in: number[] } } }) =>
            Promise.resolve(where.storeId.in.map((storeId) => ({ storeId }))),
        ),
      },
    };
  });
  const pick = (storeTypes?: string[]) =>
    pickedStores(prisma as never, manageable, undefined, storeTypes);
  const ids = (rows: { storeId: number }[]) => rows.map((s) => s.storeId);

  it('HQ 는 본사 점포만', async () => {
    expect(ids(await pick(['HQ']))).toEqual([3]);
    expect(prisma.store.findMany).toHaveBeenCalledWith({
      where: { storeId: { in: [3] }, storeStatusCode: { not: 'CLOSED' } },
      select: { storeId: true },
    });
  });

  it('DIRECT 는 본사가 아닌 직영만 — 본사는 store_type_code 가 DIRECT 여도 빠진다', async () => {
    expect(ids(await pick(['DIRECT']))).toEqual([1]);
  });

  it('유형을 주지 않으면 전부(본사 포함), 폐점을 묻지 않는다', async () => {
    expect(ids(await pick())).toEqual([1, 2, 3]);
    expect(prisma.store.findMany).not.toHaveBeenCalled();
  });
});

describe('isShown — 3.3% 원천징수 · 4대보험 가입(WHALEERP-756)', () => {
  // 금액은 비어 있다(미입력) — 금액이 있는 미가입 줄은 아래 describe 에서 본다
  const line = (itemCategory: string, itemCode: string) => ({
    itemCategory: itemCategory as never,
    payslipItemMaster: { itemCode },
    isEntered: false,
    adjustedAmount: null,
    calculatedAmount: null,
  });
  const lines = [
    line('BASIC', 'NATIONAL_PENSION'),
    line('BASIC', 'HEALTH_INSURANCE'),
    line('BASIC', 'EMPLOYMENT_INSURANCE'),
    line('BASIC', 'LONG_TERM_CARE_INSURANCE'),
    line('BASIC', 'INCOME_TAX'),
    line('BASIC', 'LOCAL_INCOME_TAX'),
    line('WITHHOLDING', 'BUSINESS_INCOME_TAX'),
    line('WITHHOLDING', 'BUSINESS_LOCAL_INCOME_TAX'),
    line('ADDITIONAL', 'YEAR_END_SETTLEMENT'),
    line('EARNING', 'BASE_PAY'),
  ];
  const shown = (withholding: boolean, health: boolean, employment: boolean) =>
    lines
      .filter((l) =>
        isShown(l, withholding, {
          isHealthPensionInsured: health,
          isEmploymentInjuryInsured: employment,
        }),
      )
      .map((l) => l.payslipItemMaster.itemCode);

  it('둘 다 미가입 — 4대보험 줄이 없고 소득세 · 지방소득세만(지급 · 추가 공제는 그대로)', () => {
    expect(shown(false, false, false)).toEqual([
      'INCOME_TAX',
      'LOCAL_INCOME_TAX',
      'YEAR_END_SETTLEMENT',
      'BASE_PAY',
    ]);
  });

  it('둘 다 미가입 + 3.3% — 사업소득세 · 지방소득세(원천징수)만', () => {
    expect(shown(true, false, false)).toEqual([
      'BUSINESS_INCOME_TAX',
      'BUSINESS_LOCAL_INCOME_TAX',
      'YEAR_END_SETTLEMENT',
      'BASE_PAY',
    ]);
  });

  it('건강보험 · 국민연금만 — 국민연금 · 건강보험 · 장기요양보험, 고용보험 없음', () => {
    expect(shown(false, true, false)).toEqual([
      'NATIONAL_PENSION',
      'HEALTH_INSURANCE',
      'LONG_TERM_CARE_INSURANCE',
      'INCOME_TAX',
      'LOCAL_INCOME_TAX',
      'YEAR_END_SETTLEMENT',
      'BASE_PAY',
    ]);
  });

  it('고용보험 · 산재보험만 — 고용보험만', () => {
    expect(shown(false, false, true)).toEqual([
      'EMPLOYMENT_INSURANCE',
      'INCOME_TAX',
      'LOCAL_INCOME_TAX',
      'YEAR_END_SETTLEMENT',
      'BASE_PAY',
    ]);
  });

  it('둘 다 가입 + 3.3% — 4대보험 넷과 원천징수 둘(소득세 · 지방소득세는 빠진다)', () => {
    expect(shown(true, true, true)).toEqual([
      'NATIONAL_PENSION',
      'HEALTH_INSURANCE',
      'EMPLOYMENT_INSURANCE',
      'LONG_TERM_CARE_INSURANCE',
      'BUSINESS_INCOME_TAX',
      'BUSINESS_LOCAL_INCOME_TAX',
      'YEAR_END_SETTLEMENT',
      'BASE_PAY',
    ]);
  });
});

describe('isShown — 미가입 4대보험 줄도 0 아닌 금액이면 보인다(WHALEERP-756, 2026-11-24 사용자 결정)', () => {
  const NONE = {
    isHealthPensionInsured: false,
    isEmploymentInjuryInsured: false,
  };
  const pension = (over: object) => ({
    itemCategory: 'BASIC' as const,
    payslipItemMaster: { itemCode: 'NATIONAL_PENSION' },
    isEntered: true,
    adjustedAmount: null,
    calculatedAmount: null,
    ...over,
  });

  it('미가입 + 0 아닌 금액 → 보인다(예전에 채워 확정한 금액이 합계에만 남지 않게)', () => {
    expect(isShown(pension({ adjustedAmount: 45_000 }), false, NONE)).toBe(
      true,
    );
    const employment = {
      ...pension({ adjustedAmount: 9_000 }),
      payslipItemMaster: { itemCode: 'EMPLOYMENT_INSURANCE' },
    };
    expect(isShown(employment, false, NONE)).toBe(true);
  });

  it('미가입 + 0 원 → 숨는다', () => {
    expect(isShown(pension({ adjustedAmount: 0 }), false, NONE)).toBe(false);
  });

  it('미가입 + 미입력 → 숨는다(값이 남아 있어도 넣지 않은 줄이면 금액이 없다)', () => {
    expect(
      isShown(
        pension({ isEntered: false, adjustedAmount: 45_000 }),
        false,
        NONE,
      ),
    ).toBe(false);
  });

  it('소득세 · 원천징수 규칙은 금액과 관계없다', () => {
    const incomeTax = {
      ...pension({ adjustedAmount: 10_000 }),
      payslipItemMaster: { itemCode: 'INCOME_TAX' },
    };
    expect(isShown(incomeTax, true, NONE)).toBe(false);
  });
});

describe('일자별 근무 내역 저장 · 응답(WHALEERP-794)', () => {
  const breakdown: PayBreakdown = {
    days: [
      {
        workDate: '2026-11-02',
        workedMinutes: 390,
        overtimeMinutes: 60,
        hourlyWage: 10_320,
        baseAmount: 56_760,
        overtimeAmount: 15_480,
        amount: 72_240,
      },
      {
        workDate: '2026-11-04',
        workedMinutes: 0,
        overtimeMinutes: 0,
        hourlyWage: 10_320,
        baseAmount: 0,
        overtimeAmount: 0,
        amount: 0,
      },
      {
        workDate: '2026-11-09',
        workedMinutes: 300,
        overtimeMinutes: 0,
        hourlyWage: 10_320,
        baseAmount: 51_600,
        overtimeAmount: 0,
        amount: 51_600,
      },
    ],
    weeks: [
      {
        weekStartDate: '2026-10-26',
        workedMinutes: 0,
        priorMonthOvertimeMinutes: 480,
        priorMonthOvertimeHourlyWage: 10_030,
        priorMonthOvertimeAmount: 40_120,
        weeklyHolidayStatus: 'OUTSIDE_CONTRACT',
        priorMonthWorkedMinutes: 0,
        weeklyHolidayBaseMinutes: 0,
        weeklyHolidayHourlyWage: null,
        weeklyHolidayAmount: 0,
      },
      {
        weekStartDate: '2026-11-02',
        workedMinutes: 390,
        priorMonthOvertimeMinutes: 0,
        priorMonthOvertimeHourlyWage: null,
        priorMonthOvertimeAmount: 0,
        weeklyHolidayStatus: 'PAID',
        priorMonthWorkedMinutes: 0,
        weeklyHolidayBaseMinutes: 330,
        weeklyHolidayHourlyWage: 10_320,
        weeklyHolidayAmount: 11_352,
      },
      {
        weekStartDate: '2026-11-09',
        workedMinutes: 300,
        priorMonthOvertimeMinutes: 0,
        priorMonthOvertimeHourlyWage: null,
        priorMonthOvertimeAmount: 0,
        weeklyHolidayStatus: 'ABSENT',
        priorMonthWorkedMinutes: 0,
        weeklyHolidayBaseMinutes: 0,
        weeklyHolidayHourlyWage: null,
        weeklyHolidayAmount: 0,
      },
    ],
  };
  const date = (d: string) => new Date(`${d}T00:00:00.000Z`);

  it('저장 행 — 날짜 칸은 Date(@db.Date), 나머지는 계산값 그대로', () => {
    const rows = workBreakdownRows(breakdown);
    expect(rows.days[0]).toEqual({
      ...breakdown.days[0],
      workDate: date('2026-11-02'),
    });
    expect(rows.weeks[1]).toEqual({
      ...breakdown.weeks[1],
      weekStartDate: date('2026-11-02'),
    });
    expect(rows.days).toHaveLength(3);
    expect(rows.weeks).toHaveLength(3);
  });

  describe('replaceWorkBreakdown', () => {
    const mockTx = () => ({
      payslipWorkDay: { deleteMany: jest.fn(), createMany: jest.fn() },
      payslipWorkWeek: { deleteMany: jest.fn(), createMany: jest.fn() },
    });

    it('두 표를 지우고 새로 쓴다', async () => {
      const tx = mockTx();
      await replaceWorkBreakdown(tx as never, 7, breakdown);
      const rows = workBreakdownRows(breakdown);
      expect(tx.payslipWorkDay.deleteMany).toHaveBeenCalledWith({
        where: { payslipId: 7 },
      });
      expect(tx.payslipWorkWeek.deleteMany).toHaveBeenCalledWith({
        where: { payslipId: 7 },
      });
      expect(tx.payslipWorkDay.createMany).toHaveBeenCalledWith({
        data: rows.days.map((r) => ({ ...r, payslipId: 7 })),
      });
      expect(tx.payslipWorkWeek.createMany).toHaveBeenCalledWith({
        data: rows.weeks.map((r) => ({ ...r, payslipId: 7 })),
      });
    });

    it('내역이 없으면(정직원 · 세 금액 미계산) 지우기만 한다', async () => {
      const tx = mockTx();
      await replaceWorkBreakdown(tx as never, 7, null);
      expect(tx.payslipWorkDay.deleteMany).toHaveBeenCalled();
      expect(tx.payslipWorkWeek.deleteMany).toHaveBeenCalled();
      expect(tx.payslipWorkDay.createMany).not.toHaveBeenCalled();
      expect(tx.payslipWorkWeek.createMany).not.toHaveBeenCalled();
    });
  });

  describe('workBreakdownOf — 응답 조립', () => {
    const stored = () => {
      const rows = workBreakdownRows(breakdown);
      return { payslipWorkDays: rows.days, payslipWorkWeeks: rows.weeks };
    };
    // 계산값이 표 합과 같은 세 줄 — 기본급 56,760 + 0 + 51,600 · 연장 15,480 + 40,120 · 주휴 11,352
    const items = (over: Record<string, object> = {}) =>
      (
        [
          ['BASE_PAY', 108_360],
          ['WEEKLY_HOLIDAY_PAY', 11_352],
          ['OVERTIME_PAY', 55_600],
          ['MEAL_ALLOWANCE', null],
        ] as const
      ).map(([itemCode, calculatedAmount]) => ({
        itemCode,
        calculatedAmount,
        adjustedAmount: null as number | null,
        ...over[itemCode],
      }));

    it('날짜 줄을 월요일로 주에 넣고 요일 · 소계 · 주휴 시간 · 급여 소계를 셈한다', () => {
      const r = workBreakdownOf(stored(), items(), {
        hidden: false,
        holidays: [],
      })!;
      expect(r.weeks.map((w) => w.days.map((d) => d.workDate))).toEqual([
        [],
        ['2026-11-02', '2026-11-04'],
        ['2026-11-09'],
      ]);
      expect(r.weeks[1].days[0]).toEqual({
        ...breakdown.days[0],
        weekday: 'MON',
      });
      expect(r.weeks[1].days[1].weekday).toBe('WED');
      // 앞 달 연장 가산만 있는 주 — 소계 40,120
      expect(r.weeks[0]).toMatchObject({
        weekStartDate: '2026-10-26',
        amount: 40_120,
        weeklyHolidayMinutes: 0,
        totalAmount: 40_120,
      });
      // 72,240 + 0 = 72,240, 주휴 330 ÷ 5 = 66분, 소계(주휴 포함) 83,592
      expect(r.weeks[1]).toEqual({
        ...breakdown.weeks[1],
        days: r.weeks[1].days,
        amount: 72_240,
        weeklyHolidayMinutes: 66,
        totalAmount: 83_592,
      });
      expect(r.weeks[2]).toMatchObject({ amount: 51_600, totalAmount: 51_600 });
      expect(r.totalAmount).toBe(40_120 + 83_592 + 51_600);
      expect(r.isDifferentFromItems).toBe(false);
    });

    it('주에 속하지 않는 날짜 줄은 표 · 합 모두에서 빠진다', () => {
      const s = stored();
      // 2026-11-16(월) 주 줄은 없다
      s.payslipWorkDays.push({
        ...s.payslipWorkDays[2],
        workDate: new Date('2026-11-16T00:00:00.000Z'),
        baseAmount: 999,
        overtimeAmount: 1,
        amount: 1_000,
      });
      const r = workBreakdownOf(s, items(), { hidden: false, holidays: [] })!;
      expect(r.weeks.flatMap((w) => w.days.map((d) => d.workDate))).toEqual([
        '2026-11-02',
        '2026-11-04',
        '2026-11-09',
      ]);
      expect(r.totalAmount).toBe(40_120 + 83_592 + 51_600);
      // 기본급 · 연장근로수당 비교도 주에 든 날짜 줄만
      expect(r.isDifferentFromItems).toBe(false);
    });

    it('holidays 는 받은 그대로 싣는다(WHALEERP-825)', () => {
      const holidays = [{ date: '2026-11-03', name: '시험휴일' }];
      expect(
        workBreakdownOf(stored(), items(), { hidden: false, holidays })!
          .holidays,
      ).toEqual(holidays);
    });

    it('주휴 시간은 소수일 수 있다(÷ 5)', () => {
      const s = stored();
      s.payslipWorkWeeks[1] = {
        ...s.payslipWorkWeeks[1],
        weeklyHolidayBaseMinutes: 331,
      };
      expect(
        workBreakdownOf(s, items(), { hidden: false, holidays: [] })!.weeks[1]
          .weeklyHolidayMinutes,
      ).toBe(66.2);
    });

    it('주 줄이 없거나(정직원 · 옛 명세서 · 미계산) 가리면(직원 앱 검토 중) null', () => {
      expect(
        workBreakdownOf(
          { payslipWorkDays: [], payslipWorkWeeks: [] },
          items(),
          { hidden: false, holidays: [] },
        ),
      ).toBeNull();
      expect(
        workBreakdownOf(stored(), items(), { hidden: true, holidays: [] }),
      ).toBeNull();
    });

    it.each([
      ['기본급을 고쳤다', { BASE_PAY: { adjustedAmount: 100_000 } }],
      ['주휴수당을 고쳤다', { WEEKLY_HOLIDAY_PAY: { adjustedAmount: 0 } }],
      ['연장근로수당을 고쳤다', { OVERTIME_PAY: { adjustedAmount: 55_600 } }],
      ['기본급 계산값 ≠ Σ 기본분', { BASE_PAY: { calculatedAmount: 108_361 } }],
      [
        '연장근로수당 계산값 ≠ Σ 연장분 + Σ 앞 달 연장 가산',
        { OVERTIME_PAY: { calculatedAmount: 15_480 } },
      ],
      [
        '주휴수당 계산값 ≠ Σ 주휴',
        { WEEKLY_HOLIDAY_PAY: { calculatedAmount: 11_353 } },
      ],
      ['계산값이 null', { BASE_PAY: { calculatedAmount: null } }],
      ['줄이 없다', { OVERTIME_PAY: { itemCode: 'GONE' } }],
    ])('안내 — %s 면 isDifferentFromItems', (_, over) => {
      expect(
        workBreakdownOf(stored(), items(over), { hidden: false, holidays: [] })!
          .isDifferentFromItems,
      ).toBe(true);
    });
  });
});

describe('isAmountMissing — 금액 미입력(공제 칸 · 종류 있는 상여 줄, WHALEERP-796)', () => {
  const insured = {
    isHealthPensionInsured: true,
    isEmploymentInjuryInsured: true,
  };
  const line = (
    itemCategory: string,
    itemCode: string,
    amount: number | null = null,
    bonusTypeCode: string | null = null,
  ) => ({
    itemCategory: itemCategory as never,
    payslipItemMaster: { itemCode },
    bonusTypeCode,
    isEntered: amount !== null,
    adjustedAmount: amount,
    calculatedAmount: null,
  });

  it.each([
    ['빈 추가 공제', line('ADDITIONAL', 'UNIFORM'), true],
    ['빈 기본 공제', line('BASIC', 'NATIONAL_PENSION'), true],
    [
      '빈 종류 있는 상여 줄',
      line('EARNING', 'BONUS', null, 'FULL_ATTEND'),
      true,
    ],
    // 종류 없는 옛 「상여」 줄은 비어도 세지 않는다(PAY-06 · PAY-21, 2026-12-10)
    ['빈 옛 「상여」 줄', line('EARNING', 'BONUS'), false],
    [
      '0 원 종류 있는 상여 줄',
      line('EARNING', 'BONUS', 0, 'FULL_ATTEND'),
      false,
    ],
    [
      '금액 있는 종류 있는 상여 줄',
      line('EARNING', 'BONUS', 30_000, 'FULL_ATTEND'),
      false,
    ],
    ['0 원 공제', line('BASIC', 'NATIONAL_PENSION', 0), false],
    ['빈 상여 아닌 지급(식대)', line('EARNING', 'MEAL_ALLOWANCE'), false],
  ])('%s → %s', (_, l, missing) => {
    expect(isAmountMissing(l, false, insured)).toBe(missing);
  });

  it('보이지 않는 공제(3.3% 로 빠진 소득세 · 미가입 4대보험)는 비어 있어도 미입력이 아니다', () => {
    expect(isAmountMissing(line('BASIC', 'INCOME_TAX'), true, insured)).toBe(
      false,
    );
    expect(
      isAmountMissing(line('BASIC', 'NATIONAL_PENSION'), false, {
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
      }),
    ).toBe(false);
  });
});

describe('REFUNDABLE_ITEM_CODES — 마이너스 금액을 받는 정산 추가 공제(WHALEERP-826, S-LXEEFW)', () => {
  it('정산 7개뿐 — 관리자 웹 src/lib/payslips.ts 의 같은 목록과 맞춰야 한다. 장기요양보험산정 · 퇴사자유보금 · 스톡옵션은 들지 않는다', () => {
    expect([...REFUNDABLE_ITEM_CODES].sort()).toEqual([
      'EMPLOYMENT_INSURANCE_SETTLEMENT',
      'HEALTH_INSURANCE_SETTLEMENT',
      'LONG_TERM_CARE_SETTLEMENT',
      'NATIONAL_PENSION_SETTLEMENT',
      'YEAR_END_INCOME_TAX',
      'YEAR_END_LOCAL_TAX',
      'YEAR_END_SETTLEMENT',
    ]);
  });
});

describe('publicHolidaysOf — 일자별 근무 내역 비고의 공식 휴일(WHALEERP-825)', () => {
  const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  const period = (start: string, end: string) => ({
    periodStartDate: day(start),
    periodEndDate: day(end),
  });

  it('모든 장의 기간을 덮는 범위를 한 번에 읽고, 장마다 그 기간 안의 휴일만 date 순으로 준다', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { holidayDate: day('2026-11-30'), name: '앞 휴일' },
      { holidayDate: day('2026-12-06'), name: '첫 장 끝날' },
      { holidayDate: day('2026-12-25'), name: '성탄절' },
    ]);
    const first = period('2026-12-01', '2026-12-06');
    const second = period('2026-12-07', '2026-12-31');
    const of = await publicHolidaysOf(
      { publicHoliday: { findMany } } as never,
      [second, first],
    );
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          holidayDate: { gte: day('2026-12-01'), lte: day('2026-12-31') },
        },
      }),
    );
    expect(of(first)).toEqual([{ date: '2026-12-06', name: '첫 장 끝날' }]);
    expect(of(second)).toEqual([{ date: '2026-12-25', name: '성탄절' }]);
  });

  it('장이 없으면 읽지 않는다', async () => {
    const findMany = jest.fn();
    const of = await publicHolidaysOf(
      { publicHoliday: { findMany } } as never,
      [],
    );
    expect(findMany).not.toHaveBeenCalled();
    expect(of(period('2026-12-01', '2026-12-31'))).toEqual([]);
  });
});
