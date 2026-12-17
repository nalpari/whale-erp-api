import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { DB_ENUMS } from '../enums/db-enums.generated';
import type { MyPayslipDetailResponseDto } from './dto/my-payslip.response.dto';
import {
  calculationRows,
  sortDeductions,
  type CalculationRow,
  withItemAmounts,
  workBreakdownRows,
  type WorkBreakdownRow,
  won,
} from './payslip-pdf-sheet';
import { amountOf as lineAmountOf, isItemCodeShown } from './payslip-shared';
import { EMPLOYMENT_LABEL, isSplitPeriod, splitLabel } from './payslip-split';

// 직원 앱 「명세서 내보내기」(PAY-2)의 PDF. 관리자 웹 [급여명세서 미리보기](whale-erp-front payslip-review.tsx PayslipPreview)와 같은 차례 · 표 ·
// 색이다 — 사장님이 미리보기로 본 명세서와 직원이 받는 PDF 가 같아야 해서다(2026-12-11 통합테스트 사용자 지정, 전엔 이름 · 금액 두 칸 목록이었다).
// 제목(이름 · 급여월) · 아래 근무지 · 산정 기간 → 일자별 근무 내역(파트타이머) → 지급 항목 | 공제 항목 · 지급액계 · 공제액계 · 실지급액 →
// (가산 끔 안내) → ※ 계산 방법. 표 줄은 payslip-pdf-sheet.ts(관리자 · 직원 앱과 같은 규칙).
// 데이터 → 칸(payslipPdfModel)과 칸 → PDF(renderPayslipPdf)를 나눠 칸은 단위 테스트로 본다.
// 글꼴은 직원 앱과 같은 Pretendard(1.3.9, OFL — assets/fonts/Pretendard-LICENSE.txt). nest-cli.json assets 가 dist 로 복사한다.

const FONT_DIR = join(__dirname, 'assets', 'fonts');
const REGULAR = join(FONT_DIR, 'Pretendard-Regular.otf');
const BOLD = join(FONT_DIR, 'Pretendard-Bold.otf');

/** 가산 미적용 안내 — 관리자 검토 화면(whale-erp-front payslip-review.tsx) · 직원 앱 상세와 같은 글자(PAY-05) */
export const PREMIUM_OFF_NOTE =
  '상시 근로자 5인 미만 사업장으로 연장 · 야간 · 휴일근로 가산수당을 적용하지 않았습니다.';

/** 지급 · 공제 표 한 줄 — 이름(비과세는 뒤에 「(비과세)」) · 금액 */
export interface PayslipPdfLine {
  name: string;
  amount: number;
}

export interface PayslipPdfModel {
  /** 「유하람 · 2026년 7월 급여명세서」 */
  title: string;
  /** 「모리커피 연남점 · 산정 기간 2026-07-01 ~ 2026-07-31」 */
  sub: string;
  /** 파트타이머 일자별 근무 내역(WHALEERP-794). 내역이 없으면(정직원 · 옛 명세서 · 미계산) null */
  work: WorkBreakdownRow[] | null;
  earnings: PayslipPdfLine[];
  deductions: PayslipPdfLine[];
  totals: { gross: number; deduction: number; net: number };
  /** 지급 · 공제 표 아래 작은 회색 글자 — 가산을 끈 명세서만(PAY-05). 없으면 null */
  premiumNote: string | null;
  /** ※ 계산 방법 — 근로기준법 시행령 제27조의2 */
  calculation: CalculationRow[];
}

const labelOf = (name: keyof typeof DB_ENUMS, value: string): string =>
  DB_ENUMS[name].find(([v]) => v === value)?.[1] ?? value;

/**
 * 검토 중(금액 null)인 명세서는 컨트롤러가 409 로 막아 여기 오지 않는다. 오면 0원짜리 급여 파일을 만들지 않고 멈춘다.
 */
function amountOf(value: number | null): number {
  if (value === null)
    throw new Error('검토 중인 명세서는 PDF 로 만들지 않는다');
  return value;
}

/** 명세서 → PDF 칸. 관리자 미리보기 · 직원 앱 상세와 같은 줄 · 같은 금액 규칙 */
export function payslipPdfModel(
  p: MyPayslipDetailResponseDto,
  staffName: string,
): PayslipPdfModel {
  // 보이는 줄은 관리자 화면 · 직원 앱과 같은 규칙(isItemCodeShown — 3.3% 원천징수 · 4대보험 가입, 미가입이어도 0 아닌 금액은 보인다,
  // WHALEERP-756)
  const items = p.items.filter((i) =>
    isItemCodeShown(
      { ...i, amount: lineAmountOf(i) },
      p.isWithholdingApplied,
      p,
    ),
  );
  // 미리보기와 같다 — 금액이 0 인 줄은 두지 않고, 비과세는 이름 뒤 「(비과세)」(3.3% 원천징수에는 비과세가 없어 붙이지 않는다). 금액은 고친 값 > 계산값 > 0
  const lines = (list: typeof items): PayslipPdfLine[] =>
    list.flatMap((i) => {
      const amount = i.adjustedAmount ?? i.calculatedAmount ?? 0;
      return amount === 0
        ? []
        : [
            {
              name:
                i.itemName +
                (i.isTaxFree && !p.isWithholdingApplied ? '(비과세)' : ''),
              amount,
            },
          ];
    });
  const work = p.workBreakdown
    ? withItemAmounts(
        workBreakdownRows(
          p.workBreakdown,
          {
            weekday: (v) => labelOf('Weekday', v),
            holidayStatus: (v) => labelOf('PayslipWeeklyHolidayStatus', v),
          },
          { start: p.periodStartDate, end: p.periodEndDate },
        ),
        items,
      )
    : null;
  const [year, month] = p.periodStartDate.split('-').map(Number);
  return {
    // 나눈 장은 제목에 형태 · 기간(PAY-25) — 「유하람 · 2026년 12월 · 파트타이머(12/1 ~ 12/6) 급여명세서」
    title: `${staffName} · ${year}년 ${
      isSplitPeriod(p.periodStartDate, p.periodEndDate)
        ? splitLabel(p.periodStartDate, p.periodEndDate, p.employmentType)
        : `${month}월`
    } 급여명세서`,
    sub: `${p.storeName} · 산정 기간 ${p.periodStartDate} ~ ${p.periodEndDate}`,
    work,
    earnings: lines(items.filter((i) => i.itemCategory === 'EARNING')),
    // 공제 순서는 관리자 미리보기 · 직원 앱과 같게(sortDeductions)
    deductions: lines(
      sortDeductions(items.filter((i) => i.itemCategory !== 'EARNING')),
    ),
    totals: {
      gross: amountOf(p.grossPayAmount),
      deduction: amountOf(p.totalDeductionAmount),
      net: amountOf(p.netPayAmount),
    },
    // null(검토 중)은 여기 오지 않지만, 와도 넣지 않는다
    premiumNote: p.isPremiumApplied === false ? PREMIUM_OFF_NOTE : null,
    calculation: calculationRows(p, items, work),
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

// 색 — 관리자 미리보기와 같은 값: 먹색 · 라벨 회색 · 연회청(바깥 테두리) · 진한 선 · 표 머리 바탕 · 표 선 · 머리(한 단계 짙게) · 짙은 줄 · 버튼 선
const INK = '#3c4046';
const LABEL = '#888888';
const BRAND_SOFT = '#8f9eaf';
const STRONG = '#c9d1de';
const THEAD_BG = '#f8f9fb';
const THEAD_LINE = '#e9edf5';
const SUBTLE = '#f0f1f3';
const NAV = '#282f37';
const BUTTON_LINE = '#e5e5e5';

/** 화면 px → PDF pt. A4 본문 폭(515pt)이 미리보기 폭(약 736px)과 같은 비율이 되게 */
const S = 0.7;
const px = (n: number) => n * S;

/** 칸 → A4 PDF(넘치면 다음 장). 글꼴은 쓴 글자만 넣는다(pdfkit 서브셋). */
export function renderPayslipPdf(model: PayslipPdfModel): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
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
  const top0 = doc.page.margins.top;
  const bottom = doc.page.height - doc.page.margins.bottom;
  const LINE_W = 0.7;
  let y = top0;
  /** 남은 높이가 h 보다 모자라면 다음 장으로 */
  const ensure = (h: number) => {
    if (y + h <= bottom) return;
    doc.addPage();
    y = top0;
  };
  const fill = (x: number, t: number, w: number, h: number, color: string) =>
    doc.rect(x, t, w, h).fillColor(color).fill();
  const hline = (x1: number, x2: number, at: number, color: string) =>
    doc
      .moveTo(x1, at)
      .lineTo(x2, at)
      .lineWidth(LINE_W)
      .strokeColor(color)
      .stroke();
  const vline = (x: number, t: number, b: number, color: string) =>
    doc.moveTo(x, t).lineTo(x, b).lineWidth(LINE_W).strokeColor(color).stroke();
  type TextOptions = {
    align?: 'left' | 'center' | 'right';
    bold?: boolean;
    size?: number;
    color?: string;
    padLeft?: number;
    padRight?: number;
    /** 칸 폭에서 줄을 바꿔 다 보인다(말줄임하지 않는다) */
    wrap?: boolean;
  };
  /** 글자 모양을 맞춘다 */
  const font = (bold: boolean, size: number, color = INK) =>
    doc
      .font(bold ? 'B' : 'R')
      .fontSize(px(size))
      .fillColor(color);
  /** 칸 폭에서 줄을 바꿔 그릴 때의 높이 — wrap 칸의 줄 높이를 정할 때 쓴다 */
  const textHeight = (
    text: string,
    w: number,
    { bold = false, size = 14, padLeft = 10, padRight = 10 }: TextOptions = {},
  ) => {
    if (!text) return 0;
    font(bold, size);
    return doc.heightOfString(text, { width: w - px(padLeft + padRight) });
  };
  /**
   * 칸 안 글자 — 세로 가운데. wrap 이면 칸 폭에서 줄을 바꿔 다 보이고(비고 · 항목 이름 · 산출식 — 직원이 보는 글은 자르지 않는다,
   * 2026-12-11 통합테스트 리뷰), 아니면 한 줄에 말줄임. 늘 height 를 넘긴다 — 없으면 pdfkit 이 말줄임 없이 줄을 바꾸고 바닥에서 쪽을 새로 열었다
   */
  const cell = (
    text: string,
    x: number,
    t: number,
    w: number,
    h: number,
    {
      align = 'left',
      bold = false,
      size = 14,
      color = INK,
      padLeft = 10,
      padRight = 10,
      wrap = false,
    }: TextOptions = {},
  ) => {
    if (!text) return;
    const innerW = w - px(padLeft + padRight);
    font(bold, size, color);
    const th = wrap
      ? doc.heightOfString(text, { width: innerW })
      : doc.currentLineHeight();
    doc.text(text, x + px(padLeft), t + Math.max(0, (h - th) / 2), {
      width: innerW,
      height: th + 1,
      align,
      ...(wrap ? {} : { lineBreak: false, ellipsis: true }),
    });
  };
  /** 둥근 상자 안에만 그리고(모서리 바깥으로 바탕이 삐지지 않게) 테두리를 두른다 */
  const box = (
    t: number,
    h: number,
    border: string,
    draw: () => void,
    radius = px(4),
  ) => {
    doc.save();
    doc.roundedRect(left, t, width, h, radius).clip();
    draw();
    doc.restore();
    doc
      .roundedRect(left, t, width, h, radius)
      .lineWidth(LINE_W)
      .strokeColor(border)
      .stroke();
  };

  // 제목 · 아래 근무지 · 산정 기간
  cell(model.title, left, y, width, px(22), {
    bold: true,
    size: 15,
    padLeft: 0,
  });
  y += px(22) + px(4);
  cell(model.sub, left, y, width, px(18), {
    size: 13,
    color: LABEL,
    padLeft: 0,
  });
  y += px(18);

  if (model.work && model.work.length > 0) {
    // 일자별 근무 내역 — 날짜(110) · 요일(60) · 비고(140) · 근무시간 · 시급 · 금액(남는 폭을 셋이 나눈다), 줄 36px
    const rest = (width - px(310)) / 3;
    const ws = [px(110), px(60), px(140), rest, rest, rest];
    const xs = ws.reduce<number[]>((a, w, i) => [...a, a[i] + w], [left]);
    const rowH = px(36);
    const weightBold = (r: WorkBreakdownRow) => !r.key.startsWith('month/');
    // 합치는 줄(주간 소계 · 주간 소계(주휴 포함) · 급여 소계)은 시급을 비운다
    const wageShown = (r: WorkBreakdownRow) =>
      !(
        r.key === 'total' ||
        r.key.endsWith('/subtotal') ||
        r.key.endsWith('/total')
      );
    const bgOf = (r: WorkBreakdownRow) =>
      r.kind !== 'summary'
        ? '#ffffff'
        : r.key === 'total'
          ? THEAD_LINE
          : r.key.startsWith('month/')
            ? THEAD_BG
            : r.key.endsWith('/total')
              ? SUBTLE
              : THEAD_BG;
    const spanOf = (r: WorkBreakdownRow) =>
      r.kind !== 'summary'
        ? 1
        : r.key === 'total' || r.key.startsWith('month/')
          ? 3
          : 2;
    const head = (t: number) => {
      fill(left, t, width, rowH, SUBTLE);
      ['날짜', '요일', '비고', '근무시간', '시급', '금액'].forEach((h, i) => {
        cell(h, xs[i], t, ws[i], rowH, { align: 'center', bold: true });
        if (i > 0) vline(xs[i], t, t + rowH, THEAD_LINE);
      });
      hline(left, left + width, t + rowH, THEAD_LINE);
    };
    const row = (r: WorkBreakdownRow, t: number, h: number) => {
      fill(left, t, width, h, bgOf(r));
      const span = spanOf(r);
      for (let i = span; i < 6; i++) vline(xs[i], t, t + h, THEAD_LINE);
      hline(left, left + width, t + h, THEAD_LINE);
      // 한 달 합계 묶음 위 · 급여 소계 위아래는 진한 선
      if (r.key === 'month/work' || r.key === 'total')
        hline(left, left + width, t, STRONG);
      if (r.key === 'total') hline(left, left + width, t + h, STRONG);
      const bold = r.kind === 'summary' && weightBold(r);
      if (r.kind === 'summary') {
        const spanW = xs[span] - left;
        cell(r.label, left, t, spanW, h, { align: 'center', bold });
      } else {
        cell(r.date, xs[0], t, ws[0], h, { align: 'center' });
        cell(r.weekday, xs[1], t, ws[1], h, { align: 'center' });
      }
      if (span <= 2 && r.note)
        cell(r.note, xs[2], t, ws[2], h, {
          size: 13,
          color: LABEL,
          wrap: true,
        });
      const right = { align: 'right' as const, bold, padRight: 18 };
      cell(r.hours, xs[3], t, ws[3], h, right);
      cell(wageShown(r) ? r.wage : '', xs[4], t, ws[4], h, right);
      cell(r.amount, xs[5], t, ws[5], h, right);
    };
    // 제목 · 머리 · 두 줄이 같은 장에
    y += px(18);
    ensure(px(20) + px(8) + rowH * 3);
    cell('일자별 근무 내역', left, y, width, px(20), {
      bold: true,
      padLeft: 0,
    });
    y += px(20) + px(8);
    // 줄 높이 — 비고가 칸에서 두 줄이 되면 그 줄만 높인다(위아래 여백 6px)
    const heightOf = (r: WorkBreakdownRow) =>
      Math.max(
        rowH,
        (r.kind === 'day' || spanOf(r) <= 2) && r.note
          ? textHeight(r.note, ws[2], { size: 13 }) + px(12)
          : 0,
      );
    // 쪽마다 머리 줄부터 다시 — 한 쪽에 들어가는 줄만큼 끊어 상자 하나씩 그린다
    let rest2 = model.work;
    while (rest2.length > 0) {
      ensure(rowH + heightOf(rest2[0]) * 2);
      let used = rowH;
      let fit = 0;
      while (fit < rest2.length && y + used + heightOf(rest2[fit]) <= bottom) {
        used += heightOf(rest2[fit]);
        fit++;
      }
      const part = rest2.slice(0, Math.max(1, fit));
      rest2 = rest2.slice(part.length);
      const t = y;
      const hs = part.map(heightOf);
      const total = rowH + hs.reduce((a, b) => a + b, 0);
      box(t, total, BRAND_SOFT, () => {
        head(t);
        let rt = t + rowH;
        part.forEach((r, i) => {
          row(r, rt, hs[i]);
          rt += hs[i];
        });
      });
      y = t + total;
      if (rest2.length > 0) {
        doc.addPage();
        y = top0;
      }
    }
  }

  // 지급 항목 | 공제 항목 — 한 표에 나란히, 줄 수가 적은 쪽은 빈 칸. 머리 34px(한 단계 짙은 회색) · 항목 26px(줄 사이 가로선 없음,
  // 이름이 칸에서 두 줄이 되면 그 줄만 높인다) · 합계 34px · 실지급액 46px 짙은 줄. 한 쪽을 넘으면 머리 줄부터 다음 쪽에 잇는다
  {
    const amountW = px(130);
    const nameW = (width - amountW * 2) / 2;
    const xs = [
      left,
      left + nameW,
      left + nameW + amountW,
      left + nameW * 2 + amountW,
    ];
    const mid = xs[2];
    const n = Math.max(model.earnings.length, model.deductions.length, 1);
    const headH = px(34);
    const lineH = px(26);
    const sumH = px(34);
    const netH = px(46);
    const lineHeights = Array.from({ length: n }, (_, i) =>
      Math.max(
        lineH,
        textHeight(model.earnings[i]?.name ?? '', nameW) + px(8),
        textHeight(model.deductions[i]?.name ?? '', nameW) + px(8),
      ),
    );
    y += px(18);
    const head = (t: number) => {
      fill(left, t, width, headH, SUBTLE);
      cell('지급 항목', left, t, nameW + amountW, headH, {
        align: 'center',
        bold: true,
      });
      cell('공제 항목', mid, t, nameW + amountW, headH, {
        align: 'center',
        bold: true,
      });
      hline(left, left + width, t + headH, STRONG);
    };
    const line = (i: number, rt: number, h: number) => {
      const e = model.earnings[i];
      const d = model.deductions[i];
      const nameOpts = { color: LABEL, wrap: true };
      if (e) {
        cell(e.name, xs[0], rt, nameW, h, nameOpts);
        cell(won(e.amount), xs[1], rt, amountW, h, { align: 'right' });
      }
      if (d) {
        cell(d.name, xs[2], rt, nameW, h, nameOpts);
        cell(won(d.amount), xs[3], rt, amountW, h, { align: 'right' });
      }
    };
    // 한 쪽에 다 들어가는 표는 나누지 않고 통째로 다음 쪽에 — 짧은 표가 두 쪽에 갈리면 읽기 어려웠다. 쪽보다 높을 때만 나눈다
    const wholeHeight =
      headH + lineHeights.reduce((sum, v) => sum + v, 0) + sumH + netH;
    if (wholeHeight <= bottom - top0) ensure(wholeHeight);
    let i = 0;
    for (;;) {
      // 이 쪽에 들어가는 줄 — 마지막 쪽은 합계 · 실지급액까지 같은 쪽에 둔다
      ensure(headH + (lineHeights[i] ?? 0) + sumH + netH);
      const linesHeight = (from: number, to: number) =>
        lineHeights.slice(from, to).reduce((sum, v) => sum + v, 0);
      let end = i;
      while (end < n && y + headH + linesHeight(i, end + 1) <= bottom) end++;
      // 줄이 하나도 들어가지 않으면(한 줄이 쪽보다 높다) 그 줄 하나만
      if (end === i && i < n) end = i + 1;
      let last =
        end >= n && y + headH + linesHeight(i, end) + sumH + netH <= bottom;
      // 줄은 다 들어가는데 합계 · 실지급액이 넘치면 마지막 줄을 다음 쪽으로 넘겨 합계와 함께 둔다(줄이 하나뿐이면 다음 쪽은 머리 · 합계만)
      if (end >= n && !last && end - i > 1) end = n - 1;
      last = last && end >= n;
      const used = headH + linesHeight(i, end);
      const t = y;
      const h = used + (last ? sumH + netH : 0);
      box(t, h, BRAND_SOFT, () => {
        head(t);
        let rt = t + headH;
        for (let k = i; k < end; k++) {
          line(k, rt, lineHeights[k]);
          rt += lineHeights[k];
        }
        vline(mid, t, rt + (last ? sumH : 0), STRONG);
        if (!last) return;
        const st = rt;
        fill(left, st, width, sumH, THEAD_BG);
        hline(left, left + width, st, STRONG);
        hline(left, left + width, st + sumH, STRONG);
        cell('지급액계', xs[0], st, nameW, sumH, { bold: true });
        cell(won(model.totals.gross), xs[1], st, amountW, sumH, {
          align: 'right',
          bold: true,
        });
        cell('공제액계', xs[2], st, nameW, sumH, { bold: true });
        cell(won(model.totals.deduction), xs[3], st, amountW, sumH, {
          align: 'right',
          bold: true,
        });
        vline(mid, st, st + sumH, STRONG);
        const nt = st + sumH;
        fill(left, nt, width, netH, NAV);
        cell('실지급액', left, nt, width / 2, netH, {
          bold: true,
          size: 15,
          color: '#ffffff',
        });
        cell(won(model.totals.net), mid, nt, width / 2, netH, {
          align: 'right',
          bold: true,
          size: 18,
          color: '#ffffff',
        });
      });
      y = t + h;
      i = end;
      if (last) break;
      doc.addPage();
      y = top0;
    }
  }

  if (model.premiumNote) {
    y += px(8);
    ensure(px(18));
    cell(model.premiumNote, left, y, width, px(18), {
      size: 12,
      color: LABEL,
      padLeft: 0,
    });
    y += px(18);
  }

  if (model.calculation.length > 0) {
    // ※ 계산 방법 — 흐린 회색 상자(표 머리 바탕 · 표 선 테두리), 머리 아래 선 하나, 줄 사이 가로선 없이 24px · 13px
    const padX = px(16);
    const padY = px(12);
    const titleH = px(20);
    const headH = px(28);
    const rowH = px(24);
    const ws0 = [px(150), width - padX * 2 - px(280), px(130)];
    const rowHeights = model.calculation.map((r) =>
      Math.max(
        rowH,
        textHeight(r.formula, ws0[1], { size: 13 }) + px(6),
        textHeight(r.name, ws0[0], { size: 13 }) + px(6),
      ),
    );
    const h =
      padY * 2 +
      titleH +
      px(6) +
      headH +
      px(4) +
      rowHeights.reduce((a, b) => a + b, 0);
    y += px(18);
    ensure(h);
    const t = y;
    const inner = width - padX * 2;
    const ws = ws0;
    const xs = [left + padX, left + padX + ws[0], left + padX + ws[0] + ws[1]];
    doc.roundedRect(left, t, width, h, px(4)).fillColor(THEAD_BG).fill();
    doc
      .roundedRect(left, t, width, h, px(4))
      .lineWidth(LINE_W)
      .strokeColor(THEAD_LINE)
      .stroke();
    cell('※ 계산 방법', xs[0], t + padY, inner, titleH, {
      bold: true,
      padLeft: 0,
    });
    const ht = t + padY + titleH + px(6);
    const headOpts = { size: 13, color: LABEL };
    cell('항목', xs[0], ht, ws[0], headH, headOpts);
    cell('산출식', xs[1], ht, ws[1], headH, headOpts);
    cell('금액', xs[2], ht, ws[2], headH, { ...headOpts, align: 'right' });
    hline(left + padX, left + padX + inner, ht + headH, BUTTON_LINE);
    let rt = ht + headH + px(4);
    model.calculation.forEach((r, i) => {
      const rh = rowHeights[i];
      cell(r.name, xs[0], rt, ws[0], rh, {
        size: 13,
        color: LABEL,
        wrap: true,
      });
      cell(r.formula, xs[1], rt, ws[1], rh, { size: 13, wrap: true });
      cell(won(r.amount), xs[2], rt, ws[2], rh, {
        size: 13,
        align: 'right',
      });
      rt += rh;
    });
    y = t + h;
  }

  doc.end();
  return done;
}
