import { BadRequestException } from '@nestjs/common';
import { StoreAmenityValue, Weekday } from '@prisma/client';
import { DB_ENUMS } from '../enums/db-enums.generated';

/**
 * 점포 운영정보(2026-12-02, spec-store 제안 S-STRINF · S-MNRZOM) — 영업시간 · 브레이크 타임 · 편의시설의 규칙과 이력 문구.
 * DB 를 모르는 계산만 둔다. 저장은 StoreManagementService 가 한다.
 */

/** 월~일. DB enum weekday 의 순서와 같다(3팀 근무 요일과 같은 타입). */
export const WEEKDAYS = Object.values(Weekday);
/** 편의시설 17개 — DB enum store_amenity 의 순서. 화면 · 이력은 이 순서로 보인다. */
export const STORE_AMENITIES = Object.values(StoreAmenityValue);

/**
 * 서브 이미지 상한. DB 도 CHECK(서브 순서 1~9)와 EXCLUDE(지우지 않은 서브끼리 순서 고유)로 9장을 넘지 못하게 하지만, 그 위반은
 * 500 이 되므로 409 문구를 주려고 앱이 먼저 센다. 바꾸면 store_image_files_display_order_range 도 새 마이그레이션으로 바꾼다.
 */
export const STORE_SUB_IMAGE_MAX = 9;

/** 10분 단위 HH:MM, 00:00~23:50(24:00 없음). 자정을 넘기는 영업은 closesNextDay 와 시작보다 이른 끝 시각으로, 브레이크는 끝 < 시작으로 받는다. */
export const TEN_MINUTE_TIME = /^([01][0-9]|2[0-3]):[0-5]0$/;

/** 브레이크 타임 묶음 — 평일(월~금) · 주말(토 · 일). 요청은 묶음 값 하나, 저장은 그 요일 행마다 같은 값이다. */
const BREAK_GROUPS = {
  weekday: { label: '평일', days: ['MON', 'TUE', 'WED', 'THU', 'FRI'] },
  weekend: { label: '주말', days: ['SAT', 'SUN'] },
} as const satisfies Record<string, { label: string; days: Weekday[] }>;
export type BreakGroup = keyof typeof BREAK_GROUPS;
const GROUP_KEYS = Object.keys(BREAK_GROUPS) as BreakGroup[];

const DAY_LABELS = {
  MON: '월',
  TUE: '화',
  WED: '수',
  THU: '목',
  FRI: '금',
  SAT: '토',
  SUN: '일',
} satisfies Record<Weekday, string>;

export type BusinessHourInput = {
  dayOfWeek: Weekday;
  isRegularHoliday: boolean;
  openTime?: string | null;
  closeTime?: string | null;
  /** 24시간 영업 — 시각은 비운다. 생략하면 false */
  isOpen24Hours?: boolean;
  /** 익일 마감 — 끝 시각이 다음 날이다. 생략하면 false */
  closesNextDay?: boolean;
};
export type BreakTime = { startTime: string; endTime: string };
export type BreakTimesInput = Partial<Record<BreakGroup, BreakTime | null>>;

/** 저장할(또는 저장된) 요일 한 행. 시각은 HH:MM 글자다. */
export type BusinessHourPlan = {
  dayOfWeek: Weekday;
  isRegularHoliday: boolean;
  openTime: string | null;
  closeTime: string | null;
  isOpen24Hours: boolean;
  closesNextDay: boolean;
  breakStartTime: string | null;
  breakEndTime: string | null;
};

/**
 * 요청의 영업시간 · 브레이크 타임을 요일 행으로 만든다. 어기면 400 이다.
 * - 영업시간은 보내지 않거나(빈 목록 — 행 없음) 월~일 일곱 요일을 함께 보낸다.
 * - 정기 휴무 요일도 시각을 받는다. 시작 · 끝은 함께, 끝은 시작보다 뒤(같은 날 안)다 — 익일 마감이면 시작보다 이르다.
 * - 24시간 영업(isOpen24Hours)은 시각 없이, 익일 마감(closesNextDay)은 끝이 시작보다 이른 시각으로 받는다. 둘은 함께
 *   지정하지 못하고, 익일 마감의 끝 = 시작은 24시간 영업으로 넣게 한다(2026-12-10 front 요청).
 * - 전날 익일 마감이 오늘 영업 시작보다 늦으면 받지 않는다(일요일 → 월요일 포함). 오늘이 24시간이거나 시각이 없으면 보지 않는다.
 * - 브레이크 타임은 묶음마다 하나 — 그 묶음 요일 행마다(휴무 요일 포함) 같은 값을 넣는다. 묶음에서 영업하는 요일(시각이 있거나
 *   24시간)마다 영업시간 안이어야 하고, 그런 요일이 하나도 없으면 받지 않는다. 익일 마감 요일은 자정 뒤 구간도 영업시간이고,
 *   24시간 요일은 어느 시각이든 된다. 끝이 시작보다 이른 브레이크는 자정을 넘는 것으로 보고, 묶음의 영업 요일이 모두 익일 마감이거나
 *   24시간일 때만 받는다(2026-12-10 사용자 결정). 24시간 요일의 자정을 넘는 브레이크는 끝부분이 다음 날 새벽이라, 다음 날이
 *   24시간이거나 00:00 에 열어 그 끝까지 영업해야 한다(00:00 에 끝나면 보지 않는다). 시작 = 끝은 받지 않는다.
 */
export function planBusinessHours(
  hours: BusinessHourInput[],
  breakTimes: BreakTimesInput,
): BusinessHourPlan[] {
  const byDay = new Map(hours.map((h) => [h.dayOfWeek, h]));
  if (hours.length && (hours.length !== 7 || byDay.size !== 7))
    throw new BadRequestException(
      '영업시간은 월~일 일곱 요일을 함께 보냅니다.',
    );

  const rows: BusinessHourPlan[] = hours.length
    ? WEEKDAYS.map((day) => {
        const h = byDay.get(day)!;
        const openTime = h.openTime ?? null;
        const closeTime = h.closeTime ?? null;
        const isOpen24Hours = h.isOpen24Hours ?? false;
        const closesNextDay = h.closesNextDay ?? false;
        if (isOpen24Hours && closesNextDay)
          throw new BadRequestException(
            '24시간 영업과 익일 마감은 함께 지정할 수 없습니다.',
          );
        if (isOpen24Hours && (openTime !== null || closeTime !== null))
          throw new BadRequestException('24시간 영업은 시각을 넣지 않습니다.');
        if ((openTime === null) !== (closeTime === null))
          throw new BadRequestException(
            '영업 시작 · 끝 시각은 함께 넣거나 함께 비웁니다.',
          );
        if (closesNextDay) {
          if (openTime === null)
            throw new BadRequestException(
              '익일 마감은 영업 시작 · 끝 시각을 함께 넣습니다.',
            );
          if (closeTime === openTime)
            throw new BadRequestException(
              '시작과 끝이 같습니다. 24시간 영업이면 00:00 ~ 00:00 으로 입력해 주세요.',
            );
          if (closeTime! > openTime)
            throw new BadRequestException(
              '익일 마감이면 끝 시각이 시작보다 일러야 합니다.',
            );
        } else if (openTime !== null && closeTime! <= openTime)
          throw new BadRequestException(
            '영업 끝 시각은 시작보다 뒤여야 합니다. 다음 날 새벽에 마감하면 익일 마감으로 보냅니다.',
          );
        return {
          dayOfWeek: day,
          isRegularHoliday: h.isRegularHoliday,
          openTime,
          closeTime,
          isOpen24Hours,
          closesNextDay,
          breakStartTime: null,
          breakEndTime: null,
        };
      })
    : [];

  // 전날 익일 마감이 오늘 영업 시작을 넘으면 안 된다 — 같은 시각은 된다(일요일 다음은 월요일).
  rows.forEach((today, i) => {
    const before = rows[(i + rows.length - 1) % rows.length];
    if (
      before.closesNextDay &&
      today.openTime !== null &&
      before.closeTime! > today.openTime
    )
      throw new BadRequestException(
        `${DAY_LABELS[before.dayOfWeek]}요일 마감(익일 ${before.closeTime})이 ${DAY_LABELS[today.dayOfWeek]}요일 영업 시작보다 늦습니다.`,
      );
  });

  for (const key of GROUP_KEYS) {
    const value = breakTimes[key];
    if (!value) continue;
    const { label, days } = BREAK_GROUPS[key];
    if (value.endTime === value.startTime)
      throw new BadRequestException(
        `${label} 브레이크 타임의 시작과 끝이 같습니다.`,
      );
    const crossesMidnight = value.endTime < value.startTime;
    const group = rows.filter((r) =>
      (days as readonly Weekday[]).includes(r.dayOfWeek),
    );
    const open = group.filter((r) => r.openTime !== null || r.isOpen24Hours);
    if (!open.length)
      throw new BadRequestException(
        `${label} 브레이크 타임을 넣으려면 그 요일들의 영업시간이 필요합니다.`,
      );
    if (
      crossesMidnight &&
      open.some((r) => !r.isOpen24Hours && !r.closesNextDay)
    )
      throw new BadRequestException(
        `${label} 브레이크 타임의 끝은 시작보다 뒤여야 합니다. 자정을 넘는 브레이크 타임은 익일 마감 · 24시간 영업 요일에만 넣습니다.`,
      );
    if (open.some((r) => !breakFits(r, value)))
      throw new BadRequestException(
        `${label} 브레이크 타임은 그 요일 영업시간 안이어야 합니다.`,
      );
    // 24시간 요일의 자정을 넘는 브레이크는 끝부분이 다음 날 새벽이다 — 다음 날이 24시간이거나 00:00 에 열어 끝까지
    // 영업해야 한다(익일 마감 요일은 자기 자정 뒤 구간이라 breakFits 가 이미 봤다). 일요일 다음은 월요일. 끝이 00:00 이면
    // 자정에 끝나 다음 날에 걸치지 않으므로 보지 않는다 — 하루 끝까지 쉬는 브레이크는 00:00 으로만 쓸 수 있다(23:50 이 마지막 칸).
    if (
      crossesMidnight &&
      value.endTime !== '00:00' &&
      open.some((r) => {
        if (!r.isOpen24Hours) return false;
        const next = rows[(rows.indexOf(r) + 1) % rows.length];
        return !(
          next.isOpen24Hours ||
          (next.openTime === '00:00' && next.closeTime! >= value.endTime)
        );
      })
    )
      throw new BadRequestException(
        `${label} 브레이크 타임의 끝(익일 ${value.endTime})이 다음 날 영업시간 밖입니다.`,
      );
    for (const r of group) {
      r.breakStartTime = value.startTime;
      r.breakEndTime = value.endTime;
    }
  }
  return rows;
}

/**
 * 브레이크 타임이 그 요일 영업시간 안인가. 24시간이면 늘 그렇다. 익일 마감은 저녁 구간(시작 ~ 자정)과 자정 뒤 구간(자정 ~ 끝)
 * 두 토막이다 — 같은 날 브레이크(시작 < 끝)는 둘 중 한 토막 안에, 자정을 넘는 브레이크(끝 < 시작)는 시작이 저녁 구간 · 끝이
 * 자정 뒤 구간에 들면 된다. 같은 날 마감 요일에 자정을 넘는 브레이크는 부르기 전에 막는다.
 */
function breakFits(row: BusinessHourPlan, value: BreakTime): boolean {
  if (row.isOpen24Hours) return true;
  const open = row.openTime!;
  const close = row.closeTime!;
  if (row.closesNextDay)
    return value.endTime < value.startTime
      ? value.startTime >= open && value.endTime <= close
      : value.startTime >= open || value.endTime <= close;
  return value.startTime >= open && value.endTime <= close;
}

/**
 * 상세의 묶음 브레이크 타임. 묶음 요일이 모두 같은 값을 가질 때만 그 값이고, 아니면 null 이다 — api 는 늘 같은 값을 넣으므로
 * 다를 수 있는 것은 DB 를 직접 고친 경우뿐이고, 그때도 요일마다의 값은 businessHours 행에 있다.
 */
export function breakTimesOf(
  rows: BusinessHourPlan[],
): Record<BreakGroup, BreakTime | null> {
  const result = {} as Record<BreakGroup, BreakTime | null>;
  for (const key of GROUP_KEYS) {
    const days: readonly Weekday[] = BREAK_GROUPS[key].days;
    const group = rows.filter((r) => days.includes(r.dayOfWeek));
    const [first] = group;
    const same =
      group.length === days.length &&
      first.breakStartTime !== null &&
      group.every(
        (r) =>
          r.breakStartTime === first.breakStartTime &&
          r.breakEndTime === first.breakEndTime,
      );
    result[key] = same
      ? { startTime: first.breakStartTime!, endTime: first.breakEndTime! }
      : null;
  }
  return result;
}

/** 영업시간 이력 문구. @example 월 09:00~18:00 / … / 금 18:00~익일 02:00 / 토 정기휴무 24시간 / 일 정기휴무 */
export function businessHoursText(rows: BusinessHourPlan[]): string | null {
  if (!rows.length) return null;
  return rows
    .map((r) => {
      const parts = [DAY_LABELS[r.dayOfWeek]];
      if (r.isRegularHoliday) parts.push('정기휴무');
      if (r.isOpen24Hours) parts.push('24시간');
      else if (r.openTime)
        parts.push(
          `${r.openTime}~${r.closesNextDay ? '익일 ' : ''}${r.closeTime}`,
        );
      else if (!r.isRegularHoliday) parts.push('-');
      return parts.join(' ');
    })
    .join(' / ');
}

/**
 * 브레이크 타임 이력 문구 — 묶음 값. 둘 다 없으면 null. @example 평일 15:00~16:00 / 주말 -
 * 묶음 안 요일 값이 서로 다르면(DB 를 직접 고친 경우) 그 묶음은 요일마다 적는다 — 묶음 값이 null 이라 화면이 null 로 다시
 * 보내 지워질 때, 「-」만 남기면 무엇이 지워졌는지 이력에 남지 않는다. @example 평일 (월 15:00~16:00 · 화 - · …) / 주말 -
 */
export function breakTimesText(rows: BusinessHourPlan[]): string | null {
  if (rows.every((r) => !r.breakStartTime)) return null;
  const groups = breakTimesOf(rows);
  const range = (start: string | null, end: string | null) =>
    start ? `${start}~${end! < start ? '익일 ' : ''}${end}` : '-';
  return GROUP_KEYS.map((k) => {
    const { label, days } = BREAK_GROUPS[k];
    const g = groups[k];
    if (g) return `${label} ${range(g.startTime, g.endTime)}`;
    const group = rows.filter((r) =>
      (days as readonly Weekday[]).includes(r.dayOfWeek),
    );
    if (group.every((r) => !r.breakStartTime)) return `${label} -`;
    const perDay = group
      .map(
        (r) =>
          `${DAY_LABELS[r.dayOfWeek]} ${range(r.breakStartTime, r.breakEndTime)}`,
      )
      .join(' · ');
    return `${label} (${perDay})`;
  }).join(' / ');
}

/** enum 순서로 정렬한 편의시설. */
export function sortAmenities(list: StoreAmenityValue[]): StoreAmenityValue[] {
  return [...list].sort(
    (a, b) => STORE_AMENITIES.indexOf(a) - STORE_AMENITIES.indexOf(b),
  );
}

const AMENITY_LABELS = new Map(DB_ENUMS.StoreAmenity);

/** 편의시설 이력 문구 — enum 순서 · 한글. 없으면 null. @example 주차 · 무선 인터넷 */
export function amenitiesText(list: StoreAmenityValue[]): string | null {
  if (!list.length) return null;
  return sortAmenities(list)
    .map((a) => AMENITY_LABELS.get(a) ?? a)
    .join(' · ');
}

/** HH:MM → TIME 칸 값. DB 세션이 UTC 라 1970-01-01 UTC 의 시각으로 보낸다(근로계약 근무 시각과 같다). */
export const toTime = (hm: string): Date =>
  new Date(`1970-01-01T${hm}:00.000Z`);

/** TIME 칸 값 → HH:MM */
export const hhmmOf = (time: Date | null): string | null =>
  time ? time.toISOString().slice(11, 16) : null;
