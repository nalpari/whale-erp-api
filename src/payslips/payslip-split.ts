import { Logger } from '@nestjs/common';
import {
  EmploymentType,
  PayslipStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { addDays } from '../staff-members/kst-date';
import {
  PAYSLIP_SPLIT_ITEM_CODES,
  type PayslipSplitItemCode,
} from './dto/payslip.response.dto';
import {
  confirmableFrom,
  periodContractIds,
  withSplitRanges,
  type SplitRange,
  validContractWhere,
} from './payslip-attendance-reasons';
import { addDay, mondayOf } from './pay-calculation';
import { payslipInsuranceMany } from './payslip-insurance';
import {
  type PayslipSegment,
  SEGMENT_CONTRACT_SELECT,
  segmentContractOf,
  splitSegments,
} from './payslip-segments';
import {
  amountOf,
  dateOnly,
  EMPLOYMENT_LABEL,
  monthDaySlash,
  monthRange,
  type PayslipInsurance,
  taxableGrossOf,
} from './payslip-shared';

// 고용 형태가 바뀐 달의 급여명세서 나누기(PAY-25, WHALEERP-821). 그 달에 효력이 있던 계약을 시작일 순으로 늘어놓고 앞 계약과 고용
// 형태가 다른 계약의 시작일에서 자른 구간마다 명세서(장)를 한 장씩 만든다. 같은 직원 · 같은 달 장들은 묶음 id 없이 직원 · 달로 찾고,
// 나눈 장인지는 기간(그 달 1일 ~ 말일이 아님)으로 가른다 — 저장 칸이 없다. 날짜는 모두 한국 날짜 `YYYY-MM-DD` 다.

type Db = PrismaClient | Prisma.TransactionClient;

const logger = new Logger('PayslipSplit');

// 구간 나누기(payslip-segments)와 고용 형태 글자(payslip-shared)를 여기서도 내보낸다 — 4대보험 가입 판정(payslip-insurance)이 구간 나누기를
// 쓰고 이 파일은 payslip-insurance 를 쓰므로, 순환 import 를 피해 그쪽에 둔다
export {
  type PayslipSegment,
  SEGMENT_CONTRACT_SELECT,
  type SegmentContract,
  segmentContractOf,
  splitSegments,
} from './payslip-segments';
export { EMPLOYMENT_LABEL } from './payslip-shared';

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const utcDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayOf = (d: Date | string) => (typeof d === 'string' ? d : ymd(d));

/** 그 직원 레코드의 기간 구간(`splitSegments`) — 기간에 효력이 있던 계약(`validContractWhere`)으로 */
export async function loadSegments(
  db: Db,
  staffMemberId: number,
  periodStartDate: Date,
  periodEndDate: Date,
  fallbackType: EmploymentType,
): Promise<PayslipSegment[]> {
  const rows = await db.contract.findMany({
    where: {
      staffMemberId,
      ...validContractWhere(periodStartDate, periodEndDate),
    },
    select: SEGMENT_CONTRACT_SELECT,
  });
  const start = ymd(periodStartDate);
  return splitSegments(
    rows.map((r) => segmentContractOf(r, start)),
    start,
    ymd(periodEndDate),
    fallbackType,
  );
}

const monthStartOf = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const monthEndOf = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));

/**
 * 기간 앞 날 · 뒤 날이 다른 고용 형태인가(앞 경계 · 뒤 경계, PAY-25). 같은 달 안이면 앞 날의 형태는 그 달 1일 ~ 그 날 구간 가운데
 * 마지막 구간(달 중간 변경의 앞 장), 뒤 날의 형태는 그 날 ~ 그 달 말일 구간 가운데 첫 구간(달 중간 변경의 뒷 장)이다 — 빈 날은 앞 장의
 * 날이라 구간으로 본다. 1일에 시작하는 장의 앞 날(앞 달 말일) · 말일에 끝나는 장의 뒤 날(다음 달 1일)은 그날 하루에 실제로 효력이 있는
 * 계약의 형태로 본다(결정 기록 12) — 이웃 달의 구간 나누기가 첫 · 마지막 구간을 그 달 끝까지 늘려 다음 달 어느 날 시작한 계약이든
 * 경계로 잡혀 지난달 금액이 바뀌지 않게. 그 범위에 효력 계약이 없으면 경계가 아니다.
 *
 * `leadingFrom` — 1일에 시작하는 장의 첫 주 앞 날(월요일 ~ 앞 달 말일)을 날마다 그날 효력 계약의 형태로 보고, 이 장과 형태가 다른 날
 * 가운데 가장 늦은 날의 다음 날(결정 기록 13). 그날부터만 앞 날로 본다(주휴 · 앞 달이 맡음 · 주 40시간 · 앞 달 근무 연장 가산 · 출퇴근
 * 검토 사유). 다른 날이 없으면 null(지금처럼 앞 날 전부), 효력 계약 없는 날은 건너뛴다(「근로계약 기간 밖」 판정에 맡긴다). 앞 달 말일이
 * 다르면 `leadingBoundary` 이고 그때 `leadingFrom` 은 장 첫날이다.
 */
export async function employmentBoundaries(
  db: Db,
  sheet: {
    staffMemberId: number;
    periodStartDate: Date;
    periodEndDate: Date;
    employmentType: EmploymentType;
  },
): Promise<{
  leadingBoundary: boolean;
  trailingBoundary: boolean;
  leadingFrom: string | null;
}> {
  const before = addDays(sheet.periodStartDate, -1);
  const after = addDays(sheet.periodEndDate, 1);
  const prevMonth =
    before.getUTCMonth() !== sheet.periodStartDate.getUTCMonth();
  const nextMonth = after.getUTCMonth() !== sheet.periodEndDate.getUTCMonth();
  let leadingFrom: string | null = null;
  let prev: PayslipSegment | undefined;
  if (prevMonth) {
    // 첫 주 앞 날마다 그날 하루 효력 계약의 형태(결정 기록 12 · 13) — 계약은 한 번 읽고 날마다 나눈다
    const start = ymd(sheet.periodStartDate);
    const monday = mondayOf(start);
    const rows =
      monday < start
        ? await db.contract.findMany({
            where: {
              staffMemberId: sheet.staffMemberId,
              ...validContractWhere(utcDate(monday), before),
            },
            select: SEGMENT_CONTRACT_SELECT,
          })
        : [];
    for (let day = monday; day < start; day = addDay(day, 1)) {
      // 그날 효력이 있는 계약만 — 뒤에 시작하는 계약(예: 12/30 첫 입사)을 앞 날의 후보로 삼으면 빈 구간이 422 로 막힌다
      const effective = rows
        .map((r) => segmentContractOf(r, day))
        .filter((c) => c.start <= day && (c.end === null || c.end >= day));
      const own = splitSegments(effective, day, day, sheet.employmentType).at(
        -1,
      );
      if (own && own.employmentType !== sheet.employmentType)
        leadingFrom = addDay(day, 1);
      if (day === ymd(before)) prev = own;
    }
  } else
    prev = (
      await loadSegments(
        db,
        sheet.staffMemberId,
        monthStartOf(before),
        before,
        sheet.employmentType,
      )
    ).at(-1);
  const [next] = await loadSegments(
    db,
    sheet.staffMemberId,
    after,
    nextMonth ? after : monthEndOf(after),
    sheet.employmentType,
  );
  return {
    leadingBoundary: !!prev && prev.employmentType !== sheet.employmentType,
    trailingBoundary: !!next && next.employmentType !== sheet.employmentType,
    leadingFrom,
  };
}

/** 나눈 장인가 — 기간이 그 달 1일 ~ 말일이 아니다(PAY-25). 지금까지의 명세서는 늘 그 달 전체라 기간만으로 가른다 */
export function isSplitPeriod(start: Date | string, end: Date | string) {
  const s = dayOf(start);
  const e = dayOf(end);
  return (
    s.slice(8) !== '01' ||
    e.slice(0, 7) !== s.slice(0, 7) ||
    e !== ymd(monthEndOf(utcDate(s)))
  );
}

/** 「12/1 ~ 12/6」 — 월 · 일은 0 을 채우지 않는다 */
export const rangeText = (start: Date | string, end: Date | string) =>
  `${monthDaySlash(dayOf(start))} ~ ${monthDaySlash(dayOf(end))}`;

/**
 * 장 이름(라벨) 「12월 · 파트타이머(12/1 ~ 12/6)」 — 메일 · PDF(api)와 직원 앱 · 관리자 웹(화면)이 이 글자를 똑같이 만든다
 */
export const splitLabel = (
  start: Date | string,
  end: Date | string,
  employmentType: EmploymentType,
) =>
  `${Number(dayOf(start).slice(5, 7))}월 · ${EMPLOYMENT_LABEL[employmentType]}(${rangeText(start, end)})`;

/** 같은 직원 레코드 · 같은 달(기간 시작일이 그 달)의 장들 — 같은 달 묶음 */
export const monthGroupWhere = (
  staffMemberId: number,
  periodStartDate: Date,
): Prisma.PayslipWhereInput => ({
  staffMemberId,
  periodStartDate: monthRange(dateOnly(periodStartDate).slice(0, 7)),
});

const EDITABLE: readonly PayslipStatus[] = ['DRAFTING', 'REVIEWING'];

/**
 * 나누지 않은 섞인 장인가(상세 `needsSplit` · 확정 422 `PAYSLIP_NEEDS_SPLIT`, 2026-12-11 사용자 결정) — 작성 중 · 검토 중이고 그 장
 * 기간을 구간 나누기 규칙으로 자르면 둘 이상이거나(옛 섞인 명세서 · 작성 뒤 다른 형태 계약 체결), 유일 구간의 형태가 저장된 형태와 다르다
 * (예: 파트 초안 뒤 1일자 정직원 재계약 — 다시 계산하면 형태가 맞춰져 풀린다, 결정 기록 14). 참조 계약만 다르고 형태가 같으면 아니다.
 * 확정 · 발송이면 false.
 */
export async function sheetNeedsSplit(
  db: Db,
  sheet: {
    staffMemberId: number;
    periodStartDate: Date;
    periodEndDate: Date;
    employmentType: EmploymentType;
    status: PayslipStatus;
  },
): Promise<boolean> {
  if (!EDITABLE.includes(sheet.status)) return false;
  const segments = await loadSegments(
    db,
    sheet.staffMemberId,
    sheet.periodStartDate,
    sheet.periodEndDate,
    sheet.employmentType,
  );
  return (
    segments.length > 1 ||
    (segments.length === 1 &&
      segments[0].employmentType !== sheet.employmentType)
  );
}

/**
 * 확정할 수 있는 첫날(PAY-06) — 나눈 장이면 같은 달 마지막 장(기간이 가장 늦은 장)의 확정할 수 있는 날이라 모든 장이 같은 값이다
 * (PAY-25). `lastLabel` 은 나눈 장일 때 그 마지막 장 이름(확정 422 문구), 아니면 null.
 */
export async function groupConfirmableFrom(
  db: Db,
  sheet: {
    staffMemberId: number;
    periodStartDate: Date;
    periodEndDate: Date;
    employmentType: EmploymentType;
  },
): Promise<{ from: string; lastLabel: string | null }> {
  const split = isSplitPeriod(sheet.periodStartDate, sheet.periodEndDate);
  const last =
    (split &&
      (await db.payslip.findFirst({
        where: monthGroupWhere(sheet.staffMemberId, sheet.periodStartDate),
        orderBy: [{ periodStartDate: 'desc' }, { payslipId: 'desc' }],
        select: {
          periodStartDate: true,
          periodEndDate: true,
          employmentType: true,
        },
      }))) ||
    sheet;
  const from = await confirmableFrom(db, {
    staffMemberId: sheet.staffMemberId,
    contractIds: await periodContractIds(
      db,
      sheet.staffMemberId,
      last.periodStartDate,
      last.periodEndDate,
    ),
    periodEndDate: last.periodEndDate,
  });
  return {
    from,
    lastLabel: split
      ? splitLabel(
          last.periodStartDate,
          last.periodEndDate,
          last.employmentType,
        )
      : null,
  };
}

/** [합계로 나눠 넣기]로 나눌 수 있는 공제 — 이 순서로 보인다(PAY-25) */
export const SPLIT_ITEM_CODES = PAYSLIP_SPLIT_ITEM_CODES;
export type SplitItemCode = PayslipSplitItemCode;
const HEALTH_PENSION_SPLIT: readonly string[] = SPLIT_ITEM_CODES.slice(0, 3);

const GROUP_SELECT = {
  payslipId: true,
  staffMemberId: true,
  periodStartDate: true,
  periodEndDate: true,
  employmentType: true,
  status: true,
  isWithholdingApplied: true,
  grossPayAmount: true,
  totalDeductionAmount: true,
  netPayAmount: true,
  updatedAt: true,
  // 과세 지급액을 셀 비과세 지급 줄과 나눌 수 있는 공제 줄만
  payslipItems: {
    where: {
      OR: [
        { itemCategory: 'EARNING', isTaxFree: true },
        {
          itemCategory: 'BASIC',
          payslipItemMaster: { itemCode: { in: [...SPLIT_ITEM_CODES] } },
        },
      ],
    },
    orderBy: { payslipItemId: 'asc' },
    select: {
      payslipItemId: true,
      payslipItemMasterId: true,
      itemCategory: true,
      itemName: true,
      isTaxFree: true,
      isEntered: true,
      adjustedAmount: true,
      calculatedAmount: true,
      payslipItemMaster: { select: { itemCode: true } },
    },
  },
} satisfies Prisma.PayslipSelect;

export type SplitSheet = Prisma.PayslipGetPayload<{
  select: typeof GROUP_SELECT;
}> & { taxableGrossAmount: number; insurance: PayslipInsurance };

/** 같은 달 묶음의 장들, 기간 순 — 과세 지급액 · 4대보험 가입(장의 계약 목록)과 함께 */
export async function loadSplitGroup(
  db: Db,
  staffMemberId: number,
  periodStartDate: Date,
): Promise<SplitSheet[]> {
  const rows = await db.payslip.findMany({
    where: monthGroupWhere(staffMemberId, periodStartDate),
    orderBy: [{ periodStartDate: 'asc' }, { payslipId: 'asc' }],
    select: GROUP_SELECT,
  });
  const insuranceOf = await payslipInsuranceMany(db, rows);
  return rows.map((r) => ({
    ...r,
    taxableGrossAmount: taxableGrossOf(r.grossPayAmount, r.payslipItems),
    insurance: insuranceOf(r),
  }));
}

/** 나눌 수 있는 항목 하나 — 참여 장(그 공제 줄이 보이는 장)이 둘 이상일 때만 */
export interface SplitItem {
  payslipItemMasterId: number;
  itemCode: SplitItemCode;
  itemName: string;
  /** 참여 장, 기간 순 */
  payslipIds: number[];
}

/**
 * 그 장이 이 공제에 참여하는가 — 국민연금 · 건강보험 · 장기요양보험은 장의 계약 목록의 건강보험 · 국민연금 가입, 소득세 · 지방소득세는
 * 3.3% 를 끈 장(정직원 장은 늘 꺼짐). 지금 isItemCodeShown 과 같은 판정이다
 */
const participates = (s: SplitSheet, code: string) =>
  HEALTH_PENSION_SPLIT.includes(code)
    ? s.insurance.isHealthPensionInsured
    : !s.isWithholdingApplied;

const lineOf = (s: SplitSheet, code: string) =>
  s.payslipItems.find(
    (l) => l.itemCategory === 'BASIC' && l.payslipItemMaster.itemCode === code,
  );

/** 지금 나눠 넣을 수 있는 항목(SPLIT_ITEM_CODES 순서) */
export function splitItemsOf(group: readonly SplitSheet[]): SplitItem[] {
  return SPLIT_ITEM_CODES.flatMap((code) => {
    const sheets = group.filter(
      (s) => participates(s, code) && lineOf(s, code),
    );
    if (sheets.length < 2) {
      logger.debug(
        `split item skipped ${code} — participants ${sheets.length} of ${group.length} (staff=${group[0]?.staffMemberId})`,
      );
      return [];
    }
    const first = lineOf(sheets[0], code)!;
    return [
      {
        payslipItemMasterId: first.payslipItemMasterId,
        itemCode: code,
        itemName: first.itemName,
        payslipIds: sheets.map((s) => s.payslipId),
      },
    ];
  });
}

/**
 * 나누기 규칙(PAY-25) — 분모 D = 참여 장 과세 지급액 합. 끝전 장 R = 참여 장 가운데 기간이 가장 늦은 정직원 장(없으면 마지막 장).
 * R 이 아닌 장 = floor(total × 그 장 과세 지급액 ÷ D)(원 미만 버림), R = total − 나머지 합. D 가 0 이면 쓰지 않는다(부르는 쪽이 막는다).
 * 곱이 2^53 을 넘을 수 있어 정수(BigInt)로 셈한다.
 */
export function allocateSplit(
  total: number,
  sheets: readonly {
    payslipId: number;
    taxableGrossAmount: number;
    employmentType: EmploymentType;
  }[],
): { payslipId: number; amount: number; isRemainder: boolean }[] {
  const denominator = sheets.reduce((s, x) => s + x.taxableGrossAmount, 0);
  // 부르는 쪽이 막는다(참여 장 둘 이상 · 분모 0 은 422) — 여기까지 오면 버그다
  if (sheets.length === 0 || denominator <= 0)
    throw new Error(
      `allocateSplit: no sheets or non-positive denominator (${sheets.length}, ${denominator})`,
    );
  const remainder =
    [...sheets].reverse().find((s) => s.employmentType === 'FULL_TIME') ??
    sheets[sheets.length - 1];
  const shares = sheets.map((s) => ({
    payslipId: s.payslipId,
    isRemainder: s === remainder,
    amount:
      s === remainder
        ? 0
        : Number(
            (BigInt(total) * BigInt(s.taxableGrossAmount)) /
              BigInt(denominator),
          ),
  }));
  const rest = shares.reduce((s, x) => s + x.amount, 0);
  const r = shares.find((s) => s.isRemainder)!;
  r.amount = total - rest;
  return shares;
}

/** 이 항목의 참여 장과 그 과세 지급액 */
export const participantsOf = (group: readonly SplitSheet[], item: SplitItem) =>
  item.payslipIds.map((id) => group.find((s) => s.payslipId === id)!);

/** 그 장의 그 항목 공제 줄 */
export const splitLineOf = lineOf;

/**
 * 상세 `deductionSplit`(나눈 장만) — 지금 나눠 넣을 수 있는 항목과, 항목마다 참여 장이 모두 입력돼 있고 그 합을 지금 과세 지급액으로
 * 다시 나눈 몫과 장별 금액이 하나라도 다르면 `isStale`(막지 않고 안내만, 기본안). 분모가 0 인 항목은 보지 않는다
 */
export function deductionSplitOf(group: readonly SplitSheet[]): {
  items: SplitItem[];
  isStale: boolean;
} {
  const items = splitItemsOf(group);
  const isStale = items.some((item) => {
    const sheets = participantsOf(group, item);
    const lines = sheets.map((s) => lineOf(s, item.itemCode)!);
    if (lines.some((l) => !l.isEntered)) return false;
    if (sheets.reduce((s, x) => s + x.taxableGrossAmount, 0) <= 0) return false;
    const total = lines.reduce((s, l) => s + (amountOf(l) ?? 0), 0);
    return allocateSplit(total, sheets).some(
      (share, i) => share.amount !== (amountOf(lines[i]) ?? 0),
    );
  });
  return { items, isStale };
}

/** 발송 판정이 읽는 같은 달 장 칸 — 성공한 이메일 발송 이력이 있는가까지 */
const SEND_GROUP_SELECT = {
  payslipId: true,
  staffMemberId: true,
  status: true,
  periodStartDate: true,
  periodEndDate: true,
  employmentType: true,
  payslipDispatches: {
    where: { channel: 'EMAIL', status: 'SUCCEEDED' },
    take: 1,
    select: { payslipDispatchId: true },
  },
} satisfies Prisma.PayslipSelect;
export type SendGroupSheet = Prisma.PayslipGetPayload<{
  select: typeof SEND_GROUP_SELECT;
}>;

/** 직원 레코드들의 그 달(YYYY-MM) 장 모두, 기간 순 — 발송의 묶음 판정용 */
export function sendGroups(
  db: Db,
  staffMemberIds: readonly number[],
  month: string,
): Promise<SendGroupSheet[]> {
  return db.payslip.findMany({
    where: {
      staffMemberId: { in: [...staffMemberIds] },
      periodStartDate: monthRange(month),
    },
    orderBy: [{ periodStartDate: 'asc' }, { payslipId: 'asc' }],
    select: SEND_GROUP_SELECT,
  });
}

/** 처음 보냄 — 같은 달 묶음에 성공한 메일 발송 이력이 없는 장이 하나라도 있다(PAY-25) */
export const isFirstSend = (group: readonly SendGroupSheet[]) =>
  group.some((g) => g.payslipDispatches.length === 0);

/** 처음 보내는데 아직 확정 · 발송이 아닌 장 — 있으면 묶음을 보내지 않는다(422 · 실패 사유 SPLIT_SIBLING_NOT_CONFIRMED) */
export const unconfirmedSiblings = (group: readonly SendGroupSheet[]) =>
  isFirstSend(group)
    ? group.filter((g) => g.status !== 'CONFIRMED' && g.status !== 'SENT')
    : [];

/**
 * 이 장의 [발송](`POST /payslips/:id/send`, 확정 장)이 함께 보낼 장 — 발송 판정과 상세 `sendTogetherCount`(PAY-25, 결정 기록 18)가 같이 쓴다.
 * `pending` 이 비지 않으면 보내지 않는다(처음 보냄인데 확정 · 발송이 아닌 장, 422 SPLIT_SIBLING_NOT_CONFIRMED). `otherIds` 는 처음
 * 보냄이면 같은 달 다른 확정 장, 아니면 빈 배열(이 장만)
 */
export function sendTogether(
  group: readonly SendGroupSheet[],
  payslipId: number,
): { pending: SendGroupSheet[]; otherIds: number[] } {
  const pending = unconfirmedSiblings(group);
  return {
    pending,
    otherIds: isFirstSend(group)
      ? group
          .filter((g) => g.status === 'CONFIRMED' && g.payslipId !== payslipId)
          .map((g) => g.payslipId)
      : [],
  };
}

/**
 * 지금 이 장을 [발송]하면 메일이 나갈 장 수(이 장 포함, PAY-25 · 결정 기록 18) — 이 장이 확정이 아니거나 보낼 수 없으면(`pending`) 0, 아니면
 * 1 + 함께 보낼 장 수(`sendTogether`)
 */
export function sendTogetherCount(
  group: readonly SendGroupSheet[],
  payslipId: number,
): number {
  if (group.find((g) => g.payslipId === payslipId)?.status !== 'CONFIRMED')
    return 0;
  const { pending, otherIds } = sendTogether(group, payslipId);
  return pending.length > 0 ? 0 : 1 + otherIds.length;
}

/** 「같은 달 정직원 명세서(12/7 ~ 12/31)를 먼저 확정해 주세요.」 — 여럿이면 형태 · 기간을 「 · 」로 잇는다 */
export const siblingNotConfirmedMessage = (
  pending: readonly {
    periodStartDate: Date;
    periodEndDate: Date;
    employmentType: EmploymentType;
  }[],
) =>
  `같은 달 ${pending
    .map(
      (g) =>
        `${EMPLOYMENT_LABEL[g.employmentType]} 명세서(${rangeText(g.periodStartDate, g.periodEndDate)})`,
    )
    .join(' · ')}를 먼저 확정해 주세요.`;

/** 메일 · 알림 변수 「급여월」 — 나눈 장은 장 이름(「12월 · 파트타이머(12/1 ~ 12/6)」), 아니면 「12월」(PAY-25) */
export const payMonthLabel = (p: {
  periodStartDate: Date;
  periodEndDate: Date;
  employmentType: EmploymentType;
}) =>
  isSplitPeriod(p.periodStartDate, p.periodEndDate)
    ? splitLabel(p.periodStartDate, p.periodEndDate, p.employmentType)
    : `${p.periodStartDate.getUTCMonth() + 1}월`;

/**
 * 이미 나눈 묶음에 「출퇴근으로 다시 계산」이 장을 새로 만들거나 맞닿은 장을 늘리면(결정 기록 16) 같은 달 다른 작성 중 · 검토 중 장의 나눈 장 사유(「기간 중 계약 변경」)
 * 기간 목록도 새 기간으로 맞춘다(PAY-25) — 확정 · 발송 장은 그대로. 확인 표시 · 이력은 건드리지 않는다
 */
export async function refreshSplitDetails(
  db: Db,
  staffMemberId: number,
  periodStartDate: Date,
  exceptPayslipId: number,
  ranges: readonly SplitRange[],
): Promise<void> {
  const reasons = await db.payslipReviewReason.findMany({
    where: {
      reviewReason: 'CONTRACT_CHANGED',
      payslip: {
        ...monthGroupWhere(staffMemberId, periodStartDate),
        payslipId: { not: exceptPayslipId },
        status: { in: [...EDITABLE] },
      },
    },
    select: { payslipReviewReasonId: true, detail: true },
  });
  for (const r of reasons) {
    const detail = r.detail === null ? null : withSplitRanges(r.detail, ranges);
    if (detail === null) {
      // 나눈 장 사유 글자가 아니다(옛 글자 · 손으로 고친 사유) — 바꾸지 않고 남긴다
      logger.warn(
        `split detail not refreshed reason=${r.payslipReviewReasonId} (not a split-sheet detail)`,
      );
      continue;
    }
    if (detail === r.detail) continue;
    await db.payslipReviewReason.update({
      where: { payslipReviewReasonId: r.payslipReviewReasonId },
      data: { detail },
    });
  }
}
