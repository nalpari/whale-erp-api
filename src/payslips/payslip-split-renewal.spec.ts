import {
  attendanceReviewReasons,
  effectiveEnd,
  reviewReasonsOf,
} from './payslip-attendance-reasons';
import { calculatePayslip } from './payslip-calculation';
import {
  isInsured,
  payslipInsurance,
  payslipInsuranceMany,
} from './payslip-insurance';
import { isItemCodeShown } from './payslip-shared';
import { employmentBoundaries, loadSegments } from './payslip-split';

// 재계약으로 고용 형태가 바뀐 달(PAY-25, 2026-12-11 대조) — 직전 계약은 새 계약 시작일 한국 0시에 하루 배치가 닫아 효력 끝이 새 계약
// 시작일이다(`effectiveEnd`). 그 하루 겹침으로 새 형태 장에 직전 계약이 섞여 금액이 비면 안 된다. 계약 · 출퇴근을 흉내 낸 DB 로
// 구간 나누기 → 경계 → 계산을 실제 함수로 돌린다.

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const ymd = (x: Date) => x.toISOString().slice(0, 10);
const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);
const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;

type Row = {
  contractId: number;
  employmentType: 'FULL_TIME' | 'PART_TIME';
  wageAmount: number;
  baseHours: number | null;
  monthlyOvertimeHours: null;
  startDate: Date;
  endDate: Date | null;
  status: 'SIGNED' | 'ENDED';
  staffMemberId: number;
  isHealthPensionInsured: boolean;
  isEmploymentInjuryInsured: boolean;
  contractStatusHistories: { changedAt: Date }[];
  staffMember: { retiredDate: Date | null };
  contractWorkDays: {
    weekday: string;
    startTime: Date;
    endTime: Date;
    breakStartTime: Date | null;
    breakEndTime: Date | null;
  }[];
};

/** 파트 월 ~ 금 10:00 ~ 16:00(6시간) */
const part = (contractId: number, over: Partial<Row> = {}): Row => ({
  contractId,
  employmentType: 'PART_TIME',
  wageAmount: 12_000,
  baseHours: null,
  monthlyOvertimeHours: null,
  startDate: d('2026-11-01'),
  endDate: null,
  status: 'SIGNED',
  staffMemberId: 30,
  isHealthPensionInsured: false,
  isEmploymentInjuryInsured: false,
  contractStatusHistories: [],
  staffMember: { retiredDate: null },
  contractWorkDays: WEEKDAYS.map((weekday) => ({
    weekday,
    startTime: time('10:00'),
    endTime: time('16:00'),
    breakStartTime: null,
    breakEndTime: null,
  })),
  ...over,
});
/** 정직원 월 209시간, 월 ~ 금 09:00 ~ 18:00(휴게 1시간) */
const full = (contractId: number, over: Partial<Row> = {}): Row => ({
  ...part(contractId),
  employmentType: 'FULL_TIME',
  baseHours: 209,
  contractWorkDays: WEEKDAYS.map((weekday) => ({
    weekday,
    startTime: time('09:00'),
    endTime: time('18:00'),
    breakStartTime: time('12:00'),
    breakEndTime: time('13:00'),
  })),
  ...over,
});
/** 직전 계약을 새 계약 시작일 한국 0시에 배치가 닫았다(종료일은 원래 2027-10-31) */
const closedAt = (day: string): Partial<Row> => ({
  endDate: d('2027-10-31'),
  status: 'ENDED',
  contractStatusHistories: [{ changedAt: new Date(`${day}T00:00:00+09:00`) }],
});

/** 계약 · 출퇴근을 흉내 낸 DB — 급여 기간 계약(validContractWhere)은 효력 기간이 겹치는 것, id 목록이면 그 계약 */
const fakeDb = (
  contracts: Row[],
  work: {
    from: string;
    to: string;
    checkIn: string;
    /** null 이면 퇴근 미등록 */
    checkOut: string | null;
    /** 토 · 일도 출근 */
    weekends?: boolean;
  }[],
) => {
  const checkIns: { attendanceRecordId: number; recordedAt: Date }[] = [];
  const checkOuts: { checkInAttendanceRecordId: number; recordedAt: Date }[] =
    [];
  for (const w of work)
    for (let day = d(w.from); day <= d(w.to); day = d(nextDay(day))) {
      const dow = day.getUTCDay();
      if (!w.weekends && (dow === 0 || dow === 6)) continue;
      const id = checkIns.length + 1;
      const kst = (hhmm: string) => new Date(`${ymd(day)}T${hhmm}:00+09:00`);
      checkIns.push({ attendanceRecordId: id, recordedAt: kst(w.checkIn) });
      if (w.checkOut)
        checkOuts.push({
          checkInAttendanceRecordId: id,
          recordedAt: kst(w.checkOut),
        });
    }
  type Where = {
    contractId?: { in: number[] };
    startDate?: { lte: Date };
    OR?: { OR: { endDate: { gte: Date } }[] }[];
  };
  return {
    contract: {
      findMany: ({ where }: { where: Where }) => {
        // 실제 쿼리처럼 늦게 시작한 계약부터(payInputOf 의 orderBy)
        const sorted = [...contracts].sort(
          (a, b) =>
            b.startDate.getTime() - a.startDate.getTime() ||
            b.contractId - a.contractId,
        );
        if (where.contractId)
          return Promise.resolve(
            sorted.filter((c) => where.contractId!.in.includes(c.contractId)),
          );
        const end = ymd(where.startDate!.lte);
        const start = ymd(where.OR![0].OR[0].endDate.gte);
        return Promise.resolve(
          sorted.filter((c) => {
            const until = effectiveEnd(c);
            return (
              ymd(c.startDate) <= end && (until === null || until >= start)
            );
          }),
        );
      },
    },
    staffMember: {
      findUniqueOrThrow: () =>
        Promise.resolve({ hiredDate: null, retiredDate: null }),
    },
    attendanceRecord: {
      findMany: ({
        where,
      }: {
        where: { kind: string; recordedAt?: { gte: Date; lt: Date } };
      }) =>
        Promise.resolve(
          where.kind === 'CHECK_IN'
            ? checkIns
                .filter(
                  (r) =>
                    r.recordedAt >= where.recordedAt!.gte &&
                    r.recordedAt < where.recordedAt!.lt,
                )
                // 검토 사유가 읽는 퇴근 수
                .map((r) => ({
                  ...r,
                  _count: {
                    attendanceRecordsAsCheckIn: checkOuts.filter(
                      (o) =>
                        o.checkInAttendanceRecordId === r.attendanceRecordId,
                    ).length,
                  },
                }))
            : checkOuts,
        ),
      // 확인 필요 기록 없음
      count: () => Promise.resolve(0),
    },
    workSchedule: { findMany: () => Promise.resolve([]) },
  };
};
const nextDay = (day: Date) => ymd(new Date(day.getTime() + 86_400_000));

/** 초안 · 나누기와 같은 길 — 구간 → 경계 → 장 계약 목록으로 계산 */
async function sheetsOf(
  db: ReturnType<typeof fakeDb>,
  periodStart: string,
  periodEnd: string,
  fallback: 'FULL_TIME' | 'PART_TIME',
) {
  const segments = await loadSegments(
    db as never,
    30,
    d(periodStart),
    d(periodEnd),
    fallback,
  );
  return Promise.all(
    segments.map(async (g) => {
      const sheet = {
        staffMemberId: 30,
        periodStartDate: d(g.start),
        periodEndDate: d(g.end),
        employmentType: g.employmentType,
      };
      const pay = await calculatePayslip(db as never, {
        ...sheet,
        contractIds: g.contractIds,
        isPremiumApplied: true,
        boundaries: await employmentBoundaries(db as never, sheet),
      });
      return { segment: g, pay };
    }),
  );
}

describe('재계약으로 고용 형태가 바뀐 달 — 직전 계약의 하루 겹침이 장에 섞이지 않는다(PAY-25, 2026-12-11 대조)', () => {
  it('파트(11/1 ~, 종료일 2027-10-31) → 정직원(12/10 ~) 재계약 — 두 장, 정직원 장 계약 목록 [정직원] · 기본급 1,779,871 · 계약 수 문장 없음', async () => {
    const db = fakeDb(
      [
        part(7, closedAt('2026-12-10')),
        full(8, { startDate: d('2026-12-10') }),
      ],
      [
        {
          from: '2026-11-30',
          to: '2026-12-09',
          checkIn: '10:00',
          checkOut: '16:00',
        },
        {
          from: '2026-12-10',
          to: '2026-12-31',
          checkIn: '09:00',
          checkOut: '18:00',
        },
      ],
    );
    const [pt, ft] = await sheetsOf(
      db,
      '2026-12-01',
      '2026-12-31',
      'PART_TIME',
    );
    expect(pt.segment).toMatchObject({
      start: '2026-12-01',
      end: '2026-12-09',
      employmentType: 'PART_TIME',
      contractIds: [7],
    });
    expect(ft.segment).toMatchObject({
      start: '2026-12-10',
      end: '2026-12-31',
      employmentType: 'FULL_TIME',
      contractId: 8,
      contractIds: [8],
    });
    expect(ft.pay.basePay).toBe(1_779_871);
    expect(ft.pay.basis.basePay.text).toBe(
      '12,000원 × 월 209시간 × 22일 / 31일',
    );
    // 파트 장은 사례 1 그대로(경계 주 주휴 포함)
    expect(pt.pay).toMatchObject({
      basePay: 504_000,
      weeklyHolidayPay: 115_200,
    });
    // 장 계약이 하나라 「계약 N건」 문장이 붙지 않는다 — 나눈 장 문장만
    const split = [pt, ft].map(({ segment: g }) => ({
      start: g.start,
      end: g.end,
      employmentType: g.employmentType,
    }));
    expect(reviewReasonsOf([], ft.segment.contractIds, false, split)).toEqual([
      {
        reviewReason: 'CONTRACT_CHANGED',
        detail:
          '급여 기간 중 고용 형태가 바뀌어 명세서를 나눴습니다(파트타이머 12/1 ~ 12/9 · 정직원 12/10 ~ 12/31). 공제는 [합계로 나눠 넣기]에 그달 합계를 넣어 나눠 주세요.',
      },
    ]);

    // 같은 데이터의 옛 12/1 ~ 12/31 명세서(참조 계약 = 정직원)를 다시 계산해 정직원 구간으로 줄여도 그 장 기간의 계약 목록은 [정직원] —
    // 같은 금액
    const [again] = await sheetsOf(db, '2026-12-10', '2026-12-31', 'FULL_TIME');
    expect(again.segment.contractIds).toEqual([8]);
    expect(again.pay.basePay).toBe(1_779_871);
    // 겹친 직전 계약이 섞이면(고치기 전) 섞인 장으로 보여 계산하지 않았다
    const mixed = await calculatePayslip(db as never, {
      staffMemberId: 30,
      periodStartDate: d('2026-12-10'),
      periodEndDate: d('2026-12-31'),
      employmentType: 'FULL_TIME',
      contractIds: [8, 7],
      isPremiumApplied: true,
      boundaries: { leadingBoundary: true, trailingBoundary: false },
    });
    expect(mixed.basePay).toBeNull();
  });

  it('정직원(11/1 ~, 종료일 2027-10-31) → 파트(12/17 ~) 재계약 — 두 장, 파트 장 계약 목록 [파트] · 정직원 장 1,294,452', async () => {
    const db = fakeDb(
      [
        full(7, closedAt('2026-12-17')),
        part(8, { startDate: d('2026-12-17') }),
      ],
      [
        {
          from: '2026-11-30',
          to: '2026-12-16',
          checkIn: '09:00',
          checkOut: '18:00',
        },
        {
          from: '2026-12-17',
          to: '2026-12-31',
          checkIn: '10:00',
          checkOut: '16:00',
        },
      ],
    );
    const [ft, pt] = await sheetsOf(
      db,
      '2026-12-01',
      '2026-12-31',
      'FULL_TIME',
    );
    expect(ft.segment).toMatchObject({
      start: '2026-12-01',
      end: '2026-12-16',
      employmentType: 'FULL_TIME',
      contractIds: [7],
    });
    expect(pt.segment).toMatchObject({
      start: '2026-12-17',
      end: '2026-12-31',
      employmentType: 'PART_TIME',
      contractId: 8,
      contractIds: [8],
    });
    expect(ft.pay.basePay).toBe(1_294_452);
    // 파트 장은 계산된다(섞인 장으로 보지 않는다) — 11일 × 6시간 × 12,000원
    expect(pt.pay.basePay).toBe(792_000);
    const [again] = await sheetsOf(db, '2026-12-17', '2026-12-31', 'PART_TIME');
    expect(again.segment.contractIds).toEqual([8]);
    expect(again.pay.basePay).toBe(792_000);
  });

  it('1일 · 말일 경계는 이웃 달 그날 실제 효력 계약으로(결정 기록 12) — 11/30 파트 종료 · 12/15 정직원이면 11월 장 뒤 경계 아님, 11/15 정직원 종료 · 12/1 파트면 12월 장 앞 경계 아님', async () => {
    const nov = fakeDb(
      [
        part(7, { endDate: d('2026-11-30') }),
        full(8, { startDate: d('2026-12-15') }),
      ],
      [],
    );
    expect(
      await employmentBoundaries(nov as never, {
        staffMemberId: 30,
        periodStartDate: d('2026-11-01'),
        periodEndDate: d('2026-11-30'),
        employmentType: 'PART_TIME',
      }),
    ).toEqual({
      leadingBoundary: false,
      trailingBoundary: false,
      leadingFrom: null,
    });
    const dec = fakeDb(
      [
        full(7, { startDate: d('2026-10-01'), endDate: d('2026-11-15') }),
        part(8, { startDate: d('2026-12-01') }),
      ],
      [],
    );
    expect(
      await employmentBoundaries(dec as never, {
        staffMemberId: 30,
        periodStartDate: d('2026-12-01'),
        periodEndDate: d('2026-12-31'),
        employmentType: 'PART_TIME',
      }),
    ).toEqual({
      leadingBoundary: false,
      trailingBoundary: false,
      leadingFrom: null,
    });
  });

  describe('1일에 시작하는 장의 첫 주 앞 날은 이 장과 같은 형태가 이어진 날부터(결정 기록 13) — 2026-12-28(월) ~ 2027-01-03 주', () => {
    const janSheet = (employmentType: 'FULL_TIME' | 'PART_TIME') => ({
      staffMemberId: 30,
      periodStartDate: d('2027-01-01'),
      periodEndDate: d('2027-01-31'),
      employmentType,
    });
    const weekOf = (
      pay: Awaited<ReturnType<typeof calculatePayslip>>,
      monday: string,
    ) => pay.breakdown!.weeks.find((w) => w.weekStartDate === monday)!;

    it('12/30(수) 파트 → 정직원, 12/28 · 29 파트 8시간 · 12/30 ~ 1/2 정직원 8시간 — 1월 정직원 장은 앞 날 12/30 · 31 만, 주 40시간 연장 0', async () => {
      const db = fakeDb(
        [
          part(7, closedAt('2026-12-30')),
          full(8, { startDate: d('2026-12-30') }),
        ],
        [
          {
            from: '2026-12-28',
            to: '2026-12-29',
            checkIn: '09:00',
            checkOut: '17:00',
          },
          {
            from: '2026-12-30',
            to: '2027-01-01',
            checkIn: '09:00',
            checkOut: '18:00',
          },
          // 토요일 — 계약 요일이 아니라 휴게 없음, 8시간
          {
            from: '2027-01-02',
            to: '2027-01-02',
            checkIn: '09:00',
            checkOut: '17:00',
            weekends: true,
          },
        ],
      );
      const [ft] = await sheetsOf(db, '2027-01-01', '2027-01-31', 'FULL_TIME');
      expect(ft.segment.contractIds).toEqual([8]);
      const boundaries = await employmentBoundaries(
        db as never,
        janSheet('FULL_TIME'),
      );
      expect(boundaries).toEqual({
        leadingBoundary: false,
        trailingBoundary: false,
        leadingFrom: '2026-12-30',
      });
      expect(ft.pay.overtimeMinutes).toBe(0);
      // 앞 날 전부(12/28 · 29 파트 근무 포함)로 보면 주 48시간 — 8시간 연장이 붙었다
      const all = await calculatePayslip(db as never, {
        ...janSheet('FULL_TIME'),
        contractIds: [8],
        isPremiumApplied: true,
        boundaries: { ...boundaries, leadingFrom: null },
      });
      expect(all.overtimeMinutes).toBe(480);
    });

    it('12/30 정직원 → 파트(수 · 목 8시간 계약), 12/30 · 31 출근 — 12월 파트 장이 그 주 주휴를 맡고 1월 파트 장은 앞 달이 맡음, 12/28 정직원 결근은 1월 판정에 들지 않는다', async () => {
      const part8 = part(8, {
        startDate: d('2026-12-30'),
        contractWorkDays: WEEKDAYS.map((weekday) => ({
          weekday,
          startTime: time('09:00'),
          endTime: time('17:00'),
          breakStartTime: null,
          breakEndTime: null,
        })),
      });
      const db = fakeDb(
        [
          full(7, { ...closedAt('2026-12-30'), startDate: d('2026-10-01') }),
          part8,
        ],
        [
          // 12/28(월) 정직원 결근, 12/29 출근
          {
            from: '2026-12-29',
            to: '2026-12-29',
            checkIn: '09:00',
            checkOut: '18:00',
          },
          {
            from: '2026-12-30',
            to: '2027-01-01',
            checkIn: '09:00',
            checkOut: '17:00',
          },
        ],
      );
      const dec = await sheetsOf(db, '2026-12-01', '2026-12-31', 'FULL_TIME');
      expect(dec.map((x) => [x.segment.start, x.segment.end])).toEqual([
        ['2026-12-01', '2026-12-29'],
        ['2026-12-30', '2026-12-31'],
      ]);
      const decWeek = weekOf(dec[1].pay, '2026-12-28');
      expect(decWeek.weeklyHolidayStatus).toBe('PAID');
      expect(decWeek.weeklyHolidayAmount).toBeGreaterThan(0);

      const [jan] = await sheetsOf(db, '2027-01-01', '2027-01-31', 'PART_TIME');
      const janWeek = weekOf(jan.pay, '2026-12-28');
      expect(janWeek).toMatchObject({
        weeklyHolidayStatus: 'PAID_IN_PREVIOUS_MONTH',
        weeklyHolidayAmount: 0,
      });
      // 앞 날 전부로 보면 12/28 정직원 결근 때문에 앞 달 몫이 조건을 못 채워 1월이 그 주를 다시 판정한다
      const all = await calculatePayslip(db as never, {
        ...janSheet('PART_TIME'),
        contractIds: [8],
        isPremiumApplied: true,
        boundaries: {
          ...(await employmentBoundaries(db as never, janSheet('PART_TIME'))),
          leadingFrom: null,
        },
      });
      expect(weekOf(all, '2026-12-28').weeklyHolidayStatus).not.toBe(
        'PAID_IN_PREVIOUS_MONTH',
      );
    });

    it('앞 날이 모두 같은 형태(1일자 아닌 파트 → 파트 재계약)면 leadingFrom 은 null — 앞 날 전부, 결과도 넘기지 않은 것과 같다', async () => {
      const db = fakeDb(
        [
          part(7, closedAt('2026-12-30')),
          part(8, { startDate: d('2026-12-30') }),
        ],
        [
          {
            from: '2026-12-28',
            to: '2027-01-08',
            checkIn: '10:00',
            checkOut: '16:00',
          },
        ],
      );
      const boundaries = await employmentBoundaries(
        db as never,
        janSheet('PART_TIME'),
      );
      expect(boundaries.leadingFrom).toBeNull();
      const basis = {
        ...janSheet('PART_TIME'),
        contractIds: [8, 7],
        isPremiumApplied: true,
      };
      expect(
        await calculatePayslip(db as never, { ...basis, boundaries }),
      ).toEqual(
        await calculatePayslip(db as never, {
          ...basis,
          boundaries: {
            leadingBoundary: boundaries.leadingBoundary,
            trailingBoundary: boundaries.trailingBoundary,
          },
        }),
      );
    });

    it('12/28 파트 날 퇴근 미등록은 1월 정직원 장 검토 사유에 뜨지 않는다(12월 파트 장 몫)', async () => {
      const db = fakeDb(
        [
          part(7, closedAt('2026-12-30')),
          full(8, { startDate: d('2026-12-30') }),
        ],
        [
          {
            from: '2026-12-28',
            to: '2026-12-28',
            checkIn: '10:00',
            checkOut: null,
          },
          {
            from: '2026-12-29',
            to: '2026-12-29',
            checkIn: '10:00',
            checkOut: '16:00',
          },
          {
            from: '2026-12-30',
            to: '2027-01-29',
            checkIn: '09:00',
            checkOut: '18:00',
          },
        ],
      );
      const sheet = janSheet('FULL_TIME');
      const reasons = (leadingFrom: string | null) =>
        attendanceReviewReasons(
          db as never,
          { ...sheet, contractIds: [8], leadingBoundary: false, leadingFrom },
          new Date('2027-02-05T00:00:00+09:00'),
        );
      const { leadingFrom } = await employmentBoundaries(db as never, sheet);
      expect(leadingFrom).toBe('2026-12-30');
      const detailOf = (rs: Awaited<ReturnType<typeof reasons>>) =>
        rs.map((r) => r.detail ?? '').join(' / ');
      expect(detailOf(await reasons(leadingFrom))).not.toContain('12월 28일');
      // 앞 날 전부로 보면 12/28 퇴근 미등록이 뜬다
      expect(detailOf(await reasons(null))).toContain('12월 28일');
    });
  });

  describe('PR #359 PR Agent(88f60062) 재현', () => {
    it('8/31(월) · 9/1 파트 소정 8시간 근무, 9/2 정직원 전환 — 8월 장은 그 주를 9월로 넘기고, 9월 파트 장(9/1)은 같은 형태 앞 날 8/31 과 함께 16시간으로 주휴 판정(PAY-25 같은 형태는 달 걸친 주 규칙)', async () => {
      const part8h = part(7, {
        ...closedAt('2026-09-02'),
        startDate: d('2026-08-01'),
        contractWorkDays: WEEKDAYS.map((weekday) => ({
          weekday,
          startTime: time('09:00'),
          endTime: time('17:00'),
          breakStartTime: null,
          breakEndTime: null,
        })),
      });
      const db = fakeDb(
        [part8h, full(8, { startDate: d('2026-09-02') })],
        [
          {
            from: '2026-08-31',
            to: '2026-09-01',
            checkIn: '09:00',
            checkOut: '17:00',
          },
          {
            from: '2026-09-02',
            to: '2026-09-30',
            checkIn: '09:00',
            checkOut: '18:00',
          },
        ],
      );
      const weekOf = (
        pay: Awaited<ReturnType<typeof calculatePayslip>>,
        monday: string,
      ) => pay.breakdown!.weeks.find((w) => w.weekStartDate === monday)!;
      const [aug] = await sheetsOf(db, '2026-08-01', '2026-08-31', 'PART_TIME');
      expect(weekOf(aug.pay, '2026-08-31').weeklyHolidayStatus).toBe(
        'COUNTED_IN_NEXT_MONTH',
      );
      const sep = await sheetsOf(db, '2026-09-01', '2026-09-30', 'PART_TIME');
      expect(sep.map((x) => [x.segment.start, x.segment.end])).toEqual([
        ['2026-09-01', '2026-09-01'],
        ['2026-09-02', '2026-09-30'],
      ]);
      expect(weekOf(sep[0].pay, '2026-08-31')).toMatchObject({
        weeklyHolidayStatus: 'PAID',
        weeklyHolidayBaseMinutes: 960,
        priorMonthWorkedMinutes: 480,
      });
    });

    it('12/30 첫 입사(계약 12/30 시작) 직원의 1월 장 — 효력 없는 앞 날(12/28 · 29)은 건너뛰어 경계 계산 · 계산이 422 없이 된다', async () => {
      const db = fakeDb(
        [part(8, { startDate: d('2026-12-30') })],
        [
          {
            from: '2026-12-30',
            to: '2027-01-08',
            checkIn: '10:00',
            checkOut: '16:00',
          },
        ],
      );
      await expect(
        employmentBoundaries(db as never, {
          staffMemberId: 30,
          periodStartDate: d('2027-01-01'),
          periodEndDate: d('2027-01-31'),
          employmentType: 'PART_TIME',
        }),
      ).resolves.toEqual({
        leadingBoundary: false,
        trailingBoundary: false,
        leadingFrom: null,
      });
      const [jan] = await sheetsOf(db, '2027-01-01', '2027-01-31', 'PART_TIME');
      expect(jan.pay.basePay).not.toBeNull();
    });
  });

  it('계약 사이 빈 날 출근 — 파트(~ 12/5) · 정직원(12/10 ~) 사이 12/8 출근은 앞(파트) 장의 「계약 만료 후 기록」(실제 사유 함수)', async () => {
    const db = fakeDb(
      [
        part(7, { endDate: d('2026-12-05') }),
        full(8, { startDate: d('2026-12-10') }),
      ],
      [
        {
          from: '2026-12-01',
          to: '2026-12-05',
          checkIn: '10:00',
          checkOut: '16:00',
        },
        {
          from: '2026-12-08',
          to: '2026-12-08',
          checkIn: '10:00',
          checkOut: '16:00',
        },
        {
          from: '2026-12-10',
          to: '2026-12-31',
          checkIn: '09:00',
          checkOut: '18:00',
        },
      ],
    );
    const segments = await loadSegments(
      db as never,
      30,
      d('2026-12-01'),
      d('2026-12-31'),
      'PART_TIME',
    );
    expect(segments.map((g) => [g.start, g.end, g.contractIds])).toEqual([
      ['2026-12-01', '2026-12-09', [7]],
      ['2026-12-10', '2026-12-31', [8]],
    ]);
    const reasonsOf = async (g: (typeof segments)[number]) => {
      const sheet = {
        staffMemberId: 30,
        periodStartDate: d(g.start),
        periodEndDate: d(g.end),
        employmentType: g.employmentType,
      };
      const { leadingBoundary } = await employmentBoundaries(
        db as never,
        sheet,
      );
      return attendanceReviewReasons(
        db as never,
        { ...sheet, contractIds: g.contractIds, leadingBoundary },
        new Date('2027-01-05T00:00:00+09:00'),
      );
    };
    const [pt, ft] = await Promise.all(segments.map(reasonsOf));
    const after = pt.find((r) => r.reviewReason === 'AFTER_CONTRACT_END');
    expect(after?.detail).toContain('2026년 12월 5일');
    expect(after?.detail).toContain('12월 8일');
    expect(ft.map((r) => r.reviewReason)).not.toContain('AFTER_CONTRACT_END');
  });

  describe('4대보험 가입은 장의 계약 목록으로 판정한다 — 하루 겹친 직전 계약의 가입이 다른 형태 장에 섞이지 않는다(WHALEERP-821 리뷰)', () => {
    const NOT_INSURED = {
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: false,
    };
    const BOTH = {
      isHealthPensionInsured: true,
      isEmploymentInjuryInsured: true,
    };
    /** 그 장에 보이는 4대보험 공제 줄(금액 미입력, 3.3% 끔) */
    const insuranceLines = (insurance: typeof BOTH) =>
      [
        'NATIONAL_PENSION',
        'HEALTH_INSURANCE',
        'LONG_TERM_CARE_INSURANCE',
        'EMPLOYMENT_INSURANCE',
      ].filter((itemCode) =>
        isItemCodeShown(
          { itemCategory: 'BASIC', itemCode, amount: null },
          false,
          insurance,
        ),
      );
    /** 장 둘을 상세 · 확정(장 하나)과 목록 · 나눠 넣기(여러 장) 두 길로 판정 */
    const judge = async (
      db: ReturnType<typeof fakeDb>,
      sheets: { start: string; end: string; type: 'FULL_TIME' | 'PART_TIME' }[],
    ) => {
      const periods = sheets.map((x) => ({
        staffMemberId: 30,
        periodStartDate: d(x.start),
        periodEndDate: d(x.end),
        employmentType: x.type,
      }));
      const many = await payslipInsuranceMany(db as never, periods);
      const one = await Promise.all(
        periods.map((p) => payslipInsurance(db as never, p)),
      );
      expect(periods.map(many)).toEqual(one);
      return one;
    };

    it('정직원 가입(11/1 ~) → 파트 미가입(12/17 ~) — 파트 장 미가입: 3.3% 켜서 저장할 수 있고 4대보험 줄이 없다, 정직원 장은 가입', async () => {
      const db = fakeDb(
        [
          full(7, {
            ...closedAt('2026-12-17'),
            isHealthPensionInsured: true,
            isEmploymentInjuryInsured: true,
          }),
          part(8, { startDate: d('2026-12-17') }),
        ],
        [],
      );
      const [ft, pt] = await judge(db, [
        { start: '2026-12-01', end: '2026-12-16', type: 'FULL_TIME' },
        { start: '2026-12-17', end: '2026-12-31', type: 'PART_TIME' },
      ]);
      expect(pt).toEqual(NOT_INSURED);
      expect(isInsured(pt)).toBe(false); // 3.3% 켬 저장 · 확정을 막지 않는다
      expect(insuranceLines(pt)).toEqual([]);
      expect(ft).toEqual(BOTH);
      expect(insuranceLines(ft)).toHaveLength(4);
    });

    it('파트 가입(11/1 ~) → 정직원 미가입(12/10 ~) — 파트 장만 가입(3.3% 불가), 정직원 장은 4대보험 줄이 없다', async () => {
      const db = fakeDb(
        [
          part(7, {
            ...closedAt('2026-12-10'),
            isHealthPensionInsured: true,
          }),
          full(8, { startDate: d('2026-12-10') }),
        ],
        [],
      );
      const [pt, ft] = await judge(db, [
        { start: '2026-12-01', end: '2026-12-09', type: 'PART_TIME' },
        { start: '2026-12-10', end: '2026-12-31', type: 'FULL_TIME' },
      ]);
      expect(pt).toEqual({
        isHealthPensionInsured: true,
        isEmploymentInjuryInsured: false,
      });
      expect(isInsured(pt)).toBe(true);
      expect(ft).toEqual(NOT_INSURED);
      expect(insuranceLines(ft)).toEqual([]);
    });

    it('나누기 전 섞인 한 장(12/1 ~ 12/31)은 지금처럼 기간 계약 전부 — 직전 계약 가입이 보인다', async () => {
      const db = fakeDb(
        [
          full(7, { ...closedAt('2026-12-17'), isHealthPensionInsured: true }),
          part(8, { startDate: d('2026-12-17') }),
        ],
        [],
      );
      const [mixed] = await judge(db, [
        { start: '2026-12-01', end: '2026-12-31', type: 'PART_TIME' },
      ]);
      expect(mixed.isHealthPensionInsured).toBe(true);
    });
  });
});
