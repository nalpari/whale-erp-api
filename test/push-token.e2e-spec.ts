import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { AuthSessionService } from '../src/auth-session/auth-session.service';
import { PrismaService } from '../src/prisma/prisma.service';

// 앱 푸시 토큰(WHALEERP-321). 토큰이 남으면 다른 사람의 급여 · 근무 알림이 그 기기로 가므로, 끝난 접속과 같은 기기의
// 이전 접속에서 정말 사라지는지 실제 DB 로 본다.
describe('앱 푸시 토큰 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: AuthSessionService;
  const accountIds: number[] = [];

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const fixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = fixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    sessions = app.get(AuthSessionService);
  }, 30_000);

  afterAll(async () => {
    const where = { accountId: { in: accountIds } };
    await prisma?.authSession.deleteMany({ where });
    await prisma?.account.deleteMany({ where });
    await app?.close();
  });

  const createAccount = async () => {
    const { accountId } = await prisma.account.create({
      data: {
        email: `${randomUUID()}@test.invalid`,
        passwordHash: '!',
        realName: '테스트',
        birthDate: new Date('1990-01-01'),
        phone: '01012345678',
        status: 'JOINED',
      },
    });
    accountIds.push(accountId);
    return accountId;
  };
  const login = async (
    accountId: number,
    deviceIdentifier: string = randomUUID(),
  ) => {
    const { authSessionId } = await sessions.issue({
      accountId,
      deviceIdentifier,
    });
    const token = await app.get(JwtService).signAsync(
      {
        sub: accountId,
        type: 'account',
        email: 'push@test.invalid',
        typ: 'access',
        sid: authSessionId,
      },
      { expiresIn: '5m' },
    );
    return { authSessionId, token };
  };
  const put = (token: string, body: object) =>
    request(app.getHttpServer())
      .put('/me/push-token')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const stored = async (authSessionId: number) => {
    const { pushToken, pushPlatform } =
      await prisma.authSession.findUniqueOrThrow({ where: { authSessionId } });
    return [pushToken, pushPlatform];
  };

  it('토큰 없이 부르면 401, 등록하면 204 이고 다시 등록하면 새 토큰으로 바뀐다', async () => {
    await request(app.getHttpServer()).put('/me/push-token').expect(401);
    const a = await login(await createAccount());
    const [first, second] = [randomUUID(), randomUUID()];
    await put(a.token, { token: first, platform: 'ANDROID' }).expect(204);
    await put(a.token, { token: first, platform: 'ANDROID' }).expect(204);
    await put(a.token, { token: second, platform: 'IOS' }).expect(204);
    expect(await stored(a.authSessionId)).toEqual([second, 'IOS']);
  });

  it('빈 값 · 공백 · 너무 긴 값 · 모르는 플랫폼은 400', async () => {
    const a = await login(await createAccount());
    for (const body of [
      {},
      { token: '', platform: 'IOS' },
      { token: 'a b', platform: 'IOS' },
      { token: 'a\u0000', platform: 'IOS' },
      { token: 'a'.repeat(2049), platform: 'IOS' },
      { token: 'a', platform: 'WEB' },
      { token: 'a' },
    ])
      await put(a.token, body).expect(400);
    expect(await stored(a.authSessionId)).toEqual([null, null]);
  });

  it('한 사람이 여러 기기에서 받고, 로그아웃하면 그 기기 토큰만 사라진다', async () => {
    const accountId = await createAccount();
    const [a, b] = [await login(accountId), await login(accountId)];
    const [ta, tb] = [randomUUID(), randomUUID()];
    await put(a.token, { token: ta, platform: 'IOS' }).expect(204);
    await put(b.token, { token: tb, platform: 'ANDROID' }).expect(204);
    await request(app.getHttpServer())
      .post('/auth/account/logout')
      .set('Authorization', `Bearer ${a.token}`)
      .expect(204);
    expect(await stored(a.authSessionId)).toEqual([null, null]);
    expect(await stored(b.authSessionId)).toEqual([tb, 'ANDROID']);
    await put(a.token, { token: ta, platform: 'IOS' }).expect(401);
  });

  it('모든 접속을 끊으면(비밀번호 재설정 · 탈퇴) 토큰도 모두 사라지고, 남긴 접속은 유지한다', async () => {
    const accountId = await createAccount();
    const [a, b] = [await login(accountId), await login(accountId)];
    const tb = randomUUID();
    await put(a.token, { token: randomUUID(), platform: 'IOS' }).expect(204);
    await put(b.token, { token: tb, platform: 'IOS' }).expect(204);
    await sessions.revokeAll(accountId, undefined, b.authSessionId);
    expect(await stored(a.authSessionId)).toEqual([null, null]);
    expect(await stored(b.authSessionId)).toEqual([tb, 'IOS']);
    await sessions.revokeAll(accountId);
    expect(await stored(b.authSessionId)).toEqual([null, null]);
  });

  it('같은 기기에 다른 사람이 로그인하면 토큰을 등록하기 전이라도 앞 사람의 토큰이 사라진다', async () => {
    const device = randomUUID();
    const a = await login(await createAccount(), device);
    await put(a.token, { token: randomUUID(), platform: 'IOS' }).expect(204);
    await login(await createAccount(), device);
    expect(await stored(a.authSessionId)).toEqual([null, null]);
  });

  it('기기 식별자가 달라도 같은 토큰을 등록하면 마지막에 등록한 접속에만 남는다', async () => {
    const [a, b] = [
      await login(await createAccount()),
      await login(await createAccount()),
    ];
    const token = randomUUID();
    await put(a.token, { token, platform: 'IOS' }).expect(204);
    await put(b.token, { token, platform: 'IOS' }).expect(204);
    expect(await stored(a.authSessionId)).toEqual([null, null]);
    expect(await stored(b.authSessionId)).toEqual([token, 'IOS']);
  });

  it('같은 토큰을 동시에 등록해도 오류 없이 한 접속에만 남는다', async () => {
    const list = await Promise.all(
      Array.from({ length: 6 }, async () => login(await createAccount())),
    );
    const token = randomUUID();
    const results = await Promise.all(
      list.map((s) => put(s.token, { token, platform: 'IOS' })),
    );
    expect(results.map((r) => r.status)).toEqual(list.map(() => 204));
    expect(
      await prisma.authSession.count({ where: { pushToken: token } }),
    ).toBe(1);
  });

  it('등록과 로그아웃이 겹쳐도 끝난 접속에 토큰이 남지 않는다', async () => {
    const accountId = await createAccount();
    for (let i = 0; i < 10; i++) {
      const a = await login(accountId);
      const [res] = await Promise.all([
        put(a.token, { token: randomUUID(), platform: 'IOS' }),
        sessions.revoke(a.authSessionId),
      ]);
      expect([204, 401]).toContain(res.status);
      expect(await stored(a.authSessionId)).toEqual([null, null]);
    }
  });

  it('같은 기기에 다른 사람이 로그인한 뒤에는 앞 접속의 늦은 등록을 409 로 거절하고, 새 사람의 토큰을 지킨다', async () => {
    const device = randomUUID();
    const a = await login(await createAccount(), device);
    const b = await login(await createAccount(), device);
    const token = randomUUID();
    await put(a.token, { token, platform: 'IOS' }).expect(409);
    await put(b.token, { token, platform: 'IOS' }).expect(204);
    await put(a.token, { token, platform: 'IOS' }).expect(409);
    expect(await stored(b.authSessionId)).toEqual([token, 'IOS']);
    // 새 사람이 로그아웃해도 앞 접속으로 돌아가지 않는다
    await sessions.revoke(b.authSessionId);
    await put(a.token, { token, platform: 'IOS' }).expect(409);
    expect(await stored(a.authSessionId)).toEqual([null, null]);
  });

  it('앞 사람의 등록과 새 사람의 로그인이 겹쳐도 앞 접속에 토큰이 남지 않는다', async () => {
    const [first, second] = [await createAccount(), await createAccount()];
    for (let i = 0; i < 20; i++) {
      const device = randomUUID();
      const a = await login(first, device);
      const [res] = await Promise.all([
        put(a.token, { token: randomUUID(), platform: 'IOS' }),
        login(second, device),
      ]);
      expect([204, 409]).toContain(res.status);
      expect(await stored(a.authSessionId)).toEqual([null, null]);
    }
  });

  it('두 접속이 서로의 토큰을 동시에 등록해도 교착 없이 둘 다 204', async () => {
    const [a, b] = [
      await login(await createAccount()),
      await login(await createAccount()),
    ];
    let [ta, tb] = [randomUUID(), randomUUID()];
    await put(a.token, { token: ta, platform: 'IOS' }).expect(204);
    await put(b.token, { token: tb, platform: 'IOS' }).expect(204);
    for (let i = 0; i < 30; i++) {
      const results = await Promise.all([
        put(a.token, { token: tb, platform: 'IOS' }),
        put(b.token, { token: ta, platform: 'IOS' }),
      ]);
      expect(results.map((r) => r.status)).toEqual([204, 204]);
      // 나중에 끝난 쪽이 앞의 토큰을 비울 수 있어 다음 차례 전에 다시 맞춘다
      [ta, tb] = [randomUUID(), randomUUID()];
      await put(a.token, { token: ta, platform: 'IOS' }).expect(204);
      await put(b.token, { token: tb, platform: 'IOS' }).expect(204);
    }
  });
});
