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
        isOpen24Hours: false,
        closesNextDay: false,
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

    it('익일 마감이 아니면 끝은 시작보다 뒤 — 같거나 이르면 400', () => {
      for (const closeTime of ['09:00', '02:00'])
        expect(
          message(() => planBusinessHours(week({ WED: { closeTime } }), {})),
        ).toBe(
          '영업 끝 시각은 시작보다 뒤여야 합니다. 다음 날 새벽에 마감하면 익일 마감으로 보냅니다.',
        );
    });

    describe('24시간 영업 · 익일 마감', () => {
      const allDay = {
        isOpen24Hours: true,
        openTime: null,
        closeTime: null,
      };
      const overnight = {
        closesNextDay: true,
        openTime: '18:00',
        closeTime: '02:00',
      };

      it('두 칸을 생략하면 false 로 저장한다', () => {
        const rows = planBusinessHours(week(), {});
        expect(rows.every((r) => !r.isOpen24Hours && !r.closesNextDay)).toBe(
          true,
        );
      });

      it('24시간 영업은 시각 없이 받는다', () => {
        const rows = planBusinessHours(week({ SAT: allDay }), {});
        expect(rows[5]).toMatchObject({
          dayOfWeek: 'SAT',
          isOpen24Hours: true,
          closesNextDay: false,
          openTime: null,
          closeTime: null,
        });
      });

      it('24시간 영업인데 시각이 있으면 400', () => {
        expect(
          message(() =>
            planBusinessHours(week({ SAT: { isOpen24Hours: true } }), {}),
          ),
        ).toBe('24시간 영업은 시각을 넣지 않습니다.');
      });

      it('24시간 영업과 익일 마감을 함께 보내면 400', () => {
        expect(
          message(() =>
            planBusinessHours(
              week({ SAT: { ...allDay, closesNextDay: true } }),
              {},
            ),
          ),
        ).toBe('24시간 영업과 익일 마감은 함께 지정할 수 없습니다.');
      });

      it('익일 마감은 끝이 시작보다 이른 시각을 받는다', () => {
        const rows = planBusinessHours(week({ FRI: overnight }), {});
        expect(rows[4]).toMatchObject({
          dayOfWeek: 'FRI',
          closesNextDay: true,
          openTime: '18:00',
          closeTime: '02:00',
        });
      });

      it('익일 마감인데 끝 = 시작이면 400 — 24시간 영업으로 넣는다', () => {
        expect(
          message(() =>
            planBusinessHours(
              week({ FRI: { ...overnight, closeTime: '18:00' } }),
              {},
            ),
          ),
        ).toBe(
          '시작과 끝이 같습니다. 24시간 영업이면 00:00 ~ 00:00 으로 입력해 주세요.',
        );
      });

      it('익일 마감인데 끝이 시작보다 뒤면 400 — 하루를 넘는 영업이 된다', () => {
        expect(
          message(() =>
            planBusinessHours(
              week({ FRI: { ...overnight, closeTime: '20:00' } }),
              {},
            ),
          ),
        ).toBe('익일 마감이면 끝 시각이 시작보다 일러야 합니다.');
      });

      it('익일 마감인데 시각이 없으면 400', () => {
        expect(
          message(() =>
            planBusinessHours(
              week({
                FRI: { closesNextDay: true, openTime: null, closeTime: null },
              }),
              {},
            ),
          ),
        ).toBe('익일 마감은 영업 시작 · 끝 시각을 함께 넣습니다.');
      });

      it('전날 익일 마감이 오늘 영업 시작보다 늦으면 400 — 일요일 → 월요일도 본다', () => {
        expect(
          message(() =>
            planBusinessHours(
              week({ FRI: overnight, SAT: { openTime: '01:00' } }),
              {},
            ),
          ),
        ).toBe('금요일 마감(익일 02:00)이 토요일 영업 시작보다 늦습니다.');
        expect(
          message(() =>
            planBusinessHours(
              week({ SUN: overnight, MON: { openTime: '01:30' } }),
              {},
            ),
          ),
        ).toBe('일요일 마감(익일 02:00)이 월요일 영업 시작보다 늦습니다.');
      });

      it('전날 마감 = 오늘 시작은 되고, 오늘이 24시간 · 시각 없음이면 보지 않는다', () => {
        expect(() =>
          planBusinessHours(
            week({ FRI: overnight, SAT: { openTime: '02:00' } }),
            {},
          ),
        ).not.toThrow();
        expect(() =>
          planBusinessHours(week({ FRI: overnight, SAT: allDay }), {}),
        ).not.toThrow();
        expect(() =>
          planBusinessHours(
            week({ FRI: overnight, SAT: { openTime: null, closeTime: null } }),
            {},
          ),
        ).not.toThrow();
      });

      it('익일 마감 요일은 자정 뒤 구간의 브레이크 타임도 영업시간 안으로 본다', () => {
        const night = {
          closesNextDay: true,
          openTime: '18:00',
          closeTime: '03:00',
        };
        const nights = { SAT: night, SUN: night };
        expect(() =>
          planBusinessHours(week(nights), {
            weekend: { startTime: '01:00', endTime: '01:30' },
          }),
        ).not.toThrow();
        expect(() =>
          planBusinessHours(week(nights), {
            weekend: { startTime: '20:00', endTime: '21:00' },
          }),
        ).not.toThrow();
        // 자정 뒤 마감(03:00)과 저녁 시작(18:00) 사이는 영업시간 밖이다
        for (const range of [
          { startTime: '02:30', endTime: '03:30' },
          { startTime: '10:00', endTime: '11:00' },
          { startTime: '17:30', endTime: '18:30' },
        ])
          expect(
            message(() => planBusinessHours(week(nights), { weekend: range })),
          ).toBe('주말 브레이크 타임은 그 요일 영업시간 안이어야 합니다.');
      });

      it('24시간 요일은 어느 시각의 브레이크 타임이든 되고, 묶음의 영업 요일로 센다', () => {
        expect(() =>
          planBusinessHours(week({ SAT: allDay, SUN: allDay }), {
            weekend: { startTime: '03:00', endTime: '04:00' },
          }),
        ).not.toThrow();
        // 토는 24시간, 일은 09:00~18:00 — 일요일 영업시간 밖이면 막는다
        expect(
          message(() =>
            planBusinessHours(week({ SAT: allDay }), {
              weekend: { startTime: '03:00', endTime: '04:00' },
            }),
          ),
        ).toBe('주말 브레이크 타임은 그 요일 영업시간 안이어야 합니다.');
      });

      it('자정을 넘는 브레이크 타임(끝 < 시작)을 24시간 · 익일 마감 요일에서 받는다', () => {
        // 일요일 브레이크의 끝은 월요일 새벽이라 월요일도 24시간
        const rows = planBusinessHours(
          week({ SAT: allDay, SUN: allDay, MON: allDay }),
          { weekend: { startTime: '23:30', endTime: '00:30' } },
        );
        expect(rows[5]).toMatchObject({
          breakStartTime: '23:30',
          breakEndTime: '00:30',
        });
        const night = {
          closesNextDay: true,
          openTime: '18:00',
          closeTime: '03:00',
        };
        // 24시간 일요일 다음 월요일이 00:00 에 열면 된다
        expect(() =>
          planBusinessHours(
            week({
              SAT: night,
              SUN: allDay,
              MON: { openTime: '00:00', closeTime: '18:00' },
            }),
            { weekend: { startTime: '23:30', endTime: '00:30' } },
          ),
        ).not.toThrow();
        // 익일 마감 요일은 자기 자정 뒤 구간이라 시각 없는 요일이 섞여도 된다
        expect(() =>
          planBusinessHours(
            week({
              SAT: night,
              SUN: { openTime: null, closeTime: null, isRegularHoliday: true },
            }),
            { weekend: { startTime: '23:30', endTime: '00:30' } },
          ),
        ).not.toThrow();
        // 익일 마감 경계와 같아도 된다
        expect(() =>
          planBusinessHours(week({ SAT: night, SUN: night }), {
            weekend: { startTime: '18:00', endTime: '03:00' },
          }),
        ).not.toThrow();
      });

      it('자정을 넘는 브레이크 타임이 익일 마감 영업시간을 벗어나면 400', () => {
        const night = {
          closesNextDay: true,
          openTime: '18:00',
          closeTime: '03:00',
        };
        for (const range of [
          { startTime: '17:30', endTime: '00:30' },
          { startTime: '23:30', endTime: '03:30' },
        ])
          expect(
            message(() =>
              planBusinessHours(week({ SAT: night, SUN: night }), {
                weekend: range,
              }),
            ),
          ).toBe('주말 브레이크 타임은 그 요일 영업시간 안이어야 합니다.');
      });

      it('24시간 요일의 자정을 넘는 브레이크는 다음 날 00:00 부터 끝까지 영업해야 한다', () => {
        const nextDayClosed =
          '주말 브레이크 타임의 끝(익일 00:30)이 다음 날 영업시간 밖입니다.';
        // 일요일 24시간 → 월요일은 09:00 에 연다
        expect(
          message(() =>
            planBusinessHours(week({ SAT: allDay, SUN: allDay }), {
              weekend: { startTime: '23:30', endTime: '00:30' },
            }),
          ),
        ).toBe(nextDayClosed);
        // 월요일이 00:00 에 열어도 끝(00:30)보다 먼저 닫는다
        expect(
          message(() =>
            planBusinessHours(
              week({
                SAT: allDay,
                SUN: allDay,
                MON: { openTime: '00:00', closeTime: '00:20' },
              }),
              { weekend: { startTime: '23:30', endTime: '00:30' } },
            ),
          ),
        ).toBe(nextDayClosed);
        // 토요일 24시간 → 일요일은 시각이 없다
        expect(
          message(() =>
            planBusinessHours(
              week({
                SAT: allDay,
                SUN: { openTime: null, closeTime: null },
                MON: allDay,
              }),
              { weekend: { startTime: '23:30', endTime: '00:30' } },
            ),
          ),
        ).toBe(nextDayClosed);
      });

      it('24시간 요일의 브레이크가 자정(00:00)에 끝나면 다음 날 영업을 보지 않는다', () => {
        // 금요일 24시간 · 토요일 09:00 — 23:00~00:00 은 금요일 안에서 끝난다
        expect(() =>
          planBusinessHours(
            week({
              MON: allDay,
              TUE: allDay,
              WED: allDay,
              THU: allDay,
              FRI: allDay,
            }),
            { weekday: { startTime: '23:00', endTime: '00:00' } },
          ),
        ).not.toThrow();
      });

      it('익일 마감 요일의 같은 날 브레이크는 영업 시작 · 마감 경계와 같아도 된다', () => {
        const night = {
          closesNextDay: true,
          openTime: '18:00',
          closeTime: '03:00',
        };
        for (const range of [
          { startTime: '18:00', endTime: '19:00' },
          { startTime: '02:00', endTime: '03:00' },
        ])
          expect(() =>
            planBusinessHours(week({ SAT: night, SUN: night }), {
              weekend: range,
            }),
          ).not.toThrow();
      });

      it('묶음에 같은 날 마감 요일이 있으면 자정을 넘는 브레이크 타임은 400', () => {
        expect(
          message(() =>
            planBusinessHours(week({ SAT: allDay }), {
              weekend: { startTime: '23:30', endTime: '00:30' },
            }),
          ),
        ).toBe(
          '주말 브레이크 타임의 끝은 시작보다 뒤여야 합니다. 자정을 넘는 브레이크 타임은 익일 마감 · 24시간 영업 요일에만 넣습니다.',
        );
      });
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

    it('브레이크 타임의 시작과 끝이 같으면 400', () => {
      expect(
        message(() =>
          planBusinessHours(week(), {
            weekday: { startTime: '15:00', endTime: '15:00' },
          }),
        ),
      ).toBe('평일 브레이크 타임의 시작과 끝이 같습니다.');
    });

    it('같은 날 마감 요일에서 끝이 시작보다 이른 브레이크 타임은 400', () => {
      expect(
        message(() =>
          planBusinessHours(week(), {
            weekday: { startTime: '16:00', endTime: '15:00' },
          }),
        ),
      ).toBe(
        '평일 브레이크 타임의 끝은 시작보다 뒤여야 합니다. 자정을 넘는 브레이크 타임은 익일 마감 · 24시간 영업 요일에만 넣습니다.',
      );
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

    it('영업시간 — 익일 마감은 「익일」, 24시간 영업은 「24시간」으로 적는다', () => {
      const rows = planBusinessHours(
        week({
          FRI: { closesNextDay: true, openTime: '18:00', closeTime: '02:00' },
          SAT: { isOpen24Hours: true, openTime: null, closeTime: null },
          SUN: {
            isRegularHoliday: true,
            isOpen24Hours: true,
            openTime: null,
            closeTime: null,
          },
        }),
        {},
      );
      expect(businessHoursText(rows)).toBe(
        '월 09:00~18:00 / 화 09:00~18:00 / 수 09:00~18:00 / 목 09:00~18:00 / 금 18:00~익일 02:00 / 토 24시간 / 일 정기휴무 24시간',
      );
    });

    it('브레이크 타임 — 묶음 값, 둘 다 없으면 null', () => {
      const rows = planBusinessHours(week(), {
        weekday: { startTime: '15:00', endTime: '16:00' },
      });
      expect(breakTimesText(rows)).toBe('평일 15:00~16:00 / 주말 -');
      expect(breakTimesText(planBusinessHours(week(), {}))).toBeNull();
    });

    it('브레이크 타임 — 자정을 넘으면 끝에 「익일」을 붙인다', () => {
      const allDay = { isOpen24Hours: true, openTime: null, closeTime: null };
      const rows = planBusinessHours(
        week({ SAT: allDay, SUN: allDay, MON: allDay }),
        { weekend: { startTime: '23:30', endTime: '00:30' } },
      );
      expect(breakTimesText(rows)).toBe('평일 - / 주말 23:30~익일 00:30');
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
