import {
  scheduleError,
  type Choice,
  type SavedSchedule,
  type ScheduleInput,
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
    expect(check(null)).toBe('기본 상품 리스트를 골라 주세요.');
  });

  it('선택지 밖 리스트', () => {
    expect(check({ productListId: 9 })).toBe(
      '이 점포에서 고를 수 없는 상품 리스트입니다.',
    );
  });

  it('표준에 일반 가격', () => {
    expect(check({ productListId: 1, generalPriceListId: 20 })).toBe(
      '표준 상품 리스트에는 일반 가격 리스트를 고를 수 없습니다.',
    );
  });

  it('남의 리스트 일반 가격', () => {
    expect(check({ productListId: 2, generalPriceListId: 21 })).toBe(
      '그 상품 리스트의 일반 가격 리스트가 아닙니다.',
    );
  });

  it('기간 날짜 빠짐', () => {
    expect(check(base, [{ productListId: 2, startDate: '2026-12-20' }])).toBe(
      '기간 상품 리스트는 시작일 · 종료일을 골라 주세요.',
    );
  });

  it('종료일 앞섬', () => {
    expect(check(base, [period('2026-12-20', '2026-12-19')])).toBe(
      '종료일은 시작일 이후로 골라 주세요.',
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
      '고를 수 없는 프로모션 가격 리스트입니다.',
    );
    expect(check({ productListId: 2, promotionPriceListId: 99 })).toBe(
      '고를 수 없는 프로모션 가격 리스트입니다.',
    );
  });

  it('기간과 안 겹치는 프로모션', () => {
    expect(
      check(base, [
        period('2027-01-01', '2027-01-10', { promotionPriceListId: 30 }),
      ]),
    ).toBe('기간과 겹치지 않는 프로모션은 고를 수 없습니다.');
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
      ).toBe('고를 수 없는 프로모션 가격 리스트입니다.');
    });

    it('(c) 지난 기간 줄은 저장값이 아니고 리스트가 비활성이어도 통과', () => {
      expect(
        keep(base, [
          { productListId: 9, startDate: '2026-11-01', endDate: '2026-12-17' },
        ]),
      ).toBeNull();
    });

    it('기본 줄은 값이 같아야만 건너뛴다 — 기간 줄과 같은 값이어도 역할이 다르면 검사', () => {
      expect(keep({ productListId: 9, generalPriceListId: 99 }, [])).toBe(
        '이 점포에서 고를 수 없는 상품 리스트입니다.',
      );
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
      ).toBe('종료일은 시작일 이후로 골라 주세요.');
    });
  });
});
