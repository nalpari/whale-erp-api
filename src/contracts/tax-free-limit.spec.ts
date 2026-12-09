import {
  checkTaxFreeLimits,
  readTaxFreeLimits,
  TAX_FREE_LIMIT_INACTIVE,
  TAX_FREE_LIMIT_MISSING,
  TAX_FREE_LIMIT_NOT_NUMBER,
} from './tax-free-limit';

describe('비과세 상한 공통코드 TAX_FREE_LIMIT(WHALEERP-817)', () => {
  const row = (itemCode: string, label = '200000') => ({
    itemCode,
    label,
    status: 'ACTIVE',
    isDeleted: false,
    codeGroup: { status: 'ACTIVE', isDeleted: false },
  });
  const both = [row('MEAL_ALLOWANCE'), row('CAR_ALLOWANCE')];
  const read = (rows: unknown[]) =>
    readTaxFreeLimits({
      codeItem: { findMany: jest.fn().mockResolvedValue(rows) },
    } as never);

  it('플랫폼 원본 두 상세의 코드명을 상한으로 읽는다', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([
        row('MEAL_ALLOWANCE'),
        row('CAR_ALLOWANCE', '150000'),
      ]);
    await expect(
      readTaxFreeLimits({ codeItem: { findMany } } as never),
    ).resolves.toEqual({
      limits: { mealAllowanceAmount: 200000, carAllowanceAmount: 150000 },
    });
    expect(findMany).toHaveBeenCalledWith({
      where: {
        groupCode: 'TAX_FREE_LIMIT',
        itemCode: { in: ['MEAL_ALLOWANCE', 'CAR_ALLOWANCE'] },
        bpCode: 'BP000000',
      },
      select: {
        itemCode: true,
        label: true,
        status: true,
        isDeleted: true,
        codeGroup: { select: { status: true, isDeleted: true } },
      },
    });
  });

  // 검사가 조용히 꺼지지 않게 쓸 수 없는 까닭을 준다 — 최저임금과 같다
  it.each<[string, unknown[], string]>([
    [
      '상세 하나가 없음',
      [row('MEAL_ALLOWANCE')],
      TAX_FREE_LIMIT_MISSING('CAR_ALLOWANCE'),
    ],
    [
      '상세 삭제',
      [{ ...row('MEAL_ALLOWANCE'), isDeleted: true }, row('CAR_ALLOWANCE')],
      TAX_FREE_LIMIT_MISSING('MEAL_ALLOWANCE'),
    ],
    [
      '그룹 삭제',
      both.map((r) => ({
        ...r,
        codeGroup: { status: 'ACTIVE', isDeleted: true },
      })),
      TAX_FREE_LIMIT_MISSING('MEAL_ALLOWANCE'),
    ],
    [
      '상세 사용 중지',
      [row('MEAL_ALLOWANCE'), { ...row('CAR_ALLOWANCE'), status: 'INACTIVE' }],
      TAX_FREE_LIMIT_INACTIVE('CAR_ALLOWANCE'),
    ],
    [
      '그룹 사용 중지',
      both.map((r) => ({
        ...r,
        codeGroup: { status: 'INACTIVE', isDeleted: false },
      })),
      TAX_FREE_LIMIT_INACTIVE('MEAL_ALLOWANCE'),
    ],
    [
      '코드명에 쉼표',
      [row('MEAL_ALLOWANCE', '200,000'), row('CAR_ALLOWANCE')],
      TAX_FREE_LIMIT_NOT_NUMBER('MEAL_ALLOWANCE'),
    ],
    [
      '코드명이 int 범위 밖',
      [row('MEAL_ALLOWANCE'), row('CAR_ALLOWANCE', '2147483648')],
      TAX_FREE_LIMIT_NOT_NUMBER('CAR_ALLOWANCE'),
    ],
  ])('%s 이면 그 까닭', async (_, rows, problem) => {
    await expect(read(rows)).resolves.toEqual({ problem });
  });

  it('코드명 0 은 상한 0 이다 — 비과세를 받지 않는다', async () => {
    await expect(
      read([row('MEAL_ALLOWANCE', '0'), row('CAR_ALLOWANCE')]),
    ).resolves.toEqual({
      limits: { mealAllowanceAmount: 0, carAllowanceAmount: 200000 },
    });
  });

  it('문장은 원인을 말하고 마침표로 끝난다', () => {
    for (const m of [
      TAX_FREE_LIMIT_MISSING('MEAL_ALLOWANCE'),
      TAX_FREE_LIMIT_INACTIVE('CAR_ALLOWANCE'),
      TAX_FREE_LIMIT_NOT_NUMBER('MEAL_ALLOWANCE'),
    ])
      expect(m).toMatch(
        /비과세 상한 공통코드\(TAX_FREE_LIMIT · [A-Z_]+\).+\.$/,
      );
  });

  describe('checkTaxFreeLimits', () => {
    const limits = {
      limits: { mealAllowanceAmount: 200000, carAllowanceAmount: 200000 },
    };

    it('상한과 같으면 통과, 1원 넘으면 400', () => {
      expect(() =>
        checkTaxFreeLimits(
          { mealAllowanceAmount: 200000, carAllowanceAmount: 200000 },
          limits,
        ),
      ).not.toThrow();
      expect(() =>
        checkTaxFreeLimits({ mealAllowanceAmount: 200001 }, limits),
      ).toThrow('식대는 월 200,000원 이하로 입력하세요.');
      expect(() =>
        checkTaxFreeLimits({ carAllowanceAmount: 200001 }, limits),
      ).toThrow('자가운전보조금은 월 200,000원 이하로 입력하세요.');
    });

    it('상한을 쓸 수 없으면 그 까닭으로 400, 임시저장은 저장한다', () => {
      const broken = { problem: TAX_FREE_LIMIT_MISSING('MEAL_ALLOWANCE') };
      expect(() =>
        checkTaxFreeLimits({ mealAllowanceAmount: 1000 }, broken),
      ).toThrow(broken.problem);
      expect(() =>
        checkTaxFreeLimits({ mealAllowanceAmount: 1000 }, broken, true),
      ).not.toThrow();
    });

    it('임시저장도 상한을 넘으면 400', () => {
      expect(() =>
        checkTaxFreeLimits({ mealAllowanceAmount: 300000 }, limits, true),
      ).toThrow('식대는');
    });
  });
});
