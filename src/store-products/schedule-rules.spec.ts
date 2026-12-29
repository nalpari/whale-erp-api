import {
  scheduleError,
  type Choice,
  type SavedSchedule,
  type ScheduleInput,
  priceScheduleOn,
  pastError,
  PAST_MESSAGES,
} from './schedule-rules';

describe('scheduleError', () => {
  const today = '2026-12-18';
  const choices: Choice[] = [
    { productListId: 1, isStandard: true, general: [], promotions: [] },
    {
      productListId: 2,
      isStandard: false,
      general: [20],
      promotions: [
        { id: 30, startDate: '2026-12-01', endDate: '2026-12-31' },
        { id: 31, startDate: '2026-11-01', endDate: '2026-12-17' },
      ],
    },
    { productListId: 3, isStandard: false, general: [21], promotions: [] },
  ];
  const base: ScheduleInput = { productListId: 1 };
  const period = (
    startDate: string,
    endDate: string,
    extra: Partial<ScheduleInput> = {},
  ): ScheduleInput => ({ productListId: 2, startDate, endDate, ...extra });
  const check = (b: ScheduleInput | null, periods: ScheduleInput[] = []) =>
    scheduleError(b, periods, choices, today);

  it('기본 없음', () => {
    expect(check(null)).toBe('기본 상품 리스트를 선택해 주세요.');
  });

  it('선택지 밖 리스트', () => {
    expect(check({ productListId: 9 })).toBe(
      '이 점포에서 선택할 수 없는 상품 리스트입니다.',
    );
  });

  it('표준에 일반 가격', () => {
    expect(check({ productListId: 1, generalPriceListId: 20 })).toBe(
      '표준 상품 리스트에는 일반 가격 리스트를 선택할 수 없습니다.',
    );
  });

  it('남의 리스트 일반 가격', () => {
    expect(check({ productListId: 2, generalPriceListId: 21 })).toBe(
      '그 상품 리스트의 일반 가격 리스트가 아닙니다.',
    );
  });

  it('기간 날짜 빠짐', () => {
    expect(check(base, [{ productListId: 2, startDate: '2026-12-20' }])).toBe(
      '기간 상품 리스트는 시작일 · 종료일을 선택해 주세요.',
    );
  });

  it('종료일 앞섬', () => {
    expect(check(base, [period('2026-12-20', '2026-12-19')])).toBe(
      '종료일은 시작일 이후로 선택해 주세요.',
    );
  });

  it('기간 겹침 — 앞 종료일 = 뒤 시작일도 겹침', () => {
    expect(
      check(base, [
        period('2026-12-25', '2026-12-30'),
        period('2026-12-20', '2026-12-25'),
      ]),
    ).toBe('기간 상품 리스트끼리 기간이 겹칩니다.');
    expect(
      check(base, [
        period('2026-12-26', '2026-12-30'),
        period('2026-12-20', '2026-12-25'),
      ]),
    ).toBeNull();
  });

  it('끝난 프로모션', () => {
    expect(check({ productListId: 2, promotionPriceListId: 31 })).toBe(
      '선택할 수 없는 프로모션 가격 리스트입니다.',
    );
    expect(check({ productListId: 2, promotionPriceListId: 99 })).toBe(
      '선택할 수 없는 프로모션 가격 리스트입니다.',
    );
  });

  it('기간과 안 겹치는 프로모션', () => {
    expect(
      check(base, [
        period('2027-01-01', '2027-01-10', { promotionPriceListId: 30 }),
      ]),
    ).toBe('기간과 겹치지 않는 프로모션은 선택할 수 없습니다.');
  });

  it('기본 줄 프로모션은 기간 검사 없음', () => {
    expect(check({ productListId: 2, promotionPriceListId: 30 })).toBeNull();
  });

  it('정상 → null', () => {
    expect(
      check({ productListId: 2, generalPriceListId: 20 }, [
        period('2026-12-20', '2026-12-31', {
          generalPriceListId: 20,
          promotionPriceListId: 30,
        }),
        { productListId: 3, startDate: '2027-01-01', endDate: '2027-01-31' },
      ]),
    ).toBeNull();
  });

  describe('저장값 · 지난 기간은 선택지 검사를 건너뛴다', () => {
    // 끝난 프로모션 31(12-17 끝) · 지금은 고를 수 없는 리스트 9 · 지운 일반 가격 99
    const saved: SavedSchedule[] = [
      {
        listRole: 'DEFAULT',
        productListId: 1,
        startDate: null,
        endDate: null,
        generalPriceListId: null,
        promotionPriceListId: null,
      },
      {
        listRole: 'PERIOD',
        productListId: 2,
        startDate: '2026-12-01',
        endDate: '2026-12-20',
        generalPriceListId: 20,
        promotionPriceListId: 31,
      },
      {
        listRole: 'PERIOD',
        productListId: 9,
        startDate: '2027-02-01',
        endDate: '2027-02-28',
        generalPriceListId: 99,
        promotionPriceListId: null,
      },
    ];
    const keep = (b: ScheduleInput | null, periods: ScheduleInput[]) =>
      scheduleError(b, periods, choices, today, saved);

    it('(a) 끝난 프로모션을 그대로 둔 줄 + 새 기간 줄 → 통과', () => {
      expect(
        keep(base, [
          period('2026-12-01', '2026-12-20', {
            generalPriceListId: 20,
            promotionPriceListId: 31,
          }),
          { productListId: 3, startDate: '2027-01-01', endDate: '2027-01-31' },
        ]),
      ).toBeNull();
    });

    it('그대로 둔 줄이 지금 고를 수 없는 리스트 · 지운 일반 가격이어도 통과', () => {
      expect(
        keep(base, [
          period('2026-12-01', '2026-12-20', {
            generalPriceListId: 20,
            promotionPriceListId: 31,
          }),
          {
            productListId: 9,
            startDate: '2027-02-01',
            endDate: '2027-02-28',
            generalPriceListId: 99,
          },
        ]),
      ).toBeNull();
    });

    it('(b) 같은 줄의 프로모션을 끝난 다른 것으로 바꾸면 400', () => {
      const choicesWithOther: Choice[] = choices.map((c) =>
        c.productListId === 2
          ? {
              ...c,
              promotions: [
                ...c.promotions,
                { id: 32, startDate: '2026-11-01', endDate: '2026-12-10' },
              ],
            }
          : c,
      );
      expect(
        scheduleError(
          base,
          [
            period('2026-12-01', '2026-12-20', {
              generalPriceListId: 20,
              promotionPriceListId: 32,
            }),
          ],
          choicesWithOther,
          today,
          saved,
        ),
      ).toBe('선택할 수 없는 프로모션 가격 리스트입니다.');
    });

    it('(c) 저장되지 않은 지난 기간 줄은 막는다(2026-12-23)', () => {
      expect(
        keep(base, [
          period('2026-12-01', '2026-12-20', {
            generalPriceListId: 20,
            promotionPriceListId: 31,
          }),
          { productListId: 3, startDate: '2026-11-01', endDate: '2026-11-10' },
        ]),
      ).toBe(PAST_MESSAGES.start);
    });

    it('기본 줄은 값이 같아야만 건너뛴다 — 기간 줄과 같은 값이어도 역할이 다르면 검사', () => {
      expect(keep({ productListId: 9, generalPriceListId: 99 }, [])).toBe(
        '이 점포에서 선택할 수 없는 상품 리스트입니다.',
      );
    });

    it('기본 줄은 오늘을 덮는 기본 줄과 같을 때만 건너뛴다 — 끝난 · 예정된 기본 줄과 같으면 검사', () => {
      // 익일부터 복사로 12-17 에 끝난 기본 9(그 뒤 삭제 · 매핑 해제), 지금 기본 1, 12-20 부터 기본 9
      const bases: SavedSchedule[] = [
        {
          listRole: 'DEFAULT',
          productListId: 9,
          startDate: null,
          endDate: '2026-12-17',
          generalPriceListId: 99,
          promotionPriceListId: null,
        },
        {
          listRole: 'DEFAULT',
          productListId: 1,
          startDate: '2026-12-18',
          endDate: '2026-12-19',
          generalPriceListId: null,
          promotionPriceListId: null,
        },
        {
          listRole: 'DEFAULT',
          productListId: 9,
          startDate: '2026-12-20',
          endDate: null,
          generalPriceListId: 99,
          promotionPriceListId: null,
        },
      ];
      const send = (b: ScheduleInput) =>
        scheduleError(b, [], choices, today, bases);
      expect(send({ productListId: 9, generalPriceListId: 99 })).toBe(
        '이 점포에서 선택할 수 없는 상품 리스트입니다.',
      );
      expect(send(base)).toBeNull();
      expect(
        scheduleError(
          base,
          [],
          choices.filter((c) => c.productListId !== 1),
          today,
          bases,
        ),
      ).toBeNull();
    });

    it('건너뛴 줄도 날짜 앞뒤 · 기간 겹침은 검사한다', () => {
      expect(
        keep(base, [
          { productListId: 9, startDate: '2026-11-01', endDate: '2026-12-17' },
          { productListId: 3, startDate: '2026-12-10', endDate: '2026-12-31' },
        ]),
      ).toBe('기간 상품 리스트끼리 기간이 겹칩니다.');
      expect(
        keep(base, [
          { productListId: 9, startDate: '2026-12-17', endDate: '2026-11-01' },
        ]),
      ).toBe('종료일은 시작일 이후로 선택해 주세요.');
    });
  });
});

describe('priceScheduleOn', () => {
  const today = '2026-12-18';
  const base = (productListId: number) => ({
    productListScheduleId: 1,
    listRole: 'DEFAULT' as const,
    productListId,
    startDate: null,
    endDate: null,
  });
  const period = (
    productListScheduleId: number,
    productListId: number,
    startDate: string,
    endDate: string,
  ) => ({
    productListScheduleId,
    listRole: 'PERIOD' as const,
    productListId,
    startDate,
    endDate,
  });
  const standard = { productListId: 5, isStandard: true };
  const summer = { productListId: 6, isStandard: false };
  // 여름이 두 번, 사이에 겨울
  const rows = [
    base(5),
    period(2, 6, '2026-12-01', '2026-12-05'),
    period(3, 7, '2026-12-10', '2026-12-20'),
    period(4, 6, '2026-12-25', '2026-12-31'),
  ];

  it.each([
    ['2026-11-30', null],
    ['2026-12-01', 2],
    ['2026-12-05', 2],
    ['2026-12-06', null],
    ['2026-12-25', 4],
    ['2026-12-31', 4],
  ])('같은 리스트 기간 둘 — %s 에는 줄 %s', (date, id) => {
    const on = priceScheduleOn(rows, summer, today, date);
    expect(on.priceDate).toBe(date);
    expect(on.isApplied).toBe(id !== null);
    expect(on.schedule?.productListScheduleId ?? null).toBe(id);
  });

  it('기본 리스트는 기간이 없는 날에만, 다른 기간에 덮이면 걸려 있지 않다', () => {
    expect(priceScheduleOn(rows, standard, today, '2026-12-07')).toMatchObject({
      isApplied: true,
      schedule: { productListScheduleId: 1 },
    });
    expect(priceScheduleOn(rows, standard, today, '2026-12-10')).toMatchObject({
      isApplied: false,
      schedule: null,
    });
  });

  it('기본이면서 기간에도 걸린 리스트는 기간 줄이 먼저다', () => {
    const on = priceScheduleOn(
      [base(6), period(2, 6, '2026-12-01', '2026-12-31')],
      summer,
      today,
    );
    expect(on).toMatchObject({
      priceDate: today,
      schedule: { productListScheduleId: 2 },
    });
  });

  it('기본 줄이 없는 옛 데이터 — 표준이 기본이고 줄은 없다', () => {
    expect(priceScheduleOn([], standard, today)).toEqual({
      priceDate: today,
      isApplied: true,
      schedule: null,
    });
    // 표준이 아닌 리스트는 기본이 되지 않는다
    expect(
      priceScheduleOn(rows.slice(1), summer, today, '2026-12-07'),
    ).toMatchObject({ isApplied: false, schedule: null });
  });

  it('겹친 기간은 늦게 시작한 것, 시작일이 같으면 나중 줄 — 픽업(scheduleOn)과 같다', () => {
    const overlapped = [
      base(5),
      period(9, 6, '2026-12-01', '2026-12-31'),
      period(3, 7, '2026-12-10', '2026-12-20'),
      period(4, 6, '2026-12-10', '2026-12-12'),
    ];
    const idOn = (date: string) =>
      priceScheduleOn(overlapped, summer, today, date).schedule
        ?.productListScheduleId;
    expect(idOn('2026-12-11')).toBe(4);
    expect(idOn('2026-12-15')).toBeUndefined();
    expect(idOn('2026-12-21')).toBe(9);
  });

  it('기본 날짜 — 기본 리스트는 오늘, 기간 리스트는 지난 기간이어도 첫 기간의 시작일', () => {
    expect(priceScheduleOn(rows, standard, today).priceDate).toBe(today);
    expect(priceScheduleOn(rows, summer, today).priceDate).toBe('2026-12-01');
    expect(
      priceScheduleOn(
        [base(5), period(2, 6, '2027-01-01', '2027-01-31')],
        summer,
        today,
      ).priceDate,
    ).toBe('2027-01-01');
  });
});

describe('pastError — 지난 날짜는 바꾸지 않는다(2026-12-23)', () => {
  const today = '2026-12-23';
  const ended = {
    productListId: 2,
    startDate: '2026-12-05',
    endDate: '2026-12-20',
    generalPriceListId: 20,
    promotionPriceListId: null,
  };
  const running = {
    productListId: 3,
    startDate: '2026-12-21',
    endDate: '2027-01-11',
    generalPriceListId: null,
    promotionPriceListId: null,
  };
  const future = {
    productListId: 2,
    startDate: '2027-01-16',
    endDate: '2027-01-28',
    generalPriceListId: null,
    promotionPriceListId: null,
  };
  const saved = [ended, running, future];

  it('그대로 두면 통과 · 예정 기간은 옮기거나 삭제해도 통과', () => {
    expect(pastError([ended, running, future], saved, today)).toBeNull();
    expect(
      pastError(
        [
          ended,
          running,
          { ...future, startDate: '2027-02-01', endDate: '2027-02-05' },
        ],
        saved,
        today,
      ),
    ).toBeNull();
    expect(pastError([ended, running], saved, today)).toBeNull();
  });

  it('종료된 기간을 삭제 · 변경하면 막는다', () => {
    expect(pastError([running], saved, today)).toBe(PAST_MESSAGES.ended);
    expect(
      pastError([{ ...ended, endDate: '2026-12-22' }, running], saved, today),
    ).toBe(PAST_MESSAGES.ended);
    expect(
      pastError(
        [{ ...ended, generalPriceListId: null }, running],
        saved,
        today,
      ),
    ).toBe(PAST_MESSAGES.ended);
  });

  it('진행 중인 기간 — 종료일만 오늘 이후로 바꿀 수 있다', () => {
    expect(
      pastError([ended, { ...running, endDate: '2026-12-23' }], saved, today),
    ).toBeNull();
    expect(
      pastError([ended, { ...running, endDate: '2026-12-22' }], saved, today),
    ).toBe(PAST_MESSAGES.runningEnd);
    expect(
      pastError([ended, { ...running, startDate: '2026-12-19' }], saved, today),
    ).toBe(PAST_MESSAGES.running);
    expect(
      pastError([ended, { ...running, productListId: 2 }], saved, today),
    ).toBe(PAST_MESSAGES.running);
    expect(pastError([ended], saved, today)).toBe(PAST_MESSAGES.running);
  });

  it('오늘 전에 시작하는 새 줄 · 지난 날짜로 옮긴 줄은 막고, 오늘 시작은 통과', () => {
    expect(
      pastError(
        [ended, running, { ...future, startDate: '2026-12-22' }],
        saved,
        today,
      ),
    ).toBe(PAST_MESSAGES.start);
    expect(
      pastError(
        [
          ended,
          running,
          { productListId: 9, startDate: '2026-11-01', endDate: '2026-11-03' },
        ],
        saved,
        today,
      ),
    ).toBe(PAST_MESSAGES.start);
    expect(
      pastError(
        [{ productListId: 9, startDate: '2026-12-23', endDate: '2026-12-30' }],
        [],
        today,
      ),
    ).toBeNull();
  });
});
