import type { EmploymentType, Prisma, PrismaClient } from '@prisma/client';
import {
  isValidContractIn,
  VALID_CONTRACT_SELECT,
  validContractWhere,
} from './payslip-attendance-reasons';
import {
  SEGMENT_CONTRACT_SELECT,
  segmentContractOf,
  splitSegments,
} from './payslip-segments';
import {
  dateOnly,
  EMPLOYMENT_INJURY_ITEM_CODES,
  HEALTH_PENSION_ITEM_CODES,
  type PayslipInsurance,
} from './payslip-shared';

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

/** 기간이 서로 다른 장을 한 번에 읽을 때 — 장마다 다시 거를 칸(시작일 · 퇴직일)까지 */
const INSURANCE_WIDE_SELECT = {
  ...INSURANCE_SELECT,
  ...VALID_CONTRACT_SELECT,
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

/**
 * 여러 명세서의 가입 여부. 계약은 한 번만 읽는다 — 모든 장의 직원을, 가장 이른 시작 ~ 가장 늦은 끝으로 넓게 읽은 뒤
 * (`validContractWhere` 는 기간을 넓히면 조건이 느슨해지기만 해 장마다의 계약을 빠뜨리지 않는다) 장마다 그 장 기간에 효력이 있던
 * 계약(`isValidContractIn` — `validContractWhere` 와 같은 조건)만 남긴다. 급여 기간마다 읽으면 고용 형태가 바뀌어 나눈 장(PAY-25)이
 * 많은 목록 · 여러 달 일괄 저장에서 기간 수만큼 조회가 는다(WHALEERP-828). 모든 장의 기간이 같으면(한 장 · 나누지 않은 한 달 목록)
 * SQL 이 이미 정확히 거르므로 메모리 거르기와 그 칸(퇴직일 — Prisma 가 직원 표를 따로 한 번 더 읽는다)을 건너뛴다 — 가장 자주 불리는
 * 한 장 호출(상세 · 임시저장 · 확정 · 다시 계산)의 조회 수를 늘리지 않게(2026-12-18 리뷰).
 */
export async function payslipInsuranceMany(
  db: Db,
  payslips: readonly PayslipPeriod[],
): Promise<(p: PayslipPeriod) => PayslipInsurance> {
  type Row = Prisma.ContractGetPayload<{ select: typeof INSURANCE_SELECT }>;
  type WideRow = Prisma.ContractGetPayload<{
    select: typeof INSURANCE_WIDE_SELECT;
  }>;
  const byStaff = new Map<number, Row[]>();
  const time = (date: Date) => date.getTime();
  const wide = payslips.some(
    (p) =>
      time(p.periodStartDate) !== time(payslips[0].periodStartDate) ||
      time(p.periodEndDate) !== time(payslips[0].periodEndDate),
  );
  if (payslips.length > 0) {
    // 가장 이른 시작 ~ 가장 늦은 끝 — 인자 수 한도가 있는 Math.min(...배열) 대신 한 번 돌며 고른다
    let from = payslips[0].periodStartDate;
    let to = payslips[0].periodEndDate;
    for (const p of payslips) {
      if (p.periodStartDate < from) from = p.periodStartDate;
      if (p.periodEndDate > to) to = p.periodEndDate;
    }
    const rows = await db.contract.findMany({
      where: {
        staffMemberId: {
          in: [...new Set(payslips.map((p) => p.staffMemberId))],
        },
        ...validContractWhere(from, to),
      },
      select: wide ? INSURANCE_WIDE_SELECT : INSURANCE_SELECT,
    });
    for (const r of rows) {
      const list = byStaff.get(r.staffMemberId);
      if (list) list.push(r);
      else byStaff.set(r.staffMemberId, [r]);
    }
  }
  return (p) => {
    const all = byStaff.get(p.staffMemberId) ?? [];
    const rows = wide
      ? all.filter((r) =>
          isValidContractIn(r as WideRow, p.periodStartDate, p.periodEndDate),
        )
      : all;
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
 * 그 가입 칸을 체크한 계약이 장의 계약 목록에 있는 명세서 id 가운데 4대보험 공제 줄이 하나라도 미입력인 장만 — 가입한 장 전체가
 * 아니다. 목록의 금액 미입력 검토 대기(where, `deductionMissing`) 전용이고 다른 용도로 쓰면 가입한 장이 빠진다. where 에서는 명세서 행의
 * 기간 · 계약 목록을 쓸 수 없고, 고용 형태가 바뀐 달은 장마다 기간이 달라(PAY-25) 그 달 범위로 세면 파트 장에 정직원 계약의 가입이 섞인다.
 * 그래서 `where` 에 드는 작성 중 · 검토 중 명세서를 먼저 읽어 상세 · 확정과 같은 판정(`payslipInsuranceMany`, 장의 계약 목록)으로 가른다.
 * 4대보험 공제 줄(두 묶음 어느 쪽이든)이 미입력인 장만 읽는다 — 가입 여부는 그 줄이 비었을 때만 금액 미입력을 가르므로
 * (`deductionMissing` 의 `unentered(basic(...))` 와 같은 조건이라 함께 바꾼다), 4대보험 줄을 다 넣은 장은 판정할 필요가 없다(WHALEERP-828).
 */
export async function insuredPayslipIds(
  db: Pick<PrismaClient | Prisma.TransactionClient, 'contract' | 'payslip'>,
  where: Prisma.PayslipWhereInput,
): Promise<Record<keyof PayslipInsurance, number[]>> {
  const rows = await db.payslip.findMany({
    where: {
      AND: [
        where,
        { status: { in: ['DRAFTING', 'REVIEWING'] } },
        {
          payslipItems: {
            some: {
              isEntered: false,
              itemCategory: 'BASIC',
              payslipItemMaster: {
                itemCode: {
                  in: [
                    ...HEALTH_PENSION_ITEM_CODES,
                    ...EMPLOYMENT_INJURY_ITEM_CODES,
                  ],
                },
              },
            },
          },
        },
      ],
    },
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
