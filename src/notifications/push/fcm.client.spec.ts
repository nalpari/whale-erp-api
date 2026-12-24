import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { FcmClient } from './fcm.client';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const message = {
  token: 'device',
  title: '제목',
  body: '본문',
  path: '/notifications/7',
  tag: 'notification-7',
  ttlSeconds: 3600,
};

describe('FcmClient', () => {
  let now: number;
  let calls: { url: string; init: RequestInit }[];
  let oauth: () => Response;
  let fcm: () => Response;
  let client: FcmClient;

  const json = (body: object, init?: ResponseInit) =>
    new Response(JSON.stringify(body), init);
  const fcmError = (
    status: number,
    errorCode?: string,
    headers?: HeadersInit,
  ) =>
    json(
      {
        error: { details: errorCode ? [{ '@type': 'x' }, { errorCode }] : [] },
      },
      { status, headers },
    );
  const oauthCalls = () => calls.filter((c) => c.url.includes('oauth2'));

  beforeEach(() => {
    now = Date.parse('2026-12-24T00:00:00Z');
    calls = [];
    oauth = () => json({ access_token: 'access', expires_in: 3600 });
    fcm = () => json({ name: 'projects/p/messages/1' });
    client = new FcmClient(
      { projectId: 'p', clientEmail: 'a@p.invalid', privateKey },
      // eslint-disable-next-line @typescript-eslint/require-await -- 던지면 거절된 Promise 가 되어야 진짜 fetch 와 같다
      async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return url.includes('oauth2') ? oauth() : fcm();
      },
      () => now,
    );
  });

  it('서명한 요청으로 접근 토큰을 받아 보낸다', async () => {
    expect(await client.send(message)).toEqual({ type: 'SENT' });
    const [auth, send] = calls;
    const assertion = (auth.init.body as URLSearchParams).get('assertion')!;
    const [header, claims, signature] = assertion.split('.');
    expect(
      verify(
        'RSA-SHA256',
        Buffer.from(`${header}.${claims}`),
        createPublicKey(privateKey),
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
    expect(
      JSON.parse(Buffer.from(claims, 'base64url').toString()),
    ).toMatchObject({
      iss: 'a@p.invalid',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now / 1000,
      exp: now / 1000 + 3600,
    });
    expect(send.url).toBe(
      'https://fcm.googleapis.com/v1/projects/p/messages:send',
    );
    expect(send.init.headers).toMatchObject({ authorization: 'Bearer access' });
    expect(JSON.parse(send.init.body as string)).toEqual({
      message: {
        token: 'device',
        notification: { title: '제목', body: '본문' },
        data: { path: '/notifications/7' },
        android: {
          priority: 'HIGH',
          ttl: '3600s',
          notification: { tag: 'notification-7' },
        },
        apns: {
          headers: {
            'apns-priority': '10',
            'apns-collapse-id': 'notification-7',
            'apns-expiration': String(now / 1000 + 3600),
          },
          payload: { aps: { sound: 'default' } },
        },
      },
    });
  });

  it('접근 토큰은 함께 쓰고, 끝나기 5분 전부터 새로 받는다', async () => {
    await Promise.all([client.send(message), client.send(message)]);
    now += 54 * 60_000;
    await client.send(message);
    expect(oauthCalls()).toHaveLength(1);
    now += 2 * 60_000;
    await client.send(message);
    expect(oauthCalls()).toHaveLength(2);
  });

  it('없는 토큰만 UNREGISTERED 다 — 프로젝트가 없는 404 와 가린다', async () => {
    fcm = () => fcmError(404, 'UNREGISTERED');
    expect(await client.send(message)).toEqual({ type: 'UNREGISTERED' });
    fcm = () => fcmError(404);
    expect(await client.send(message)).toEqual({
      type: 'REJECTED',
      code: 'HTTP_404',
    });
    fcm = () => fcmError(400, 'INVALID_ARGUMENT');
    expect(await client.send(message)).toEqual({
      type: 'REJECTED',
      code: 'INVALID_ARGUMENT',
    });
  });

  it('429 · 5xx · 통신 실패는 다시 보낼 수 있다', async () => {
    fcm = () => fcmError(429, 'QUOTA_EXCEEDED', { 'retry-after': '60' });
    expect(await client.send(message)).toEqual({
      type: 'RETRY',
      code: 'QUOTA_EXCEEDED',
      waitMs: 60_000,
    });
    fcm = () => new Response('<html>', { status: 502 });
    expect(await client.send(message)).toEqual({
      type: 'RETRY',
      code: 'HTTP_502',
      waitMs: 0,
    });
    fcm = () => {
      throw new TypeError('fetch failed device');
    };
    expect(await client.send(message)).toEqual({
      type: 'RETRY',
      code: 'TypeError',
      waitMs: 0,
    });
  });

  it('접근 토큰이 거절되면 다음에 새로 받고, APNs 키 문제는 다시 보내지 않는다', async () => {
    fcm = () => fcmError(401);
    expect(await client.send(message)).toMatchObject({ type: 'RETRY' });
    fcm = () => fcmError(401, 'THIRD_PARTY_AUTH_ERROR');
    expect(await client.send(message)).toEqual({
      type: 'REJECTED',
      code: 'THIRD_PARTY_AUTH_ERROR',
    });
    await client.send(message);
    expect(oauthCalls()).toHaveLength(2);
  });

  it('접근 토큰을 받지 못하면 보내지 않고, 다음에 다시 받는다', async () => {
    oauth = () => json({ error: 'invalid_grant' }, { status: 400 });
    expect(await client.send(message)).toEqual({
      type: 'RETRY',
      code: 'OAUTH_HTTP_400',
      waitMs: 0,
    });
    expect(calls).toHaveLength(1);
    oauth = () => json({ access_token: 'access', expires_in: 3600 });
    expect(await client.send(message)).toEqual({ type: 'SENT' });
  });
});
