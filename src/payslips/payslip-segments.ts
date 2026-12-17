import {
  HttpStatus,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EmploymentType, Prisma } from '@prisma/client';
import { addDays } from '../staff-members/kst-date';
import {
  CONTRACT_END_SELECT,
  effectiveEnd,
} from './payslip-attendance-reasons';

// 고용 형태가 바뀐 달의 구간 나누기(PAY-25, WHALEERP-821) — DB 를 읽지 않는 부분. 장 만들기 · 나누기(payslip-split)와 4대보험 가입
// 판정(payslip-insurance)이 함께 쓴다. 날짜는 모두 한국 날짜 `YYYY-MM-DD` 다.

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const utcDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** 구간 나누기에 쓰는 계약 한 줄 */
export interface SegmentContract {
  contractId: number;
  employmentType: EmploymentType | null;
  start: string;
  /** 없으면 무기한 */
  end: string | null;
}

/** 만들 장 하나(구간) */
export interface PayslipSegment {
  start: string;
  end: string;
  employmentType: EmploymentType;
  /** 참조 계약 — 구간에 걸친 계약 가운데 가장 늦게 시작한 것 */
  contractId: number;
  /** 구간에 걸친 계약 가운데 구간과 고용 형태가 같은 것, 늦게 시작한 것부터 */
  contractIds: number[];
}

/** 구간 나누기가 읽는 계약 칸 */
export const SEGMENT_CONTRACT_SELECT = {
  contractId: true,
  employmentType: true,
  startDate: true,
  ...CONTRACT_END_SELECT,
} as const satisfies Prisma.ContractSelect;

/** 읽은 계약 → 구간 나누기 줄. 시작일이 비면 급여 기간 첫날로 본다(급여 계산과 같다) */
export const segmentContractOf = (
  c: Prisma.ContractGetPayload<{ select: typeof SEGMENT_CONTRACT_SELECT }>,
  periodStart: string,
): SegmentContract => ({
  contractId: c.contractId,
  employmentType: c.employmentType,
  start: c.startDate ? ymd(c.startDate) : periodStart,
  end: effectiveEnd(c),
});

/** 구간에 효력 있는 계약이 없을 때(입력 계약 기간이 어긋남) — 422 본문 code */
export const SEGMENT_CONTRACT_MISSING = 'SEGMENT_CONTRACT_MISSING';

const logger = new Logger('PayslipSegments');

/**
 * 구간 나누기(PAY-25) — 기간에 효력이 있던 계약을 시작일 순으로 늘어놓고, 앞 계약과 고용 형태가 다른 계약의 시작일을 경계로 자른다.
 * 첫 구간은 기간 첫날부터, 마지막 구간은 기간 끝까지, 구간은 빈틈없이 이어진다(계약 사이 빈 날은 앞 구간). 같은 형태 계약이 이어지면
 * 한 구간이고, 파트 → 정직원 → 파트면 세 구간이다. 고용 형태가 빈 계약은 앞 계약의 형태로 본다(첫 계약이면 `fallbackType`).
 * 계약이 없으면 빈 배열.
 *
 * 구간마다 장의 계약 목록(`contractIds`)이 비지 않게 — 하루도 효력이 없는 계약(시작 전에 종료, 효력 끝 < 기간 안 시작일)은 미리 빼고,
 * 같은 날(기간 첫날 전 시작은 기간 첫날로 본다) 시작한 계약은 한 묶음으로 늦은 계약(시작일 · contractId 가 큰 것)의 형태 하나로 정하며,
 * 그래도 빈 구간은 앞 구간에 합친다. 그래도 남으면(첫 구간) 원인을 로그로 남기고 422 `SEGMENT_CONTRACT_MISSING` — 정상 데이터로는 나오지
 * 않는 방어용이고, 이 함수를 거치는 엔드포인트(`loadSegments` — 상세 조회 · 임시저장 · 확정 · 다시 계산 · 초안 · 일괄 초안의 경계 등) 어디서든
 * 나올 수 있다(contract.md 결정 기록 7). 작성 대상 고르기와 4대보험 판정은 잡아서 이어 간다.
 * 참조 계약 `contractId` 는 늘 `contractIds[0]` 이다.
 */
export function splitSegments(
  contracts: readonly SegmentContract[],
  periodStart: string,
  periodEnd: string,
  fallbackType: EmploymentType,
): PayslipSegment[] {
  const atOf = (c: SegmentContract) =>
    c.start > periodStart ? c.start : periodStart;
  const sorted = contracts
    .filter((c) => c.end === null || c.end >= atOf(c))
    .sort(
      (a, b) => a.start.localeCompare(b.start) || a.contractId - b.contractId,
    );
  if (sorted.length === 0) return [];
  // 같은 날 시작 묶음마다 형태 하나 — 묶음의 늦은 계약 형태(빈 형태는 앞 묶음 형태)
  const groups: { at: string; type: EmploymentType }[] = [];
  const typeOf = new Map<number, EmploymentType>();
  let prev: EmploymentType | null = null;
  for (const c of sorted) {
    const own: EmploymentType = c.employmentType ?? prev ?? fallbackType;
    typeOf.set(c.contractId, own);
    const at = atOf(c);
    const last = groups.at(-1);
    if (last && last.at === at) last.type = own;
    else groups.push({ at, type: own });
    prev = groups.at(-1)!.type;
  }
  const cuts: { start: string; employmentType: EmploymentType }[] = [];
  for (const g of groups) {
    if (cuts.at(-1)?.employmentType === g.type) continue;
    cuts.push({
      start: cuts.length === 0 ? periodStart : g.at,
      employmentType: g.type,
    });
  }
  const endOf = (i: number) =>
    i + 1 < cuts.length
      ? ymd(addDays(utcDate(cuts[i + 1].start), -1))
      : periodEnd;
  // 장의 계약 목록은 구간과 고용 형태가 같은 계약만 — 재계약의 직전 계약은 새 계약 시작일 0시에 닫혀 효력 끝이 새 계약 시작일이라
  // 첫날 하루가 겹치는데, 그 겹침으로 장 안이 섞인 것으로 보여 금액이 비지 않게(2026-12-11 대조)
  const idsOf = (start: string, end: string, type: EmploymentType) =>
    sorted
      .filter(
        (c) =>
          typeOf.get(c.contractId) === type &&
          c.start <= end &&
          (c.end === null || c.end >= start),
      )
      .sort(
        (a, b) => b.start.localeCompare(a.start) || b.contractId - a.contractId,
      )
      .map((c) => c.contractId);
  const merged: Omit<PayslipSegment, 'contractId' | 'contractIds'>[] = [];
  cuts.forEach((cut, i) => {
    const seg = {
      start: cut.start,
      end: endOf(i),
      employmentType: cut.employmentType,
    };
    const last = merged.at(-1);
    // 빈 구간은 앞 구간에 합치고, 합친 뒤 같은 형태가 이어지면 한 구간으로
    if (
      last &&
      (last.employmentType === seg.employmentType ||
        idsOf(seg.start, seg.end, seg.employmentType).length === 0)
    )
      last.end = seg.end;
    else merged.push(seg);
  });
  return merged.map((seg) => {
    const contractIds = idsOf(seg.start, seg.end, seg.employmentType);
    if (contractIds.length === 0) {
      logger.error(
        `segment without contract ${seg.start}~${seg.end} ${seg.employmentType} — contracts ${JSON.stringify(sorted)}`,
      );
      throw new UnprocessableEntityException({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        code: SEGMENT_CONTRACT_MISSING,
        message: `근로계약 기간을 확인해 주세요 — ${seg.start} ~ ${seg.end} 에 효력이 있는 근로계약이 없어 명세서를 만들 수 없습니다.`,
      });
    }
    return { ...seg, contractId: contractIds[0], contractIds };
  });
}
