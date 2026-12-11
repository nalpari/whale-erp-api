import PDFDocument from 'pdfkit';
import type { MyPayslipDetailResponseDto } from './dto/my-payslip.response.dto';
import {
  contentDisposition,
  type PayslipPdfModel,
  payslipPdfFileName,
  payslipPdfModel,
  renderPayslipPdf,
} from './payslip-pdf';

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

describe('payslip PDF', () => {
  it('직원 앱 상세와 같은 칸 — 기간 · 이름 · 근무지 · 계약 유형 · 발송일(한국 날짜)', () => {
    const model = payslipPdfModel(detail(), '유하람');
    expect(model).toMatchObject({
      title: '급여명세서',
      info: [
        ['급여 기간', '2026년 7월 1일 – 7월 31일'],
        ['직원', '유하람'],
        ['근무지', '모리커피 연남점'],
        ['계약 유형', '파트타이머'],
        ['발송일', '2026년 8월 10일'],
      ],
      totals: [
        ['지급 합계', '1,250,000원'],
        ['공제 합계', '41,250원'],
      ],
      net: '1,208,750원',
    });
  });

  it('지급 줄 — 금액은 고친 값 > 계산값 > 0, 비과세 표시', () => {
    expect(payslipPdfModel(detail(), '유하람').earnings).toEqual([
      { name: '기본급', note: null, amount: '1,050,000원' },
      { name: '상여', note: null, amount: '0원' },
      { name: '식대', note: '비과세', amount: '200,000원' },
    ]);
  });

  it('상여 줄은 줄마다 저장된 종류 이름 · 금액 — 옛 줄은 「상여」, 받은 순서(연차수당 다음 · 식대 앞) 그대로(WHALEERP-796)', () => {
    const model = payslipPdfModel(
      detail({
        items: [
          item(1, 'EARNING', 'BASE_PAY', '기본급', {
            calculatedAmount: 1_000_000,
          }),
          item(2, 'EARNING', 'ANNUAL_LEAVE_PAY', '연차수당', {
            adjustedAmount: 80_000,
          }),
          item(3, 'EARNING', 'BONUS', '상여', { adjustedAmount: 50_000 }),
          item(4, 'EARNING', 'BONUS', '만근상여', { adjustedAmount: 30_000 }),
          item(5, 'EARNING', 'BONUS', '인센티브', { adjustedAmount: 0 }),
          item(6, 'EARNING', 'MEAL_ALLOWANCE', '식대', {
            isTaxFree: true,
            adjustedAmount: 200_000,
          }),
        ],
      }),
      '유하람',
    );
    expect(model.earnings).toEqual([
      { name: '기본급', note: null, amount: '1,000,000원' },
      { name: '연차수당', note: null, amount: '80,000원' },
      { name: '상여', note: null, amount: '50,000원' },
      { name: '만근상여', note: null, amount: '30,000원' },
      { name: '인센티브', note: null, amount: '0원' },
      { name: '식대', note: '비과세', amount: '200,000원' },
    ]);
  });

  it('안내가 없는 지급 줄은 계산식을 작은 글자로 — 비과세 줄은 그대로 「비과세」, 공제 줄은 쓰지 않는다(WHALEERP-755)', () => {
    const model = payslipPdfModel(
      detail({
        items: [
          item(1, 'EARNING', 'OVERTIME_PAY', '연장근로수당', {
            calculatedAmount: 123_840,
            workMinutes: 480,
            calculationText: '8.0시간 × 10,320원 × 1.5배',
          }),
          item(2, 'EARNING', 'MEAL_ALLOWANCE', '식대', {
            isTaxFree: true,
            adjustedAmount: 200_000,
            calculationText: '쓰이지 않음',
          }),
          item(3, 'BASIC', 'NATIONAL_PENSION', '국민연금', {
            adjustedAmount: 0,
            calculationText: '쓰이지 않음',
          }),
        ],
      }),
      '유하람',
    );
    expect(model.earnings.map((r) => r.note)).toEqual([
      '8.0시간 × 10,320원 × 1.5배',
      '비과세',
    ]);
    expect(model.deductions[0].note).toBeNull();
  });

  it('공제 줄 — 3.3% 를 켜면 소득세 · 지방소득세 대신 원천징수 둘(끝자리 안내 PAY-7)', () => {
    expect(payslipPdfModel(detail(), '유하람').deductions).toEqual([
      { name: '국민연금', note: null, amount: '0원' },
      {
        name: '사업소득세(3%)',
        note: '끝자리 세무 확인 대기(PAY-7)',
        amount: '37,500원',
      },
      {
        name: '지방소득세(0.3%)',
        note: '끝자리 세무 확인 대기(PAY-7)',
        amount: '3,750원',
      },
      { name: '연말(중도)정산', note: null, amount: '0원' },
    ]);
    const off = payslipPdfModel(
      detail({ isWithholdingApplied: false }),
      '유하람',
    );
    expect(off.deductions.map((r) => r.name)).toEqual([
      '국민연금',
      '소득세',
      '지방소득세',
      '연말(중도)정산',
    ]);
  });

  describe('4대보험 줄은 근로계약의 가입 체크대로(WHALEERP-756)', () => {
    const insuranceLines = [
      item(11, 'BASIC', 'NATIONAL_PENSION', '국민연금', { adjustedAmount: 0 }),
      item(12, 'BASIC', 'HEALTH_INSURANCE', '건강보험', { adjustedAmount: 0 }),
      item(13, 'BASIC', 'EMPLOYMENT_INSURANCE', '고용보험', {
        adjustedAmount: 0,
      }),
      item(14, 'BASIC', 'LONG_TERM_CARE_INSURANCE', '장기요양보험', {
        adjustedAmount: 0,
      }),
      item(15, 'BASIC', 'INCOME_TAX', '소득세', { adjustedAmount: 0 }),
      item(16, 'BASIC', 'LOCAL_INCOME_TAX', '지방소득세', {
        adjustedAmount: 0,
      }),
    ];
    const names = (health: boolean, employment: boolean) =>
      payslipPdfModel(
        detail({
          isWithholdingApplied: false,
          isHealthPensionInsured: health,
          isEmploymentInjuryInsured: employment,
          items: insuranceLines,
        }),
        '유하람',
      ).deductions.map((r) => r.name);

    it('둘 다 미가입이면 4대보험 줄이 없고 소득세 · 지방소득세만', () => {
      expect(names(false, false)).toEqual(['소득세', '지방소득세']);
    });

    it('건강보험 · 국민연금만 — 국민연금 · 건강보험 · 장기요양보험, 고용보험 없음', () => {
      expect(names(true, false)).toEqual([
        '국민연금',
        '건강보험',
        '장기요양보험',
        '소득세',
        '지방소득세',
      ]);
    });

    it('미가입이어도 0 아닌 금액이 든 줄은 보인다 — 0 원 · 미입력이면 숨는다(2026-11-24 사용자 결정)', () => {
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
            item(15, 'BASIC', 'INCOME_TAX', '소득세', { adjustedAmount: 0 }),
          ],
        }),
        '유하람',
      ).deductions;
      expect(deductions).toEqual([
        { name: '국민연금', note: null, amount: '45,000원' },
        { name: '소득세', note: null, amount: '0원' },
      ]);
    });

    it('고용보험 · 산재보험만 — 고용보험만', () => {
      expect(names(false, true)).toEqual(['고용보험', '소득세', '지방소득세']);
    });
  });

  describe('가산을 끈 명세서는 지급 항목 아래 안내 문장(PAY-05, WHALEERP-813)', () => {
    it('끔(false) — 관리자 검토 화면과 같은 글자', () => {
      expect(
        payslipPdfModel(detail({ isPremiumApplied: false }), '유하람')
          .earningsNote,
      ).toBe(
        '상시 근로자 5인 미만 사업장으로 연장 · 야간 · 휴일근로 가산수당을 적용하지 않았습니다.',
      );
    });

    it('켬(true) — 없음', () => {
      expect(
        payslipPdfModel(detail({ isPremiumApplied: true }), '유하람')
          .earningsNote,
      ).toBeNull();
    });

    it('null(검토 중) — 넣지 않는다', () => {
      expect(
        payslipPdfModel(detail({ isPremiumApplied: null }), '유하람')
          .earningsNote,
      ).toBeNull();
    });
  });

  it('두 번 이상 보냈으면 마지막 발송일만 — 「다시 발송」은 붙이지 않는다(PAY-20)', () => {
    const model = payslipPdfModel(
      detail({
        logs: [
          {
            payslipLogId: 3,
            logType: 'SEND',
            changedAt: new Date('2026-08-12T15:10:00.000Z'),
          },
          {
            payslipLogId: 2,
            logType: 'CANCEL_CONFIRMATION',
            changedAt: new Date('2026-08-11T00:00:00.000Z'),
          },
          {
            payslipLogId: 1,
            logType: 'SEND',
            changedAt: new Date('2026-08-10T00:30:00.000Z'),
          },
        ],
      }),
      '유하람',
    );
    // 한국 시각으로 8월 13일
    expect(model.info.at(-1)).toEqual(['발송일', '2026년 8월 13일']);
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
      '2026년 12월 · 파트타이머(12/1 ~ 12/6) 급여명세서',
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
      '2026년 12월 · 정직원(12/7 ~ 12/31) 급여명세서',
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

  describe('일자별 근무 내역 표(WHALEERP-794, S-DOVWAR)', () => {
    // 12/1(화) 6시간 30분(연장 1시간) · 앞 달 근무 연장 가산 2시간 · 주휴(앞 달 근무 10시간 포함), 12/7(월) 7시간 50분 · 결근 주
    const breakdown = (
      over: Partial<
        NonNullable<MyPayslipDetailResponseDto['workBreakdown']>
      > = {},
    ): MyPayslipDetailResponseDto['workBreakdown'] => ({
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
      isDifferentFromItems: true,
      ...over,
    });
    const row = (
      label: string,
      hours: string,
      wage: string,
      amount: string,
      group = true,
      note: string | null = null,
    ) => ({ label, hours, wage, amount, note, group, week: false });
    const weekRow = (label: string) => ({
      label,
      hours: '',
      wage: '',
      amount: '',
      note: null,
      group: true,
      week: true,
    });

    it('줄 차례 — 주 머리 줄 → 날짜 줄 → 앞 달 근무 연장 가산 → 주간 소계 → 주휴 수당 → 주간 소계(주휴 포함), 맨 아래 급여 소계', () => {
      const model = payslipPdfModel(
        detail({ workBreakdown: breakdown() }),
        '유하람',
      );
      expect(model.workBreakdown).toEqual({
        rows: [
          weekRow('11/30 – 12/6'),
          row('12/1 (화)', '6.5 h (연장 1 h)', '10,320원', '72,240원', false),
          row('앞 달 근무 연장 가산', '2 h', '10,030원', '10,030원'),
          row('주간 소계', '6.5 h', '', '82,270원'),
          row(
            '주휴 수당',
            '3.1 h (앞 달 근무 10 h 포함)',
            '10,320원',
            '31,992원',
          ),
          row('주간 소계(주휴 포함)', '', '', '114,262원'),
          weekRow('12/7 – 12/13'),
          row('12/7 (월)', '7.83 h', '10,320원', '80,840원', false),
          row('주간 소계', '7.83 h', '', '80,840원'),
          // 주휴를 주지 않은 주 — 시간 · 시급은 비우고 0 원과 까닭
          row('주휴 수당', '', '', '0원', true, '소정근로일 결근'),
          row('주간 소계(주휴 포함)', '', '', '80,840원'),
          row('급여 소계', '', '', '195,102원'),
        ],
        notice: '계산값 기준 내역이며 고친 금액과 다를 수 있습니다',
      });
    });

    it('날짜 줄이 없는 주에도 주 머리 줄 — 바로 뒤가 주간 소계(리뷰 ⑥)', () => {
      const b = breakdown()!;
      b.weeks[1].days = [];
      const labels = payslipPdfModel(
        detail({ workBreakdown: b }),
        '유하람',
      ).workBreakdown!.rows.map((r) => r.label);
      const i = labels.indexOf('12/7 – 12/13');
      expect(i).toBeGreaterThan(-1);
      expect(labels[i + 1]).toBe('주간 소계');
    });

    it('해를 넘는 주 — 「12/28 – 1/3」', () => {
      const b = breakdown()!;
      b.weeks[0].weekStartDate = '2026-12-28';
      const rows = payslipPdfModel(detail({ workBreakdown: b }), '유하람')
        .workBreakdown!.rows;
      expect(rows[0]).toEqual(weekRow('12/28 – 1/3'));
    });

    it('앞 달 근무 연장 가산은 금액이 있을 때만(가산 끔이면 0 이라 없다), 안내는 isDifferentFromItems 일 때만', () => {
      const b = breakdown({ isDifferentFromItems: false })!;
      b.weeks[0].priorMonthOvertimeAmount = 0;
      const model = payslipPdfModel(detail({ workBreakdown: b }), '유하람');
      expect(model.workBreakdown!.rows.map((r) => r.label)).not.toContain(
        '앞 달 근무 연장 가산',
      );
      expect(model.workBreakdown!.notice).toBeNull();
    });

    it('내역이 없으면(정직원 · 옛 명세서 · 미계산) 지금과 같은 모델', () => {
      const model = payslipPdfModel(detail(), '유하람');
      expect(model).not.toHaveProperty('workBreakdown');
      expect(
        payslipPdfModel(
          detail({ employmentType: 'FULL_TIME', workBreakdown: null }),
          '유하람',
        ),
      ).not.toHaveProperty('workBreakdown');
    });

    it('줄이 많아도(50줄 안팎) 페이지를 넘겨 그린다', async () => {
      const b = breakdown()!;
      const day = b.weeks[1].days[0];
      b.weeks[1].days = Array.from({ length: 50 }, () => day);
      const pdf = await renderPayslipPdf(
        payslipPdfModel(detail({ workBreakdown: b }), '유하람'),
      );
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      // A4 두 장 이상
      expect(
        pdf.toString('latin1').match(/\/Type \/Page\b/g)!.length,
      ).toBeGreaterThan(1);
    });
  });

  describe('쪽 나눔 — 빈 쪽이 없고, 줄의 이름과 금액이 같은 쪽에', () => {
    type Drawn = { page: number; text: string };
    /** pdfkit 의 text · addPage 를 감싸 (쪽, 글자)를 모은다. 빈 글자('')는 뺀다 */
    const draw = async (model: PayslipPdfModel) => {
      const proto = PDFDocument.prototype as unknown as {
        text: (...a: unknown[]) => unknown;
        addPage: (...a: unknown[]) => unknown;
      };
      const { text, addPage } = proto;
      let page = 0;
      const texts: Drawn[] = [];
      const textSpy = jest.spyOn(proto, 'text').mockImplementation(function (
        this: unknown,
        ...a: unknown[]
      ) {
        const t = String(a[0]);
        if (t.trim()) texts.push({ page, text: t });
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
        await renderPayslipPdf(model);
      } finally {
        textSpy.mockRestore();
        pageSpy.mockRestore();
      }
      return { pages: page, texts };
    };
    const pageOf = (texts: Drawn[], text: string) => {
      const found = texts.filter((t) => t.text === text);
      expect(found).toHaveLength(1);
      return found[0].page;
    };
    const model = (n: number): PayslipPdfModel => ({
      title: '급여명세서',
      info: [
        ['급여 기간', '2026년 12월 1일 – 12월 31일'],
        ['직원', '유하람'],
        ['근무지', '모리커피 연남점'],
        ['계약 유형', '파트타이머'],
        ['발송일', '2027년 1월 10일'],
      ],
      ...(n > 0 && {
        workBreakdown: {
          rows: Array.from({ length: n }, (_, i) => ({
            label: `R${i}`,
            hours: '8 h',
            wage: '10,320원',
            amount: '82,560원',
            // 몇 줄은 아래 작은 글자(주휴 미지급 까닭)
            note: i % 7 === 6 ? '소정근로일 결근' : null,
            group: i % 7 === 6 || i % 7 === 0,
            // 주 머리 줄 — 다음 줄과 같은 쪽
            week: i % 7 === 0,
          })),
          notice: '계산값 기준 내역이며 고친 금액과 다를 수 있습니다',
        },
      }),
      earnings: Array.from({ length: 6 }, (_, i) => ({
        name: `지급${i}`,
        note: i % 2 === 0 ? `${i}시간 × 10,320원` : null,
        amount: `E${i}원`,
      })),
      earningsNote: null,
      deductions: Array.from({ length: 4 }, (_, i) => ({
        name: `공제${i}`,
        note: i === 0 ? '끝자리 세무 확인 대기(PAY-7)' : null,
        amount: `D${i}원`,
      })),
      totals: [
        ['지급 합계', 'GROSS원'],
        ['공제 합계', 'DEDUCT원'],
      ],
      net: 'NET원',
    });
    const counts = [0, ...Array.from({ length: 18 }, (_, i) => 20 + i), 60];
    it('주 머리 줄이 쪽 끝에 걸리면 다음 줄과 함께 다음 쪽으로 — 40줄 중 R37(머리 줄 없으면 R37 · R38 사이에서 넘어간다)', async () => {
      const m = model(40);
      const rows = m.workBreakdown!.rows.map((r, i) =>
        i === 37
          ? {
              ...r,
              hours: '',
              wage: '',
              amount: '',
              note: null,
              group: true,
              week: true,
            }
          : { ...r, note: null, group: false, week: false },
      );
      const { pages, texts } = await draw({
        ...m,
        workBreakdown: { ...m.workBreakdown!, rows },
      });
      expect(pages).toBeGreaterThan(1);
      for (let p = 1; p <= pages; p++)
        expect(texts.some((t) => t.page === p)).toBe(true);
      rows.forEach((r, i) => {
        if (r.week)
          expect([r.label, pageOf(texts, r.label)]).toEqual([
            r.label,
            pageOf(texts, rows[i + 1].label),
          ]);
      });
    });

    it.each(counts)('일자별 표 %i줄', async (n) => {
      const m = model(n);
      const { pages, texts } = await draw(m);
      // ① 글자 없는 쪽이 없다
      for (let p = 1; p <= pages; p++)
        expect(texts.some((t) => t.page === p)).toBe(true);
      // ② 지급 · 공제 줄, 합계 · 실지급액의 이름과 금액이 같은 쪽
      const pairs: [string, string][] = [
        ...[...m.earnings, ...m.deductions].map(
          (r) => [r.name, r.amount] as [string, string],
        ),
        ...m.totals,
        ['실지급액', m.net],
      ];
      for (const [name, amount] of pairs)
        expect([name, pageOf(texts, name)]).toEqual([
          name,
          pageOf(texts, amount),
        ]);
      // ③ 주 머리 줄과 다음 줄이 같은 쪽
      const rows = m.workBreakdown?.rows ?? [];
      rows.forEach((r, i) => {
        if (r.week && rows[i + 1])
          expect([r.label, pageOf(texts, r.label)]).toEqual([
            r.label,
            pageOf(texts, rows[i + 1].label),
          ]);
      });
    });
  });

  it('PDF 로 그린다 — 한글 글꼴을 넣은 A4 한 장', async () => {
    const pdf = await renderPayslipPdf(payslipPdfModel(detail(), '유하람'));
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('Pretendard');
    expect(pdf.length).toBeLessThan(500_000);
  });

  it('가산을 끈 명세서는 PDF 에 안내 문장을 실제로 그린다 — 켠 것보다 크다(PAY-05, WHALEERP-813)', async () => {
    const draw = (isPremiumApplied: boolean) =>
      renderPayslipPdf(payslipPdfModel(detail({ isPremiumApplied }), '유하람'));
    // 생성 시각 · 문서 ID 가 들어가 바이트는 매번 다르지만, 같은 입력이면 크기는 같다 — 크기로 비교한다
    const [on, onAgain, off] = await Promise.all([
      draw(true),
      draw(true),
      draw(false),
    ]);
    expect(onAgain.length).toBe(on.length);
    expect(off.length).toBeGreaterThan(on.length);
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
