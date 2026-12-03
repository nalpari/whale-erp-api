import type { Weekday } from '@prisma/client';

// 근무일(@db.Date 모양, UTC 자정)과 시각(HH:mm)은 한국 시각이다. 근무스케줄 칸(timestamptz)은 그 순간으로 저장한다.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MINUTES = 24 * 60;

/** 시작 HH:mm — 30분 단위(00분 · 30분)만(2026-10-21 재영) */
export const START_TIME_PATTERN = /^([01][0-9]|2[0-3]):[03]0$/;
/** 종료 HH:mm — 30분 단위, 24:00 도 받는다(그날 자정까지) */
export const END_TIME_PATTERN = /^(([01][0-9]|2[0-3]):[03]0|24:00)$/;

const minutesOf = (hhmm: string) =>
  Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export type Span = { startAt: Date; endAt: Date };

/**
 * 근무일 + 시작 · 종료를 순간 둘로 바꾼다. 종료가 시작보다 이르면 다음 날이다(자정 넘김, 2026-10-21 재영 결정 1).
 * 길이가 24시간이면(시작 = 종료, 00:00~24:00) null — 한 건은 24시간보다 짧다.
 */
export function toSpan(
  workDate: Date,
  startTime: string,
  endTime: string,
): Span | null {
  const start = minutesOf(startTime);
  let end = minutesOf(endTime);
  if (end <= start) end += DAY_MINUTES;
  if (end - start >= DAY_MINUTES) return null;
  const base = workDate.getTime() - KST_OFFSET_MS;
  return {
    startAt: new Date(base + start * MINUTE_MS),
    endAt: new Date(base + end * MINUTE_MS),
  };
}

/** 근무일 — 시작 일시의 한국 날짜(결정 1). 계약 기간 · 퇴직일 · 주 집계 · 월 달력이 모두 이것을 쓴다. */
export function workDateOf(startAt: Date): Date {
  const shifted = new Date(startAt.getTime() + KST_OFFSET_MS);
  return new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
    ),
  );
}

/** 달 YYYY-MM 의 근무일 범위 — 그 달 1일 한국 0시부터 다음 달 1일 한국 0시 전까지에 시작한 근무(직원 앱 월 달력, #205) */
export function monthSpan(month: string): { from: Date; to: Date } {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  return {
    from: new Date(Date.UTC(year, index, 1) - KST_OFFSET_MS),
    to: new Date(Date.UTC(year, index + 1, 1) - KST_OFFSET_MS),
  };
}

/** 순간을 한국 시각 HH:mm 로. 자정에 끝나면 00:00 이다(화면은 종료가 시작보다 이르면 다음 날로 읽는다). */
export function kstTimeOf(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(11, 16);
}

/** 휴게는 0 이상, 근무 길이보다 짧다. */
export function breakFits(span: Span, breakMinutes: number): boolean {
  return (
    breakMinutes < (span.endAt.getTime() - span.startAt.getTime()) / MINUTE_MS
  );
}

const WEEKDAYS: Weekday[] = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

/** 근무일의 요일 — 계약 근무일(contract_work_days)을 찾는다. */
export function weekdayOf(workDate: Date): Weekday {
  return WEEKDAYS[workDate.getUTCDay()];
}

/** @db.Time 값(1970-01-01 의 그 시각, UTC 로 온다)을 HH:mm 로. */
const timeOf = (t: Date) => t.toISOString().slice(11, 16);

/**
 * 계약의 그 요일 근무시간을 근무스케줄 기본값으로. 휴게 시작 · 종료는 길이(분)로 바꾼다(결정 4). 계약 근무시간은 같은 날
 * 안이라(종업이 시업보다 뒤) 자정 넘김이 없다.
 */
export function defaultsOf(day: {
  startTime: Date;
  endTime: Date;
  breakStartTime: Date | null;
  breakEndTime: Date | null;
}): { startTime: string; endTime: string; breakMinutes: number } {
  const breakMinutes =
    day.breakStartTime && day.breakEndTime
      ? (day.breakEndTime.getTime() - day.breakStartTime.getTime()) / MINUTE_MS
      : 0;
  return {
    startTime: timeOf(day.startTime),
    endTime: timeOf(day.endTime),
    breakMinutes,
  };
}

/** 하루를 나눈 30분 칸 수(00:00~24:00) */
export const SLOTS_PER_DAY = 48;
const SLOT_MS = 30 * MINUTE_MS;

/**
 * 하루(한국 00:00~24:00)의 30분 칸마다 근무 중인 인원. 칸 [t, t+30분) 과 근무가 겹치면 센다 — 그날 밖은 잘라 낸다. 그래서
 * 전날 시작해 자정을 넘어온 근무를 넘기면 새벽 칸에 들어간다(Q4, 2026-10-21 재영). 시각이 30분 단위라 칸 경계에 맞는다.
 */
export function coverageOf(workDate: Date, spans: Span[]): number[] {
  const dayStart = workDate.getTime() - KST_OFFSET_MS;
  const slots = new Array<number>(SLOTS_PER_DAY).fill(0);
  for (const { startAt, endAt } of spans) {
    const from = Math.max(
      0,
      Math.floor((startAt.getTime() - dayStart) / SLOT_MS),
    );
    const to = Math.min(
      SLOTS_PER_DAY,
      Math.ceil((endAt.getTime() - dayStart) / SLOT_MS),
    );
    for (let i = from; i < to; i += 1) slots[i] += 1;
  }
  return slots;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const ymdOf = (date: Date) => date.toISOString().slice(0, 10);

/** 기간 안 계약 하나의 구간 — 날짜는 YYYY-MM-DD(둘 다 포함) */
export type ContractSpan<C> = { fromDate: string; toDate: string; contract: C };

/**
 * 기간(from ~ to)의 날마다 그날을 덮는 계약을 골라, 같은 계약이 이어지는 날을 한 구간으로 묶는다(WHALEERP-787, 2026-12-03 재영).
 * 계약 하나는 시작일 ~ 끝(종료일, 종료된 계약은 종료 처리한 날 — 없으면 끝없음)을 덮고, 둘이 덮으면 시작일이 늦은 것(같으면 id
 * 가 큰 것)이다 — 한 건 등록의 계약 고르기(staffFor)와 같다. 퇴직일 뒤 · 덮는 계약이 없는 날은 구간에 들지 않는다.
 */
export function contractSpans<
  C extends { contractId: number; startDate: Date; endDate: Date | null },
>(
  contracts: C[],
  from: Date,
  to: Date,
  retiredDate: Date | null,
): ContractSpan<C>[] {
  const spans: ContractSpan<C>[] = [];
  for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) {
    const day = new Date(t);
    const covering =
      retiredDate && retiredDate < day
        ? undefined
        : contracts
            .filter(
              (c) => c.startDate <= day && (!c.endDate || c.endDate >= day),
            )
            .sort(
              (a, b) =>
                b.startDate.getTime() - a.startDate.getTime() ||
                b.contractId - a.contractId,
            )[0];
    const last = spans.at(-1);
    if (!covering) continue;
    const ymd = ymdOf(day);
    if (
      last?.contract === covering &&
      ymdOf(new Date(t - DAY_MS)) === last.toDate
    )
      last.toDate = ymd;
    else spans.push({ fromDate: ymd, toDate: ymd, contract: covering });
  }
  return spans;
}
