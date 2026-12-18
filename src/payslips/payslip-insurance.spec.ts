import { validContractWhere } from './payslip-attendance-reasons';
import { SEGMENT_CONTRACT_SELECT } from './payslip-segments';
import {
  insuranceOf,
  insuredPayslipIds,
  payslipInsurance,
  payslipInsuranceMany,
} from './payslip-insurance';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const OCTOBER = {
  periodStartDate: d('2026-10-01'),
  periodEndDate: d('2026-10-31'),
  employmentType: 'PART_TIME' as const,
};

describe('payslip-insurance — 4대보험 가입 여부(WHALEERP-756)', () => {
  let prisma: { contract: { findMany: jest.Mock } };
  let nextId = 1;
  /** 계약 한 줄 — 기본은 파트타이머, 2026-08-01 시작 무기한 */
  const contract = (
    staffMemberId: number,
    isHealthPensionInsured: boolean | null,
    isEmploymentInjuryInsured: boolean | null,
    over: {
      employmentType?: 'FULL_TIME' | 'PART_TIME';
      startDate?: string;
      endDate?: string;
    } = {},
  ) => ({
    contractId: nextId++,
    staffMemberId,
    isHealthPensionInsured,
    isEmploymentInjuryInsured,
    employmentType: over.employmentType ?? 'PART_TIME',
    startDate: d(over.startDate ?? '2026-08-01'),
    status: 'SIGNED',
    endDate: over.endDate ? d(over.endDate) : null,
    contractStatusHistories: [] as { changedAt: Date }[],
    staffMember: { retiredDate: null as Date | null },
  });

  beforeEach(() => {
    prisma = { contract: { findMany: jest.fn().mockResolvedValue([]) } };
  });

  it('계약의 체크가 null 이면 미가입으로 본다', () => {
    expect(insuranceOf([contract(1, null, null)])).toEqual({
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: false,
    });
    expect(insuranceOf([])).toEqual({
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: false,
    });
  });

  it('기간 계약 중 하나라도 체크했으면 가입 — 달 중간에 미가입 → 가입 계약으로 바뀌면 가입한 보험만 true', async () => {
    prisma.contract.findMany.mockResolvedValue([
      contract(30, false, false),
      contract(30, true, false),
    ]);
    await expect(
      payslipInsurance(prisma as never, { staffMemberId: 30, ...OCTOBER }),
    ).resolves.toEqual({
      isHealthPensionInsured: true,
      isEmploymentInjuryInsured: false,
    });
  });

  it('「기간 중 계약 변경」과 같은 계약을 본다 — 그 직원 레코드의, 급여 기간에 효력이 있던 계약(validContractWhere)', async () => {
    await payslipInsurance(prisma as never, { staffMemberId: 30, ...OCTOBER });
    expect(prisma.contract.findMany).toHaveBeenCalledWith({
      where: {
        staffMemberId: { in: [30] },
        ...validContractWhere(OCTOBER.periodStartDate, OCTOBER.periodEndDate),
      },
      select: {
        ...SEGMENT_CONTRACT_SELECT,
        staffMemberId: true,
        isHealthPensionInsured: true,
        isEmploymentInjuryInsured: true,
      },
    });
  });

  it('기간이 서로 다른 장을 함께 읽을 때만 장마다 다시 거를 칸(시작일 · 퇴직일)까지 읽는다 — 기간이 같으면 직원 표를 읽지 않는다(WHALEERP-828 리뷰)', async () => {
    await payslipInsuranceMany(prisma as never, [
      { staffMemberId: 30, ...OCTOBER },
      { staffMemberId: 31, ...OCTOBER },
    ]);
    expect(
      (prisma.contract.findMany.mock.calls as { select: object }[][])[0][0]
        .select,
    ).not.toHaveProperty('staffMember');
    prisma.contract.findMany.mockClear();
    await payslipInsuranceMany(prisma as never, [
      { staffMemberId: 30, ...OCTOBER },
      {
        staffMemberId: 30,
        periodStartDate: d('2026-11-01'),
        periodEndDate: d('2026-11-30'),
        employmentType: 'PART_TIME',
      },
    ]);
    expect(
      (prisma.contract.findMany.mock.calls as { select: object }[][])[0][0]
        .select,
    ).toMatchObject({ staffMember: { select: { retiredDate: true } } });
  });

  it('여러 명세서는 계약을 한 번만 읽고 직원별로 가른다(줄마다 읽지 않는다)', async () => {
    prisma.contract.findMany.mockResolvedValue([
      contract(30, true, true),
      contract(31, false, true),
    ]);
    const of = await payslipInsuranceMany(prisma as never, [
      { staffMemberId: 30, ...OCTOBER },
      { staffMemberId: 31, ...OCTOBER },
      { staffMemberId: 32, ...OCTOBER },
    ]);
    expect(prisma.contract.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.contract.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          staffMemberId: { in: [30, 31, 32] },
        }) as unknown,
      }),
    );
    expect(of({ staffMemberId: 30, ...OCTOBER })).toEqual({
      isHealthPensionInsured: true,
      isEmploymentInjuryInsured: true,
    });
    expect(of({ staffMemberId: 31, ...OCTOBER })).toEqual({
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: true,
    });
    // 기간 계약이 없으면 미가입
    expect(of({ staffMemberId: 32, ...OCTOBER })).toEqual({
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: false,
    });
  });

  it('재계약 하루 겹침 — 장의 계약 목록(구간과 고용 형태가 같은 계약)만 본다: 정직원 가입 → 파트 미가입이면 파트 장 미가입, 반대면 정직원 장 미가입(PAY-25, WHALEERP-821)', async () => {
    // 직전 계약의 효력 끝이 새 계약 시작일(12/17)이라 두 장 모두 두 계약이 걸린다
    const fullThenPart = [
      contract(30, true, true, {
        employmentType: 'FULL_TIME',
        startDate: '2026-11-01',
        endDate: '2026-12-17',
      }),
      contract(30, false, false, { startDate: '2026-12-17' }),
    ];
    prisma.contract.findMany.mockResolvedValue(fullThenPart);
    const of = await payslipInsuranceMany(prisma as never, [
      {
        staffMemberId: 30,
        periodStartDate: d('2026-12-17'),
        periodEndDate: d('2026-12-31'),
        employmentType: 'PART_TIME',
      },
    ]);
    expect(
      of({
        staffMemberId: 30,
        periodStartDate: d('2026-12-17'),
        periodEndDate: d('2026-12-31'),
        employmentType: 'PART_TIME',
      }),
    ).toEqual({
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: false,
    });

    // 파트 가입 → 정직원 미가입: 정직원 장은 미가입
    prisma.contract.findMany.mockResolvedValue([
      contract(31, true, false, {
        startDate: '2026-11-01',
        endDate: '2026-12-10',
      }),
      contract(31, false, false, {
        employmentType: 'FULL_TIME',
        startDate: '2026-12-10',
      }),
    ]);
    const sheet = {
      staffMemberId: 31,
      periodStartDate: d('2026-12-10'),
      periodEndDate: d('2026-12-31'),
      employmentType: 'FULL_TIME' as const,
    };
    expect(await payslipInsurance(prisma as never, sheet)).toEqual({
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: false,
    });
  });

  it('나누기 전 섞인 장(구간 둘 이상)은 기간의 계약 전부를 본다', async () => {
    prisma.contract.findMany.mockResolvedValue([
      contract(30, true, false, {
        employmentType: 'FULL_TIME',
        startDate: '2026-11-01',
        endDate: '2026-12-16',
      }),
      contract(30, false, true, { startDate: '2026-12-17' }),
    ]);
    expect(
      await payslipInsurance(prisma as never, {
        staffMemberId: 30,
        periodStartDate: d('2026-12-01'),
        periodEndDate: d('2026-12-31'),
        employmentType: 'PART_TIME',
      }),
    ).toEqual({
      isHealthPensionInsured: true,
      isEmploymentInjuryInsured: true,
    });
  });

  it('가입 체크 계약이 시작 전에 종료된 것뿐이면 미가입 — 기간 계약 전부로 되돌아가지 않는다(검증 기준 9), 목록 가입 id 도 같다', async () => {
    const only = [
      contract(30, true, true, {
        employmentType: 'FULL_TIME',
        startDate: '2026-12-10',
      }),
    ].map((c) => ({
      ...c,
      status: 'ENDED',
      endDate: d('2027-10-31'),
      // 시작 전(12/5)에 종료 처리 — 효력 끝 12/5 < 시작 12/10
      contractStatusHistories: [
        { changedAt: new Date('2026-12-05T00:00:00+09:00') },
      ],
    }));
    prisma.contract.findMany.mockResolvedValue(only);
    const sheet = {
      staffMemberId: 30,
      periodStartDate: d('2026-12-01'),
      periodEndDate: d('2026-12-31'),
      employmentType: 'FULL_TIME' as const,
    };
    expect(await payslipInsurance(prisma as never, sheet)).toEqual({
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: false,
    });
    const payslip = {
      findMany: jest.fn().mockResolvedValue([{ payslipId: 9, ...sheet }]),
    };
    expect(
      await insuredPayslipIds({ ...prisma, payslip } as never, {}),
    ).toEqual({ isHealthPensionInsured: [], isEmploymentInjuryInsured: [] });
  });

  it('명세서가 없으면 읽지 않는다', async () => {
    await payslipInsuranceMany(prisma as never, []);
    expect(prisma.contract.findMany).not.toHaveBeenCalled();
  });

  it('목록용 가입 명세서 id — 작성 중 · 검토 중 명세서를 장 기간마다 계약으로 가른다(나눈 달 파트 장에 정직원 계약 가입이 섞이지 않게, PAY-25)', async () => {
    const payslip = {
      findMany: jest.fn().mockResolvedValue([
        // 같은 직원 · 같은 달 두 장 — 파트 장(12/1 ~ 6)은 미가입, 정직원 장(12/7 ~ 31)은 가입
        {
          payslipId: 1,
          staffMemberId: 30,
          periodStartDate: d('2026-12-01'),
          periodEndDate: d('2026-12-06'),
          employmentType: 'PART_TIME',
        },
        {
          payslipId: 2,
          staffMemberId: 30,
          periodStartDate: d('2026-12-07'),
          periodEndDate: d('2026-12-31'),
          employmentType: 'FULL_TIME',
        },
      ]),
    };
    // 두 장의 계약을 한 번에 읽는다 — 파트 계약의 효력 끝은 재계약 시작일(12/7)이라 하루 겹친다
    prisma.contract.findMany.mockResolvedValue([
      contract(30, false, false, { endDate: '2026-12-07' }),
      contract(30, true, true, {
        employmentType: 'FULL_TIME',
        startDate: '2026-12-07',
      }),
    ]);
    const where = { storeId: { in: [5] } };
    expect(
      await insuredPayslipIds({ ...prisma, payslip } as never, where),
    ).toEqual({ isHealthPensionInsured: [2], isEmploymentInjuryInsured: [2] });
    expect(
      (payslip.findMany.mock.calls as { where: unknown }[][])[0][0].where,
    ).toEqual({
      AND: [
        where,
        { status: { in: ['DRAFTING', 'REVIEWING'] } },
        // 4대보험 공제 줄이 미입력인 장만 — 가입 여부는 그 줄이 비었을 때만 금액 미입력을 가른다(WHALEERP-828)
        {
          payslipItems: {
            some: {
              isEntered: false,
              itemCategory: 'BASIC',
              payslipItemMaster: {
                itemCode: {
                  in: [
                    'NATIONAL_PENSION',
                    'HEALTH_INSURANCE',
                    'LONG_TERM_CARE_INSURANCE',
                    'EMPLOYMENT_INSURANCE',
                  ],
                },
              },
            },
          },
        },
      ],
    });
    // 장 기간마다 따로 읽지 않고 가장 이른 시작 ~ 가장 늦은 끝으로 한 번(WHALEERP-828)
    expect(prisma.contract.findMany).toHaveBeenCalledTimes(1);
    expect(
      (prisma.contract.findMany.mock.calls as { where: unknown }[][])[0][0]
        .where,
    ).toEqual({
      staffMemberId: { in: [30] },
      ...validContractWhere(d('2026-12-01'), d('2026-12-31')),
    });
  });

  it('목록용 가입 명세서 id — 반대 방향: 파트 가입(~ 12/7) → 정직원 미가입(12/7 ~)이면 파트 장만 가입, 하루 겹친 파트 계약이 정직원 장에 섞이지 않는다', async () => {
    const payslip = {
      findMany: jest.fn().mockResolvedValue([
        {
          payslipId: 1,
          staffMemberId: 30,
          periodStartDate: d('2026-12-01'),
          periodEndDate: d('2026-12-06'),
          employmentType: 'PART_TIME',
        },
        {
          payslipId: 2,
          staffMemberId: 30,
          periodStartDate: d('2026-12-07'),
          periodEndDate: d('2026-12-31'),
          employmentType: 'FULL_TIME',
        },
      ]),
    };
    prisma.contract.findMany.mockResolvedValue([
      contract(30, true, true, { endDate: '2026-12-07' }),
      contract(30, false, false, {
        employmentType: 'FULL_TIME',
        startDate: '2026-12-07',
      }),
    ]);
    expect(
      await insuredPayslipIds({ ...prisma, payslip } as never, {}),
    ).toEqual({ isHealthPensionInsured: [1], isEmploymentInjuryInsured: [1] });
  });

  it('목록용 가입 명세서 id — 두 보험을 따로 가른다: 건강 · 연금만 가입한 장과 고용 · 산재만 가입한 장', async () => {
    const payslip = {
      findMany: jest.fn().mockResolvedValue([
        { payslipId: 1, staffMemberId: 30, ...OCTOBER },
        { payslipId: 2, staffMemberId: 31, ...OCTOBER },
      ]),
    };
    prisma.contract.findMany.mockResolvedValue([
      contract(30, true, false),
      contract(31, false, true),
    ]);
    expect(
      await insuredPayslipIds({ ...prisma, payslip } as never, {}),
    ).toEqual({ isHealthPensionInsured: [1], isEmploymentInjuryInsured: [2] });
  });

  it('목록용 가입 명세서 id — 4대보험 줄이 미입력인 장이 없으면 계약을 읽지 않는다(WHALEERP-828)', async () => {
    const payslip = { findMany: jest.fn().mockResolvedValue([]) };
    expect(
      await insuredPayslipIds({ ...prisma, payslip } as never, {}),
    ).toEqual({ isHealthPensionInsured: [], isEmploymentInjuryInsured: [] });
    expect(prisma.contract.findMany).not.toHaveBeenCalled();
  });

  describe('계약을 한 번에 묶어 읽는다(WHALEERP-828)', () => {
    const sheet = (
      staffMemberId: number,
      start: string,
      end: string,
      employmentType: 'FULL_TIME' | 'PART_TIME' = 'PART_TIME',
    ) => ({
      staffMemberId,
      periodStartDate: d(start),
      periodEndDate: d(end),
      employmentType,
    });

    it('기간이 서로 다른 장(다른 달 포함)이 섞여도 한 번 — 가장 이른 시작 ~ 가장 늦은 끝, 모든 직원', async () => {
      await payslipInsuranceMany(prisma as never, [
        sheet(30, '2026-11-10', '2026-11-30'),
        sheet(31, '2026-11-01', '2026-11-09', 'FULL_TIME'),
        sheet(32, '2026-12-01', '2026-12-31'),
        sheet(30, '2026-10-01', '2026-10-31'),
      ]);
      expect(prisma.contract.findMany).toHaveBeenCalledTimes(1);
      expect(
        (prisma.contract.findMany.mock.calls as { where: unknown }[][])[0][0]
          .where,
      ).toEqual({
        staffMemberId: { in: [30, 31, 32] },
        ...validContractWhere(d('2026-10-01'), d('2026-12-31')),
      });
    });

    // 넓게 읽은 계약을 장마다 validContractWhere 와 같은 조건으로 다시 거른다 — 장은 11/10 ~ 11/30
    const NOVEMBER = sheet(30, '2026-11-10', '2026-11-30');
    const insured = (over: object = {}, dates: object = {}) => ({
      ...contract(30, true, true, dates),
      ...over,
    });
    it.each([
      ['장 기간에 효력이 있는 체결 완료 계약', insured(), true],
      [
        '장이 끝난 뒤 시작한 계약(12/1 ~)',
        insured({}, { startDate: '2026-12-01' }),
        false,
      ],
      [
        '장 끝 날 시작한 계약(11/30 ~)',
        insured({}, { startDate: '2026-11-30' }),
        true,
      ],
      [
        '장이 시작하기 전에 끝난 체결 완료 계약(~ 11/9)',
        insured({}, { endDate: '2026-11-09' }),
        false,
      ],
      [
        '장 첫날 끝난 체결 완료 계약(~ 11/10)',
        insured({}, { endDate: '2026-11-10' }),
        true,
      ],
      [
        '장이 시작하기 전(한국 11/9)에 종료 처리한 계약',
        insured({
          status: 'ENDED',
          contractStatusHistories: [
            { changedAt: new Date('2026-11-09T23:59:59+09:00') },
          ],
        }),
        false,
      ],
      [
        '장 첫날(한국 11/10 0시)에 종료 처리한 계약',
        insured({
          status: 'ENDED',
          contractStatusHistories: [
            { changedAt: new Date('2026-11-10T00:00:00+09:00') },
          ],
        }),
        true,
      ],
      [
        '체결 완료 → 종료 이력이 없는 종료 계약',
        insured({ status: 'ENDED' }),
        false,
      ],
      [
        '종료 처리는 장 시작 뒤인데 종료일이 장 시작 전(~ 11/9)인 종료 계약',
        insured(
          {
            status: 'ENDED',
            contractStatusHistories: [
              { changedAt: new Date('2026-11-20T00:00:00+09:00') },
            ],
          },
          { endDate: '2026-11-09' },
        ),
        false,
      ],
      [
        '종료일 없이 장 시작 뒤(한국 11/20)에 종료 처리한 계약',
        insured({
          status: 'ENDED',
          contractStatusHistories: [
            { changedAt: new Date('2026-11-20T00:00:00+09:00') },
          ],
        }),
        true,
      ],
      ['시작일이 빈 계약', insured({ startDate: null }), false],
      ['상태가 빈 계약', insured({ status: null }), false],
      [
        '체결 완료 · 종료가 아닌 계약(서명 대기)',
        insured({ status: 'PENDING_SIGNATURE' }),
        false,
      ],
      [
        '장이 시작하기 전(11/9)에 퇴직한 직원의 계약',
        insured({ staffMember: { retiredDate: d('2026-11-09') } }),
        false,
      ],
      [
        '장 첫날(11/10) 퇴직한 직원의 계약',
        insured({ staffMember: { retiredDate: d('2026-11-10') } }),
        true,
      ],
    ])('%s → 가입으로 세는가', async (_name, row, expected) => {
      prisma.contract.findMany.mockResolvedValue([row]);
      const of = await payslipInsuranceMany(prisma as never, [
        NOVEMBER,
        // 다른 장 때문에 조회 범위가 10/1 ~ 12/31 로 넓어진다
        sheet(31, '2026-10-01', '2026-10-31'),
        sheet(31, '2026-12-01', '2026-12-31'),
      ]);
      expect(of(NOVEMBER).isHealthPensionInsured).toBe(expected);
    });

    it('같은 직원의 10월 장과 11월 장을 한 번에 읽어도 장마다 그 달 계약으로 가른다', async () => {
      prisma.contract.findMany.mockResolvedValue([
        // 10월 계약(~ 10/31, 건강 · 연금만) · 11월 계약(11/1 ~, 고용 · 산재만)
        contract(30, true, false, { endDate: '2026-10-31' }),
        contract(30, false, true, { startDate: '2026-11-01' }),
      ]);
      const october = sheet(30, '2026-10-01', '2026-10-31');
      const november = sheet(30, '2026-11-01', '2026-11-30');
      const of = await payslipInsuranceMany(prisma as never, [
        october,
        november,
      ]);
      expect(prisma.contract.findMany).toHaveBeenCalledTimes(1);
      expect(of(october)).toEqual({
        isHealthPensionInsured: true,
        isEmploymentInjuryInsured: false,
      });
      expect(of(november)).toEqual({
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: true,
      });
    });

    it('나누기 전 섞인 장(기간 계약 전부를 보는 장)에 다른 달 장 때문에 읽힌 지난 가입 계약이 섞이지 않는다', async () => {
      prisma.contract.findMany.mockResolvedValue([
        // 11/9 에 끝난 가입 계약 — 10월 장 때문에 함께 읽힌다
        contract(30, true, true, { endDate: '2026-11-09' }),
        // 11월 장 기간의 계약 둘(파트 → 정직원, 둘 다 미가입)
        contract(30, false, false, {
          startDate: '2026-11-10',
          endDate: '2026-11-20',
        }),
        contract(30, false, false, {
          employmentType: 'FULL_TIME',
          startDate: '2026-11-21',
        }),
      ]);
      const mixed = sheet(30, '2026-11-10', '2026-11-30');
      const of = await payslipInsuranceMany(prisma as never, [
        sheet(30, '2026-10-01', '2026-10-31'),
        mixed,
      ]);
      expect(of(mixed)).toEqual({
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
      });
    });
  });
});
