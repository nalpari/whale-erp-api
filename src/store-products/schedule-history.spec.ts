import {
  appliedAt,
  baseSpans,
  dayEnd,
  pairChanges,
  replaceSchedules,
  rewriteSchedules,
  scheduleOnDate,
  schedulePlan,
  versionsOf,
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
  until: null as Date | null,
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
/** 지난 값 — 적용 시작 row.appliedAt, 바뀐 때 to */
const history = <T extends { appliedAt: Date }>(row: T, to: string) => ({
  ...row,
  until: kst(to) as Date | null,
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

describe('pairChanges', () => {
  it('기본끼리는 같은 시작일이면 수정, 그다음 같은 역할 · 상품 리스트는 수정, 나머지는 삭제 · 등록', () => {
    const oldBase = base(1, 10, '2026-12-01 09:00');
    const oldPeriod = period(2, 20, '2026-12-20', '2026-12-31', '2026-12-01');
    const gone = period(3, 30, '2026-12-01', '2026-12-31', '2026-12-01');
    const { remove, update, add } = pairChanges(
      [oldBase, oldPeriod, gone],
      [
        { ...oldPeriod, endDate: d('2027-01-10') },
        { ...oldBase, productListId: 11 },
        { ...gone, productListId: 31 },
      ],
    );
    expect(
      update.map((u) => [u.row.productListScheduleId, u.next.productListId]),
    ).toEqual([
      [1, 11],
      [2, 20],
    ]);
    expect(remove.map((r) => r.productListScheduleId)).toEqual([3]);
    expect(add.map((a) => a.productListId)).toEqual([31]);
  });
});

describe('replaceSchedules', () => {
  const tx = (createdIds: number[] = []) => {
    let next = 0;
    return {
      productListScheduleHistory: { createMany: jest.fn() },
      productListSchedule: {
        deleteMany: jest.fn(),
        update: jest.fn(),
        createManyAndReturn: jest.fn(({ data }: { data: object[] }) =>
          Promise.resolve(
            data.map((row) => ({
              ...row,
              productListScheduleId: createdIds[next++],
            })),
          ),
        ),
      },
    };
  };
  const at = kst('2026-12-24 10:00');
  const historiesOf = (db: ReturnType<typeof tx>) =>
    (
      db.productListScheduleHistory.createMany.mock.calls as [
        [{ data: Record<string, unknown>[] }],
      ]
    )[0][0].data;

  it('바뀐 줄은 제자리에서 고치고 바뀐 뒤 값을 UPDATE 로 기록한다', async () => {
    const db = tx();
    const old = base(1, 10, '2026-12-01 09:00');
    await replaceSchedules(
      db as never,
      [{ storeId: 7, saved: [old], next: [{ ...old, productListId: 11 }] }],
      at,
      5,
    );
    expect(db.productListSchedule.deleteMany).not.toHaveBeenCalled();
    expect(db.productListSchedule.update).toHaveBeenCalledWith({
      where: { productListScheduleId: 1 },
      data: expect.objectContaining({
        productListId: 11,
        updatedBy: 5,
      }) as object,
    });
    expect(historiesOf(db)).toEqual([
      expect.objectContaining({
        productListScheduleId: 1,
        changeType: 'UPDATE',
        storeId: 7,
        productListId: 11,
        createdAt: at,
        createdBy: 5,
      }),
    ]);
  });

  it('짝 없는 줄은 삭제된 값을 DELETE 로, 새 줄은 CREATE 로 — 삭제 → 닫는 수정 → 여는 수정 → 등록 순서', async () => {
    const db = tx([9]);
    const todayBase = base(1, 10, '2026-12-01 09:00');
    const planned = base(2, 12, '2026-12-20 09:00', {
      startDate: d('2026-12-25'),
    });
    const gone = period(3, 30, '2026-12-20', '2026-12-31', '2026-12-01 09:00');
    await replaceSchedules(
      db as never,
      [
        {
          storeId: 7,
          saved: [todayBase, planned, gone],
          next: [
            // 익일부터 복사 — 오늘 기본은 오늘로 끝나고(닫는 수정), 예정 기본이 바뀌고(여는 수정), 새 기간
            { ...todayBase, endDate: d('2026-12-24') },
            { ...planned, productListId: 12, generalPriceListId: 50 },
            period(0, 40, '2027-01-01', '2027-01-31', '2026-12-24 10:00'),
          ],
        },
      ],
      at,
      5,
    );
    const updates = db.productListSchedule.update.mock.calls as [
      { where: { productListScheduleId: number } },
    ][];
    expect(updates.map(([u]) => u.where.productListScheduleId)).toEqual([1, 2]);
    const order = (fn: jest.Mock) => fn.mock.invocationCallOrder[0];
    expect(order(db.productListSchedule.deleteMany)).toBeLessThan(
      order(db.productListSchedule.update),
    );
    expect(
      db.productListSchedule.update.mock.invocationCallOrder[1],
    ).toBeLessThan(order(db.productListSchedule.createManyAndReturn));
    expect(
      historiesOf(db).map((h) => [
        h.productListScheduleId,
        h.changeType,
        h.productListId,
      ]),
    ).toEqual([
      [3, 'DELETE', 30],
      [1, 'UPDATE', 10],
      [2, 'UPDATE', 12],
      [9, 'CREATE', 40],
    ]);
  });

  it('줄 번호(pairWith)가 있으면 그 줄과 짝짓는다 — 같은 리스트의 기간 줄 둘을 한 번에 고쳐도 엇갈리지 않는다', async () => {
    const db = tx([9]);
    const later = period(3, 20, '2027-03-01', '2027-03-10', '2026-12-01 09:00');
    const running = period(2, 20, '2026-12-01', '2027-01-31', '2026-12-01');
    await replaceSchedules(
      db as never,
      [
        {
          storeId: 7,
          // DB 가 예정 줄을 먼저 돌려줘도
          saved: [later, running],
          next: [
            // 새 줄이 먼저 와도 — 번호가 없는 줄만 추측한다
            period(0, 20, '2027-04-01', '2027-04-10', '2026-12-24 10:00'),
            { ...running, endDate: d('2027-02-05'), pairWith: 2 },
            { ...later, endDate: d('2027-03-20'), pairWith: 3 },
          ],
        },
      ],
      at,
      5,
    );
    expect(db.productListSchedule.deleteMany).not.toHaveBeenCalled();
    expect(
      historiesOf(db).map((h) => [
        h.productListScheduleId,
        h.changeType,
        h.startDate,
        h.endDate,
      ]),
    ).toEqual([
      [2, 'UPDATE', d('2026-12-01'), d('2027-02-05')],
      [3, 'UPDATE', d('2027-03-01'), d('2027-03-20')],
      [9, 'CREATE', d('2027-04-01'), d('2027-04-10')],
    ]);
  });

  it('줄 번호가 그 점포의 줄이 아니면 쓰지 않고 오류다', async () => {
    const db = tx();
    const row = period(2, 20, '2026-12-01', '2027-01-31', '2026-12-01');
    await expect(
      replaceSchedules(
        db as never,
        [{ storeId: 7, saved: [row], next: [{ ...row, pairWith: 99 }] }],
        at,
        5,
      ),
    ).rejects.toThrow('pairWith=99');
    expect(db.productListSchedule.update).not.toHaveBeenCalled();
  });

  it('바뀐 줄이 없으면 아무것도 쓰지 않는다', async () => {
    const db = tx();
    const row = base(1, 10, '2026-12-01 09:00');
    await replaceSchedules(
      db as never,
      [{ storeId: 7, saved: [row], next: [{ ...row }] }],
      at,
      5,
    );
    expect(db.productListScheduleHistory.createMany).not.toHaveBeenCalled();
    expect(db.productListSchedule.deleteMany).not.toHaveBeenCalled();
    expect(db.productListSchedule.update).not.toHaveBeenCalled();
    expect(db.productListSchedule.createManyAndReturn).not.toHaveBeenCalled();
  });
});

describe('versionsOf', () => {
  it('등록 · 수정 줄은 다음 줄까지의 값, 삭제 줄은 버전이 아니다', () => {
    const h = (id: number, scheduleId: number, type: string, at: string) => ({
      productListScheduleHistoryId: id,
      productListScheduleId: scheduleId,
      changeType: type,
      createdAt: kst(at),
    });
    const versions = versionsOf([
      h(3, 1, 'DELETE', '2026-12-24 15:00'),
      h(1, 1, 'CREATE', '2026-12-01 09:00'),
      h(2, 1, 'UPDATE', '2026-12-24 10:00'),
      h(4, 2, 'CREATE', '2026-12-24 15:00'),
    ]);
    expect(
      versions.map((v) => [
        v.productListScheduleHistoryId,
        v.appliedAt,
        v.until,
      ]),
    ).toEqual([
      [1, kst('2026-12-01 09:00'), kst('2026-12-24 10:00')],
      [2, kst('2026-12-24 10:00'), kst('2026-12-24 15:00')],
      [4, kst('2026-12-24 15:00'), null],
    ]);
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
      update: jest.fn(),
      createManyAndReturn: jest.fn(),
    },
    productListScheduleHistory: { createMany: jest.fn() },
  });

  it('끝난 기간 줄은 삭제된 리스트를 가리켜도 그대로, 나머지는 바뀐 줄만 고치고 이력에 기록한다', async () => {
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
    // 끝나지 않은 줄(종료일이 없거나 오늘 이후)이 있는 점포만 찾는다
    expect(tx.productListSchedule.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          AND: [
            { productListId: 6 },
            {
              OR: [{ endDate: null }, { endDate: { gte: d('2026-12-24') } }],
            },
          ],
        },
      }),
    );
    // 진행 중 기간은 삭제, 기본은 제자리에서 수정 — 끝난 기간은 그대로
    expect(tx.productListSchedule.deleteMany).toHaveBeenCalledWith({
      where: { productListScheduleId: { in: [3] } },
    });
    expect(tx.productListSchedule.update).toHaveBeenCalledWith({
      where: { productListScheduleId: 1 },
      data: expect.objectContaining({ productListId: 1 }) as object,
    });
    expect(tx.productListSchedule.createManyAndReturn).not.toHaveBeenCalled();
    const [[{ data: histories }]] = tx.productListScheduleHistory.createMany
      .mock.calls as [
      [{ data: { productListScheduleId: number; changeType: string }[] }],
    ];
    expect(
      histories.map((h) => [h.productListScheduleId, h.changeType]),
    ).toEqual([
      [3, 'DELETE'],
      [1, 'UPDATE'],
    ]);
  });

  it('끝나지 않은 줄이 없으면 아무것도 쓰지 않는다', async () => {
    const tx = txOf([], []);
    await rewriteSchedules(tx as never, { productListId: 6 }, () => null, 9);
    expect(tx.productListSchedule.findMany).toHaveBeenCalledTimes(1);
    expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
  });
});
