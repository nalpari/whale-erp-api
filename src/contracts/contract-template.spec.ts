import {
  type ContractTemplateInput,
  contractArticles,
  contractHeading,
} from './contract-template';

const base: ContractTemplateInput = {
  employmentType: 'PART_TIME',
  storeName: '강남점',
  jobTitle: '홀 서빙',
  workLocation: null,
  startDate: '2026-11-01',
  endDate: '2027-04-30',
  weeklyHoliday: 'SUN',
  wageAmount: 10320,
  mealAllowanceAmount: 100000,
  carAllowanceAmount: null,
  childcareAllowanceAmount: 0,
  baseHours: 87,
  monthlyOvertimeHours: null,
  baseNightHours: 4.5,
  baseHolidayHours: null,
  monthlyExtraHolidayHours: null,
  annualLeaveTerms: null,
  severancePayTerms: '1년 이상 근무하면 퇴직금을 지급한다.',
  payMonth: 'NEXT_MONTH',
  payDay: 31,
  payMethod: 'ACCOUNT',
  probationMonths: null,
  probationWageReductionRate: null,
  isHealthPensionInsured: true,
  isEmploymentInjuryInsured: false,
  workDays: [
    {
      weekday: 'MON',
      startTime: '09:00',
      endTime: '14:20',
      breakStartTime: '12:00',
      breakEndTime: '12:30',
    },
    {
      weekday: 'WED',
      startTime: '09:00',
      endTime: '13:00',
      breakStartTime: null,
      breakEndTime: null,
    },
  ],
};

const article = (input: ContractTemplateInput, n: number) =>
  contractArticles(input)[n - 1];

describe('contractArticles (근로계약서 조항 템플릿, WHALEERP-131)', () => {
  it('조항은 열 가지이고 제목은 직원 앱 원안 그대로다', () => {
    expect(contractArticles(base).map((a) => a.title)).toEqual([
      '제1조(근로계약기간)',
      '제2조(근무장소와 업무)',
      '제3조(소정근로시간)',
      '제4조(휴일)',
      '제5조(임금)',
      '제6조(연장·야간·휴일 가산)',
      '제7조(연차유급휴가)',
      '제8조(사회보험)',
      '제9조(계약서 교부)',
      '제10조(기타)',
    ]);
  });

  it('제9조 — 교부 주체는 당사자 칸과 같은 「사업주」(표준근로계약서, 2026-11-19)', () => {
    expect(article(base, 9).blocks).toEqual([
      {
        type: 'TEXT',
        text: '사업주는 계약을 체결하면 곧바로 계약서를 근로자에게 교부한다.',
      },
    ]);
  });

  it('머리는 고용 형태 한글을 붙인다(없으면 근로계약서만)', () => {
    expect(contractHeading('FULL_TIME')).toBe('근로계약서 · 정직원');
    expect(contractHeading(null)).toBe('근로계약서');
  });

  it('제1조 — 종료일이 있으면 기간, 없으면 기간의 정함 없음, 시작일이 없으면 -', () => {
    expect(article(base, 1).blocks).toEqual([
      {
        type: 'TEXT',
        text: '2026년 11월 1일부터 2027년 4월 30일까지로 한다.',
      },
    ]);
    expect(article({ ...base, endDate: null }, 1).blocks[0]).toEqual({
      type: 'TEXT',
      text: '2026년 11월 1일부터 기간의 정함이 없는 것으로 한다.',
    });
    expect(article({ ...base, startDate: null }, 1).blocks[0]).toEqual({
      type: 'TEXT',
      text: '-',
    });
  });

  it('제2조 — 근무 장소를 적지 않았으면 점포명', () => {
    expect(article(base, 2).blocks[0]).toEqual({
      type: 'TEXT',
      text: '강남점에서 홀 서빙 업무를 한다.',
    });
    expect(article({ ...base, workLocation: '2층 주방' }, 2).blocks[0]).toEqual(
      { type: 'TEXT', text: '2층 주방에서 홀 서빙 업무를 한다.' },
    );
  });

  it('제3조 — 값이 없는 월 근로시간 칸은 줄을 두지 않는다(월 고정 연장근로를 비운 비포괄 계약)', () => {
    const values = article(base, 3).blocks[2] as {
      values: { label: string }[];
    };
    expect(values.values.map((v) => v.label)).toEqual([
      '주 소정근로시간',
      '월 기본시간',
      '기본시간 중 야간근로',
    ]);
  });

  it('제3조 — 요일별 일곱 줄 표, 근무하지 않는 날은 휴무 · 주휴일, 주 · 월 근로시간 줄', () => {
    // 월 고정 연장근로가 있는 계약 — 이름은 관리자 화면 · 급여명세서와 같다(WHALEERP-802). 값이 없는 칸은 줄을 두지 않는다(아래 야간 · 기본 줄만 있는 경우)
    const [body, table, values, tail] = article(
      { ...base, monthlyOvertimeHours: 10 },
      3,
    ).blocks;
    expect(body).toEqual({
      type: 'TEXT',
      text: '요일별 근로시간은 아래와 같다.',
    });
    expect(table).toEqual({
      type: 'TABLE',
      header: ['요일', '시업', '종업', '휴게', '근로'],
      tableRows: [
        {
          cells: ['월', '09:00', '14:20', '12:00–12:30', '4.8시간'],
          off: false,
        },
        { cells: ['화', '—', '—', '—', '휴무'], off: true },
        { cells: ['수', '09:00', '13:00', '없음', '4시간'], off: false },
        { cells: ['목', '—', '—', '—', '휴무'], off: true },
        { cells: ['금', '—', '—', '—', '휴무'], off: true },
        { cells: ['토', '—', '—', '—', '휴무'], off: true },
        { cells: ['일', '—', '—', '—', '주휴일'], off: true },
      ],
    });
    expect(values).toEqual({
      type: 'VALUES',
      values: [
        { label: '주 소정근로시간', value: '8.8시간' },
        { label: '월 기본시간', value: '87시간' },
        { label: '월 고정 연장근로', value: '10시간' },
        { label: '기본시간 중 야간근로', value: '4.5시간' },
      ],
    });
    expect(tail).toEqual({
      type: 'TEXT',
      text: '세부 근무일정은 근무스케줄로 정한다.',
    });
  });

  it('제3조 — 근무 요일이 없으면 문장 하나', () => {
    expect(article({ ...base, workDays: [] }, 3).blocks).toEqual([
      { type: 'TEXT', text: '근무 요일이 정해지지 않았다.' },
    ]);
  });

  it('제4조 — 주휴일이 없으면 15시간 미만 문장', () => {
    expect(article(base, 4).blocks[0]).toEqual({
      type: 'TEXT',
      text: '주휴일은 매주 일요일로 한다.',
    });
    expect(article({ ...base, weeklyHoliday: null }, 4).blocks[0]).toEqual({
      type: 'TEXT',
      text: '1주 소정근로시간이 15시간 미만이라 주휴일을 두지 않는다.',
    });
  });

  it('제4조 — 주휴일이 비었는데 주 15시간 이상인 옛 계약은 「15시간 미만」이라 적지 않는다', () => {
    const fullWeek = ['MON', 'TUE', 'WED', 'THU', 'FRI'].map((weekday) => ({
      weekday: weekday as 'MON',
      startTime: '09:00',
      endTime: '18:00',
      breakStartTime: '12:00',
      breakEndTime: '13:00',
    }));
    expect(
      article({ ...base, weeklyHoliday: null, workDays: fullWeek }, 4)
        .blocks[0],
    ).toEqual({ type: 'TEXT', text: '주휴일이 정해지지 않았다.' });
  });

  it('제5조 — 값이 있는 줄만, 수당은 월, 31일은 말일, 주휴일이 있으면 주휴수당 문장', () => {
    expect(article(base, 5).blocks).toEqual([
      { type: 'TEXT', text: '임금은 아래와 같이 지급한다.' },
      {
        type: 'VALUES',
        values: [
          { label: '시급', value: '10,320원' },
          { label: '식대', value: '월 100,000원' },
          { label: '지급일', value: '익월 말일' },
          { label: '지급 방법', value: '계좌' },
        ],
      },
      {
        type: 'TEXT',
        text: '1주 소정근로시간이 15시간 이상이고 그 주 소정근로일을 개근하면 주휴수당을 지급한다.',
      },
    ]);
  });

  // 정직원 월급(WHALEERP-817, 2026-12-09) — 관리자 작성 화면 fullTimePay 와 같은 셈: 시간 × 시급 × 배율(기본 1 · 연장 1.5 · 야간 가산 0.5)을
  // 줄마다 원 미만 반올림하고 비과세 세 칸을 더한다. 저장하지 않고 계약 값으로 그린다(CTR-20)
  const fullTime: ContractTemplateInput = {
    ...base,
    employmentType: 'FULL_TIME',
    wageAmount: 10030,
    baseHours: 209,
    monthlyOvertimeHours: 10.5,
    baseNightHours: 4.5,
    mealAllowanceAmount: 200000,
    carAllowanceAmount: 100000,
    childcareAllowanceAmount: 50000,
  };
  const valueOf = (input: ContractTemplateInput, label: string) =>
    (
      article(input, 5).blocks[1] as {
        values: { label: string; value: string }[];
      }
    ).values.find((v) => v.label === label)?.value;

  it('제5조 — 정직원은 시급 다음 줄에 월급(세전)과 그 구성을 적는다', () => {
    // 기본급 209 × 10,030 = 2,096,270 · 연장 10.5 × 10,030 × 1.5 = 157,972.5 → 157,973 · 야간 가산 4.5 × 10,030 × 0.5 = 22,567.5 → 22,568
    // 비과세 200,000 + 100,000 + 50,000 = 350,000 → 합 2,626,811
    expect(
      (article(fullTime, 5).blocks[1] as { values: { label: string }[] })
        .values[1],
    ).toEqual({
      label: '월급(세전)',
      value:
        '2,626,811원(기본급 2,096,270원 + 고정 연장근로수당 157,973원 + 야간근로 가산수당 22,568원 + 비과세 350,000원)',
    });
  });

  it('제5조 — 0원인 구성은 빼고 기본급은 늘 적는다(비포괄 · 비과세 없음)', () => {
    expect(
      valueOf(
        {
          ...fullTime,
          monthlyOvertimeHours: null,
          baseNightHours: 0,
          mealAllowanceAmount: null,
          carAllowanceAmount: 0,
          childcareAllowanceAmount: null,
        },
        '월급(세전)',
      ),
    ).toBe('2,096,270원(기본급 2,096,270원)');
  });

  it('제5조 — 파트타이머 · 고용 형태가 빈 계약 · 시급이나 월 기본시간이 빈 정직원은 월급 줄이 없다', () => {
    expect(valueOf(base, '월급(세전)')).toBeUndefined();
    expect(
      valueOf({ ...fullTime, wageAmount: null }, '월급(세전)'),
    ).toBeUndefined();
    // 월 기본시간 필수 검사(2026-11-10) 전 옛 계약 — 「0원(기본급 0원)」을 적지 않는다
    expect(
      valueOf({ ...fullTime, baseHours: null }, '월급(세전)'),
    ).toBeUndefined();
    expect(
      valueOf({ ...fullTime, employmentType: null }, '월급(세전)'),
    ).toBeUndefined();
  });

  it('제5조 — 수습은 감액률과 수습 중 시급, 감액 0 이면 감액 없음', () => {
    const values = (rate: number) =>
      article(
        {
          ...base,
          weeklyHoliday: null,
          probationMonths: 3,
          probationWageReductionRate: rate,
        },
        5,
      ).blocks[1];
    expect(values(10)).toMatchObject({
      values: expect.arrayContaining([
        {
          label: '수습',
          value: '3개월 · 시급의 10% 감액(수습 중 시급 9,288원)',
        },
      ]) as unknown,
    });
    expect(values(0)).toMatchObject({
      values: expect.arrayContaining([
        { label: '수습', value: '3개월 · 감액 없음' },
      ]) as unknown,
    });
  });

  // 수습 중 시급은 저장 검사 · 관리자 웹과 같은 정수 셈(WHALEERP-595) — 부동소수 셈이면 14,650원 · 7% 가 13,624원이 된다
  it('제5조 — 수습 중 시급은 정수 셈으로 원 미만 반올림', () => {
    expect(
      article(
        {
          ...base,
          wageAmount: 14650,
          weeklyHoliday: null,
          probationMonths: 3,
          probationWageReductionRate: 7,
        },
        5,
      ).blocks[1],
    ).toMatchObject({
      values: expect.arrayContaining([
        {
          label: '수습',
          value: '3개월 · 시급의 7% 감액(수습 중 시급 13,625원)',
        },
      ]) as unknown,
    });
  });

  it('제7조 — 관리자가 고친 연차 문구, 없으면 원안', () => {
    expect(article(base, 7).blocks[0]).toEqual({
      type: 'TEXT',
      text: '근로기준법에서 정한 바에 따라 연차유급휴가를 준다.',
    });
    expect(
      article({ ...base, annualLeaveTerms: '입사 1년 뒤 15일.' }, 7).blocks[0],
    ).toEqual({ type: 'TEXT', text: '입사 1년 뒤 15일.' });
  });

  it('제8조 — 가입 · 가입하지 않음 · 정하지 않음(-)', () => {
    expect(
      article({ ...base, isEmploymentInjuryInsured: null }, 8).blocks[1],
    ).toEqual({
      type: 'VALUES',
      values: [
        { label: '국민연금 · 건강보험', value: '가입' },
        { label: '고용보험 · 산재보험', value: '-' },
      ],
    });
  });

  it('제10조 — 퇴직금 문구를 앞에 붙이고 끝 마침표는 하나만', () => {
    expect(article(base, 10).blocks[0]).toEqual({
      type: 'TEXT',
      text: '퇴직금 — 1년 이상 근무하면 퇴직금을 지급한다. 이 계약에 정하지 않은 사항은 근로기준법령에 따른다.',
    });
    expect(article({ ...base, severancePayTerms: null }, 10).blocks[0]).toEqual(
      {
        type: 'TEXT',
        text: '이 계약에 정하지 않은 사항은 근로기준법령에 따른다.',
      },
    );
  });
});
