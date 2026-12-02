import { BadRequestException } from '@nestjs/common';
import {
  amenitiesText,
  type BusinessHourInput,
  breakTimesOf,
  breakTimesText,
  businessHoursText,
  hhmmOf,
  planBusinessHours,
  sortAmenities,
  toTime,
} from './store-operation-info';

/** 일곱 요일 모두 09:00~18:00, 휴무 없음 */
const week = (
  patch: Partial<Record<string, Partial<BusinessHourInput>>> = {},
): BusinessHourInput[] =>
  (['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const).map((d) => ({
    dayOfWeek: d,
    isRegularHoliday: false,
    openTime: '09:00',
    closeTime: '18:00',
    ...patch[d],
  }));

const message = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).message;
  }
  throw new Error('던지지 않았다');
};

describe('store-operation-info', () => {
  describe('planBusinessHours', () => {
    it('영업시간을 보내지 않으면 행이 없다', () => {
      expect(planBusinessHours([], {})).toEqual([]);
    });

    it('일곱 요일을 월~일 순서로 돌려준다 — 보낸 순서와 상관없다', () => {
      const rows = planBusinessHours([...week()].reverse(), {});
      expect(rows.map((r) => r.dayOfWeek)).toEqual([
        'MON',
        'TUE',
        'WED',
        'THU',
        'FRI',
        'SAT',
        'SUN',
      ]);
      expect(rows[0]).toEqual({
        dayOfWeek: 'MON',
        isRegularHoliday: false,
        openTime: '09:00',
        closeTime: '18:00',
        breakStartTime: null,
        breakEndTime: null,
      });
    });

    it('일곱 요일이 아니거나 요일이 겹치면 400', () => {
      expect(message(() => planBusinessHours(week().slice(0, 6), {}))).toBe(
        '영업시간은 월~일 일곱 요일을 함께 보냅니다.',
      );
      const dup = week();
      dup[6] = { ...dup[6], dayOfWeek: 'MON' };
      expect(message(() => planBusinessHours(dup, {}))).toBe(
        '영업시간은 월~일 일곱 요일을 함께 보냅니다.',
      );
    });

    it('정기 휴무 요일도 시각을 받고, 시각 없는 요일도 된다', () => {
      const rows = planBusinessHours(
        week({
          SAT: { isRegularHoliday: true },
          SUN: { isRegularHoliday: true, openTime: null, closeTime: null },
        }),
        {},
      );
      expect(rows[5]).toMatchObject({
        isRegularHoliday: true,
        openTime: '09:00',
        closeTime: '18:00',
      });
      expect(rows[6]).toMatchObject({
        isRegularHoliday: true,
        openTime: null,
        closeTime: null,
      });
    });

    it('시작 · 끝은 함께 넣는다', () => {
      expect(
        message(() =>
          planBusinessHours(week({ TUE: { closeTime: null } }), {}),
        ),
      ).toBe('영업 시작 · 끝 시각은 함께 넣거나 함께 비웁니다.');
    });

    it('끝은 시작보다 뒤 — 같거나 자정을 넘기면 400', () => {
      for (const closeTime of ['09:00', '02:00'])
        expect(
          message(() => planBusinessHours(week({ WED: { closeTime } }), {})),
        ).toBe(
          '영업 끝 시각은 시작보다 뒤여야 합니다. 자정을 넘기는 영업은 아직 받지 않습니다.',
        );
    });

    it('브레이크 타임은 묶음(평일 월~금 · 주말 토 · 일) 요일 행마다 같은 값으로 들어간다 — 휴무 요일도', () => {
      const rows = planBusinessHours(
        week({ FRI: { isRegularHoliday: true } }),
        {
          weekday: { startTime: '15:00', endTime: '16:30' },
          weekend: { startTime: '14:00', endTime: '15:00' },
        },
      );
      expect(
        rows.map((r) => [r.dayOfWeek, r.breakStartTime, r.breakEndTime]),
      ).toEqual([
        ['MON', '15:00', '16:30'],
        ['TUE', '15:00', '16:30'],
        ['WED', '15:00', '16:30'],
        ['THU', '15:00', '16:30'],
        ['FRI', '15:00', '16:30'],
        ['SAT', '14:00', '15:00'],
        ['SUN', '14:00', '15:00'],
      ]);
    });

    it('브레이크 타임은 끝이 시작보다 뒤여야 한다', () => {
      expect(
        message(() =>
          planBusinessHours(week(), {
            weekday: { startTime: '15:00', endTime: '15:00' },
          }),
        ),
      ).toBe('평일 브레이크 타임의 끝은 시작보다 뒤여야 합니다.');
    });

    it('브레이크 타임은 그 묶음에서 시각이 있는 요일마다 영업시간 안이어야 한다', () => {
      expect(
        message(() =>
          planBusinessHours(week({ SUN: { openTime: '12:00' } }), {
            weekend: { startTime: '11:00', endTime: '12:00' },
          }),
        ),
      ).toBe('주말 브레이크 타임은 그 요일 영업시간 안이어야 합니다.');
      // 영업시간 경계와 같아도 된다
      expect(() =>
        planBusinessHours(week(), {
          weekday: { startTime: '09:00', endTime: '18:00' },
        }),
      ).not.toThrow();
    });

    // 시작만 보는 테스트로는 「끝 > 영업 끝」 검사가 빠져도 모른다 — 요일마다 영업 끝이 달라 한 요일만 넘는 경우.
    it('브레이크 끝이 그 묶음 어느 요일의 영업 끝을 넘으면 400', () => {
      expect(
        message(() =>
          planBusinessHours(week({ SAT: { closeTime: '15:00' } }), {
            weekend: { startTime: '14:00', endTime: '16:00' },
          }),
        ),
      ).toBe('주말 브레이크 타임은 그 요일 영업시간 안이어야 합니다.');
    });

    it('묶음 안 시각 없는 요일 행에도 브레이크 값이 들어간다 — 상세는 묶음 값(breakTimes)으로 그린다', () => {
      const rows = planBusinessHours(
        week({ WED: { openTime: null, closeTime: null } }),
        { weekday: { startTime: '15:00', endTime: '16:00' } },
      );
      expect(rows[2]).toMatchObject({
        dayOfWeek: 'WED',
        openTime: null,
        breakStartTime: '15:00',
        breakEndTime: '16:00',
      });
    });

    it('하루의 마지막 칸 23:40~23:50 과 00:00 시작을 받는다', () => {
      const allDay = { openTime: '00:00', closeTime: '23:50' };
      const rows = planBusinessHours(week({ SAT: allDay, SUN: allDay }), {
        weekend: { startTime: '23:40', endTime: '23:50' },
      });
      expect(rows[5]).toMatchObject({
        openTime: '00:00',
        closeTime: '23:50',
        breakStartTime: '23:40',
      });
    });

    it('묶음에 시각이 있는 요일이 하나도 없으면 브레이크 타임을 받지 않는다', () => {
      const closed = { openTime: null, closeTime: null };
      expect(
        message(() =>
          planBusinessHours(week({ SAT: closed, SUN: closed }), {
            weekend: { startTime: '14:00', endTime: '15:00' },
          }),
        ),
      ).toBe(
        '주말 브레이크 타임을 넣으려면 그 요일들의 영업시간이 필요합니다.',
      );
      expect(
        message(() =>
          planBusinessHours([], {
            weekday: { startTime: '14:00', endTime: '15:00' },
          }),
        ),
      ).toBe(
        '평일 브레이크 타임을 넣으려면 그 요일들의 영업시간이 필요합니다.',
      );
    });
  });

  describe('breakTimesOf — 상세의 묶음 값', () => {
    it('묶음 요일이 모두 같은 값이면 그 값, 없으면 null', () => {
      const rows = planBusinessHours(week(), {
        weekday: { startTime: '15:00', endTime: '16:00' },
      });
      expect(breakTimesOf(rows)).toEqual({
        weekday: { startTime: '15:00', endTime: '16:00' },
        weekend: null,
      });
      expect(breakTimesOf([])).toEqual({ weekday: null, weekend: null });
    });

    it('묶음 안에서 요일마다 다르면(DB 를 직접 고친 경우) null — 요일 값은 businessHours 행에 있다', () => {
      const rows = planBusinessHours(week(), {
        weekday: { startTime: '15:00', endTime: '16:00' },
      });
      rows[2] = { ...rows[2], breakStartTime: '15:10' };
      expect(breakTimesOf(rows).weekday).toBeNull();
    });
  });

  describe('이력 문구', () => {
    it('영업시간 — 요일마다 시각 · 정기휴무, 행이 없으면 null', () => {
      const rows = planBusinessHours(
        week({
          SAT: { isRegularHoliday: true },
          SUN: { isRegularHoliday: true, openTime: null, closeTime: null },
          WED: { openTime: null, closeTime: null },
        }),
        {},
      );
      expect(businessHoursText(rows)).toBe(
        '월 09:00~18:00 / 화 09:00~18:00 / 수 - / 목 09:00~18:00 / 금 09:00~18:00 / 토 정기휴무 09:00~18:00 / 일 정기휴무',
      );
      expect(businessHoursText([])).toBeNull();
    });

    it('브레이크 타임 — 묶음 값, 둘 다 없으면 null', () => {
      const rows = planBusinessHours(week(), {
        weekday: { startTime: '15:00', endTime: '16:00' },
      });
      expect(breakTimesText(rows)).toBe('평일 15:00~16:00 / 주말 -');
      expect(breakTimesText(planBusinessHours(week(), {}))).toBeNull();
    });

    // 묶음 안 요일 값이 서로 다르면(DB 를 직접 고친 경우) 묶음 값은 null 이다. 「-」만 남기면 화면이 그 묶음을 null 로 다시
    // 보내 지워질 때 무엇이 지워졌는지 이력에 남지 않는다 — 그 묶음은 요일마다 적는다.
    it('브레이크 타임 — 묶음 안 요일 값이 다르면 그 묶음은 요일마다 적는다', () => {
      const rows = planBusinessHours(week(), {
        weekday: { startTime: '15:00', endTime: '16:00' },
      });
      rows[2] = { ...rows[2], breakStartTime: null, breakEndTime: null };
      expect(breakTimesText(rows)).toBe(
        '평일 (월 15:00~16:00 · 화 15:00~16:00 · 수 - · 목 15:00~16:00 · 금 15:00~16:00) / 주말 -',
      );
    });

    it('편의시설 — enum 순서 · 한글, 없으면 null', () => {
      expect(amenitiesText(['WIFI', 'PARKING'])).toBe('주차 · 무선 인터넷');
      expect(amenitiesText([])).toBeNull();
      expect(sortAmenities(['CORKAGE', 'PARKING', 'WIFI'])).toEqual([
        'PARKING',
        'WIFI',
        'CORKAGE',
      ]);
    });
  });

  it('시각 칸은 UTC 1970-01-01 의 시각으로 주고받는다(세션이 UTC)', () => {
    expect(toTime('09:30').toISOString()).toBe('1970-01-01T09:30:00.000Z');
    expect(hhmmOf(new Date('1970-01-01T23:50:00.000Z'))).toBe('23:50');
    expect(hhmmOf(null)).toBeNull();
  });
});
