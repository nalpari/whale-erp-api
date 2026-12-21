import PDFDocument from 'pdfkit';
import type { MyPayslipDetailResponseDto } from './dto/my-payslip.response.dto';
import {
  contentDisposition,
  PREMIUM_OFF_NOTE,
  type PayslipPdfModel,
  payslipPdfFileName,
  payslipPdfModel,
  renderPayslipPdf,
} from './payslip-pdf';
import { won } from './payslip-pdf-sheet';

const item = (
  payslipItemId: number,
  itemCategory: 'EARNING' | 'BASIC' | 'ADDITIONAL' | 'WITHHOLDING',
  itemCode: string,
  itemName: string,
  over: object = {},
) => ({
  payslipItemId,
  itemCategory,
  itemCode,
  itemName,
  isTaxFree: false,
  calculatedAmount: null,
  adjustedAmount: null,
  isEntered: true,
  workMinutes: null,
  calculationText: null,
  ...over,
});

const detail = (
  over: Partial<MyPayslipDetailResponseDto> = {},
): MyPayslipDetailResponseDto => ({
  payslipId: 40,
  periodStartDate: '2026-07-01',
  periodEndDate: '2026-07-31',
  employmentType: 'PART_TIME',
  isSplit: false,
  status: 'SENT',
  correcting: false,
  grossPayAmount: 1_250_000,
  totalDeductionAmount: 41_250,
  netPayAmount: 1_208_750,
  createdAt: new Date('2026-08-01T00:00:00.000Z'),
  storeId: 5,
  storeName: '모리커피 연남점',
  sentAt: null,
  logs: [
    {
      payslipLogId: 2,
      logType: 'SEND',
      changedAt: new Date('2026-08-10T00:30:00.000Z'),
    },
  ],
  isWithholdingApplied: true,
  isPremiumApplied: true,
  isHealthPensionInsured: true,
  isEmploymentInjuryInsured: true,
  items: [
    item(1, 'EARNING', 'BASE_PAY', '기본급', {
      calculatedAmount: 1_000_000,
      adjustedAmount: 1_050_000,
    }),
    item(2, 'EARNING', 'BONUS', '상여', { isEntered: false }),
    item(3, 'EARNING', 'MEAL_ALLOWANCE', '식대', {
      isTaxFree: true,
      adjustedAmount: 200_000,
    }),
    item(4, 'BASIC', 'NATIONAL_PENSION', '국민연금', { adjustedAmount: 0 }),
    item(5, 'BASIC', 'INCOME_TAX', '소득세', { adjustedAmount: 9_999 }),
    item(6, 'BASIC', 'LOCAL_INCOME_TAX', '지방소득세', { adjustedAmount: 999 }),
    item(7, 'WITHHOLDING', 'BUSINESS_INCOME_TAX', '사업소득세(3%)', {
      adjustedAmount: 37_500,
    }),
    item(8, 'WITHHOLDING', 'BUSINESS_LOCAL_INCOME_TAX', '지방소득세(0.3%)', {
      adjustedAmount: 3_750,
    }),
    item(9, 'ADDITIONAL', 'YEAR_END_SETTLEMENT', '연말(중도)정산', {
      adjustedAmount: 0,
    }),
  ],
  workBreakdown: null,
  ...over,
});

// 12/1(화) 6시간 30분(연장 1시간) · 앞 달 근무 연장 가산 2시간 · 주휴(앞 달 근무 10시간 포함), 12/7(월) 7시간 50분 · 결근 주
const breakdown = (
  over: Partial<NonNullable<MyPayslipDetailResponseDto['workBreakdown']>> = {},
): NonNullable<MyPayslipDetailResponseDto['workBreakdown']> => ({
  weeks: [
    {
      weekStartDate: '2026-11-30',
      days: [
        {
          workDate: '2026-12-01',
          weekday: 'TUE',
          workedMinutes: 390,
          overtimeMinutes: 60,
          hourlyWage: 10_320,
          baseAmount: 56_760,
          overtimeAmount: 15_480,
          amount: 72_240,
        },
      ],
      workedMinutes: 390,
      priorMonthOvertimeMinutes: 120,
      priorMonthOvertimeHourlyWage: 10_030,
      priorMonthOvertimeAmount: 10_030,
      amount: 82_270,
      weeklyHolidayStatus: 'PAID',
      priorMonthWorkedMinutes: 600,
      weeklyHolidayBaseMinutes: 930,
      weeklyHolidayMinutes: 186,
      weeklyHolidayHourlyWage: 10_320,
      weeklyHolidayAmount: 31_992,
      totalAmount: 114_262,
    },
    {
      weekStartDate: '2026-12-07',
      days: [
        {
          workDate: '2026-12-07',
          weekday: 'MON',
          workedMinutes: 470,
          overtimeMinutes: 0,
          hourlyWage: 10_320,
          baseAmount: 80_840,
          overtimeAmount: 0,
          amount: 80_840,
        },
      ],
      workedMinutes: 470,
      priorMonthOvertimeMinutes: 0,
      priorMonthOvertimeHourlyWage: null,
      priorMonthOvertimeAmount: 0,
      amount: 80_840,
      weeklyHolidayStatus: 'ABSENT',
      priorMonthWorkedMinutes: 0,
      weeklyHolidayBaseMinutes: 0,
      weeklyHolidayMinutes: 0,
      weeklyHolidayHourlyWage: null,
      weeklyHolidayAmount: 0,
      totalAmount: 80_840,
    },
  ],
  totalAmount: 195_102,
  isDifferentFromItems: false,
  holidays: [],
  ...over,
});
/** 12월 파트타이머 — 일자별 근무 내역이 있는 명세서 */
const december = (over: Partial<MyPayslipDetailResponseDto> = {}) =>
  detail({
    periodStartDate: '2026-12-01',
    periodEndDate: '2026-12-31',
    workBreakdown: breakdown(),
    items: [
      item(1, 'EARNING', 'BASE_PAY', '기본급', { calculatedAmount: 137_600 }),
      item(2, 'EARNING', 'WEEKLY_HOLIDAY_PAY', '주휴수당', {
        calculatedAmount: 31_992,
      }),
      item(3, 'EARNING', 'OVERTIME_PAY', '연장근로수당', {
        calculatedAmount: 25_510,
        workMinutes: 180,
      }),
    ],
    ...over,
  });

describe('payslip PDF — 관리자 미리보기와 같은 칸(2026-12-11 통합테스트)', () => {
  it('제목 · 아래 줄 — 「이름 · 2026년 7월 급여명세서」 · 「근무지 · 산정 기간 시작 ~ 끝」', () => {
    const model = payslipPdfModel(detail(), '유하람');
    expect(model.title).toBe('유하람 · 2026년 7월 급여명세서');
    expect(model.sub).toBe(
      '모리커피 연남점 · 산정 기간 2026-07-01 ~ 2026-07-31',
    );
    expect(model.totals).toEqual({
      gross: 1_250_000,
      deduction: 41_250,
      net: 1_208_750,
    });
  });

  it('지급 줄 — 금액은 고친 값 > 계산값, 0 원 줄은 두지 않고 비과세는 이름 뒤 「(비과세)」(3.3% 명세서는 비과세가 없어 붙이지 않는다)', () => {
    expect(payslipPdfModel(detail(), '유하람').earnings).toEqual([
      { name: '기본급', amount: 1_050_000 },
      { name: '식대', amount: 200_000 },
    ]);
    expect(
      payslipPdfModel(detail({ isWithholdingApplied: false }), '유하람')
        .earnings,
    ).toEqual([
      { name: '기본급', amount: 1_050_000 },
      { name: '식대(비과세)', amount: 200_000 },
    ]);
  });

  it('공제 줄 — 3.3% 를 켜면 소득세 · 지방소득세 대신 원천징수 둘, 0 원 줄은 없다', () => {
    expect(payslipPdfModel(detail(), '유하람').deductions).toEqual([
      { name: '사업소득세(3%)', amount: 37_500 },
      { name: '지방소득세(0.3%)', amount: 3_750 },
    ]);
  });

  it('공제 줄 순서는 관리자 미리보기와 같다 — 4대보험(장기요양보험이 고용보험 앞) → 세금 → 3.3% → 추가 공제', () => {
    const names = payslipPdfModel(
      detail({
        isWithholdingApplied: false,
        items: [
          item(21, 'ADDITIONAL', 'YEAR_END_SETTLEMENT', '연말정산', {
            adjustedAmount: 5_000,
          }),
          item(13, 'BASIC', 'EMPLOYMENT_INSURANCE', '고용보험', {
            adjustedAmount: 9_000,
          }),
          item(14, 'BASIC', 'LONG_TERM_CARE_INSURANCE', '장기요양보험', {
            adjustedAmount: 4_000,
          }),
          item(15, 'BASIC', 'INCOME_TAX', '소득세', {
            adjustedAmount: 9_000,
          }),
          item(11, 'BASIC', 'NATIONAL_PENSION', '국민연금', {
            adjustedAmount: 45_000,
          }),
        ],
      }),
      '유하람',
    ).deductions.map((d) => d.name);
    expect(names).toEqual([
      '국민연금',
      '장기요양보험',
      '고용보험',
      '소득세',
      '연말정산',
    ]);
  });

  it('정산 환급(마이너스) 줄도 공제에 두고 「-120,000 원」으로 찍는다(WHALEERP-826)', () => {
    const model = payslipPdfModel(
      detail({
        isWithholdingApplied: false,
        grossPayAmount: 2_000_000,
        totalDeductionAmount: 60_000,
        netPayAmount: 1_940_000,
        items: [
          item(11, 'BASIC', 'NATIONAL_PENSION', '국민연금', {
            adjustedAmount: 180_000,
          }),
          item(21, 'ADDITIONAL', 'YEAR_END_SETTLEMENT', '연말(중도)정산', {
            adjustedAmount: -120_000,
          }),
        ],
      }),
      '유하람',
    );
    expect(model.deductions).toEqual([
      { name: '국민연금', amount: 180_000 },
      { name: '연말(중도)정산', amount: -120_000 },
    ]);
    expect(model.totals).toEqual({
      gross: 2_000_000,
      deduction: 60_000,
      net: 1_940_000,
    });
    expect(won(-120_000)).toBe('-120,000 원');
  });

  it('4대보험 — 미가입이어도 0 아닌 금액이 든 줄은 보이고, 0 원 · 미입력 줄은 없다(WHALEERP-756)', () => {
    const deductions = payslipPdfModel(
      detail({
        isWithholdingApplied: false,
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        items: [
          item(11, 'BASIC', 'NATIONAL_PENSION', '국민연금', {
            adjustedAmount: 45_000,
          }),
          item(12, 'BASIC', 'HEALTH_INSURANCE', '건강보험', {
            adjustedAmount: 0,
          }),
          item(13, 'BASIC', 'EMPLOYMENT_INSURANCE', '고용보험', {
            isEntered: false,
          }),
          item(15, 'BASIC', 'INCOME_TAX', '소득세', { adjustedAmount: 9_000 }),
        ],
      }),
      '유하람',
    ).deductions;
    expect(deductions.map((d) => d.name)).toEqual(['국민연금', '소득세']);
  });

  describe('가산을 끈 명세서는 표 아래 안내 문장(PAY-05, WHALEERP-813)', () => {
    it('끔(false) — 관리자 검토 화면과 같은 글자', () => {
      expect(
        payslipPdfModel(detail({ isPremiumApplied: false }), '유하람')
          .premiumNote,
      ).toBe(PREMIUM_OFF_NOTE);
      expect(PREMIUM_OFF_NOTE).toBe(
        '상시 근로자 5인 미만 사업장으로 연장 · 야간 · 휴일근로 가산수당을 적용하지 않았습니다.',
      );
    });

    it('켬(true) · null(검토 중) — 없음', () => {
      expect(
        payslipPdfModel(detail({ isPremiumApplied: true }), '유하람')
          .premiumNote,
      ).toBeNull();
      expect(
        payslipPdfModel(detail({ isPremiumApplied: null }), '유하람')
          .premiumNote,
      ).toBeNull();
    });
  });

  describe('※ 계산 방법(근로기준법 시행령 제27조의2)', () => {
    it('3.3% 는 지급액계 × 3% · 사업소득세 × 10%, 고친 기본급은 「사업장 지급 금액」, 상여 · 비과세는 없다', () => {
      expect(payslipPdfModel(detail(), '유하람').calculation).toEqual([
        { name: '기본급', formula: '사업장 지급 금액', amount: 1_050_000 },
        { name: '사업소득세(3%)', formula: '1,250,000 × 3%', amount: 37_500 },
        { name: '지방소득세(0.3%)', formula: '37,500 × 10%', amount: 3_750 },
      ]);
    });

    it('3.3% 를 고쳤으면 「사업장 공제 금액」', () => {
      const calculation = payslipPdfModel(
        detail({
          items: [
            item(7, 'WITHHOLDING', 'BUSINESS_INCOME_TAX', '사업소득세(3%)', {
              adjustedAmount: 30_000,
            }),
            item(
              8,
              'WITHHOLDING',
              'BUSINESS_LOCAL_INCOME_TAX',
              '지방소득세(0.3%)',
              {
                adjustedAmount: 3_000,
              },
            ),
          ],
        }),
        '유하람',
      ).calculation;
      expect(calculation.map((r) => r.formula)).toEqual([
        '사업장 공제 금액',
        '30,000 × 10%',
      ]);
    });

    it('일자별 근무 내역이 있으면 「N시간 M분 × 시급」 — 앞 달 근무 연장 가산이 섞인 연장근로수당처럼 곱이 금액과 다르면 「일자별 근무 내역 합계」', () => {
      expect(payslipPdfModel(december(), '유하람').calculation).toEqual([
        { name: '기본급', formula: '13시간 20분 × 10,320 원', amount: 137_600 },
        { name: '주휴수당', formula: '3시간 6분 × 10,320 원', amount: 31_992 },
        {
          name: '연장근로수당',
          formula: '일자별 근무 내역 합계',
          amount: 25_510,
        },
      ]);
    });

    it('앞 달 근무 연장 가산이 없으면 연장근로수당도 「N시간 × 시급 × 1.5배」', () => {
      const b = breakdown();
      const weeks = b.weeks.map((w) => ({
        ...w,
        priorMonthOvertimeMinutes: 0,
        priorMonthOvertimeHourlyWage: null,
        priorMonthOvertimeAmount: 0,
      }));
      const calculation = payslipPdfModel(
        december({
          workBreakdown: { ...b, weeks },
          items: [
            item(3, 'EARNING', 'OVERTIME_PAY', '연장근로수당', {
              calculatedAmount: 15_480,
              workMinutes: 60,
            }),
          ],
        }),
        '유하람',
      ).calculation;
      expect(calculation).toEqual([
        {
          name: '연장근로수당',
          formula: '1시간 × 10,320 원 × 1.5배',
          amount: 15_480,
        },
      ]);
    });

    it('고친 연장근로수당은 시간 + 「사업장 지급 금액」, 야간 · 휴일근로수당도 같다', () => {
      const calculation = payslipPdfModel(
        december({
          isPremiumApplied: false,
          items: [
            item(3, 'EARNING', 'OVERTIME_PAY', '연장근로수당', {
              calculatedAmount: 25_510,
              adjustedAmount: 20_000,
              workMinutes: 180,
            }),
            item(4, 'EARNING', 'NIGHT_WORK_PAY', '야간근로수당', {
              adjustedAmount: 15_000,
              workMinutes: 180,
            }),
          ],
        }),
        '유하람',
      ).calculation;
      expect(calculation.map((r) => r.formula)).toEqual([
        '3 h · 사업장 지급 금액',
        '3 h · 사업장 지급 금액',
      ]);
    });
  });

  describe('일자별 근무 내역(WHALEERP-794, S-DOVWAR)', () => {
    const rows = () => payslipPdfModel(december(), '유하람').work!;

    it('1일부터 말일까지 모든 날짜 — 근무하지 않은 날은 「-」, 연장은 비고 칸', () => {
      const days = rows().filter((r) => r.kind === 'day');
      expect(days).toHaveLength(31);
      expect(days[0]).toMatchObject({
        date: '2026-12-01',
        weekday: '화',
        note: '연장근로 1 h',
        hours: '6.5 h',
        wage: '10,320 원',
        amount: '72,240 원',
      });
      expect(days[1]).toMatchObject({
        date: '2026-12-02',
        weekday: '수',
        hours: '-',
        wage: '',
        amount: '-',
      });
    });

    it('주마다 앞 달 근무 연장 가산 → 주간 소계 → 주휴 수당 → 주간 소계(주휴 포함), 근무 없는 주는 「주간 소계 -」 한 줄', () => {
      const summaries = rows()
        .filter((r) => r.kind === 'summary')
        .map((r) => `${r.label}|${r.hours}|${r.amount}|${r.note ?? ''}`);
      expect(summaries).toEqual([
        '앞 달 근무 연장 가산|2 h|10,030 원|',
        '주간 소계|6.5 h|82,270 원|',
        '주휴 수당|3.1 h|31,992 원|11월 근무 10 h 포함',
        '주간 소계(주휴 포함)|9.6 h|114,262 원|',
        '주간 소계|7.83 h|80,840 원|',
        '주휴 수당||0 원|미지급 · 소정근로일 결근',
        '주간 소계(주휴 포함)|7.83 h|80,840 원|',
        '주간 소계|-|-|',
        '주간 소계|-|-|',
        '주간 소계|-|-|',
        '기본급|13.33 h|137,600 원|',
        '연장근로수당|3 h|25,510 원|',
        '주휴수당|3.1 h|31,992 원|',
        '급여 소계|17.43 h|195,102 원|',
      ]);
    });

    it('한 달 합계는 지급 항목 금액(고친 값)에 맞추고, 급여 소계는 셋의 합', () => {
      const work = payslipPdfModel(
        december({
          items: [
            item(1, 'EARNING', 'BASE_PAY', '기본급', {
              calculatedAmount: 137_600,
            }),
            item(3, 'EARNING', 'OVERTIME_PAY', '연장근로수당', {
              calculatedAmount: 25_510,
              adjustedAmount: 20_000,
            }),
          ],
        }),
        '유하람',
      ).work!;
      const amount = (key: string) => work.find((r) => r.key === key)!.amount;
      expect(amount('month/overtime')).toBe('20,000 원');
      expect(amount('total')).toBe('189,592 원');
    });

    it('공식 휴일이면 근무 여부와 상관없이 비고 맨 앞에 「공휴일 · 이름」, 다른 비고는 뒤에 잇는다(WHALEERP-825)', () => {
      const days = payslipPdfModel(
        december({
          workBreakdown: breakdown({
            // 다음 달 명세서가 맡는 12/28 주 — 날짜 줄 비고 「1월 명세서에 포함」 앞에도 붙는다
            weeks: [
              ...breakdown().weeks,
              {
                ...breakdown().weeks[1],
                weekStartDate: '2026-12-28',
                days: [],
                workedMinutes: 0,
                amount: 0,
                weeklyHolidayStatus: 'COUNTED_IN_NEXT_MONTH',
                weeklyHolidayBaseMinutes: 0,
                weeklyHolidayMinutes: 0,
                weeklyHolidayHourlyWage: null,
                weeklyHolidayAmount: 0,
                totalAmount: 0,
              },
            ],
            holidays: [
              { date: '2026-12-01', name: '시험휴일' },
              { date: '2026-12-25', name: '성탄절' },
              { date: '2026-12-31', name: '마지막 날' },
            ],
          }),
        }),
        '유하람',
      ).work!.filter((r) => r.kind === 'day');
      const noteOf = (date: string) => days.find((r) => r.date === date)!.note;
      expect(noteOf('2026-12-01')).toBe('공휴일 · 시험휴일 · 연장근로 1 h');
      expect(noteOf('2026-12-25')).toBe('공휴일 · 성탄절');
      expect(noteOf('2026-12-24')).toBeNull();
      expect(noteOf('2026-12-30')).toBe('1월 명세서에 포함');
      expect(noteOf('2026-12-31')).toBe(
        '공휴일 · 마지막 날 · 1월 명세서에 포함',
      );
    });

    it('내역이 없으면(정직원 · 옛 명세서 · 미계산) null', () => {
      expect(payslipPdfModel(detail(), '유하람').work).toBeNull();
    });
  });

  it('파일 이름 — 급여명세서_YYYY-MM_이름.pdf, ASCII 대신 이름은 payslip_YYYY-MM_id.pdf', () => {
    expect(payslipPdfFileName(detail(), '유하람')).toEqual({
      name: '급여명세서_2026-07_유하람.pdf',
      ascii: 'payslip_2026-07_40.pdf',
    });
    // 파일 이름에 쓸 수 없는 글자는 밑줄로
    expect(payslipPdfFileName(detail(), '유/하"람').name).toBe(
      '급여명세서_2026-07_유_하_람.pdf',
    );
  });

  it('고용 형태가 바뀌어 나눈 장 — 파일 이름에 형태, 제목에 형태 · 기간(PAY-25)', () => {
    const split = detail({
      periodStartDate: '2026-12-01',
      periodEndDate: '2026-12-06',
      employmentType: 'PART_TIME',
      isSplit: true,
    });
    expect(payslipPdfFileName(split, '유하람')).toEqual({
      name: '급여명세서_2026-12_파트타이머_유하람.pdf',
      ascii: 'payslip_2026-12_40.pdf',
    });
    expect(payslipPdfModel(split, '유하람').title).toBe(
      '유하람 · 2026년 12월 · 파트타이머(12/1 ~ 12/6) 급여명세서',
    );
    const fullTime = detail({
      periodStartDate: '2026-12-07',
      periodEndDate: '2026-12-31',
      employmentType: 'FULL_TIME',
    });
    expect(payslipPdfFileName(fullTime, '유하람').name).toBe(
      '급여명세서_2026-12_정직원_유하람.pdf',
    );
    expect(payslipPdfModel(fullTime, '유하람').title).toBe(
      '유하람 · 2026년 12월 · 정직원(12/7 ~ 12/31) 급여명세서',
    );
  });

  it('Content-Disposition — ASCII 대신 이름과 UTF-8 이름(괄호 · 따옴표도 인코딩)', () => {
    expect(
      contentDisposition({
        name: "급여명세서_2026-07_유(하)'람.pdf",
        ascii: 'payslip_2026-07_40.pdf',
      }),
    ).toBe(
      `attachment; filename="payslip_2026-07_40.pdf"; filename*=UTF-8''${encodeURIComponent('급여명세서_2026-07_유')}%28${encodeURIComponent('하')}%29%27${encodeURIComponent('람.pdf')}`,
    );
  });

  describe('그리기', () => {
    /** pdfkit 의 text · addPage 를 감싸 (쪽, 글자)를 모은다 */
    const draw = async (model: PayslipPdfModel) => {
      const proto = PDFDocument.prototype as unknown as {
        text: (...a: unknown[]) => unknown;
        addPage: (...a: unknown[]) => unknown;
      };
      const { text, addPage } = proto;
      let page = 0;
      const texts: {
        page: number;
        text: string;
        x: number;
        y: number;
        height: number | undefined;
      }[] = [];
      const textSpy = jest.spyOn(proto, 'text').mockImplementation(function (
        this: unknown,
        ...a: unknown[]
      ) {
        const t = String(a[0]);
        const options = a[3] as { height?: number } | undefined;
        if (t.trim())
          texts.push({
            page,
            text: t,
            x: Number(a[1]),
            y: Number(a[2]),
            height: options?.height,
          });
        return text.apply(this, a);
      });
      const pageSpy = jest.spyOn(proto, 'addPage').mockImplementation(function (
        this: unknown,
        ...a: unknown[]
      ) {
        page++;
        return addPage.apply(this, a);
      });
      try {
        const pdf = await renderPayslipPdf(model);
        // 생성자가 첫 쪽을 addPage 로 열어 page 가 곧 쪽 수다
        return { pdf, pages: page, texts };
      } finally {
        textSpy.mockRestore();
        pageSpy.mockRestore();
      }
    };

    it('한글 글꼴을 넣은 A4 PDF — 지급 · 공제 · 실지급액 · ※ 계산 방법을 그린다', async () => {
      const { pdf, texts } = await draw(payslipPdfModel(detail(), '유하람'));
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(pdf.toString('latin1')).toContain('Pretendard');
      expect(pdf.length).toBeLessThan(500_000);
      const drawn = texts.map((t) => t.text);
      for (const t of [
        '유하람 · 2026년 7월 급여명세서',
        '지급 항목',
        '공제 항목',
        '지급액계',
        '공제액계',
        '실지급액',
        '1,208,750 원',
        '※ 계산 방법',
        '1,250,000 × 3%',
      ])
        expect(drawn).toContain(t);
      // 일자별 근무 내역이 없으면 그 표는 없다
      expect(drawn).not.toContain('일자별 근무 내역');
    });

    it('모든 글자에 높이를 넘긴다 — pdfkit 이 그리는 중에 줄을 넘겨 쪽을 새로 열지 않게(2026-12-11 통합테스트 리뷰)', async () => {
      const { texts } = await draw(payslipPdfModel(december(), '유하람'));
      expect(texts.filter((t) => t.height === undefined)).toEqual([]);
    });

    it('긴 비고 · 긴 항목 이름은 자르지 않고 줄을 바꿔 그 줄만 높인다 — 다음 줄과 겹치지 않는다', async () => {
      const longNote = '미지급 · 근로계약 기간 밖 날 포함';
      const longName = '설 명절 특별 상여금(근속 3년 이상 직원 대상)';
      const base = payslipPdfModel(december(), '유하람');
      const model: PayslipPdfModel = {
        ...base,
        work: base.work!.map((r) =>
          r.label === '주휴 수당' && r.note?.startsWith('미지급')
            ? { ...r, note: longNote }
            : r,
        ),
        earnings: [...base.earnings, { name: longName, amount: 50_000 }],
      };
      const { texts } = await draw(model);
      const note = texts.find((t) => t.text === longNote)!;
      const name = texts.find((t) => t.text === longName)!;
      // 말줄임 없이 그 글자 그대로 — 두 줄 높이
      expect(note.height!).toBeGreaterThan(14);
      expect(name.height!).toBeGreaterThan(14);
      // 같은 쪽 같은 칸(x)의 바로 아래 줄 글자는 그 글자 높이 밑에서 시작한다
      for (const drawn of [note, name]) {
        const below = texts
          .filter(
            (t) =>
              t.page === drawn.page &&
              Math.abs(t.x - drawn.x) < 0.5 &&
              t.y > drawn.y + 1,
          )
          .sort((a, b) => a.y - b.y)[0];
        if (below)
          expect(below.y).toBeGreaterThanOrEqual(drawn.y + drawn.height! - 1);
      }
    });

    it('지급 · 공제 줄이 한 쪽을 넘으면 다음 쪽에 머리 줄부터 잇고, 합계 · 실지급액은 마지막 쪽에 한 번', async () => {
      const base = payslipPdfModel(detail(), '유하람');
      const deductions = Array.from({ length: 45 }, (_, i) => ({
        name: `추가 공제 ${i + 1}`,
        amount: 1_000,
      }));
      const { pages, texts } = await draw({ ...base, deductions });
      expect(pages).toBeLessThanOrEqual(3);
      const pageOf = (text: string) =>
        texts.filter((t) => t.text === text).map((t) => t.page);
      expect(pageOf('실지급액')).toHaveLength(1);
      expect(pageOf('지급액계')).toEqual(pageOf('실지급액'));
      // 공제 줄이 있는 쪽마다 머리 줄
      const linePages = new Set(
        texts.filter((t) => t.text.startsWith('추가 공제')).map((t) => t.page),
      );
      for (const p of linePages) expect(pageOf('공제 항목')).toContain(p);
      expect(linePages.size).toBeGreaterThan(1);
    });

    it('가산을 끈 명세서는 안내 문장을 그린다(PAY-05)', async () => {
      const { texts } = await draw(
        payslipPdfModel(detail({ isPremiumApplied: false }), '유하람'),
      );
      expect(texts.map((t) => t.text)).toContain(PREMIUM_OFF_NOTE);
    });

    it('일자별 근무 내역이 쪽을 넘기면 다음 쪽에 열 이름 줄부터 다시 — 날짜 줄이 있는 쪽마다 「날짜」 머리', async () => {
      const { pages, texts } = await draw(
        payslipPdfModel(december(), '유하람'),
      );
      expect(pages).toBeGreaterThan(1);
      const datePages = new Set(
        texts.filter((t) => /^2026-12-\d\d$/.test(t.text)).map((t) => t.page),
      );
      const headPages = new Set(
        texts.filter((t) => t.text === '날짜').map((t) => t.page),
      );
      for (const p of datePages) expect(headPages.has(p)).toBe(true);
      // 빈 쪽이 없다 — 모든 쪽에 글자가 있다
      const used = new Set(texts.map((t) => t.page));
      expect(used.size).toBe(pages);
    });
  });

  it('금액이 없는(검토 중) 명세서는 0원 파일을 만들지 않고 멈춘다', () => {
    expect(() =>
      payslipPdfModel(
        detail({ correcting: true, netPayAmount: null }),
        '유하람',
      ),
    ).toThrow();
  });
});
