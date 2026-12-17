import { createHash } from 'node:crypto';

/**
 * KG이니시스 연동 — 결제창 · 승인 · 망취소는 INIpay PRO, 취소 · 거래조회는 INIAPI V1 이다(2026-12-17 매뉴얼 기준).
 * https://manual.inicis.com/pay/pro.html · cancel.html · etc-inquiry.html
 *
 * 취소 API 에는 중복 방지 키가 없다. 응답을 못 받은 취소는 다시 보내기 전에 inquire 로 이미 취소됐는지 본다.
 */
export type InicisConfig = {
  /** 상점아이디 */
  mid: string;
  /** 모바일 금액위변조 Hash Key — 결제창 · 망취소 */
  hashKey: string;
  /** INIAPI Key — 취소 · 조회 */
  apiKey: string;
  /** 취소 · 조회를 보내는 우리 서버 IP. 이니시스가 거래 기록에 남긴다 */
  clientIp: string;
  staging: boolean;
  /** 「주문번호 중복방지」 계약이 있어 주문번호로 거래를 조회할 수 있는지 */
  canInquireByOid: boolean;
};

/** 결과를 모르는 실패(네트워크 · 시간 초과 · 읽을 수 없는 응답 · 요청과 다른 응답). 승인 · 취소가 됐을 수도 있다. */
export class InicisError extends Error {
  /** 승인 응답에서 읽은 승인 거래번호 — 대사가 이것으로 조회한다 */
  readonly tid: string | null;

  constructor(
    message: string,
    options?: ErrorOptions & { tid?: string | null },
  ) {
    super(message, options);
    this.name = 'InicisError';
    this.tid = options?.tid ?? null;
  }
}

/** 인증 결과로 받은 값과 우리 주문 값. 금액은 인증 결과가 아니라 주문의 결제 금액을 쓴다. */
export type InicisAuth = {
  idcName: string;
  authTid: string;
  oid: string;
  amount: number;
};
/** 이니시스가 분명히 거절했다 — 승인 · 취소가 되지 않았다. */
export type InicisRejection = { ok: false; code: string; message: string };
export type InicisApproval = {
  ok: true;
  /** 승인 거래번호 — 취소 · 조회에 쓴다. 인증 거래번호와 다르다 */
  tid: string;
  approvedAt: Date;
  /** 카카오페이머니 · 토스머니 · 네이버포인트처럼 카드가 아니면 없다 */
  approvalNumber: string | null;
  cardName: string | null;
  /** 이니시스가 가린 카드번호 */
  cardNumber: string | null;
  installmentMonths: number;
  acquirerName: string | null;
  /** 간편결제 구분 원본(P_SRC_CODE) */
  easyPayCode: string | null;
};
export type InicisTransactionStatus = 'APPROVED' | 'CANCELED' | 'NOT_FOUND';

type Fields = Record<string, string | null | undefined>;

const SUCCESS = '00';
const TIMEOUT_MS = 30_000;
const STATUSES = new Map<string, InicisTransactionStatus>([
  ['0', 'APPROVED'],
  ['1', 'CANCELED'],
  ['9', 'NOT_FOUND'],
]);

export class InicisClient {
  constructor(
    private readonly config: InicisConfig,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** 결제창(INIPayPro_v2.js)에 넘길 값. 신용카드 · 간편결제가 모두 CARD 다. */
  windowFields(request: {
    oid: string;
    amount: number;
    goodsName: string;
    buyerName: string;
    nextUrl: string;
    /** 신용카드를 골랐으면 결제창에서 간편결제를 감춘다 */
    isCardOnly: boolean;
  }): Record<string, string> {
    return {
      P_MID: this.config.mid,
      P_OID: request.oid,
      P_AMT: String(request.amount),
      P_PAY_TYPE: 'CARD',
      P_DEVICE_TYPE: 'MOBILE',
      P_IDCCODE: 'Y',
      P_GOODS: cutBytes(request.goodsName, 80),
      P_UNAME: cutBytes(request.buyerName, 30),
      P_NEXT_URL: request.nextUrl,
      P_CHARSET: 'UTF-8',
      ...(request.isCardOnly && {
        P_RESERVED: JSON.stringify({ noeasypay: 'Y' }),
      }),
      ...this.sign(request.oid, request.amount),
    };
  }

  /** 인증된 결제를 승인한다. 승인됐는지 알 수 없으면 InicisError 를 던진다 — 그때는 망취소한다. */
  async approve(auth: InicisAuth): Promise<InicisApproval | InicisRejection> {
    const result = await this.post(this.payUrl(auth, 'payAppl'), {
      P_MID: this.config.mid,
      P_AUTH_TID: auth.authTid,
      P_AMT: String(auth.amount),
      P_CHARSET: 'UTF-8',
    });
    if (!result.P_STATUS) throw new InicisError('승인 응답에 결과가 없다');
    if (result.P_STATUS !== SUCCESS)
      return rejection(result.P_STATUS, result.P_RMESG);
    // 다른 주문의 거래번호를 남기면 대사가 그 주문의 결제를 취소할 수 있어 싣지 않는다
    if (result.P_OID !== auth.oid)
      throw new InicisError('승인 응답이 요청한 주문과 다르다');
    if (!result.P_APPL_TID || Number(result.P_AMT) !== auth.amount)
      throw new InicisError('승인 응답에 거래번호가 없거나 금액이 다르다', {
        tid: result.P_APPL_TID,
      });
    return {
      ok: true,
      tid: result.P_APPL_TID,
      approvedAt: parseKst(result.P_APPL_DT, result.P_APPL_TM) ?? this.now(),
      approvalNumber: result.P_APPL_NO || null,
      cardName: result.P_FN_NM || null,
      cardNumber: result.P_CARD_NUM || null,
      installmentMonths: Number(result.P_CARD_QUOTA) || 0,
      acquirerName: result.P_CARD_PURCHASE_NAME || null,
      easyPayCode: result.P_SRC_CODE || null,
    };
  }

  /**
   * 승인 결과를 저장하지 못한 결제를 되돌린다. 인증 거래번호로 10분 안에만 된다. 보통 취소에는 refund 를 쓴다.
   * 되돌렸는지 확인하지 못하면 던진다.
   */
  async netCancel(auth: InicisAuth, reason: string): Promise<void> {
    const result = await this.post(this.payUrl(auth, 'payNetCancel'), {
      P_MID: this.config.mid,
      P_AUTH_TID: auth.authTid,
      P_AMT: String(auth.amount),
      P_OID: auth.oid,
      P_CANCEL_MSG: cutBytes(reason, 100),
      P_CHARSET: 'UTF-8',
      ...this.sign(auth.oid, auth.amount),
    });
    if (result.P_STATUS !== SUCCESS)
      throw new InicisError(
        `망취소 실패: ${result.P_STATUS} ${result.P_RMESG}`,
      );
  }

  /** 승인된 결제를 전액 취소한다. 취소됐는지 알 수 없으면 던진다. */
  async refund(
    tid: string,
    reason: string,
  ): Promise<{ ok: true; canceledAt: Date } | InicisRejection> {
    const result = await this.callApi('refund', 'Refund', 'Card', [tid], {
      tid,
      msg: cutBytes(reason, 80),
    });
    if (!result.resultCode) throw new InicisError('취소 응답에 결과가 없다');
    if (result.resultCode !== SUCCESS)
      return rejection(
        result.detailResultCode || result.resultCode,
        result.resultMsg,
      );
    return {
      ok: true,
      canceledAt: parseKst(result.cancelDate, result.cancelTime) ?? this.now(),
    };
  }

  /**
   * 거래의 지금 상태. 주문번호(oid)로 찾으려면 「주문번호 중복방지」 계약이 있어야 한다 — 없으면 던진다. 계약 없이 받은
   * 「거래없음」을 믿으면 승인된 결제를 실패로 남긴다.
   */
  async inquire(target: { tid: string } | { oid: string }): Promise<{
    status: InicisTransactionStatus;
    tid: string | null;
    /** 거래금액. 응답에 없거나 읽을 수 없으면 null */
    amount: number | null;
  }> {
    if ('oid' in target && !this.config.canInquireByOid)
      throw new InicisError(
        '승인 거래번호가 없고 주문번호 조회 계약도 없다 — 가맹점관리자에서 확인해야 한다',
      );
    const result = await this.callApi('extra', 'Extra', 'Inquiry', [], {
      ...('tid' in target ? { originalTid: target.tid } : { oid: target.oid }),
    });
    const status = STATUSES.get(result.status ?? '');
    if (result.resultCode !== SUCCESS || !status)
      throw new InicisError(
        `거래조회 실패: ${result.resultCode} ${result.resultMsg} status=${result.status}`,
      );
    if ('tid' in target && result.tid && result.tid !== target.tid)
      throw new InicisError('거래조회 응답이 요청한 거래번호와 다르다');
    return {
      status,
      tid: result.tid || null,
      amount: /^\d+$/.test(result.price ?? '') ? Number(result.price) : null,
    };
  }

  /** P_CHKFAKE 는 SHA-512 다이제스트 바이트를 Base64 로 적은 값이다(16진수 글자를 Base64 로 바꾼 값이 아니다). */
  private sign(oid: string, amount: number) {
    const timestamp = String(this.now().getTime());
    return {
      P_TIMESTAMP: timestamp,
      P_CHKFAKE: createHash('sha512')
        .update(`${amount}${oid}${timestamp}${this.config.hashKey}`)
        .digest('base64'),
    };
  }

  /** 센터 이름은 고객 브라우저를 거쳐 오므로 매뉴얼에 적힌 값만 주소에 쓴다. */
  isKnownCenter(idcName: string | undefined): boolean {
    const known = this.config.staging ? ['stg'] : ['fc', 'ks'];
    return !!idcName && known.includes(idcName);
  }

  private payUrl({ idcName }: InicisAuth, action: string): string {
    if (!this.isKnownCenter(idcName))
      throw new InicisError('알 수 없는 이니시스 센터다');
    return `https://${idcName}paypro.inicis.com/payment/v1/rest/${action}.ini`;
  }

  private callApi(
    path: string,
    type: string,
    paymethod: string,
    hashTail: string[],
    fields: Record<string, string>,
  ): Promise<Fields> {
    const { mid, apiKey, clientIp, staging } = this.config;
    const timestamp = formatKst(this.now());
    const plain = [
      apiKey,
      type,
      paymethod,
      timestamp,
      clientIp,
      mid,
      ...hashTail,
    ].join('');
    return this.post(
      `https://${staging ? 'stg' : ''}iniapi.inicis.com/api/v1/${path}`,
      {
        type,
        paymethod,
        timestamp,
        clientIp,
        mid,
        ...fields,
        hashData: createHash('sha512').update(plain).digest('hex'),
      },
    );
  }

  private async post(
    url: string,
    fields: Record<string, string>,
  ): Promise<Fields> {
    let text: string;
    try {
      const response = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
        },
        body: new URLSearchParams(fields).toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // 본문에 결과 코드가 있어도 정상 응답이 아니면 믿지 않는다
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      text = await response.text();
    } catch (cause) {
      throw new InicisError('이니시스 응답을 받지 못했다', { cause });
    }
    return parseFields(text);
  }
}

const rejection = (
  code: string,
  message: string | null | undefined,
): InicisRejection => ({ ok: false, code, message: message ?? '' });

/** 매뉴얼에 PRO 승인 응답의 모양(JSON · key=value)이 적혀 있지 않아 둘 다 읽는다. */
function parseFields(text: string): Fields {
  try {
    return JSON.parse(text) as Fields;
  } catch {
    return Object.fromEntries(new URLSearchParams(text.trim()));
  }
}

/** UTF-8 바이트 수를 넘지 않게 글자 단위로 자른다. */
function cutBytes(text: string, max: number): string {
  let cut = '';
  let size = 0;
  for (const letter of text) {
    size += Buffer.byteLength(letter);
    if (size > max) break;
    cut += letter;
  }
  return cut;
}

/** YYYYMMDDhhmmss (한국 시각). */
function formatKst(at: Date): string {
  return new Date(at.getTime() + 9 * 60 * 60_000)
    .toISOString()
    .replace(/\D/g, '')
    .slice(0, 14);
}

function parseKst(
  date: string | null | undefined,
  time: string | null | undefined,
): Date | null {
  const match = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(
    `${date ?? ''}${time ?? ''}`,
  );
  if (!match) return null;
  const [, y, m, d, hh, mm, ss] = match;
  const at = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}+09:00`);
  return Number.isNaN(at.getTime()) ? null : at;
}
