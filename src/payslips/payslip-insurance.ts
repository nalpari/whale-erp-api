import type { EmploymentType, Prisma, PrismaClient } from '@prisma/client';
import { validContractWhere } from './payslip-attendance-reasons';
import {
  SEGMENT_CONTRACT_SELECT,
  segmentContractOf,
  splitSegments,
} from './payslip-segments';
import { dateOnly, type PayslipInsurance } from './payslip-shared';

// 명세서의 4대보험 가입 여부(WHALEERP-756, 2026-11-20 김지영). 근로계약서의 두 체크(건강보험 · 국민연금, 고용보험 · 산재보험)로
// 공제 줄을 보이고 감춘다 — 금액은 지금처럼 관리자가 넣고 다시 계산하지 않는다. 어느 계약을 보는지는 계산 · 「기간 중 계약 변경」
// 사유와 같은 장의 계약 목록이다: 그 직원 레코드(점포마다 따로다)의, 장 기간에 효력이 있던 체결 완료 · 체결 뒤 종료 계약
// (`validContractWhere`) 가운데 구간 나누기(`splitSegments`)가 고른, 장 구간과 고용 형태가 같은 계약(PAY-25, WHALEERP-821). 재계약의
// 직전 계약은 효력 끝이 새 계약 시작일이라 하루 겹치는데, 그 겹침으로 정직원(가입) → 파트(미가입) 재계약의 파트 장이 가입으로 잡히지
// 않게. 장 기간을 자르면 구간이 둘 이상인 장(나누기 전 섞인 장)만 장 기간 계약 전부다. 그중 하나라도 체크했으면 가입이다 — 달 중간에
// 같은 형태로 가입하면 그 보험 줄이 보이고, 계약이 둘이라 「기간 중 계약 변경」도 붙는다.

type Db = Pick<PrismaClient | Prisma.TransactionClient, 'contract'>;

/** 명세서 하나를 가리키는 칸 — 직원 레코드 · 급여 기간 · 고용 형태(구간 나누기의 빈 형태 계약 기본값) */
export interface PayslipPeriod {
  staffMemberId: number;
  periodStartDate: Date;
  periodEndDate: Date;
  employmentType: EmploymentType;
}

const INSURANCE_SELECT = {
  ...SEGMENT_CONTRACT_SELECT,
  staffMemberId: true,
  isHealthPensionInsured: true,
  isEmploymentInjuryInsured: true,
} satisfies Prisma.ContractSelect;

/** 계약들의 가입 여부 — 하나라도 체크했으면 true. 칸이 null 이면(nullable, 기본 false) 체크하지 않은 것이다 */
export const insuranceOf = (
  contracts: readonly {
    isHealthPensionInsured: boolean | null;
    isEmploymentInjuryInsured: boolean | null;
  }[],
): PayslipInsurance => ({
  isHealthPensionInsured: contracts.some(
    (c) => c.isHealthPensionInsured === true,
  ),
  isEmploymentInjuryInsured: contracts.some(
    (c) => c.isEmploymentInjuryInsured === true,
  ),
});

/** 4대보험 가입(건강보험 · 국민연금 또는 고용보험 · 산재보험) — 3.3% 를 켤 수 없다(PAY-03, WHALEERP-821) */
export const isInsured = (i: PayslipInsurance) =>
  i.isHealthPensionInsured || i.isEmploymentInjuryInsured;

const periodKey = (p: PayslipPeriod) =>
  `${dateOnly(p.periodStartDate)}~${dateOnly(p.periodEndDate)}`;

/**
 * 여러 명세서의 가입 여부. 급여 기간마다 계약을 한 번 읽는다 — 명세서는 대개 그 달 1일 ~ 말일이라 목록 한 쪽이면 한 번이고, 고용
 * 형태가 바뀌어 나눈 장(PAY-25)만 기간마다 한 번 더 읽는다(목록이 줄마다 읽지 않게).
 */
export async function payslipInsuranceMany(
  db: Db,
  payslips: readonly PayslipPeriod[],
): Promise<(p: PayslipPeriod) => PayslipInsurance> {
  const groups = new Map<
    string,
    { start: Date; end: Date; staff: Set<number> }
  >();
  for (const p of payslips) {
    const key = periodKey(p);
    const group = groups.get(key) ?? {
      start: p.periodStartDate,
      end: p.periodEndDate,
      staff: new Set<number>(),
    };
    group.staff.add(p.staffMemberId);
    groups.set(key, group);
  }
  const found = new Map<
    string,
    Prisma.ContractGetPayload<{ select: typeof INSURANCE_SELECT }>[]
  >();
  // 차례로 읽는다 — 트랜잭션 안에서도 부르기 때문이다(한 연결에서 줄을 선다)
  for (const [key, g] of groups) {
    const rows = await db.contract.findMany({
      where: {
        staffMemberId: { in: [...g.staff] },
        ...validContractWhere(g.start, g.end),
      },
      select: INSURANCE_SELECT,
    });
    for (const r of rows) {
      const at = `${key}|${r.staffMemberId}`;
      found.set(at, [...(found.get(at) ?? []), r]);
    }
  }
  return (p) => {
    const rows = found.get(`${periodKey(p)}|${p.staffMemberId}`) ?? [];
    const start = dateOnly(p.periodStartDate);
    let segments: ReturnType<typeof splitSegments>;
    try {
      segments = splitSegments(
        rows.map((r) => segmentContractOf(r, start)),
        start,
        dateOnly(p.periodEndDate),
        p.employmentType,
      );
    } catch {
      // 구간에 계약이 없는 어긋난 계약 기간(422 SEGMENT_CONTRACT_MISSING, 원인은 splitSegments 가 로그로) — 상세 · 목록을 막지 않게
      // 기간 계약 전부로 센다(결정 기록 7)
      return insuranceOf(rows);
    }
    // 구간이 없으면(하루도 효력 없는 계약뿐) 미가입, 하나면 장의 계약 목록만, 둘 이상(나누기 전 섞인 장)이면 전부(결정 기록 9 ~ 12 검증 9)
    if (segments.length > 1) return insuranceOf(rows);
    const own = segments[0]?.contractIds ?? [];
    return insuranceOf(rows.filter((r) => own.includes(r.contractId)));
  };
}

/** 명세서 하나의 가입 여부(`payslipInsuranceMany`) */
export async function payslipInsurance(
  db: Db,
  p: PayslipPeriod,
): Promise<PayslipInsurance> {
  return (await payslipInsuranceMany(db, [p]))(p);
}

/**
 * 그 가입 칸을 체크한 계약이 장의 계약 목록에 있는 명세서 id — 목록의 금액 미입력 검토 대기(where)용. where 에서는 명세서 행의
 * 기간 · 계약 목록을 쓸 수 없고, 고용 형태가 바뀐 달은 장마다 기간이 달라(PAY-25) 그 달 범위로 세면 파트 장에 정직원 계약의 가입이 섞인다.
 * 그래서 `where` 에 드는 작성 중 · 검토 중 명세서를 먼저 읽어 상세 · 확정과 같은 판정(`payslipInsuranceMany`, 장의 계약 목록)으로 가른다.
 */
export async function insuredPayslipIds(
  db: Pick<PrismaClient | Prisma.TransactionClient, 'contract' | 'payslip'>,
  where: Prisma.PayslipWhereInput,
): Promise<Record<keyof PayslipInsurance, number[]>> {
  const rows = await db.payslip.findMany({
    where: { AND: [where, { status: { in: ['DRAFTING', 'REVIEWING'] } }] },
    select: {
      payslipId: true,
      staffMemberId: true,
      periodStartDate: true,
      periodEndDate: true,
      employmentType: true,
    },
  });
  const insuranceOf = await payslipInsuranceMany(db, rows);
  const ids = (field: keyof PayslipInsurance) =>
    rows.filter((r) => insuranceOf(r)[field]).map((r) => r.payslipId);
  return {
    isHealthPensionInsured: ids('isHealthPensionInsured'),
    isEmploymentInjuryInsured: ids('isEmploymentInjuryInsured'),
  };
}
