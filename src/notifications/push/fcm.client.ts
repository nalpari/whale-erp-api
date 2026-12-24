import { sign } from 'node:crypto';
import type { FcmConfig } from './fcm.config';

export type PushMessage = {
  token: string;
  title: string;
  body: string;
  /** 누르면 앱이 여는 직원 웹 경로 — `/` 로 시작한다 */
  path: string;
  /** 같은 알림을 다시 보내면 기기에서 앞의 것을 바꾼다. 응답만 잃은 발송을 다시 해도 두 줄이 되지 않는다 */
  tag: string;
  /** 폰이 꺼져 있거나 연결이 없을 때 Firebase · 애플이 맡아 두는 시간(초). 지나면 전하지 않는다 */
  ttlSeconds: number;
};

export type PushResult =
  | { type: 'SENT' }
  /** 앱을 지웠거나 토큰이 바뀌었다 — 그 토큰을 삭제한다 */
  | { type: 'UNREGISTERED' }
  /** 다시 보내도 같다 */
  | { type: 'REJECTED'; code: string }
  /** 잠시 뒤 다시 보낸다. waitMs 는 Firebase 가 정한 시간 */
  | { type: 'RETRY'; code: string; waitMs: number };

type Access = { token: string; expiresAt: number };

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
/** Firebase 는 10초 넘게 기다리라고 한다 */
const TIMEOUT_MS = 15_000;
/** 만료 직전의 접근 토큰을 쓰지 않는다 */
const EXPIRY_MARGIN_MS = 5 * 60_000;

/**
 * Firebase Cloud Messaging HTTP v1. 토큰 · 제목 · 본문은 오류와 로그에 싣지 않는다 — code 만 준다.
 * https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send
 */
export class FcmClient {
  private access: Access | null = null;
  private renewal: Promise<Access> | null = null;

  constructor(
    private readonly config: FcmConfig,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async send(message: PushMessage): Promise<PushResult> {
    let accessToken: string;
    try {
      accessToken = await this.accessToken();
    } catch (error) {
      return retry(`OAUTH_${codeOf(error)}`);
    }
    let response: Response;
    let body: unknown;
    try {
      response = await this.fetchFn(
        `https://fcm.googleapis.com/v1/projects/${this.config.projectId}/messages:send`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ message: toFcm(message, this.now()) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (response.ok) return { type: 'SENT' };
      body = await response.json().catch(() => null);
    } catch (error) {
      return retry(codeOf(error));
    }
    const { status } = response;
    const errorCode = errorCodeOf(body);
    const code = errorCode ?? `HTTP_${status}`;
    if (errorCode === 'UNREGISTERED') return { type: 'UNREGISTERED' };
    if (status === 429 || status >= 500)
      return retry(code, response.headers.get('retry-after'));
    // 401 은 접근 토큰이 끝났거나(다시 받는다), 아이폰용 APNs 키가 잘못됐다(다시 보내도 같다)
    if (status === 401 && errorCode !== 'THIRD_PARTY_AUTH_ERROR') {
      if (this.access?.token === accessToken) this.access = null;
      return retry(code);
    }
    return { type: 'REJECTED', code };
  }

  /** 접근 토큰은 1시간 쓴다. 함께 보내는 발송은 한 번 받은 것을 같이 쓴다. */
  private async accessToken(): Promise<string> {
    if (this.access && this.access.expiresAt - EXPIRY_MARGIN_MS > this.now())
      return this.access.token;
    this.renewal ??= this.requestAccess().finally(() => {
      this.renewal = null;
    });
    this.access = await this.renewal;
    return this.access.token;
  }

  private async requestAccess(): Promise<Access> {
    const issuedAt = Math.floor(this.now() / 1000);
    const unsigned = [
      { alg: 'RS256', typ: 'JWT' },
      {
        iss: this.config.clientEmail,
        scope: SCOPE,
        aud: TOKEN_URL,
        iat: issuedAt,
        exp: issuedAt + 3600,
      },
    ]
      .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
      .join('.');
    const signature = sign(
      'RSA-SHA256',
      Buffer.from(unsigned),
      this.config.privateKey,
    ).toString('base64url');
    const response = await this.fetchFn(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new HttpStatusError(response.status);
    const { access_token, expires_in } = (await response.json()) as {
      access_token?: unknown;
      expires_in?: unknown;
    };
    if (typeof access_token !== 'string' || typeof expires_in !== 'number')
      throw new Error('접근 토큰 응답을 읽을 수 없다');
    return {
      token: access_token,
      expiresAt: this.now() + expires_in * 1000,
    };
  }
}

class HttpStatusError extends Error {
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = `HTTP_${status}`;
  }
}

function toFcm(
  { token, title, body, path, tag, ttlSeconds }: PushMessage,
  now: number,
) {
  return {
    token,
    notification: { title, body },
    data: { path },
    android: { priority: 'HIGH', ttl: `${ttlSeconds}s`, notification: { tag } },
    apns: {
      headers: {
        'apns-priority': '10',
        'apns-collapse-id': tag,
        // 안드로이드의 ttl 과 달리 끝나는 시각(초)이다
        'apns-expiration': String(Math.floor(now / 1000) + ttlSeconds),
      },
      payload: { aps: { sound: 'default' } },
    },
  };
}

function retry(code: string, retryAfter: string | null = null): PushResult {
  const seconds = Number(retryAfter);
  return {
    type: 'RETRY',
    code,
    waitMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0,
  };
}

/** `error.details[].errorCode` — 상태 코드만으로는 토큰이 없는 것과 프로젝트가 없는 것(404)을 가릴 수 없다 */
function errorCodeOf(body: unknown): string | null {
  const details = (body as { error?: { details?: unknown } } | null)?.error
    ?.details;
  if (!Array.isArray(details)) return null;
  for (const detail of details as ({ errorCode?: unknown } | null)[])
    if (typeof detail?.errorCode === 'string') return detail.errorCode;
  return null;
}

function codeOf(error: unknown): string {
  return error instanceof Error ? error.name : 'UNKNOWN';
}
