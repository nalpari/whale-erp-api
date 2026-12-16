import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { DB_ENUMS } from '../enums/db-enums.generated';
import type { MyPayslipDetailResponseDto } from './dto/my-payslip.response.dto';
import {
  calcRows,
  sortDeductions,
  type CalcRow,
  withItemAmounts,
  workBreakdownRows,
  type WorkBreakdownRow,
  won,
} from './payslip-pdf-sheet';
import { amountOf as lineAmountOf, isItemCodeShown } from './payslip-shared';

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
  calc: CalcRow[];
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
    title: `${staffName} · ${year}년 ${month}월 급여명세서`,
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
    calc: calcRows(p, items, work),
  };
}

/**
 * 내려받을 파일 이름. name 은 `급여명세서_2026-07_유하람.pdf`(filename*), ascii 는 한글을 못 읽는 곳의 대신 이름(filename).
 * 파일 이름에 쓸 수 없는 글자(경로 · 따옴표 · 제어 문자)는 밑줄로 바꾼다.
 */
export function payslipPdfFileName(
  p: Pick<MyPayslipDetailResponseDto, 'payslipId' | 'periodStartDate'>,
  staffName: string,
): { name: string; ascii: string } {
  const month = p.periodStartDate.slice(0, 7);
  // eslint-disable-next-line no-control-regex
  const safe = staffName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return {
    name: `급여명세서_${month}_${safe || p.payslipId}.pdf`,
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
  };
  /** 칸 안 한 줄 글자 — 세로 가운데, 넘치면 말줄임 */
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
    }: TextOptions = {},
  ) => {
    if (!text) return;
    doc
      .font(bold ? 'B' : 'R')
      .fontSize(px(size))
      .fillColor(color);
    const lh = doc.currentLineHeight();
    doc.text(text, x + px(padLeft), t + (h - lh) / 2, {
      width: w - px(padLeft + padRight),
      align,
      lineBreak: false,
      ellipsis: true,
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
    const row = (r: WorkBreakdownRow, t: number) => {
      fill(left, t, width, rowH, bgOf(r));
      const span = spanOf(r);
      for (let i = span; i < 6; i++) vline(xs[i], t, t + rowH, THEAD_LINE);
      hline(left, left + width, t + rowH, THEAD_LINE);
      // 한 달 합계 묶음 위 · 급여 소계 위아래는 진한 선
      if (r.key === 'month/work' || r.key === 'total')
        hline(left, left + width, t, STRONG);
      if (r.key === 'total') hline(left, left + width, t + rowH, STRONG);
      const bold = r.kind === 'summary' && weightBold(r);
      if (r.kind === 'summary') {
        const spanW = xs[span] - left;
        cell(r.label, left, t, spanW, rowH, { align: 'center', bold });
      } else {
        cell(r.date, xs[0], t, ws[0], rowH, { align: 'center' });
        cell(r.weekday, xs[1], t, ws[1], rowH, { align: 'center' });
      }
      if (span <= 2 && r.note)
        cell(r.note, xs[2], t, ws[2], rowH, { size: 13, color: LABEL });
      const right = { align: 'right' as const, bold, padRight: 18 };
      cell(r.hours, xs[3], t, ws[3], rowH, right);
      cell(wageShown(r) ? r.wage : '', xs[4], t, ws[4], rowH, right);
      cell(r.amount, xs[5], t, ws[5], rowH, right);
    };
    // 제목 · 머리 · 두 줄이 같은 장에
    y += px(18);
    ensure(px(20) + px(8) + rowH * 3);
    cell('일자별 근무 내역', left, y, width, px(20), {
      bold: true,
      padLeft: 0,
    });
    y += px(20) + px(8);
    // 쪽마다 머리 줄부터 다시 — 한 쪽에 들어가는 줄만큼 끊어 상자 하나씩 그린다
    let rest2 = model.work;
    while (rest2.length > 0) {
      ensure(rowH * 3);
      const fit = Math.max(1, Math.floor((bottom - y - rowH) / rowH));
      const part = rest2.slice(0, fit);
      rest2 = rest2.slice(fit);
      const t = y;
      box(t, rowH * (part.length + 1), BRAND_SOFT, () => {
        head(t);
        part.forEach((r, i) => row(r, t + rowH * (i + 1)));
      });
      y = t + rowH * (part.length + 1);
      if (rest2.length > 0) {
        doc.addPage();
        y = top0;
      }
    }
  }

  // 지급 항목 | 공제 항목 — 한 표에 나란히, 줄 수가 적은 쪽은 빈 칸. 머리 34px(한 단계 짙은 회색) · 항목 26px(줄 사이 가로선 없음) ·
  // 합계 34px · 실지급액 46px 짙은 줄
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
    const h = headH + lineH * n + sumH + netH;
    y += px(18);
    ensure(h);
    const t = y;
    box(t, h, BRAND_SOFT, () => {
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
      for (let i = 0; i < n; i++) {
        const rt = t + headH + lineH * i;
        const e = model.earnings[i];
        const d = model.deductions[i];
        if (e) {
          cell(e.name, xs[0], rt, nameW, lineH, { color: LABEL });
          cell(won(e.amount), xs[1], rt, amountW, lineH, { align: 'right' });
        }
        if (d) {
          cell(d.name, xs[2], rt, nameW, lineH, { color: LABEL });
          cell(won(d.amount), xs[3], rt, amountW, lineH, { align: 'right' });
        }
      }
      const st = t + headH + lineH * n;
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
      vline(mid, t, st + sumH, STRONG);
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

  if (model.calc.length > 0) {
    // ※ 계산 방법 — 흐린 회색 상자(표 머리 바탕 · 표 선 테두리), 머리 아래 선 하나, 줄 사이 가로선 없이 24px · 13px
    const padX = px(16);
    const padY = px(12);
    const titleH = px(20);
    const headH = px(28);
    const rowH = px(24);
    const h =
      padY * 2 + titleH + px(6) + headH + px(4) + rowH * model.calc.length;
    y += px(18);
    ensure(h);
    const t = y;
    const inner = width - padX * 2;
    const ws = [px(150), inner - px(280), px(130)];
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
    model.calc.forEach((r, i) => {
      const rt = ht + headH + px(4) + rowH * i;
      cell(r.name, xs[0], rt, ws[0], rowH, { size: 13, color: LABEL });
      cell(r.formula, xs[1], rt, ws[1], rowH, { size: 13 });
      cell(won(r.amount), xs[2], rt, ws[2], rowH, {
        size: 13,
        align: 'right',
      });
    });
    y = t + h;
  }

  doc.end();
  return done;
}
