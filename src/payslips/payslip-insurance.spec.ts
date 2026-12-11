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
    contractStatusHistories: [],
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

  it('여러 명세서는 급여 기간마다 한 번만 읽고 직원별로 가른다(줄마다 읽지 않는다)', async () => {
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
    prisma.contract.findMany
      .mockResolvedValueOnce([contract(30, false, false)])
      .mockResolvedValueOnce([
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
      AND: [where, { status: { in: ['DRAFTING', 'REVIEWING'] } }],
    });
    expect(
      (prisma.contract.findMany.mock.calls as { where: unknown }[][])[0][0]
        .where,
    ).toEqual({
      staffMemberId: { in: [30] },
      ...validContractWhere(d('2026-12-01'), d('2026-12-06')),
    });
  });
});
