import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { DB_ENUMS } from '../enums/db-enums.generated';
import type {
  MyPayslipDetailResponseDto,
  MyPayslipItemDto,
} from './dto/my-payslip.response.dto';
import { amountOf as lineAmountOf, isItemCodeShown } from './payslip-shared';
import { EMPLOYMENT_LABEL, isSplitPeriod, splitLabel } from './payslip-split';

// 직원 앱 「명세서 내보내기」(PAY-2)의 PDF. 직원 앱 급여 상세(whale-erp-staff `(app)/pay/[payslipId]`)와 같은 칸 · 같은 줄 규칙이다.
// 가산을 끈 명세서는 지급 합계 아래 안내 문장 — 직원 앱 상세의 지급 표 아래와 같은 글자(PAY-05, WHALEERP-813).
// 다른 점: 다시 보낸 명세서도 발송일(마지막 발송)과 끝 안내를 넣는다 — 상세는 데모 resent 대로 둘 다 뺀다.
// 데이터 → 칸(payslipPdfModel)과 칸 → PDF(renderPayslipPdf)를 나눠 칸은 단위 테스트로 본다.
// 글꼴은 직원 앱과 같은 Pretendard(1.3.9, OFL — assets/fonts/Pretendard-LICENSE.txt). nest-cli.json assets 가 dist 로 복사한다.

const FONT_DIR = join(__dirname, 'assets', 'fonts');
const REGULAR = join(FONT_DIR, 'Pretendard-Regular.otf');
const BOLD = join(FONT_DIR, 'Pretendard-Bold.otf');

const TIME_ZONE = 'Asia/Seoul';

/** 가산 미적용 안내 — 관리자 검토 화면(whale-erp-front payslip-review.tsx) · 직원 앱 상세와 같은 글자(PAY-05) */
export const PREMIUM_OFF_NOTE =
  '상시 근로자 5인 미만 사업장으로 연장 · 야간 · 휴일근로 가산수당을 적용하지 않았습니다.';

export interface PayslipPdfRow {
  name: string;
  /** 이름 아래 작은 글자 — 비과세 · 원천징수 끝자리 안내(PAY-7), 그 밖의 지급 줄은 계산식(WHALEERP-755) */
  note: string | null;
  amount: string;
}

/** 일자별 근무 내역 표 한 줄(WHALEERP-794) — 열: 날짜(요일) · 근무시간 · 시급 · 금액 */
export interface PayslipPdfWorkRow {
  /** 주 머리 줄은 「11/30 – 12/6」, 날짜 줄은 「12/1 (화)」, 그 밖은 줄 이름(앞 달 근무 연장 가산 · 주간 소계 · 주휴 수당 · 주간 소계(주휴 포함) · 급여 소계) */
  label: string;
  hours: string;
  wage: string;
  amount: string;
  /** 이름 아래 작은 글자 — 주휴를 주지 않은 까닭 */
  note: string | null;
  /** 날짜 줄이 아닌 줄 — 굵게 */
  group: boolean;
  /** 주 머리 줄(리뷰 ⑥) — 다음 줄과 함께 쪽을 넘긴다 */
  week: boolean;
}

export interface PayslipPdfModel {
  title: string;
  info: [string, string][];
  /** 파트타이머 일자별 근무 내역(WHALEERP-794, S-DOVWAR). 내역이 없으면(정직원 · 옛 명세서 · 미계산) 칸이 없다 — 지금과 같은 모델 */
  workBreakdown?: { rows: PayslipPdfWorkRow[]; notice: string | null };
  earnings: PayslipPdfRow[];
  /** 지급 항목 표의 지급 합계 줄 아래 작은 회색 글자 — 가산을 끈 명세서만(PAY-05). 없으면 null */
  earningsNote: string | null;
  deductions: PayslipPdfRow[];
  totals: [string, string][];
  net: string;
}

const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

const rowOf = (item: MyPayslipItemDto): PayslipPdfRow => ({
  name: item.itemName,
  note: item.isTaxFree
    ? '비과세'
    : item.itemCategory === 'WITHHOLDING'
      ? '끝자리 세무 확인 대기(PAY-7)'
      : // 안내가 없는 지급 줄은 관리자 상세 · 직원 앱과 같은 계산식(WHALEERP-755). 없으면(계산하지 않음 · 2026-11-24 전 명세서) 비운다
        item.itemCategory === 'EARNING'
        ? item.calculationText
        : null,
  // 직원 앱과 같다: 고친 값 > 계산값 > 0. 합계는 저장된 값을 쓴다.
  amount: won(item.adjustedAmount ?? item.calculatedAmount ?? 0),
});

const ymd = (date: string) => date.split('-').map(Number);

/** 표 안 시간 글자 — 근로계약 소정근로시간 표와 같은 「8 h」 · 「6.5 h」 · 「7.83 h」(지급 항목의 「7시간 50분」과 다르다) */
const hoursOf = (minutes: number) => `${Number((minutes / 60).toFixed(2))} h`;
const labelOf = (name: keyof typeof DB_ENUMS, value: string): string =>
  DB_ENUMS[name].find(([v]) => v === value)?.[1] ?? value;

/** 주 머리 줄 「11/30 – 12/6」 — 그 주 월요일 – 일요일(staff weekLabel 과 같은 글자). 일요일은 UTC 날짜로 세어 해 넘김 「12/28 – 1/3」 */
function weekLabel(weekStartDate: string): string {
  const [y, m, d] = ymd(weekStartDate);
  const sunday = new Date(Date.UTC(y, m - 1, d + 6));
  return `${m}/${d} – ${sunday.getUTCMonth() + 1}/${sunday.getUTCDate()}`;
}

/** 일자별 근무 내역 → 표 줄(관리자 웹 · 직원 앱과 같은 차례 · 글자). 화면처럼 더하거나 곱하지 않고 api 값을 그대로 쓴다 */
function workRowsOf(
  b: NonNullable<MyPayslipDetailResponseDto['workBreakdown']>,
): PayslipPdfWorkRow[] {
  const row = (
    label: string,
    hours: string,
    wage: string,
    amount: string,
    note: string | null = null,
  ): PayslipPdfWorkRow => ({
    label,
    hours,
    wage,
    amount,
    note,
    group: true,
    week: false,
  });
  const rows: PayslipPdfWorkRow[] = [];
  for (const w of b.weeks) {
    // 날짜 줄이 없는 주에도 — 어느 주의 소계 · 주휴인지 알게
    rows.push({ ...row(weekLabel(w.weekStartDate), '', '', ''), week: true });
    for (const d of w.days) {
      const [, m, day] = ymd(d.workDate);
      rows.push({
        label: `${m}/${day} (${labelOf('Weekday', d.weekday)})`,
        hours:
          hoursOf(d.workedMinutes) +
          (d.overtimeMinutes > 0
            ? ` (연장 ${hoursOf(d.overtimeMinutes)})`
            : ''),
        wage: won(d.hourlyWage),
        amount: won(d.amount),
        note: null,
        group: false,
        week: false,
      });
    }
    if (w.priorMonthOvertimeAmount > 0)
      rows.push(
        row(
          '앞 달 근무 연장 가산',
          hoursOf(w.priorMonthOvertimeMinutes),
          won(w.priorMonthOvertimeHourlyWage!),
          won(w.priorMonthOvertimeAmount),
        ),
      );
    rows.push(row('주간 소계', hoursOf(w.workedMinutes), '', won(w.amount)));
    rows.push(
      w.weeklyHolidayStatus === 'PAID'
        ? row(
            '주휴 수당',
            hoursOf(w.weeklyHolidayMinutes) +
              (w.priorMonthWorkedMinutes > 0
                ? ` (앞 달 근무 ${hoursOf(w.priorMonthWorkedMinutes)} 포함)`
                : ''),
            won(w.weeklyHolidayHourlyWage!),
            won(w.weeklyHolidayAmount),
          )
        : row(
            '주휴 수당',
            '',
            '',
            won(w.weeklyHolidayAmount),
            labelOf('PayslipWeeklyHolidayStatus', w.weeklyHolidayStatus),
          ),
    );
    rows.push(row('주간 소계(주휴 포함)', '', '', won(w.totalAmount)));
  }
  rows.push(row('급여 소계', '', '', won(b.totalAmount)));
  return rows;
}

/** 「2026년 8월 1일 – 8월 31일」. 해를 넘으면 끝에도 해를 적는다(직원 앱 periodLabel). */
function periodLabel(start: string, end: string): string {
  const [sy, sm, sd] = ymd(start);
  const [ey, em, ed] = ymd(end);
  return `${sy}년 ${sm}월 ${sd}일 – ${ey === sy ? '' : `${ey}년 `}${em}월 ${ed}일`;
}

/** 「2026년 8월 10일」(한국 날짜). */
function dateLabel(at: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}년 ${p.month}월 ${p.day}일`;
}

/**
 * 검토 중(금액 null)인 명세서는 컨트롤러가 409 로 막아 여기 오지 않는다. 오면 0원짜리 급여 파일을 만들지 않고 멈춘다.
 */
function amountOf(value: number | null): number {
  if (value === null)
    throw new Error('검토 중인 명세서는 PDF 로 만들지 않는다');
  return value;
}

/** 명세서 → PDF 칸. 직원 앱 상세와 같은 줄 · 같은 금액 규칙. */
export function payslipPdfModel(
  p: MyPayslipDetailResponseDto,
  staffName: string,
): PayslipPdfModel {
  const sends = p.logs
    .filter((l) => l.logType === 'SEND')
    .sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime());
  const last = sends.at(-1);
  const employmentType =
    DB_ENUMS.EmploymentType.find(([v]) => v === p.employmentType)?.[1] ??
    p.employmentType;
  // 보이는 줄은 관리자 화면 · 직원 앱과 같은 규칙(isItemCodeShown — 3.3% 원천징수 · 4대보험 가입, 미가입이어도 0 아닌 금액은 보인다,
  // WHALEERP-756)
  const items = p.items.filter((i) =>
    isItemCodeShown(
      { ...i, amount: lineAmountOf(i) },
      p.isWithholdingApplied,
      p,
    ),
  );
  return {
    // 나눈 장은 제목에 형태 · 기간(PAY-25) — 「2026년 12월 · 파트타이머(12/1 ~ 12/6) 급여명세서」
    title: isSplitPeriod(p.periodStartDate, p.periodEndDate)
      ? `${p.periodStartDate.slice(0, 4)}년 ${splitLabel(p.periodStartDate, p.periodEndDate, p.employmentType)} 급여명세서`
      : '급여명세서',
    info: [
      ['급여 기간', periodLabel(p.periodStartDate, p.periodEndDate)],
      ['직원', staffName],
      ['근무지', p.storeName],
      ['계약 유형', employmentType],
      // 다시 보냈어도 마지막 발송일만 — 「다시 발송」은 적지 않는다(PAY-20)
      ['발송일', last ? dateLabel(last.changedAt) : '-'],
    ],
    ...(p.workBreakdown && {
      workBreakdown: {
        rows: workRowsOf(p.workBreakdown),
        notice: p.workBreakdown.isDifferentFromItems
          ? '계산값 기준 내역이며 고친 금액과 다를 수 있습니다'
          : null,
      },
    }),
    earnings: items.filter((i) => i.itemCategory === 'EARNING').map(rowOf),
    // null(검토 중)은 여기 오지 않지만, 와도 넣지 않는다
    earningsNote: p.isPremiumApplied === false ? PREMIUM_OFF_NOTE : null,
    deductions: items.filter((i) => i.itemCategory !== 'EARNING').map(rowOf),
    totals: [
      ['지급 합계', won(amountOf(p.grossPayAmount))],
      ['공제 합계', won(amountOf(p.totalDeductionAmount))],
    ],
    net: won(amountOf(p.netPayAmount)),
  };
}

/**
 * 내려받을 파일 이름. name 은 `급여명세서_2026-07_유하람.pdf`(filename*), ascii 는 한글을 못 읽는 곳의 대신 이름(filename).
 * 고용 형태가 바뀌어 나눈 장은 형태를 넣어 `급여명세서_2026-12_파트타이머_유하람.pdf`(PAY-25 계약 형식) — 형태가 다른 장끼리만 이름이
 * 갈린다. 같은 형태 장이 둘이면(파트 → 정직원 → 파트의 두 파트 장) name 은 같고 ascii(명세서 ID)만 갈린다. 파일 이름에 쓸 수 없는 글자(경로 · 따옴표 · 제어 문자)는 밑줄로 바꾼다.
 */
export function payslipPdfFileName(
  p: {
    payslipId: number;
    periodStartDate: string;
    periodEndDate: string;
    employmentType: string;
  },
  staffName: string,
): { name: string; ascii: string } {
  const month = p.periodStartDate.slice(0, 7);
  // eslint-disable-next-line no-control-regex
  const safe = staffName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  const type = isSplitPeriod(p.periodStartDate, p.periodEndDate)
    ? `${(EMPLOYMENT_LABEL as Record<string, string>)[p.employmentType] ?? p.employmentType}_`
    : '';
  return {
    name: `급여명세서_${month}_${type}${safe || p.payslipId}.pdf`,
    ascii: `payslip_${month}_${p.payslipId}.pdf`,
  };
}

/**
 * Content-Disposition 값. filename 은 ASCII 대신 이름, filename* 는 RFC 5987(UTF-8 퍼센트 인코딩 — encodeURIComponent 가 남기는
 * `'()*` 도 인코딩한다).
 */
export function contentDisposition({
  name,
  ascii,
}: {
  name: string;
  ascii: string;
}): string {
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

const INK = '#1f2937';
const MUTED = '#6b7280';
const LINE = '#d1d5db';

/** 칸 → A4 PDF 한 장(넘치면 다음 장). 글꼴은 쓴 글자만 넣는다(pdfkit 서브셋). */
export function renderPayslipPdf(model: PayslipPdfModel): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 56,
    info: { Title: model.title, Producer: 'WHALE ERP' },
  });
  doc.registerFont('R', REGULAR);
  doc.registerFont('B', BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = doc.page.height - doc.page.margins.bottom;
  /** 남은 높이가 h 보다 모자라면 다음 장으로 — 넘겼으면 true. 한 줄(이름 · 금액)이 두 장에 갈리거나 빈 장이 생기지 않게 그리기 전에 잰다 */
  const ensure = (h: number) => {
    if (doc.y + h <= bottom) return false;
    doc.addPage();
    return true;
  };
  /** 작은 글자(8.5pt) 한 덩이의 높이 — 위 1pt 띄움 포함. 글꼴을 R 8.5 로 바꾼다 */
  const noteHeight = (note: string | null) =>
    note ? doc.font('R').fontSize(8.5).heightOfString(note, { width }) + 1 : 0;
  const rule = (color = LINE) => {
    doc
      .moveTo(left, doc.y)
      .lineTo(left + width, doc.y)
      .lineWidth(0.7)
      .strokeColor(color)
      .stroke();
  };
  type PairOptions = { bold?: boolean; size?: number; note?: string | null };
  /** pair 한 줄의 높이 — 금액 · 이름(65% 너비) 가운데 큰 값 + 작은 글자. 글꼴을 바꾸므로 그리기 전에 다시 잡는다 */
  const pairHeight = (
    name: string,
    value: string,
    { bold = false, size = 11, note = null }: PairOptions = {},
  ) => {
    doc.font(bold ? 'B' : 'R').fontSize(size);
    return (
      Math.max(
        doc.heightOfString(value, { width }),
        doc.heightOfString(name, { width: width * 0.65 }),
      ) + noteHeight(note)
    );
  };
  /** 왼쪽 이름(아래 작은 글자) · 오른쪽 금액 한 줄 */
  const pair = (name: string, value: string, options: PairOptions = {}) => {
    const { bold = false, size = 11, note = null } = options;
    ensure(pairHeight(name, value, options));
    const top = doc.y;
    doc
      .font(bold ? 'B' : 'R')
      .fontSize(size)
      .fillColor(INK);
    doc.text(value, left, top, { width, align: 'right' });
    doc.text(name, left, top, { width: width * 0.65 });
    if (note)
      doc
        .font('R')
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(note, left, doc.y + 1);
    doc.moveDown(0.45);
  };
  const table = (
    head: string,
    rows: PayslipPdfRow[],
    total: [string, string],
  ) => {
    doc.moveDown(0.8);
    // 머리(제목 + 선) 와 첫 줄이 같은 장에
    doc.font('B').fontSize(13);
    const headHeight =
      doc.heightOfString(head, { width }) + doc.currentLineHeight(true) * 0.8;
    const firstHeight = rows[0]
      ? pairHeight(rows[0].name, rows[0].amount, { note: rows[0].note })
      : doc.font('R').fontSize(10).heightOfString('항목 없음', { width });
    ensure(headHeight + firstHeight);
    doc.font('B').fontSize(13).fillColor(INK).text(head, left, doc.y);
    doc.moveDown(0.3);
    rule(INK);
    doc.moveDown(0.5);
    if (rows.length === 0)
      doc
        .font('R')
        .fontSize(10)
        .fillColor(MUTED)
        .text('항목 없음', left, doc.y)
        .moveDown(0.45);
    for (const r of rows) pair(r.name, r.amount, { note: r.note });
    rule();
    doc.moveDown(0.5);
    pair(total[0], total[1], { bold: true });
  };

  doc.font('B').fontSize(22).fillColor(INK).text(model.title, left, doc.y);
  doc.moveDown(0.8);
  for (const [label, value] of model.info) {
    const top = doc.y;
    doc
      .font('R')
      .fontSize(10.5)
      .fillColor(MUTED)
      .text(label, left, top, { width: 80 });
    doc
      .font('R')
      .fontSize(10.5)
      .fillColor(INK)
      .text(value, left + 90, top, { width: width - 90 });
    doc.moveDown(0.25);
  }
  if (model.workBreakdown) {
    // 일자별 근무 내역(WHALEERP-794) — 지급 항목 위. 50줄 안팎이라 줄마다 남은 높이를 보고 넘친다면 다음 장에 머리줄부터 다시 그린다
    const cols = [
      { x: left, w: width * 0.34, align: 'left' as const },
      { x: left + width * 0.34, w: width * 0.3, align: 'right' as const },
      { x: left + width * 0.64, w: width * 0.16, align: 'right' as const },
      { x: left + width * 0.8, w: width * 0.2, align: 'right' as const },
    ];
    const line = (cells: string[], bold: boolean, color = INK) => {
      const top = doc.y;
      doc
        .font(bold ? 'B' : 'R')
        .fontSize(9.5)
        .fillColor(color);
      cells.forEach((c, i) =>
        doc.text(c, cols[i].x, top, { width: cols[i].w, align: cols[i].align }),
      );
      doc.x = left;
      doc.y = top + doc.currentLineHeight(true);
    };
    const head = () => {
      line(['날짜(요일)', '근무시간', '시급', '금액'], true, MUTED);
      doc.moveDown(0.2);
      rule();
      doc.moveDown(0.3);
    };
    doc.moveDown(0.8);
    doc.font('B').fontSize(13).fillColor(INK).text('일자별 근무 내역', left);
    doc.moveDown(0.3);
    rule(INK);
    doc.moveDown(0.5);
    head();
    for (const r of model.workBreakdown.rows) {
      const noteH = noteHeight(r.note);
      doc.font(r.group ? 'B' : 'R').fontSize(9.5);
      // 주 머리 줄은 다음 줄(+ 줄 사이)과 함께 — 쪽 끝에 머리 줄만 남지 않게
      const lineH = doc.currentLineHeight(true);
      if (ensure(lineH + noteH + (r.week ? lineH * 1.25 : 0))) head();
      line([r.label, r.hours, r.wage, r.amount], r.group);
      if (r.note)
        doc
          .font('R')
          .fontSize(8.5)
          .fillColor(MUTED)
          .text(r.note, left, doc.y + 1);
      doc.moveDown(0.25);
    }
    if (model.workBreakdown.notice) {
      doc.moveDown(0.3);
      doc
        .font('R')
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(model.workBreakdown.notice, left, doc.y, { width });
    }
  }
  table('지급 항목', model.earnings, model.totals[0]);
  if (model.earningsNote)
    doc
      .font('R')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(model.earningsNote, left, doc.y, { width });
  table('공제 항목', model.deductions, model.totals[1]);

  doc.moveDown(1);
  // 선과 실지급액이 같은 장에
  const gap = doc.currentLineHeight(true) * 0.6;
  ensure(gap + pairHeight('실지급액', model.net, { bold: true, size: 16 }));
  rule(INK);
  doc.y += gap;
  pair('실지급액', model.net, { bold: true, size: 16 });
  doc.moveDown(1.2);
  doc
    .font('R')
    .fontSize(8.5)
    .fillColor(MUTED)
    .text(
      '급여 지급은 이 명세서로 처리하지 않습니다. 실제 지급은 회사의 지급 절차를 따릅니다.',
      left,
      doc.y,
      { width },
    );
  doc.end();
  return done;
}
