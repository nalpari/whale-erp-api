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

/** 10분 단위 HH:MM, 00:00~23:50. 자정을 넘기는 영업은 아직 정하지 않아 받지 않는다. */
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
};
export type BreakTime = { startTime: string; endTime: string };
export type BreakTimesInput = Partial<Record<BreakGroup, BreakTime | null>>;

/** 저장할(또는 저장된) 요일 한 행. 시각은 HH:MM 글자다. */
export type BusinessHourPlan = {
  dayOfWeek: Weekday;
  isRegularHoliday: boolean;
  openTime: string | null;
  closeTime: string | null;
  breakStartTime: string | null;
  breakEndTime: string | null;
};

/**
 * 요청의 영업시간 · 브레이크 타임을 요일 행으로 만든다. 어기면 400 이다.
 * - 영업시간은 보내지 않거나(빈 목록 — 행 없음) 월~일 일곱 요일을 함께 보낸다.
 * - 정기 휴무 요일도 시각을 받는다. 시작 · 끝은 함께, 끝은 시작보다 뒤(같은 날 안)다.
 * - 브레이크 타임은 묶음마다 하나 — 그 묶음 요일 행마다(휴무 요일 포함) 같은 값을 넣는다. 묶음에서 시각이 있는 요일마다
 *   영업시간 안이어야 하고, 시각이 있는 요일이 하나도 없으면 받지 않는다.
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
        if ((openTime === null) !== (closeTime === null))
          throw new BadRequestException(
            '영업 시작 · 끝 시각은 함께 넣거나 함께 비웁니다.',
          );
        if (openTime !== null && closeTime! <= openTime)
          throw new BadRequestException(
            '영업 끝 시각은 시작보다 뒤여야 합니다. 자정을 넘기는 영업은 아직 받지 않습니다.',
          );
        return {
          dayOfWeek: day,
          isRegularHoliday: h.isRegularHoliday,
          openTime,
          closeTime,
          breakStartTime: null,
          breakEndTime: null,
        };
      })
    : [];

  for (const key of GROUP_KEYS) {
    const value = breakTimes[key];
    if (!value) continue;
    const { label, days } = BREAK_GROUPS[key];
    if (value.endTime <= value.startTime)
      throw new BadRequestException(
        `${label} 브레이크 타임의 끝은 시작보다 뒤여야 합니다.`,
      );
    const group = rows.filter((r) =>
      (days as readonly Weekday[]).includes(r.dayOfWeek),
    );
    const open = group.filter((r) => r.openTime !== null);
    if (!open.length)
      throw new BadRequestException(
        `${label} 브레이크 타임을 넣으려면 그 요일들의 영업시간이 필요합니다.`,
      );
    if (
      open.some(
        (r) => value.startTime < r.openTime! || value.endTime > r.closeTime!,
      )
    )
      throw new BadRequestException(
        `${label} 브레이크 타임은 그 요일 영업시간 안이어야 합니다.`,
      );
    for (const r of group) {
      r.breakStartTime = value.startTime;
      r.breakEndTime = value.endTime;
    }
  }
  return rows;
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

/** 영업시간 이력 문구. @example 월 09:00~18:00 / … / 토 정기휴무 09:00~18:00 / 일 정기휴무 */
export function businessHoursText(rows: BusinessHourPlan[]): string | null {
  if (!rows.length) return null;
  return rows
    .map((r) => {
      const parts = [DAY_LABELS[r.dayOfWeek]];
      if (r.isRegularHoliday) parts.push('정기휴무');
      if (r.openTime) parts.push(`${r.openTime}~${r.closeTime}`);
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
    start ? `${start}~${end}` : '-';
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
