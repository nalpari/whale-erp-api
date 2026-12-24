import {
  appliedAt,
  baseSpans,
  dayEnd,
  replaceSchedules,
  rewriteSchedules,
  scheduleOnDate,
  schedulePlan,
  type SavedScheduleRow,
} from './schedule-history';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
/** 한국 시각 'YYYY-MM-DD HH:mm' */
const kst = (s: string) => new Date(`${s.replace(' ', 'T')}:00.000+09:00`);
const base = (id: number, listId: number, at: string, extra = {}) => ({
  productListScheduleId: id,
  listRole: 'DEFAULT' as const,
  productListId: listId,
  generalPriceListId: null,
  promotionPriceListId: null,
  startDate: null,
  endDate: null,
  appliedAt: kst(at),
  createdAt: kst(at),
  isHistory: false,
  ...extra,
});
const period = (
  id: number,
  listId: number,
  start: string,
  end: string,
  at: string,
  extra = {},
) => ({
  ...base(id, listId, at),
  listRole: 'PERIOD' as const,
  startDate: d(start),
  endDate: d(end),
  ...extra,
});
/** 이력 줄 — 적용 시작 from, 바뀐 때 to */
const history = <T extends { appliedAt: Date }>(row: T, to: string) => ({
  ...row,
  createdAt: kst(to),
  isHistory: true,
});
type Row = ReturnType<typeof base> | ReturnType<typeof period>;
const listAt = (rows: Row[], at: string, day: string) =>
  scheduleOnDate(appliedAt(rows, kst(at)), d(day))?.productListId ?? null;

describe('schedulePlan', () => {
  const saved: SavedScheduleRow[] = [
    base(1, 10, '2026-12-01 09:00'),
    period(2, 20, '2026-12-20', '2026-12-31', '2026-12-01 09:00'),
  ];

  it('같은 줄은 그대로, 진행 중 기간의 종료일만 바꿔도 바뀐 줄이다', () => {
    const { remove, add } = schedulePlan(saved, [
      { ...saved[0] },
      { ...saved[1], endDate: d('2027-01-05') },
    ]);
    expect(remove.map((r) => r.productListScheduleId)).toEqual([2]);
    expect(add).toEqual([
      expect.objectContaining({ productListId: 20, endDate: d('2027-01-05') }),
    ]);
  });

  it('기간을 더하기만 하면 지우는 줄이 없다', () => {
    const extra = period(0, 30, '2027-01-10', '2027-01-20', '2026-12-24 10:00');
    const { remove, add } = schedulePlan(saved, [...saved, extra]);
    expect(remove).toEqual([]);
    expect(add).toEqual([extra]);
  });
});

describe('replaceSchedules', () => {
  const tx = () => ({
    productListScheduleHistory: { createMany: jest.fn() },
    productListSchedule: { deleteMany: jest.fn(), createMany: jest.fn() },
  });

  it('바뀐 줄은 적용 시작과 함께 이력에 등록한 뒤 지우고, 새 줄은 같은 시각으로 넣는다', async () => {
    const db = tx();
    const at = kst('2026-12-24 10:00');
    const old = base(1, 10, '2026-12-01 09:00');
    await replaceSchedules(
      db as never,
      [{ storeId: 7, saved: [old], next: [{ ...old, productListId: 11 }] }],
      at,
      5,
    );
    expect(db.productListScheduleHistory.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          productListScheduleId: 1,
          storeId: 7,
          productListId: 10,
          appliedAt: kst('2026-12-01 09:00'),
          createdAt: at,
          createdBy: 5,
        }),
      ],
    });
    expect(db.productListSchedule.deleteMany).toHaveBeenCalledWith({
      where: { productListScheduleId: { in: [1] } },
    });
    expect(db.productListSchedule.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          storeId: 7,
          productListId: 11,
          createdAt: at,
        }),
      ],
    });
    expect(
      db.productListScheduleHistory.createMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      db.productListSchedule.deleteMany.mock.invocationCallOrder[0],
    );
  });

  it('아직 적용되지 않은 줄(익일부터 복사)은 이력 없이 지운다', async () => {
    const db = tx();
    const pending = base(1, 10, '2026-12-25 00:00');
    await replaceSchedules(
      db as never,
      [
        {
          storeId: 7,
          saved: [pending],
          next: [{ ...pending, productListId: 11 }],
        },
      ],
      kst('2026-12-24 10:00'),
      5,
    );
    expect(db.productListScheduleHistory.createMany).not.toHaveBeenCalled();
    expect(db.productListSchedule.deleteMany).toHaveBeenCalled();
  });

  it('바뀐 줄이 없으면 아무것도 쓰지 않는다', async () => {
    const db = tx();
    const row = base(1, 10, '2026-12-01 09:00');
    await replaceSchedules(
      db as never,
      [{ storeId: 7, saved: [row], next: [{ ...row }] }],
      kst('2026-12-24 10:00'),
      5,
    );
    expect(db.productListScheduleHistory.createMany).not.toHaveBeenCalled();
    expect(db.productListSchedule.deleteMany).not.toHaveBeenCalled();
    expect(db.productListSchedule.createMany).not.toHaveBeenCalled();
  });
});

describe('시각 T 에 적용 중이던 줄', () => {
  it('하루에 두 번 바꾸면 시각마다 그때의 줄이다', () => {
    // 10시에 기간 「여름」(20) → 「여름2」(21), 15시에 「여름2」 → 「여름3」(22)
    const rows = [
      base(1, 10, '2026-12-01 09:00'),
      history(
        period(2, 20, '2026-12-20', '2026-12-31', '2026-12-01 09:00'),
        '2026-12-24 10:00',
      ),
      history(
        period(3, 21, '2026-12-20', '2026-12-31', '2026-12-24 10:00'),
        '2026-12-24 15:00',
      ),
      period(4, 22, '2026-12-20', '2026-12-31', '2026-12-24 15:00'),
    ];
    expect(listAt(rows, '2026-12-24 09:59', '2026-12-24')).toBe(20);
    expect(listAt(rows, '2026-12-24 10:00', '2026-12-24')).toBe(21);
    expect(listAt(rows, '2026-12-24 14:59', '2026-12-24')).toBe(21);
    expect(listAt(rows, '2026-12-24 15:00', '2026-12-24')).toBe(22);
    // 지난 날은 그 날이 끝날 때 — 오늘 바꾼 기간이면 오늘은 새 줄
    expect(
      scheduleOnDate(appliedAt(rows, dayEnd(d('2026-12-24'))), d('2026-12-24'))
        ?.productListId,
    ).toBe(22);
  });

  it('익일부터 복사하면 오늘은 바뀌기 전 기본, 익일 0시부터 새 기본이다', () => {
    const rows = [
      history(base(1, 10, '2026-12-01 09:00'), '2026-12-25 00:00'),
      base(2, 11, '2026-12-25 00:00'),
    ];
    expect(listAt(rows, '2026-12-24 23:59', '2026-12-24')).toBe(10);
    expect(listAt(rows, '2026-12-25 00:00', '2026-12-25')).toBe(11);
    expect(
      scheduleOnDate(appliedAt(rows, dayEnd(d('2026-12-24'))), d('2026-12-24'))
        ?.productListId,
    ).toBe(10);
  });

  it('익일부터 복사한 뒤 오늘 다시 저장하면 그때부터 새로 저장한 기본이다', () => {
    const rows = [
      history(base(1, 10, '2026-12-01 09:00'), '2026-12-25 00:00'),
      base(3, 12, '2026-12-24 16:00'),
    ];
    expect(listAt(rows, '2026-12-24 15:00', '2026-12-24')).toBe(10);
    expect(listAt(rows, '2026-12-24 16:00', '2026-12-24')).toBe(12);
  });

  it('기간을 더하기만 하면 더하기 전 시각에는 그 기간이 걸리지 않는다', () => {
    const rows = [
      base(1, 10, '2026-12-01 09:00'),
      period(2, 20, '2026-12-24', '2026-12-31', '2026-12-24 10:00'),
    ];
    expect(listAt(rows, '2026-12-24 09:00', '2026-12-24')).toBe(10);
    expect(listAt(rows, '2026-12-24 10:00', '2026-12-24')).toBe(20);
  });

  it('첫 기본 줄을 넣기 전 시각은 그 첫 기본이다', () => {
    const rows = [base(1, 10, '2026-12-17 09:00')];
    expect(listAt(rows, '2026-12-10 12:00', '2026-12-10')).toBe(10);
  });
});

describe('baseSpans', () => {
  it('지난 기본을 같은 값끼리 이어 묶고, 지금 기본 줄의 날은 뺀다', () => {
    const rows = [
      history(base(1, 10, '2026-12-01 09:00'), '2026-12-10 10:00'),
      history(base(2, 11, '2026-12-10 10:00'), '2026-12-10 11:00'),
      history(base(3, 12, '2026-12-10 11:00'), '2026-12-20 10:00'),
      base(4, 13, '2026-12-20 10:00'),
    ];
    const spans = baseSpans(rows, d('2026-12-24'));
    expect(
      spans.map((s) => [
        s.row.productListId,
        s.startDate?.toISOString().slice(0, 10) ?? null,
        s.endDate.toISOString().slice(0, 10),
      ]),
    ).toEqual([
      [10, null, '2026-12-09'],
      [12, '2026-12-10', '2026-12-19'],
    ]);
  });

  it('익일부터 복사한 날의 오늘은 이력이다', () => {
    const rows = [
      history(base(1, 10, '2026-12-01 09:00'), '2026-12-25 00:00'),
      base(2, 11, '2026-12-25 00:00'),
    ];
    expect(baseSpans(rows, d('2026-12-24')).map((s) => s.endDate)).toEqual([
      d('2026-12-24'),
    ]);
  });

  it('이력이 없으면 빈 목록이다', () => {
    expect(
      baseSpans([base(1, 10, '2026-12-01 09:00')], d('2026-12-24')),
    ).toEqual([]);
  });
});

describe('rewriteSchedules', () => {
  beforeEach(() => jest.useFakeTimers({ now: kst('2026-12-24 15:00') }));
  afterEach(() => jest.useRealTimers());
  const txOf = (hit: number[], saved: unknown[]) => ({
    productListSchedule: {
      findMany: jest
        .fn()
        .mockResolvedValueOnce(hit.map((storeId) => ({ storeId })))
        .mockResolvedValueOnce(saved),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    productListScheduleHistory: { createMany: jest.fn() },
  });

  it('끝난 기간 줄은 삭제된 리스트를 가리켜도 그대로, 나머지는 바뀐 줄만 이력과 함께 교체한다', async () => {
    const ended = {
      ...period(2, 6, '2026-11-01', '2026-11-30', '2026-10-01 09:00'),
      storeId: 3,
    };
    const running = {
      ...period(3, 6, '2026-12-20', '2026-12-31', '2026-12-01 09:00'),
      storeId: 3,
    };
    const def = { ...base(1, 6, '2026-10-01 09:00'), storeId: 3 };
    const tx = txOf([3], [def, ended, running]);
    await rewriteSchedules(
      tx as never,
      { productListId: 6 },
      (row) =>
        row.listRole === 'PERIOD' ? null : { ...row, productListId: 1 },
      9,
    );
    // 끝나지 않은 줄(기본이거나 종료일 >= 오늘)이 있는 점포만 찾는다
    expect(tx.productListSchedule.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          AND: [
            { productListId: 6 },
            {
              OR: [
                { listRole: 'DEFAULT' },
                { endDate: { gte: d('2026-12-24') } },
              ],
            },
          ],
        },
      }),
    );
    expect(tx.productListSchedule.deleteMany).toHaveBeenCalledWith({
      where: { productListScheduleId: { in: [1, 3] } },
    });
    const [[{ data: histories }]] = tx.productListScheduleHistory.createMany
      .mock.calls as [[{ data: { productListScheduleId: number }[] }]];
    expect(histories.map((h) => h.productListScheduleId)).toEqual([1, 3]);
    const [[{ data: adds }]] = tx.productListSchedule.createMany.mock.calls as [
      [{ data: Record<string, unknown>[] }],
    ];
    expect(adds).toEqual([
      expect.objectContaining({
        listRole: 'DEFAULT',
        productListId: 1,
        storeId: 3,
      }),
    ]);
    expect(adds[0]).not.toHaveProperty('productListScheduleId');
  });

  it('끝나지 않은 줄이 없으면 아무것도 쓰지 않는다', async () => {
    const tx = txOf([], []);
    await rewriteSchedules(tx as never, { productListId: 6 }, () => null, 9);
    expect(tx.productListSchedule.findMany).toHaveBeenCalledTimes(1);
    expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
  });
});
