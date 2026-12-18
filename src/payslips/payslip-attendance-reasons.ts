import {
  ContractStatus,
  EmploymentType,
  Prisma,
  PrismaClient,
  Weekday,
} from '@prisma/client';
import { addDays, kstDayStart, kstToday } from '../staff-members/kst-date';
import { addDay, mondayOf } from './pay-calculation';
import { EMPLOYMENT_LABEL, monthDaySlash } from './payslip-shared';

// 급여명세서 검토 대기 분류 가운데 출퇴근에서 나오는 셋(WHALEERP-229) — 출퇴근 누락(빠진 날 · 일수), 계약 만료 후 기록,
// 확인 필요 기록 포함(ATT-11). 기간 중 계약 변경은 계약 수로 붙이고(`reviewReasonsOf`), 공제 미입력은 저장하지 않고 확정이
// 막는다(230).
// 날짜는 모두 한국 날짜 `YYYY-MM-DD` 다.

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * 이 파일이 다루는 출퇴근 검토 대기 사유. 「출퇴근으로 다시 계산」은 이것과 기간 중 계약 변경을 지금 데이터로 모두 새로 판정하고
 * 앞서 「확인」한 표시(확인 일시)는 지운다(2026-10-26 재영)
 */
export const ATTENDANCE_REVIEW_REASONS = [
  'MISSING_ATTENDANCE',
  'AFTER_CONTRACT_END',
  'ATTENDANCE_NEEDS_REVIEW',
] as const;

export const NO_ATTENDANCE_DETAIL =
  '이번 급여 기간에 등록된 출퇴근 기록이 없습니다.';
/** 아래 글자 전(WHALEERP-811 ~ 821)의 글자 — 마이그레이션 20261217095935 · 확정 취소가 이 글자만 지금 글자로 바꾼다 */
export const OLD_MIXED_EMPLOYMENT_DETAIL =
  '급여 기간 중 정직원 계약과 파트타이머 계약이 함께 있어 기본급 · 주휴수당 · 연장근로수당은 자동 계산되지 않았습니다. 금액을 직접 입력해 주세요.';
/**
 * 고용형태가 섞였는데 아직 나누지 않은 장(`needsSplit`)의 「기간 중 계약 변경」 상세(PAY-25, WHALEERP-821) — WHALEERP-821 데이터
 * 마이그레이션(20261217095935_team3_payslip_needs_split_detail)의 UPDATE 결과와 글자까지 같다 — 바꾸면 이미 저장된 사유와 갈리니 새
 * 마이그레이션도 함께.
 */
export const MIXED_EMPLOYMENT_DETAIL =
  '급여 기간 중 정직원 계약과 파트타이머 계약이 함께 있습니다. 「출퇴근으로 다시 계산」을 누르면 고용 형태별로 명세서를 나눕니다.';

/** 같은 달 장 하나의 기간 · 고용 형태 — 나눈 장 사유 문구용 */
export interface SplitRange {
  start: string;
  end: string;
  employmentType: EmploymentType;
}

/**
 * 나눈 장의 「기간 중 계약 변경」 상세(PAY-25) — 같은 달 모든 장에 붙는다. 그 장 안에 같은 형태 계약이 둘 이상이면 계약 수 문장을 뒤에 붙인다
 */
export const splitDetail = (
  ranges: readonly SplitRange[],
  contractCount: number,
) =>
  `급여 기간 중 고용 형태가 바뀌어 명세서를 나눴습니다(${ranges
    .map(
      (r) =>
        `${EMPLOYMENT_LABEL[r.employmentType]} ${monthDaySlash(r.start)} ~ ${monthDaySlash(r.end)}`,
    )
    .join(' · ')}). 공제는 [합계로 나눠 넣기]에 그달 합계를 넣어 나눠 주세요.` +
  (contractCount > 1
    ? ` 이 명세서 기간에 적용된 근로계약이 ${contractCount}건이어서, 날짜별로 해당 계약을 기준으로 나누어 계산했습니다.`
    : '');
/**
 * 나눈 장 사유 글자의 기간 목록만 새 기간으로 바꾼다 — 뒤의 계약 수 문장은 그 장 것이라 그대로. 나눈 장 사유가 아니면 null
 */
export function withSplitRanges(
  detail: string,
  ranges: readonly SplitRange[],
): string | null {
  const head = splitDetail([], 0).split('(')[0];
  const end = '나눠 주세요.';
  const at = detail.indexOf(end);
  if (!detail.startsWith(head) || at < 0) return null;
  return splitDetail(ranges, 0) + detail.slice(at + end.length);
}
/** 상세에 날짜를 늘어놓는 최대 개수 — 넘으면 「외 N일」 */
const LISTED_DAYS = 10;
const WEEKDAYS: readonly Weekday[] = [
  'SUN',
  'MON',
  'TUE',
  'WED',
  'THU',
  'FRI',
  'SAT',
];
const weekdayOf = (day: string) =>
  WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const kstDate = (at: Date) =>
  new Date(at.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
/** 「10월 9일」 */
const monthDay = (day: string) =>
  `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일`;
/** 「2026년 10월 15일」 */
const yearMonthDay = (day: string) => `${day.slice(0, 4)}년 ${monthDay(day)}`;

export interface ContractSpan {
  start: string;
  /** 없으면 무기한 */
  end: string | null;
  workDays: readonly Weekday[];
}

export interface MissingDay {
  date: string;
  /** 출근 · 퇴근 모두 없음 · 퇴근 미등록 */
  kind: 'NONE' | 'NO_CHECK_OUT';
}

/**
 * 출퇴근 기록이 빠진 날 — 그날을 덮는 근로계약의 근무 요일인데 출근이 없는 날(출근 · 퇴근 모두 없음)과 출근만 있고 퇴근이 없는 날
 * (퇴근 미등록). 근무스케줄은 보지 않는다(STAFF-40 — 급여는 근로계약과 출퇴근 기록으로만). 급여 기간 안, 마지막 날(`until`)까지,
 * 퇴직일 이후는 빼고 날짜 내림차순. 기간 앞 날(`leadDays`)은 퇴근 미등록만 맨 뒤에 붙인다 — 0분으로 세어 이 달 금액이 줄지만
 * 출근 · 퇴근 모두 없는 날은 넣지 않는다 — 그 주 개근이 깨져 금액이 조용히 줄지 않고, 앞 달 명세서가 그 날을 알린다.
 */
export function missingDays(input: {
  periodStart: string;
  until: string;
  contracts: readonly ContractSpan[];
  retiredDate: string | null;
  /** 출근한 날 → 그날 모든 출근에 퇴근 짝이 있는가 */
  checkedIn: ReadonlyMap<string, boolean>;
  /** 기간 앞 날 — 퇴근 미등록만 본다 */
  leadDays?: readonly string[];
}): MissingDay[] {
  const out: MissingDay[] = [];
  for (let day = input.until; day >= input.periodStart; day = addDay(day, -1)) {
    if (input.retiredDate && day > input.retiredDate) continue;
    const closed = input.checkedIn.get(day);
    if (closed === false) {
      out.push({ date: day, kind: 'NO_CHECK_OUT' });
      continue;
    }
    if (closed) continue;
    const scheduled = input.contracts.some(
      (c) =>
        day >= c.start &&
        (c.end === null || day <= c.end) &&
        c.workDays.includes(weekdayOf(day)),
    );
    if (scheduled) out.push({ date: day, kind: 'NONE' });
  }
  for (const day of [...(input.leadDays ?? [])].sort().reverse())
    if (input.checkedIn.get(day) === false)
      out.push({ date: day, kind: 'NO_CHECK_OUT' });
  return out;
}

/** 근로계약 만료 뒤 출근한 날 — 급여 기간에 걸친 계약 가운데 가장 늦은 종료일보다 뒤. 무기한 계약이 있으면 없다. 날짜 오름차순 */
export function afterContractEndDays(
  contracts: readonly ContractSpan[],
  checkedInDays: Iterable<string>,
): { end: string; days: string[] } | null {
  if (!contracts.length || contracts.some((c) => c.end === null)) return null;
  const end = contracts
    .map((c) => c.end!)
    .sort()
    .at(-1)!;
  const days = [...checkedInDays].filter((d) => d > end).sort();
  return days.length ? { end, days } : null;
}

const listed = (items: string[]) =>
  items.length > LISTED_DAYS
    ? `${items.slice(0, LISTED_DAYS).join(', ')} 외 ${items.length - LISTED_DAYS}일`
    : items.join(', ');

/** 「출퇴근 기록이 등록되지 않은 날이 2일 있습니다(9월 5일 퇴근 미등록, 8월 22일 출근·퇴근 미등록).」(문구 수정 요청 2026-11) */
export const missingDetail = (days: readonly MissingDay[]) =>
  `출퇴근 기록이 등록되지 않은 날이 ${days.length}일 있습니다(${listed(
    days.map(
      (d) =>
        `${monthDay(d.date)} ${d.kind === 'NONE' ? '출근·퇴근 미등록' : '퇴근 미등록'}`,
    ),
  )}).`;

/**
 * 「근무지 반경 밖 퇴근, 위치 조작 감지 등의 사유로 확인이 필요한 출퇴근 기록이 2건 있습니다.」 — 앞의 사유 예시는 고정 글자다(WHALEERP-757). 달을 걸친 첫 주의 앞 달 날에 센 기록이 있으면(`fromLeadDays` > 0) 그 날짜
 * 범위를 밝힌다 — 그 달 출퇴근 화면에서 찾지 못하지 않게. 앞 달 날이 하루면 그 날 하나만.
 */
export const flaggedDetail = (
  count: number,
  fromLeadDays: number,
  leadDays: readonly string[],
) => {
  const lead = leadDays.length
    ? [...new Set([leadDays[0], leadDays.at(-1)!])].map(monthDay).join('~')
    : '';
  return fromLeadDays > 0 && lead
    ? `이번 급여 기간과 첫 주에 포함된 지난달 날짜(${lead})에 확인이 필요한 출퇴근 기록이 ${count}건 있습니다.`
    : `근무지 반경 밖 퇴근, 위치 조작 감지 등의 사유로 확인이 필요한 출퇴근 기록이 ${count}건 있습니다.`;
};

/**
 * 확인 필요 사유가 남은 기록. 출근 · 짝 퇴근은 급여 계산과 같은 기준이다 — 짝은 출근한 날의 것이라(자정을 넘긴 퇴근도) 짝
 * 퇴근은 그 출근이 범위 안일 때. 퇴근 시각으로 세면 월말 밤샘 퇴근의 사유(근무 12시간 초과 등)가 그 근무를 지급하지 않는 다음
 * 달에 붙고, 지급하는 달 명세서는 검토 없이 확정된다(PR #159 리뷰). 출근 없는 퇴근은 급여 계산에 들어가지 않는 출근 누락의
 * 신호라 자기 시각으로, 급여 기간 안의 것만 센다(`orphanFrom`) — 앞 달 날의 것은 앞 달 명세서가 알린다(api #206 리뷰).
 */
const flaggedWhere = (
  staffMemberId: number,
  recordedAt: { gte: Date; lt: Date },
  orphanFrom: Date,
): Prisma.AttendanceRecordWhereInput => ({
  staffMemberId,
  reviewReason: { not: null },
  OR: [
    { kind: 'CHECK_IN', recordedAt },
    ...(orphanFrom < recordedAt.lt
      ? [
          {
            kind: 'CHECK_OUT' as const,
            checkInAttendanceRecordId: null,
            recordedAt: {
              gte: orphanFrom > recordedAt.gte ? orphanFrom : recordedAt.gte,
              lt: recordedAt.lt,
            },
          },
        ]
      : []),
    { kind: 'CHECK_OUT', checkInAttendanceRecord: { recordedAt } },
  ],
});

export const afterEndDetail = (r: { end: string; days: string[] }) =>
  `근로계약 종료일(${yearMonthDay(r.end)}) 이후의 출퇴근 기록이 ${r.days.length}일 있습니다(${listed(r.days.map(monthDay))}).`;

/**
 * 명세서 하나의 출퇴근 검토 대기 사유. 급여 기간(한국, 달을 걸친 첫 주는 그 주 월요일부터)의 그 직원 레코드 출퇴근 기록과 급여 기간에 걸친 근로계약(`contractIds`)을 본다.
 * - 출퇴근 누락: 급여 기간 안 출근이 한 건도 없으면 「이번 급여 기간에 등록된 출퇴근 기록이 없습니다.」, 있으면 빠진 날과 일수(오늘은 아직 끝나지 않아 어제까지).
 * - 계약 만료 후 기록: 가장 늦은 계약 종료일 뒤에 출근한 날.
 * - 확인 필요 기록 포함: 확인 필요 사유가 남은(검토 전) 기록 건수(ATT-11) — 짝 퇴근은 출근한 날로 센다(급여 계산과 같다). 확인 필요
 *   기록도 급여 계산에는 넣는다.
 * - 달을 걸친 첫 주의 앞 달 날(그 주 월요일 ~ 급여 기간 전날)은 퇴근 미등록도 출퇴근 누락에, 확인 필요 기록(출근 · 짝 퇴근 —
 *   출근 없는 퇴근은 급여 기간 안의 것만, `flaggedWhere`)도 건수에 넣는다. 그
 *   날의 실근무는 이 달 계산에 늘 들어간다 — 이 달이 주를 맡으면 주휴 금액에, 앞 달이 맡으면 주 40시간 연장에(`weeksOf`, PR #193
 *   리뷰 · 운영 정책 v247 PAY-06). 같은 날이 앞 달 명세서에도 실린다. 기록 없음 · 계약 만료 후 기록은 급여 기간 안의 날만 본다.
 */
export async function attendanceReviewReasons(
  db: Db,
  basis: {
    staffMemberId: number;
    contractIds: readonly number[];
    periodStartDate: Date;
    periodEndDate: Date;
    /**
     * 기간 앞 날이 다른 고용 형태다(앞 경계, PAY-25) — 그 날들은 이 장 계산에 들지 않아(`weeksOf`) 앞 날의 퇴근 미등록 · 확인 필요
     * 기록도 보지 않는다(그 날들의 장이 알린다)
     */
    leadingBoundary?: boolean;
    /** 첫 주 앞 날을 이 날부터만 본다(결정 기록 13, `employmentBoundaries`) — 그보다 앞 날은 다른 형태 장이 알린다 */
    leadingFrom?: string | null;
  },
  now: Date = new Date(),
): Promise<Prisma.PayslipReviewReasonCreateManyPayslipInput[]> {
  const periodStart = ymd(basis.periodStartDate);
  const leadDays: string[] = [];
  if (!basis.leadingBoundary)
    for (
      let d =
        basis.leadingFrom && basis.leadingFrom > mondayOf(periodStart)
          ? basis.leadingFrom
          : mondayOf(periodStart);
      d < periodStart;
      d = addDay(d, 1)
    )
      leadDays.push(d);
  const from = kstDayStart(basis.periodStartDate);
  const checkInFrom = kstDayStart(
    new Date(`${leadDays[0] ?? periodStart}T00:00:00Z`),
  );
  const to = kstDayStart(addDays(basis.periodEndDate, 1));
  const [contracts, staff, checkIns, flagged, flaggedLead] = await Promise.all([
    db.contract.findMany({
      where: { contractId: { in: [...basis.contractIds] } },
      select: {
        startDate: true,
        ...CONTRACT_END_SELECT,
        contractWorkDays: { select: { weekday: true } },
      },
    }),
    db.staffMember.findUniqueOrThrow({
      where: { staffMemberId: basis.staffMemberId },
      select: { retiredDate: true },
    }),
    db.attendanceRecord.findMany({
      where: {
        staffMemberId: basis.staffMemberId,
        kind: 'CHECK_IN',
        recordedAt: { gte: checkInFrom, lt: to },
      },
      select: {
        recordedAt: true,
        _count: { select: { attendanceRecordsAsCheckIn: true } },
      },
    }),
    db.attendanceRecord.count({
      where: flaggedWhere(
        basis.staffMemberId,
        { gte: checkInFrom, lt: to },
        from,
      ),
    }),
    // 그중 앞 달 날 것 — 문구에 그 날짜를 밝힐지 정한다
    leadDays.length
      ? db.attendanceRecord.count({
          where: flaggedWhere(
            basis.staffMemberId,
            { gte: checkInFrom, lt: from },
            from,
          ),
        })
      : 0,
  ]);

  const checkedIn = new Map<string, boolean>();
  for (const r of checkIns) {
    const day = kstDate(r.recordedAt);
    const closed = r._count.attendanceRecordsAsCheckIn > 0;
    checkedIn.set(day, (checkedIn.get(day) ?? true) && closed);
  }
  const spans: ContractSpan[] = contracts.map((c) => ({
    start: c.startDate ? ymd(c.startDate) : ymd(basis.periodStartDate),
    end: effectiveEnd(c),
    workDays: c.contractWorkDays.map((d) => d.weekday),
  }));
  const reasons: Prisma.PayslipReviewReasonCreateManyPayslipInput[] = [];

  const periodDays = [...checkedIn.keys()].filter((d) => d >= periodStart);
  if (periodDays.length === 0)
    reasons.push({
      reviewReason: 'MISSING_ATTENDANCE',
      detail: NO_ATTENDANCE_DETAIL,
    });
  else {
    const yesterday = ymd(addDays(kstToday(now), -1));
    const periodEnd = ymd(basis.periodEndDate);
    const missing = missingDays({
      periodStart,
      until: periodEnd < yesterday ? periodEnd : yesterday,
      contracts: spans,
      retiredDate: staff.retiredDate ? ymd(staff.retiredDate) : null,
      checkedIn,
      leadDays,
    });
    if (missing.length)
      reasons.push({
        reviewReason: 'MISSING_ATTENDANCE',
        detail: missingDetail(missing),
      });
  }
  const afterEnd = afterContractEndDays(spans, periodDays);
  if (afterEnd)
    reasons.push({
      reviewReason: 'AFTER_CONTRACT_END',
      detail: afterEndDetail(afterEnd),
    });
  if (flagged > 0)
    reasons.push({
      reviewReason: 'ATTENDANCE_NEEDS_REVIEW',
      detail: flaggedDetail(flagged, flaggedLead, leadDays),
    });
  return reasons;
}

/**
 * 명세서에 붙는 검토 대기 사유 모두 — 출퇴근 누락 · 기간 중 계약 변경(급여 기간에 걸친 계약이 둘 이상, 또는 고용 형태가 바뀌어 나눈 장)
 * · 그 밖의 출퇴근 사유 순. 초안과 「출퇴근으로 다시 계산」이 같이 쓴다. `split` 은 나눈 장일 때 같은 달 모든 장의 기간 · 형태(PAY-25).
 */
export function reviewReasonsOf(
  attendance: readonly Prisma.PayslipReviewReasonCreateManyPayslipInput[],
  contractIds: readonly number[],
  mixed = false,
  split: readonly SplitRange[] | null = null,
): Prisma.PayslipReviewReasonCreateManyPayslipInput[] {
  const changed = (detail: string) => [
    { reviewReason: 'CONTRACT_CHANGED' as const, detail },
  ];
  return [
    ...attendance.filter((r) => r.reviewReason === 'MISSING_ATTENDANCE'),
    ...(split
      ? changed(splitDetail(split, contractIds.length))
      : contractIds.length > 1
        ? // 고용형태가 섞인 채 나누지 않은 장은 계산하지 않는다(calculatePay) — 맞게 계산된 것으로 읽히지 않게 문구를 가른다
          changed(
            mixed
              ? MIXED_EMPLOYMENT_DETAIL
              : `급여 기간 중 적용된 근로계약이 ${contractIds.length}건이어서, 날짜별로 해당 계약을 기준으로 나누어 계산했습니다.`,
          )
        : []),
    ...attendance.filter((r) => r.reviewReason !== 'MISSING_ATTENDANCE'),
  ];
}

/**
 * 급여 기간에 효력이 있던 근로계약 — 체결 완료이거나 체결 완료에서 종료된 계약이고, 계약 기간이 급여 기간과 겹친다. 하루 배치가
 * 종료일 지난 체결 완료를 종료로 바꾸므로(WHALEERP-152) 지난달 명세서를 만들 때 그달에 끝난 계약이 빠지지 않게 종료된 계약도
 * 넣는다(api #150 리뷰). 종료된 계약의 효력 끝은 종료일과 종료 처리한 날(체결 완료 → 종료 이력의 시각) 가운데 이른 쪽이다 — 대체로
 * 닫힌 체결 완료는 원래 종료일이 남아 있어, 종료일만 보면 닫힌 뒤에도 매달 명세서 초안 · 계약 변경 검토 사유가 생긴다(api #152
 * 리뷰). 「체결 완료였다」는 종료 줄의 from 으로 본다 — 체결 이력 없이 넣은 옛 계약도 빠지지 않게. 종료일이 비면 체결 완료는 기간의
 * 정함이 없다. 초안 · 「출퇴근으로 다시 계산」 · 근태 요약이 같이 쓴다. 같은 조건을 메모리에서 보는 `isValidContractIn` 이 있다 —
 * 조건을 바꾸면 함께 바꾼다.
 *
 * 급여 기간 시작 전에 퇴직한 레코드의 계약은 넣지 않는다 — 퇴직 확정은 퇴직일 다음 날 한국 0시에 서명 완료를 닫아(WHALEERP-820)
 * 말일에 퇴직하면 닫은 시각이 다음 달 1일이 되고, 기간 정함 없는 계약이 다음 달 효력 계약으로 잡혀 금액 없는 초안이 생겼다.
 */
export const validContractWhere = (periodStart: Date, periodEnd: Date) =>
  ({
    startDate: { lte: periodEnd },
    staffMember: {
      OR: [{ retiredDate: null }, { retiredDate: { gte: periodStart } }],
    },
    OR: [
      {
        status: 'SIGNED',
        OR: [{ endDate: { gte: periodStart } }, { endDate: null }],
      },
      {
        status: 'ENDED',
        OR: [{ endDate: { gte: periodStart } }, { endDate: null }],
        contractStatusHistories: {
          some: {
            fromStatus: 'SIGNED',
            toStatus: 'ENDED',
            changedAt: { gte: kstDayStart(periodStart) },
          },
        },
      },
    ],
  }) satisfies Prisma.ContractWhereInput;

/**
 * `isValidContractIn` 이 `CONTRACT_END_SELECT`(상태 · 종료일 · 마지막 체결 완료 → 종료 이력)에 더해 보는 칸 — 시작일 · 퇴직일.
 * 이것만으로는 모자라고 `CONTRACT_END_SELECT` 와 함께 select 한다
 */
export const VALID_CONTRACT_SELECT = {
  startDate: true,
  staffMember: { select: { retiredDate: true } },
} as const satisfies Prisma.ContractSelect;

/**
 * 읽어 온 계약이 그 급여 기간에 효력이 있었는가 — `validContractWhere(periodStart, periodEnd)` 와 같은 조건을 메모리에서 본다.
 * 여러 장의 계약을 넓은 기간으로 한 번에 읽은 뒤 장마다 거를 때 쓴다(WHALEERP-828). 조건을 바꾸면 `validContractWhere` 와 함께
 * 바꾼다 — 어긋나면 여러 장을 넓게 읽는 목록 · 일괄 저장의 가입 판정이 한 장만 읽는 상세 · 확정과 갈리거나(더 느슨할 때), 가입 판정
 * 전체가 계산 · 「기간 중 계약 변경」이 보는 계약과 갈린다(더 엄격할 때). 「체결 완료 → 종료 이력이 하나라도 기간 첫날 한국 0시
 * 이후」는 마지막 이력(`CONTRACT_END_SELECT` 가 고른 한 줄)이 그 시각 이후인 것과 같다. 기간은 날짜 칸 모양(UTC 자정)이어야 한다 —
 * 시각이 섞이면 날짜로 잘라 비교하는 SQL 과 갈린다
 */
export function isValidContractIn(
  c: Prisma.ContractGetPayload<{
    select: typeof CONTRACT_END_SELECT & typeof VALID_CONTRACT_SELECT;
  }>,
  periodStart: Date,
  periodEnd: Date,
): boolean {
  if (!c.startDate || c.startDate > periodEnd) return false;
  const retired = c.staffMember.retiredDate;
  if (retired && retired < periodStart) return false;
  if (c.endDate && c.endDate < periodStart) return false;
  if (c.status === 'SIGNED') return true;
  const closedAt = c.contractStatusHistories[0]?.changedAt;
  return (
    c.status === 'ENDED' && !!closedAt && closedAt >= kstDayStart(periodStart)
  );
}

/** 계약의 효력 끝을 정하는 칸 — `effectiveEnd` 와 함께 쓴다 */
export const CONTRACT_END_SELECT = {
  status: true,
  endDate: true,
  contractStatusHistories: {
    where: { fromStatus: 'SIGNED', toStatus: 'ENDED' },
    orderBy: { changedAt: 'desc' },
    take: 1,
    select: { changedAt: true },
  },
} as const satisfies Prisma.ContractSelect;

/**
 * 계약의 효력 끝(한국 날짜, 없으면 무기한) — 체결 뒤 종료된 계약은 종료일과 종료 처리한 날 가운데 이른 쪽이다(`validContractWhere`,
 * api #152). 종료일 없이 닫힌 계약이 무기한으로 남아 출퇴근 누락 · 계약 만료 후 기록 · 날마다 계약을 그르치지 않게
 */
export function effectiveEnd(
  c: Prisma.ContractGetPayload<{
    select: typeof CONTRACT_END_SELECT;
  }>,
): string | null {
  const end = c.endDate ? ymd(c.endDate) : null;
  const closedAt = c.contractStatusHistories[0]?.changedAt;
  if (c.status !== 'ENDED' || !closedAt) return end;
  const closed = kstDate(closedAt);
  return end && end < closed ? end : closed;
}

/**
 * 확정 가능일에서 계약 종료일을 끄는 갱신 상태 — 보낸 것(발송 대기 · 서명 대기 · 수정 요청)만. 임시저장은 보내지 않았으니 치지 않는다 —
 * 「가장 최근 계약」(`NOT_IDLE_RENEWAL`)도 임시저장 재계약을 뺀다(2026-10-30 재영, api #206 재리뷰)
 */
const SENT_RENEWAL: ContractStatus[] = [
  'PENDING_SEND',
  'PENDING_SIGNATURE',
  'CORRECTION_REQUESTED',
];

/**
 * 명세서를 확정할 수 있는 첫날(한국 날짜) — 퇴직일 · 마지막 계약 종료일 · 급여 기간 마지막 날 가운데 가장 빠른 날의 다음 날
 * (운영 정책 PAY-06 v251, 2026-10-29 재영). 기간 중 퇴직 · 계약 종료한 직원도 퇴직 후 14일 청산 기한(근로기준법 제36조) 안에
 * 확정 · 발송할 수 있게. 계약 종료일은 급여 기간 계약(`contractIds`)의 효력 끝(`effectiveEnd`) 중 가장 늦은 날이고, 무기한
 * 계약이 하나라도 있거나 계약이 없으면 보지 않는다. 그 계약들의 보낸 갱신(`SENT_RENEWAL` — 발송 대기 · 서명 대기 · 수정 요청, 체결 전)이
 * 급여 기간 마지막 날까지 시작하면(시작일 없는 것 포함) 그때도 보지 않는다 — 계약이 끝나도 이어서 일할 수 있어, 남은 날 근무가 빠진 채 확정되지 않게(api #206 리뷰).
 * 퇴직일은 그래도 본다.
 */
export async function confirmableFrom(
  db: Db,
  basis: {
    staffMemberId: number;
    contractIds: readonly number[];
    periodEndDate: Date;
  },
): Promise<string> {
  const [contracts, staff, renewing] = await Promise.all([
    db.contract.findMany({
      where: { contractId: { in: [...basis.contractIds] } },
      select: CONTRACT_END_SELECT,
    }),
    db.staffMember.findUniqueOrThrow({
      where: { staffMemberId: basis.staffMemberId },
      select: { retiredDate: true },
    }),
    // 급여 기간 계약의 갱신(직전 계약)만 — 무관하게 남은 옛 임시저장이 앞당김을 끄지 않게. 급여 기간 마지막 날까지 시작하는 것
    // (시작일 없는 것 포함)만 — 다음 달에 시작하는 갱신은 남은 날을 메우지 않는다
    db.contract.count({
      where: {
        staffMemberId: basis.staffMemberId,
        status: { in: SENT_RENEWAL },
        previousContractId: { in: [...basis.contractIds] },
        OR: [{ startDate: null }, { startDate: { lte: basis.periodEndDate } }],
      },
    }),
  ]);
  const ends = contracts.map(effectiveEnd);
  const candidates = [ymd(basis.periodEndDate)];
  if (staff.retiredDate) candidates.push(ymd(staff.retiredDate));
  if (renewing === 0 && ends.length && !ends.includes(null))
    candidates.push((ends as string[]).sort().at(-1)!);
  return addDay(candidates.sort()[0], 1);
}

/** 급여 기간에 효력이 있던 근로계약(`validContractWhere`) — 늦게 시작한 것부터 */
export async function periodContractIds(
  db: Db,
  staffMemberId: number,
  periodStartDate: Date,
  periodEndDate: Date,
): Promise<number[]> {
  const rows = await db.contract.findMany({
    where: {
      staffMemberId,
      ...validContractWhere(periodStartDate, periodEndDate),
    },
    orderBy: [{ startDate: 'desc' }, { contractId: 'desc' }],
    select: { contractId: true },
  });
  return rows.map((r) => r.contractId);
}

/** 계약들의 고용형태가 둘 이상인가(정직원 ↔ 파트타이머) — 고용형태 없는 계약은 세지 않는다 */
export const employmentMixed = (
  contracts: readonly { employmentType: EmploymentType | null }[],
) =>
  new Set(
    contracts.flatMap((c) => (c.employmentType ? [c.employmentType] : [])),
  ).size > 1;

/** 급여 기간 계약들의 고용형태가 섞였는가 — 초안 · 「출퇴근으로 다시 계산」의 계약 변경 사유 문구용 */
export async function contractsEmploymentMixed(
  db: Db,
  contractIds: readonly number[],
): Promise<boolean> {
  if (contractIds.length < 2) return false;
  return employmentMixed(
    await db.contract.findMany({
      where: { contractId: { in: [...contractIds] } },
      select: { employmentType: true },
    }),
  );
}
