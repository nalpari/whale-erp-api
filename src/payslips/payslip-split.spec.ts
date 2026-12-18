import {
  allocateSplit,
  deductionSplitOf,
  employmentBoundaries,
  isFirstSend,
  isSplitPeriod,
  loadSplitGroup,
  payMonthLabel,
  rangeText,
  sendGroups,
  sendTogether,
  sendTogetherCount,
  sheetNeedsSplit,
  siblingNotConfirmedMessage,
  type SegmentContract,
  splitItemsOf,
  splitLabel,
  splitSegments,
  type SplitSheet,
  unconfirmedSiblings,
} from './payslip-split';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('splitSegments — 고용 형태가 바뀐 달의 구간 나누기(PAY-25)', () => {
  const c = (
    contractId: number,
    employmentType: 'FULL_TIME' | 'PART_TIME' | null,
    start: string,
    end: string | null = null,
  ): SegmentContract => ({ contractId, employmentType, start, end });
  const split = (contracts: SegmentContract[]) =>
    splitSegments(contracts, '2026-12-01', '2026-12-31', 'PART_TIME');

  it('형태가 안 바뀌면 그 달 전체 한 장 — 같은 형태 계약이 이어져도 한 장, 참조 계약은 가장 늦게 시작한 것', () => {
    expect(
      split([
        c(7, 'PART_TIME', '2026-11-01', '2026-12-10'),
        c(8, 'PART_TIME', '2026-12-11'),
      ]),
    ).toEqual([
      {
        start: '2026-12-01',
        end: '2026-12-31',
        employmentType: 'PART_TIME',
        contractId: 8,
        contractIds: [8, 7],
      },
    ]);
  });

  it('파트 → 정직원이면 정직원 계약 시작일에서 자른다', () => {
    expect(
      split([
        c(7, 'PART_TIME', '2026-11-01', '2026-12-06'),
        c(8, 'FULL_TIME', '2026-12-07'),
      ]),
    ).toEqual([
      {
        start: '2026-12-01',
        end: '2026-12-06',
        employmentType: 'PART_TIME',
        contractId: 7,
        contractIds: [7],
      },
      {
        start: '2026-12-07',
        end: '2026-12-31',
        employmentType: 'FULL_TIME',
        contractId: 8,
        contractIds: [8],
      },
    ]);
  });

  it('재계약 첫날 겹친 직전 계약(효력 끝 = 새 계약 시작일)은 다른 형태 장의 계약 목록에 들지 않는다', () => {
    expect(
      split([
        c(7, 'PART_TIME', '2026-11-01', '2026-12-10'),
        c(8, 'FULL_TIME', '2026-12-10'),
      ]).map((g) => [g.start, g.end, g.contractIds]),
    ).toEqual([
      ['2026-12-01', '2026-12-09', [7]],
      ['2026-12-10', '2026-12-31', [8]],
    ]);
    // 고용 형태가 빈 계약은 앞 계약의 형태로 거른다
    expect(
      split([
        c(7, 'FULL_TIME', '2026-11-01', '2026-12-10'),
        c(8, 'PART_TIME', '2026-12-10', '2026-12-20'),
        c(9, null, '2026-12-20'),
      ]).map((g) => g.contractIds),
    ).toEqual([[7], [9, 8]]);
  });

  it('계약 사이 빈 날은 앞 구간 — 파트 12/1 ~ 12/5, 정직원 12/10 ~ 이면 12/1 ~ 12/9 · 12/10 ~ 12/31', () => {
    expect(
      split([
        c(7, 'PART_TIME', '2026-11-01', '2026-12-05'),
        c(8, 'FULL_TIME', '2026-12-10'),
      ]).map((g) => [g.start, g.end, g.employmentType]),
    ).toEqual([
      ['2026-12-01', '2026-12-09', 'PART_TIME'],
      ['2026-12-10', '2026-12-31', 'FULL_TIME'],
    ]);
  });

  it('파트 → 정직원 → 파트면 세 구간', () => {
    expect(
      split([
        c(7, 'PART_TIME', '2026-11-01', '2026-12-05'),
        c(8, 'FULL_TIME', '2026-12-06', '2026-12-20'),
        c(9, 'PART_TIME', '2026-12-21'),
      ]).map((g) => [g.start, g.end, g.employmentType, g.contractId]),
    ).toEqual([
      ['2026-12-01', '2026-12-05', 'PART_TIME', 7],
      ['2026-12-06', '2026-12-20', 'FULL_TIME', 8],
      ['2026-12-21', '2026-12-31', 'PART_TIME', 9],
    ]);
  });

  it('달 중간에 처음 시작해도 첫 구간은 기간 첫날부터 · 고용 형태가 빈 계약은 앞 계약의 형태', () => {
    expect(
      split([
        c(7, 'FULL_TIME', '2026-12-10', '2026-12-15'),
        c(8, null, '2026-12-16'),
      ]),
    ).toEqual([
      {
        start: '2026-12-01',
        end: '2026-12-31',
        employmentType: 'FULL_TIME',
        contractId: 8,
        contractIds: [8, 7],
      },
    ]);
  });

  it('기간 첫날 전에 시작한 계약끼리는 늦게 시작한 계약의 형태로 시작한다 · 계약이 없으면 빈 배열', () => {
    expect(
      split([
        c(7, 'PART_TIME', '2026-10-01', null),
        c(8, 'FULL_TIME', '2026-11-01'),
      ]).map((g) => g.employmentType),
    ).toEqual(['FULL_TIME']);
    expect(split([])).toEqual([]);
  });

  /** 모든 구간의 계약 목록이 비지 않고 참조 계약은 그 첫 번째 */
  const wellFormed = (segments: ReturnType<typeof split>) => {
    for (const g of segments) {
      expect(g.contractIds.length).toBeGreaterThan(0);
      expect(g.contractId).toBe(g.contractIds[0]);
    }
    return segments;
  };

  it('형태가 다른 두 계약이 같은 날 시작하면 한 묶음 — 늦은 계약(contractId 큰 것)의 형태 하나, 빈 구간이 생기지 않는다(리뷰 Critical)', () => {
    expect(
      wellFormed(
        split([
          c(7, 'PART_TIME', '2026-11-01', '2026-12-10'),
          c(9, 'FULL_TIME', '2026-12-10'),
          c(8, 'PART_TIME', '2026-12-10'),
        ]),
      ),
    ).toEqual([
      {
        start: '2026-12-01',
        end: '2026-12-09',
        employmentType: 'PART_TIME',
        contractId: 7,
        contractIds: [7],
      },
      {
        start: '2026-12-10',
        end: '2026-12-31',
        employmentType: 'FULL_TIME',
        contractId: 9,
        contractIds: [9],
      },
    ]);
    // 늦은 계약이 파트면 파트 한 장(같은 날 정직원은 그 장 목록에 들지 않는다)
    expect(
      wellFormed(
        split([
          c(7, 'PART_TIME', '2026-11-01', '2026-12-10'),
          c(8, 'FULL_TIME', '2026-12-10'),
          c(9, 'PART_TIME', '2026-12-10'),
        ]),
      ),
    ).toEqual([
      {
        start: '2026-12-01',
        end: '2026-12-31',
        employmentType: 'PART_TIME',
        contractId: 9,
        contractIds: [9, 7],
      },
    ]);
  });

  it('시작 전에 종료된 계약(12/10 시작 정직원을 12/5 에 종료 — 효력 끝 < 시작)은 하루도 효력이 없어 빼고 나누지 않는다(리뷰 Critical)', () => {
    expect(
      wellFormed(
        split([
          c(7, 'PART_TIME', '2026-11-01'),
          c(8, 'FULL_TIME', '2026-12-10', '2026-12-05'),
        ]),
      ),
    ).toEqual([
      {
        start: '2026-12-01',
        end: '2026-12-31',
        employmentType: 'PART_TIME',
        contractId: 7,
        contractIds: [7],
      },
    ]);
    // 그 계약 하나뿐이면 계약 없음
    expect(split([c(8, 'FULL_TIME', '2026-12-10', '2026-12-05')])).toEqual([]);
  });

  it('파트 → 파트 → 정직원 → 정직원 → 정직원 다섯 계약이면 두 장', () => {
    const segments = wellFormed(
      split([
        c(1, 'PART_TIME', '2026-11-01', '2026-12-05'),
        c(2, 'PART_TIME', '2026-12-05', '2026-12-10'),
        c(3, 'FULL_TIME', '2026-12-10', '2026-12-15'),
        c(4, 'FULL_TIME', '2026-12-15', '2026-12-20'),
        c(5, 'FULL_TIME', '2026-12-20'),
      ]),
    );
    expect(
      segments.map((g) => [g.start, g.end, g.employmentType, g.contractIds]),
    ).toEqual([
      ['2026-12-01', '2026-12-09', 'PART_TIME', [2, 1]],
      ['2026-12-10', '2026-12-31', 'FULL_TIME', [5, 4, 3]],
    ]);
  });
});

describe('employmentBoundaries — 기간 앞 · 뒤 날이 다른 고용 형태인가(PAY-25)', () => {
  const contract = (
    contractId: number,
    employmentType: string,
    startDate: string,
    endDate: string | null = null,
  ) => ({
    contractId,
    employmentType,
    startDate: d(startDate),
    endDate: endDate && d(endDate),
    status: 'SIGNED',
    contractStatusHistories: [],
  });

  it('앞 날 · 뒤 날이 든 범위의 계약 형태로 본다 — 1일 · 말일 경계(앞 · 뒤 달)도', async () => {
    const findMany = jest
      .fn()
      // 앞 날(11/30)이 든 11/1 ~ 11/30 — 정직원
      .mockResolvedValueOnce([contract(7, 'FULL_TIME', '2026-01-01')])
      // 뒤 날(1/1)이 든 1/1 ~ 1/31 — 계약 없음
      .mockResolvedValueOnce([]);
    const db = { contract: { findMany } };
    await expect(
      employmentBoundaries(db as never, {
        staffMemberId: 30,
        periodStartDate: d('2026-12-01'),
        periodEndDate: d('2026-12-31'),
        employmentType: 'PART_TIME',
      }),
    ).resolves.toEqual({
      leadingBoundary: true,
      trailingBoundary: false,
      leadingFrom: '2026-12-01',
    });
  });

  it('달 중간에 나눈 앞 장은 뒤 경계, 뒷 장은 앞 경계', async () => {
    const pt = contract(7, 'PART_TIME', '2026-11-01', '2026-12-06');
    const ft = contract(8, 'FULL_TIME', '2026-12-07');
    // 앞 장(파트 12/1 ~ 12/6) — 앞 날 11/30 은 파트, 뒤 날 12/7 이 든 12/7 ~ 12/31 은 정직원(파트 계약은 12/6 까지라 DB 가 거른다)
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([pt])
      .mockResolvedValueOnce([ft]);
    await expect(
      employmentBoundaries({ contract: { findMany } } as never, {
        staffMemberId: 30,
        periodStartDate: d('2026-12-01'),
        periodEndDate: d('2026-12-06'),
        employmentType: 'PART_TIME',
      }),
    ).resolves.toEqual({
      leadingBoundary: false,
      trailingBoundary: true,
      leadingFrom: null,
    });
    // 뒷 장(정직원 12/7 ~ 12/31) — 앞 날 12/6 이 든 12/1 ~ 12/6 은 파트, 뒤 날 1/1 은 정직원 그대로
    findMany
      .mockReset()
      .mockResolvedValueOnce([pt])
      .mockResolvedValueOnce([ft]);
    await expect(
      employmentBoundaries({ contract: { findMany } } as never, {
        staffMemberId: 30,
        periodStartDate: d('2026-12-07'),
        periodEndDate: d('2026-12-31'),
        employmentType: 'FULL_TIME',
      }),
    ).resolves.toEqual({
      leadingBoundary: true,
      trailingBoundary: false,
      leadingFrom: null,
    });
  });
});

describe('라벨 · 나눈 장 판정', () => {
  it('기간이 그 달 1일 ~ 말일이 아니면 나눈 장', () => {
    expect(isSplitPeriod('2026-12-01', '2026-12-31')).toBe(false);
    expect(isSplitPeriod(d('2026-02-01'), d('2026-02-28'))).toBe(false);
    expect(isSplitPeriod('2026-12-01', '2026-12-06')).toBe(true);
    expect(isSplitPeriod('2026-12-07', '2026-12-31')).toBe(true);
  });

  it('「12월 · 파트타이머(12/1 ~ 12/6)」 — 월 · 일은 0 을 채우지 않는다', () => {
    expect(rangeText('2026-12-01', '2026-12-06')).toBe('12/1 ~ 12/6');
    expect(splitLabel(d('2026-12-07'), d('2026-12-31'), 'FULL_TIME')).toBe(
      '12월 · 정직원(12/7 ~ 12/31)',
    );
    expect(
      payMonthLabel({
        periodStartDate: d('2026-03-01'),
        periodEndDate: d('2026-03-31'),
        employmentType: 'PART_TIME',
      }),
    ).toBe('3월');
    expect(
      payMonthLabel({
        periodStartDate: d('2026-03-01'),
        periodEndDate: d('2026-03-09'),
        employmentType: 'PART_TIME',
      }),
    ).toBe('3월 · 파트타이머(3/1 ~ 3/9)');
  });
});

describe('allocateSplit — 그달 합계를 과세 지급액 비율로(PAY-25)', () => {
  const pt = {
    payslipId: 1,
    taxableGrossAmount: 1_000_000,
    employmentType: 'PART_TIME' as const,
  };
  const ft = {
    payslipId: 2,
    taxableGrossAmount: 2_000_000,
    employmentType: 'FULL_TIME' as const,
  };
  const amounts = (total: number, sheets = [pt, ft]) =>
    allocateSplit(total, sheets).map((s) => s.amount);

  it('1 : 2 — 원 미만 버림, 끝전은 정직원 장', () => {
    expect(amounts(150_000)).toEqual([50_000, 100_000]);
    expect(amounts(74_350)).toEqual([24_783, 49_567]);
    expect(amounts(7_430)).toEqual([2_476, 4_954]);
    expect(amounts(100_001)).toEqual([33_333, 66_668]);
    expect(allocateSplit(100_001, [pt, ft])).toEqual([
      { payslipId: 1, amount: 33_333, isRemainder: false },
      { payslipId: 2, amount: 66_668, isRemainder: true },
    ]);
    expect(amounts(0)).toEqual([0, 0]);
  });

  it('정직원 장이 둘(정직원 → 파트 → 정직원)이면 끝전은 마지막 정직원 장 · 정직원 장이 없으면 마지막 장', () => {
    const ft2 = { ...ft, payslipId: 3, taxableGrossAmount: 1_000_000 };
    const shares = allocateSplit(100, [
      { ...ft, taxableGrossAmount: 1_000_000 },
      pt,
      ft2,
    ]);
    expect(shares.map((s) => [s.amount, s.isRemainder])).toEqual([
      [33, false],
      [33, false],
      [34, true],
    ]);
    expect(
      allocateSplit(10, [pt, { ...pt, payslipId: 9 }]).map(
        (s) => s.isRemainder,
      ),
    ).toEqual([false, true]);
  });

  it('장이 없거나 분모(과세 지급액 합)가 0 이하면 던진다 — 부르는 쪽이 막으므로 버그', () => {
    expect(() => allocateSplit(150_000, [])).toThrow(/allocateSplit/);
    expect(() =>
      allocateSplit(150_000, [
        { payslipId: 1, taxableGrossAmount: 0, employmentType: 'PART_TIME' },
        { payslipId: 2, taxableGrossAmount: 0, employmentType: 'FULL_TIME' },
      ]),
    ).toThrow(/allocateSplit/);
  });

  it('곱이 2^53 을 넘어도 정확하다', () => {
    expect(
      amounts(100_000_000, [
        { ...pt, taxableGrossAmount: 2_000_000_000 },
        { ...ft, taxableGrossAmount: 1_000_000_000 },
      ]),
    ).toEqual([66_666_666, 33_333_334]);
  });
});

describe('splitItemsOf · deductionSplitOf — 나눌 수 있는 공제와 다시 나눌 안내', () => {
  const line = (
    payslipItemId: number,
    itemCode: string,
    over: object = {},
  ) => ({
    payslipItemId,
    payslipItemMasterId: { NATIONAL_PENSION: 12, INCOME_TAX: 16 }[itemCode]!,
    itemCategory: 'BASIC' as const,
    itemName: itemCode === 'INCOME_TAX' ? '소득세' : '국민연금',
    isTaxFree: false,
    isEntered: false,
    adjustedAmount: null,
    calculatedAmount: null,
    payslipItemMaster: { itemCode },
    ...over,
  });
  const sheet = (over: Partial<SplitSheet> = {}) =>
    ({
      payslipId: 1,
      staffMemberId: 30,
      periodStartDate: d('2026-12-01'),
      periodEndDate: d('2026-12-06'),
      employmentType: 'PART_TIME',
      status: 'DRAFTING',
      isWithholdingApplied: false,
      grossPayAmount: 1_000_000,
      totalDeductionAmount: 0,
      netPayAmount: 1_000_000,
      updatedAt: d('2026-12-10'),
      payslipItems: [line(11, 'NATIONAL_PENSION'), line(12, 'INCOME_TAX')],
      taxableGrossAmount: 1_000_000,
      insurance: {
        isHealthPensionInsured: true,
        isEmploymentInjuryInsured: true,
      },
      ...over,
    }) as SplitSheet;
  const ftSheet = (over: Partial<SplitSheet> = {}) =>
    sheet({
      payslipId: 2,
      periodStartDate: d('2026-12-07'),
      periodEndDate: d('2026-12-31'),
      employmentType: 'FULL_TIME',
      taxableGrossAmount: 2_000_000,
      payslipItems: [line(21, 'NATIONAL_PENSION'), line(22, 'INCOME_TAX')],
      ...over,
    });

  it('참여 장(그 공제 줄이 보이는 장)이 둘 이상인 항목만 — 4대보험은 가입, 소득세는 3.3% 끈 장', () => {
    expect(splitItemsOf([sheet(), ftSheet()])).toEqual([
      {
        payslipItemMasterId: 12,
        itemCode: 'NATIONAL_PENSION',
        itemName: '국민연금',
        payslipIds: [1, 2],
      },
      {
        payslipItemMasterId: 16,
        itemCode: 'INCOME_TAX',
        itemName: '소득세',
        payslipIds: [1, 2],
      },
    ]);
    // 파트 장 3.3% 켬 · 미가입 — 참여 장이 정직원 장 하나뿐이라 나눌 항목이 없다
    expect(
      splitItemsOf([
        sheet({
          isWithholdingApplied: true,
          insurance: {
            isHealthPensionInsured: false,
            isEmploymentInjuryInsured: false,
          },
        }),
        ftSheet(),
      ]),
    ).toEqual([]);
  });

  it('모두 넣었고 지금 과세 지급액으로 다시 나눈 몫과 다르면 isStale — 하나라도 미입력이면 보지 않는다', () => {
    const entered = (a: number, b: number) => [
      sheet({
        payslipItems: [
          line(11, 'NATIONAL_PENSION', { isEntered: true, adjustedAmount: a }),
        ],
      }),
      ftSheet({
        payslipItems: [
          line(21, 'NATIONAL_PENSION', { isEntered: true, adjustedAmount: b }),
        ],
      }),
    ];
    expect(deductionSplitOf(entered(50_000, 100_000)).isStale).toBe(false);
    expect(deductionSplitOf(entered(60_000, 90_000)).isStale).toBe(true);
    expect(deductionSplitOf([sheet(), ftSheet()]).isStale).toBe(false);
  });
});

describe('묶음 발송 판정(PAY-25)', () => {
  const g = (payslipId: number, status: string, sent: boolean) => ({
    payslipId,
    staffMemberId: 30,
    status,
    periodStartDate: d(payslipId === 1 ? '2026-12-01' : '2026-12-07'),
    periodEndDate: d(payslipId === 1 ? '2026-12-06' : '2026-12-31'),
    employmentType: payslipId === 1 ? 'PART_TIME' : 'FULL_TIME',
    payslipDispatches: sent ? [{ payslipDispatchId: 1 }] : [],
  });

  it('보낸 적 없는 장이 있으면 처음 보냄 — 확정 · 발송이 아닌 장이 막는다. 모두 한 번 이상 보냈으면 막지 않는다', () => {
    const first = [g(1, 'CONFIRMED', false), g(2, 'REVIEWING', false)];
    expect(isFirstSend(first as never)).toBe(true);
    expect(unconfirmedSiblings(first as never).map((x) => x.payslipId)).toEqual(
      [2],
    );
    const again = [g(1, 'CONFIRMED', true), g(2, 'REVIEWING', true)];
    expect(unconfirmedSiblings(again as never)).toEqual([]);
  });

  it('문구 — 여럿이면 「 · 」로 잇는다', () => {
    expect(
      siblingNotConfirmedMessage([g(2, 'REVIEWING', false)] as never),
    ).toBe('같은 달 정직원 명세서(12/7 ~ 12/31)를 먼저 확정해 주세요.');
    expect(
      siblingNotConfirmedMessage([
        g(1, 'DRAFTING', false),
        g(2, 'REVIEWING', false),
      ] as never),
    ).toBe(
      '같은 달 파트타이머 명세서(12/1 ~ 12/6) · 정직원 명세서(12/7 ~ 12/31)를 먼저 확정해 주세요.',
    );
  });

  describe('함께 보낼 장 · 상세 sendTogetherCount(결정 기록 18) — 발송과 같은 함수', () => {
    const counts = (group: ReturnType<typeof g>[]) =>
      group.map((x) => sendTogetherCount(group as never, x.payslipId));

    it('두 장 확정 · 처음 보냄 — 다른 확정 장을 함께 보내고 두 장 모두 2', () => {
      const group = [g(1, 'CONFIRMED', false), g(2, 'CONFIRMED', false)];
      expect(sendTogether(group as never, 2)).toEqual({
        pending: [],
        otherIds: [1],
      });
      expect(counts(group)).toEqual([2, 2]);
    });

    it('파트 장만 확정 — 보낼 수 없어(pending) 파트 장 0, 정직원 장(검토 중)은 확정이 아니라 0', () => {
      const group = [g(1, 'CONFIRMED', false), g(2, 'REVIEWING', false)];
      expect(
        sendTogether(group as never, 1).pending.map((x) => x.payslipId),
      ).toEqual([2]);
      expect(counts(group)).toEqual([0, 0]);
    });

    it('모두 보낸 뒤 두 장을 확정 취소 → 다시 확정 — 처음 보냄이 아니라 이 장만, 두 장 모두 1(재영님 시나리오)', () => {
      const group = [g(1, 'CONFIRMED', true), g(2, 'CONFIRMED', true)];
      expect(sendTogether(group as never, 2)).toEqual({
        pending: [],
        otherIds: [],
      });
      expect(counts(group)).toEqual([1, 1]);
    });

    it('모두 보낸 뒤 다른 장은 검토 중 · 이 장은 확정 — 처음 보냄이 아니라 다른 장 상태를 보지 않고 이 장 1', () => {
      const group = [g(1, 'REVIEWING', true), g(2, 'CONFIRMED', true)];
      expect(sendTogether(group as never, 2)).toEqual({
        pending: [],
        otherIds: [],
      });
      expect(counts(group)).toEqual([0, 1]);
    });

    it('세 장 묶음 · 처음 보냄 — 장1 발송 완료(이력 있음) · 장2 · 3 확정(이력 없음)이면 장2 는 장3 과 함께 2', () => {
      // 파트 12/1 ~ 6 · 정직원 12/7 ~ 19 · 파트 12/20 ~ 31
      const group = [
        g(1, 'SENT', true),
        { ...g(2, 'CONFIRMED', false), periodEndDate: d('2026-12-19') },
        {
          ...g(3, 'CONFIRMED', false),
          periodStartDate: d('2026-12-20'),
          employmentType: 'PART_TIME',
        },
      ];
      expect(sendTogether(group as never, 2)).toEqual({
        pending: [],
        otherIds: [3],
      });
      expect(counts(group)).toEqual([0, 2, 2]);
    });

    it('처음 보냄에서 한 장 메일만 실패(그 장은 확정 · 발송 이력 실패) — 남은 확정 장 1, 보낸 장 0', () => {
      // 1 은 메일 실패로 확정 그대로(성공 이력 없음), 2 는 발송 완료
      const group = [g(1, 'CONFIRMED', false), g(2, 'SENT', true)];
      expect(counts(group)).toEqual([1, 0]);
    });

    it('나누지 않은 장 — 확정이면 1, 작성 중 · 검토 중 · 발송 완료면 0', () => {
      for (const [status, sent, count] of [
        ['CONFIRMED', false, 1],
        ['CONFIRMED', true, 1],
        ['DRAFTING', false, 0],
        ['REVIEWING', true, 0],
        ['SENT', true, 0],
      ] as const)
        expect(sendTogetherCount([g(2, status, sent)] as never, 2)).toBe(count);
    });
  });
});

/** 계약 한 줄(구간 나누기 · 4대보험이 읽는 칸) */
const dbContract = (
  contractId: number,
  employmentType: 'FULL_TIME' | 'PART_TIME',
  start: string,
  over: object = {},
) => ({
  contractId,
  staffMemberId: 30,
  employmentType,
  startDate: d(start),
  endDate: null,
  status: 'SIGNED',
  contractStatusHistories: [],
  staffMember: { retiredDate: null },
  isHealthPensionInsured: false,
  isEmploymentInjuryInsured: false,
  ...over,
});

describe('sheetNeedsSplit — 나누지 않은 섞인 장(PAY-25)', () => {
  const sheet = (status: string, start = '2026-12-01', end = '2026-12-31') => ({
    staffMemberId: 30,
    periodStartDate: d(start),
    periodEndDate: d(end),
    employmentType: 'PART_TIME' as const,
    status: status as never,
  });
  const db = (rows: object[]) => ({
    contract: { findMany: jest.fn().mockResolvedValue(rows) },
  });
  const mixed = [
    dbContract(7, 'PART_TIME', '2026-11-01', { endDate: d('2026-12-09') }),
    dbContract(8, 'FULL_TIME', '2026-12-10'),
  ];

  it('확정 · 발송이면 false — 계약을 읽지 않는다(구간 나누기를 돌리지 않음)', async () => {
    for (const status of ['CONFIRMED', 'SENT']) {
      const fake = db(mixed);
      expect(await sheetNeedsSplit(fake as never, sheet(status))).toBe(false);
      expect(fake.contract.findMany).not.toHaveBeenCalled();
    }
  });

  it('작성 중 · 구간 하나면 false, 검토 중 · 구간 둘이면 true', async () => {
    expect(
      await sheetNeedsSplit(
        db([dbContract(7, 'PART_TIME', '2026-11-01')]) as never,
        sheet('DRAFTING'),
      ),
    ).toBe(false);
    expect(await sheetNeedsSplit(db(mixed) as never, sheet('REVIEWING'))).toBe(
      true,
    );
  });

  it('구간 하나인데 그 형태가 저장 형태와 다르면 true — 파트 초안 뒤 1일자 정직원 재계약(결정 기록 14)', async () => {
    const renewed = [
      dbContract(7, 'PART_TIME', '2026-11-01', { endDate: d('2026-12-01') }),
      dbContract(8, 'FULL_TIME', '2026-12-01'),
    ];
    expect(await sheetNeedsSplit(db(renewed) as never, sheet('DRAFTING'))).toBe(
      true,
    );
  });

  it('형태가 같고 참조 계약만 바뀐 장(1일자 파트 재계약)은 false', async () => {
    const renewed = [
      dbContract(7, 'PART_TIME', '2026-11-01', { endDate: d('2026-12-01') }),
      dbContract(8, 'PART_TIME', '2026-12-01'),
    ];
    expect(await sheetNeedsSplit(db(renewed) as never, sheet('DRAFTING'))).toBe(
      false,
    );
  });
});

describe('loadSplitGroup — 같은 달 장들의 과세 지급액 · 장마다 4대보험(PAY-25)', () => {
  it('정직원 장 식대(비과세) 200,000 · 지급 총액 2,200,000 → 과세 2,000,000, 가입은 장의 계약 목록대로 장마다 다르다', async () => {
    const sheetRow = (
      payslipId: number,
      employmentType: 'FULL_TIME' | 'PART_TIME',
      start: string,
      end: string,
      grossPayAmount: number,
      taxFree: number,
    ) => ({
      payslipId,
      staffMemberId: 30,
      periodStartDate: d(start),
      periodEndDate: d(end),
      employmentType,
      status: 'DRAFTING',
      isWithholdingApplied: false,
      grossPayAmount,
      totalDeductionAmount: 0,
      netPayAmount: grossPayAmount,
      updatedAt: d(start),
      payslipItems: taxFree
        ? [
            {
              payslipItemId: payslipId * 10,
              payslipItemMasterId: 9,
              itemCategory: 'EARNING',
              itemName: '식대',
              isTaxFree: true,
              isEntered: true,
              adjustedAmount: taxFree,
              calculatedAmount: null,
              payslipItemMaster: { itemCode: 'MEAL_ALLOWANCE' },
            },
          ]
        : [],
    });
    const db = {
      payslip: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            sheetRow(1, 'PART_TIME', '2026-12-01', '2026-12-09', 600_000, 0),
            sheetRow(
              2,
              'FULL_TIME',
              '2026-12-10',
              '2026-12-31',
              2_200_000,
              200_000,
            ),
          ]),
      },
      contract: {
        findMany: jest.fn(
          ({ where }: { where: { startDate: { lte: Date } } }) =>
            Promise.resolve(
              [
                // 파트(미가입) — 12/10 0시에 닫힘(하루 겹침), 정직원(가입)
                dbContract(7, 'PART_TIME', '2026-11-01', {
                  endDate: d('2027-10-31'),
                  status: 'ENDED',
                  contractStatusHistories: [
                    { changedAt: new Date('2026-12-10T00:00:00+09:00') },
                  ],
                }),
                dbContract(8, 'FULL_TIME', '2026-12-10', {
                  isHealthPensionInsured: true,
                  isEmploymentInjuryInsured: true,
                }),
              ].filter((c) => c.startDate <= where.startDate.lte),
            ),
        ),
      },
    };
    const group = await loadSplitGroup(db as never, 30, d('2026-12-01'));
    expect(group.map((g) => g.taxableGrossAmount)).toEqual([
      600_000, 2_000_000,
    ]);
    expect(group.map((g) => g.insurance)).toEqual([
      { isHealthPensionInsured: false, isEmploymentInjuryInsured: false },
      { isHealthPensionInsured: true, isEmploymentInjuryInsured: true },
    ]);
  });
});

describe('sendGroups — 묶음 발송 판정이 읽는 장', () => {
  it('직원 · 그 달 장 모두, 기간 순 — 발송 이력은 성공한 이메일(channel EMAIL · status SUCCEEDED)만 하나', async () => {
    const db = { payslip: { findMany: jest.fn().mockResolvedValue([]) } };
    await sendGroups(db as never, [30, 31], '2026-12');
    const args = (
      db.payslip.findMany.mock.calls as [Record<string, unknown>][]
    )[0][0];
    expect(args.where).toEqual({
      staffMemberId: { in: [30, 31] },
      periodStartDate: { gte: d('2026-12-01'), lt: d('2027-01-01') },
    });
    expect(args.orderBy).toEqual([
      { periodStartDate: 'asc' },
      { payslipId: 'asc' },
    ]);
    expect(
      (args.select as { payslipDispatches: unknown }).payslipDispatches,
    ).toEqual({
      where: { channel: 'EMAIL', status: 'SUCCEEDED' },
      take: 1,
      select: { payslipDispatchId: true },
    });
  });
});
