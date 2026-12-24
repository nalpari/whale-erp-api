import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { PickupOrderStatus, PickupPaymentStatus } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { cancelWaitingOrder } from '../src/pickup/orders/cancel-order';
import { RefundsService } from '../src/pickup/refunds/refunds.service';
import { purgeCustomerRecords } from '../src/pickup/customers/customer-purge.scheduler';
import type {
  CustomerErrorResponseDto,
  CustomerLoginResponseDto,
  PickupTermsResponseDto,
} from '../src/pickup/customers/dto/customer.response.dto';
import { RESET_CODE_SENDER } from '../src/pickup/customers/reset-code.sender';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';

import { createBp, deleteBps, freeStoreCode } from './hq-bp';
const PASSWORD = 'whale123!';
const NEXT_PASSWORD = 'ocean456@';
const MINUTE = 60_000;

// 잠금 · 고유키 · 접속 종료는 실제 DB 에서만 증명된다. 고객 앱이 부르는 그대로 HTTP 로 부른다.
describe('픽업 고객 회원 API (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const mails: { email: string; code: string }[] = [];
  const emails: string[] = [];

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RESET_CODE_SENDER)
      .useValue((email: string, code: string) => {
        mails.push({ email, code });
        return Promise.resolve();
      })
      // 요청 제한은 auth-throttle 스위트가 본다. 여기서는 계정 잠금만 보려고 세지 않는다.
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 0,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();
    app = fixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  }, 30_000);

  const ids = new Set<number>();
  afterAll(async () => {
    const customerId = { in: [...ids] };
    await prisma.pickupStoreFavorite.deleteMany({ where: { customerId } });
    await prisma.customerLoginHistory.deleteMany({ where: { customerId } });
    await prisma.customer.deleteMany({ where: { customerId } });
    await app.close();
  });

  const post = (path: string, body: object, token?: string) => {
    const req = request(app.getHttpServer()).post(`/pickup/${path}`).send(body);
    return token ? req.auth(token, { type: 'bearer' }) : req;
  };
  const get = (path: string, token?: string) => {
    const req = request(app.getHttpServer()).get(path);
    return token ? req.auth(token, { type: 'bearer' }) : req;
  };
  const codeOf = (res: { body: unknown }) =>
    (res.body as CustomerErrorResponseDto).code;

  const newEmail = () => {
    const email = `e2e-${Date.now()}-${randomInt(1e6)}@pickup.test`;
    emails.push(email);
    return email;
  };
  const newPhone = () => `010${String(randomInt(1e8)).padStart(8, '0')}`;
  const signupBody = (over: object = {}) => ({
    email: newEmail(),
    password: PASSWORD,
    name: '김지영',
    phone: newPhone(),
    termsVersions: {
      service: 'v0.1',
      privacy: 'v0.1',
      thirdParty: 'v0.1',
      marketing: 'v0.1',
    },
    isAge14OrOlder: true,
    marketingPushAgreed: true,
    marketingSmsAgreed: false,
    ...over,
  });
  const join = async (over: object = {}) => {
    const body = signupBody(over);
    const res = await post('auth/signup', body).expect(201);
    const login = res.body as CustomerLoginResponseDto;
    ids.add(login.customer.customerId);
    return { ...body, ...login, id: login.customer.customerId };
  };
  const login = (email: string, password = PASSWORD, more: object = {}) =>
    post('auth/login', { email, password, rememberMe: true, ...more });

  describe('가입과 로그인', () => {
    it('가입하면 로그인되고 동의한 약관 버전이 저장된다', async () => {
      const me = await join({ email: `  UP-${newEmail()} ` });
      expect(me.customer).toMatchObject({
        customerCode: expect.stringMatching(/^C\d{8}$/) as string,
        email: me.email.trim().toLowerCase(),
        name: '김지영',
        phone: me.phone,
      });
      const res = await get('/pickup/auth/me', me.accessToken).expect(200);
      expect(res.body).toEqual(me.customer);
      const agreed = await prisma.customerTermsAgreement.findMany({
        where: { customerId: me.id },
        include: { termsVersion: true },
      });
      expect(agreed.map((a) => a.termsVersion.termsTypeCode).sort()).toEqual([
        'PICKUP_MARKETING',
        'PICKUP_PRIVACY',
        'PICKUP_SERVICE',
        'PICKUP_THIRD_PARTY',
      ]);
    });

    it('이미 쓰는 이메일은 대소문자가 달라도 가입할 수 없다', async () => {
      const { email } = await join();
      const res = await post('auth/email-availability', {
        email: email.toUpperCase(),
      }).expect(200);
      expect(res.body).toEqual({ available: false });
      const again = await post(
        'auth/signup',
        signupBody({ email: email.toUpperCase() }),
      ).expect(409);
      expect(codeOf(again)).toBe('EMAIL_TAKEN');
    });

    it('같은 이메일로 동시에 가입하면 하나만 된다', async () => {
      const email = newEmail();
      const results = await Promise.all(
        [1, 2, 3].map(() => post('auth/signup', signupBody({ email }))),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      const ok = results.find((r) => r.status === 201)!;
      ids.add((ok.body as CustomerLoginResponseDto).customer.customerId);
    });

    it('약관 버전이 다르면 가입되지 않고 회원도 만들지 않는다', async () => {
      const body = signupBody({
        termsVersions: { service: 'v0.0', privacy: 'v0.1', thirdParty: 'v0.1' },
      });
      const res = await post('auth/signup', body).expect(409);
      expect(codeOf(res)).toBe('TERMS_CHANGED');
      expect(
        await prisma.customer.count({ where: { email: body.email } }),
      ).toBe(0);
    });

    it.each([
      ['특수문자 없는 비밀번호', { password: 'whale1234' }],
      ['7자 비밀번호', { password: 'whal12!' }],
      ['21자 비밀번호', { password: 'whale123!whale123!abc' }],
      ['한글이 섞인 비밀번호', { password: 'whale123!고래' }],
      ['14세 미만', { isAge14OrOlder: false }],
      ['하이픈 있는 휴대폰번호', { phone: '010-1234-5678' }],
      ['빈 이름', { name: '  ' }],
      ['메일을 보낼 수 없는 주소', { email: '"a"@example.com' }],
    ])('%s 는 400 이다', async (_, over) => {
      await post('auth/signup', signupBody(over)).expect(400);
    });

    it('없는 이메일과 틀린 비밀번호의 답이 같다', async () => {
      const { email } = await join();
      const wrong = await login(email, 'wrong123!').expect(401);
      const none = await login(newEmail()).expect(401);
      expect(wrong.body).toEqual(none.body);
      expect(codeOf(wrong)).toBe('LOGIN_FAILED');
    });

    it('동시에 틀려도 5번에 잠기고, 잠기면 맞는 비밀번호도 막고, 5분 뒤 풀린다', async () => {
      const { email, id } = await join();
      const results = await Promise.all(
        Array.from({ length: 8 }, () => login(email, 'wrong123!')),
      );
      expect(results.filter((r) => r.status === 401)).toHaveLength(4);
      expect(results.filter((r) => r.status === 429)).toHaveLength(4);
      expect(codeOf(await login(email).expect(429))).toBe('LOGIN_LOCKED');
      await prisma.customer.update({
        where: { customerId: id },
        data: { loginLockExpiresAt: new Date(Date.now() - 1) },
      });
      await login(email).expect(200);
    });

    it('갱신은 자동로그인 30일, 끄면 7일이고 로그아웃하면 끝난다', async () => {
      const { email } = await join();
      for (const [rememberMe, days] of [
        [true, 30],
        [false, 7],
      ] as const) {
        const { refreshToken, accessToken } = (
          await login(email, PASSWORD, { rememberMe }).expect(200)
        ).body as CustomerLoginResponseDto;
        const res = await post('auth/refresh', { refreshToken }).expect(200);
        const { refreshTokenExpiresAt } = res.body as {
          refreshTokenExpiresAt: string;
        };
        const left = Date.parse(refreshTokenExpiresAt) - Date.now();
        expect(Math.round(left / (24 * 60 * MINUTE))).toBe(days);
        await post('auth/logout', {}, accessToken).expect(204);
        await post('auth/refresh', { refreshToken }).expect(401);
        await get('/pickup/auth/me', accessToken).expect(401);
      }
    });
  });

  describe('고객 토큰의 범위', () => {
    it('관리자 · 직원 경로와 종류 표시가 없는 경로를 모두 거부한다', async () => {
      const { accessToken } = await join();
      const server = app.getHttpAdapter().getInstance() as {
        router: {
          stack: {
            route?: { path: string; methods: Record<string, boolean> };
          }[];
        };
      };
      const routes = server.router.stack.flatMap(({ route }) =>
        route && !/^\/pickup\/(auth|me|terms)\b/.test(route.path)
          ? Object.keys(route.methods).map((method) => ({
              method,
              path: route.path.replace(/:\w+/g, '1'),
            }))
          : [],
      );
      expect(routes.length).toBeGreaterThan(200);
      const opened: string[] = [];
      let checked = 0;
      for (const { method, path } of routes) {
        // 토큰 없이도 열리는 공개 경로는 뺀다. 공개가 아니면 토큰이 없을 때 401 이다.
        const send = () => request(app.getHttpServer())[method as 'get'](path);
        const anonymous = await send();
        if (
          anonymous.status !== 401 ||
          (anonymous.body as { message: string }).message !==
            '인증 토큰이 필요합니다.'
        )
          continue;
        checked += 1;
        const { status } = await send().auth(accessToken, { type: 'bearer' });
        if (status !== 403) opened.push(`${method} ${path} ${status}`);
      }
      expect(opened).toEqual([]);
      expect(checked).toBeGreaterThan(200);
    }, 120_000);
  });

  describe('아이디 찾기', () => {
    it('맞으면 가린 이메일을 주고, 5번 틀리면 맞는 이름도 막는다', async () => {
      const me = await join();
      const find = (name: string) =>
        post('auth/email-find', { name, phone: me.phone });
      const ok = await find('김지영').expect(200);
      expect(ok.body).toEqual({ maskedEmail: 'e2***@pickup.test' });
      const results = await Promise.all(
        Array.from({ length: 5 }, () => find('홍길동')),
      );
      expect(results.map(codeOf).sort()).toEqual([
        'FIND_LOCKED',
        ...Array<string>(4).fill('MEMBER_NOT_FOUND'),
      ]);
      expect(codeOf(await find('김지영').expect(429))).toBe('FIND_LOCKED');
    });
  });

  describe('비밀번호 찾기', () => {
    const send = (email: string) =>
      post('auth/password-reset-codes', { email });
    const verify = (email: string, code: string) =>
      post('auth/password-reset-codes/verify', { email, code });
    const received = (email: string) =>
      mails.filter((m) => m.email === email).at(-1)!.code;
    const wrongOf = (code: string) => (code === '000000' ? '111111' : '000000');
    /** 보낸 기록을 앞당겨 시간이 지난 것처럼 만든다. */
    const shift = (customerId: number, ms: number) =>
      prisma.$executeRaw`
        UPDATE customer_password_reset_codes
        SET issued_at = issued_at - ${ms} * interval '1 millisecond',
            expires_at = expires_at - ${ms} * interval '1 millisecond'
        WHERE customer_id = ${customerId}`;

    it('바꾸면 다른 기기가 로그아웃되고 잠금이 풀리며 새 비밀번호로 로그인된다', async () => {
      const me = await join();
      for (let i = 0; i < 5; i += 1) await login(me.email, 'wrong123!');
      await send(me.email).expect(204);
      const code = received(me.email);
      expect(code).toMatch(/^\d{6}$/);
      await verify(me.email, code).expect(204);
      const res = await post('auth/password-reset', {
        email: me.email,
        code,
        password: NEXT_PASSWORD,
      }).expect(200);
      const { accessToken } = res.body as CustomerLoginResponseDto;
      await get('/pickup/auth/me', accessToken).expect(200);
      await get('/pickup/auth/me', me.accessToken).expect(401);
      await login(me.email).expect(401);
      await login(me.email, NEXT_PASSWORD).expect(200);
      expect(codeOf(await verify(me.email, code).expect(400))).toBe(
        'CODE_EXPIRED',
      );
    });

    it('가입하지 않은 이메일도 발송 · 재발송 · 틀린 횟수의 답이 같고 메일은 보내지 않는다', async () => {
      const answers = async (email: string, wrong: () => string) => {
        const list = [await send(email), await send(email)];
        for (let i = 0; i < 6; i += 1) list.push(await verify(email, wrong()));
        return list.map((r) => [r.status, r.body as unknown]);
      };
      const { email } = await join();
      const none = newEmail();
      const member = await answers(email, () => wrongOf(received(email)));
      expect(await answers(none, () => '000000')).toEqual(member);
      expect(member.map(([status]) => status)).toEqual([
        204, 429, 400, 400, 400, 400, 400, 400,
      ]);
      expect(mails.some((m) => m.email === none)).toBe(false);
      expect(codeOf(await verify(email, received(email)))).toBe('CODE_LOCKED');
    });

    it('동시에 틀려도 5번까지만 센다', async () => {
      const { email } = await join();
      await send(email).expect(204);
      const wrong = wrongOf(received(email));
      const results = await Promise.all(
        Array.from({ length: 8 }, () => verify(email, wrong)),
      );
      expect(results.filter((r) => codeOf(r) === 'CODE_MISMATCH')).toHaveLength(
        4,
      );
    });

    it('10분이 지나면 만료되고, 새로 보내면 앞 번호는 무효이며, 하루 10번까지다', async () => {
      const { email, id } = await join();
      await send(email).expect(204);
      const first = received(email);
      await shift(id, 10 * MINUTE);
      expect(codeOf(await verify(email, first).expect(400))).toBe(
        'CODE_EXPIRED',
      );
      for (let i = 1; i < 10; i += 1) {
        await send(email).expect(204);
        await shift(id, MINUTE);
      }
      if (first !== received(email)) await verify(email, first).expect(400);
      expect(codeOf(await send(email).expect(429))).toBe('CODE_DAILY_LIMIT');
    });

    it('탈퇴하고 다시 가입한 회원에게 앞 인증번호를 쓸 수 없다', async () => {
      const old = await join();
      await send(old.email).expect(204);
      const code = received(old.email);
      await post('me/withdrawal', { reasons: [] }, old.accessToken).expect(204);
      const again = await join({ email: old.email });
      expect(again.id).not.toBe(old.id);
      const res = await post('auth/password-reset', {
        email: old.email,
        code,
        password: NEXT_PASSWORD,
      }).expect(400);
      expect(codeOf(res)).toBe('CODE_EXPIRED');
      await login(old.email).expect(200);
    });
  });

  describe('내 정보와 환경설정', () => {
    it('비밀번호를 바꾸면 이 기기만 로그인을 유지하고 앞서 받은 인증번호는 무효다', async () => {
      const me = await join();
      await post('auth/password-reset-codes', { email: me.email }).expect(204);
      const { code } = mails.at(-1)!;
      const other = (await login(me.email).expect(200))
        .body as CustomerLoginResponseDto;
      const wrong = await post(
        'me/password-verification',
        { password: 'wrong123!' },
        me.accessToken,
      ).expect(400);
      expect(codeOf(wrong)).toBe('PASSWORD_MISMATCH');
      await post(
        'me/password-verification',
        { password: PASSWORD },
        me.accessToken,
      ).expect(204);
      await request(app.getHttpServer())
        .put('/pickup/me/password')
        .auth(me.accessToken, { type: 'bearer' })
        .send({ currentPassword: PASSWORD, newPassword: NEXT_PASSWORD })
        .expect(204);
      await get('/pickup/auth/me', me.accessToken).expect(200);
      await get('/pickup/auth/me', other.accessToken).expect(401);
      const old = { email: me.email, code };
      await post('auth/password-reset-codes/verify', old).expect(400);
      await login(me.email, NEXT_PASSWORD).expect(200);
    });

    it('동의를 바꾸면 일시와 버전을 저장하고, 버전이 다르면 바꾸지 않는다', async () => {
      const me = await join();
      const patch = (body: object) =>
        request(app.getHttpServer())
          .patch('/pickup/me/consents')
          .auth(me.accessToken, { type: 'bearer' })
          .send(body);
      const consents = async () =>
        (await get('/pickup/me/consents', me.accessToken).expect(200))
          .body as object;
      expect(await consents()).toEqual({
        marketingPush: true,
        marketingSms: false,
        location: false,
        locationChangedAt: null,
        locationTermsVersion: null,
      });
      const location = { consent: 'LOCATION', agreed: true };
      expect(codeOf(await patch(location).expect(409))).toBe('TERMS_CHANGED');
      await patch({ ...location, termsVersion: 'v0.0' }).expect(409);
      expect(await consents()).toMatchObject({ location: false });
      await patch({ ...location, termsVersion: 'v0.1' }).expect(200);
      await patch({ consent: 'MARKETING_PUSH', agreed: false }).expect(200);
      expect(await consents()).toEqual({
        marketingPush: false,
        marketingSms: false,
        location: true,
        locationChangedAt: expect.any(String) as string,
        locationTermsVersion: 'v0.1',
      });
      // 철회하면 일시로 「동의한 적 없음」과 구분한다.
      const { changedAt } = (
        await patch({ consent: 'LOCATION', agreed: false }).expect(200)
      ).body as { changedAt: string };
      expect(await consents()).toMatchObject({
        location: false,
        locationChangedAt: changedAt,
        locationTermsVersion: null,
      });
    });

    it('로그인하지 않으면 401 이다', async () => {
      await get('/pickup/me/consents').expect(401);
      await post('me/withdrawal', { reasons: [] }).expect(401);
    });
  });

  /** [tx] 의 잠금을 다른 요청이 실제로 기다릴 때까지 기다린다. */
  const untilBlocked = async (tx: Prisma.TransactionClient) => {
    const [{ holder }] = await tx.$queryRaw<{ holder: number }[]>`
      SELECT pg_backend_pid() AS holder`;
    let waiting = false;
    for (let i = 0; i < 150 && !waiting; i++) {
      await new Promise((done) => setTimeout(done, 20));
      [{ waiting }] = await prisma.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity a
          WHERE ${holder}::int = ANY(pg_blocking_pids(a.pid))) AS waiting`;
    }
    expect(waiting).toBe(true);
  };

  it('회원 행을 기다리는 사이에 만료된 인증번호는 쓸 수 없다', async () => {
    const me = await join();
    await post('auth/password-reset-codes', { email: me.email }).expect(204);
    const { code } = mails.at(-1)!;
    let reset!: Promise<request.Response>;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM customers WHERE customer_id = ${me.id} FOR UPDATE`;
      reset = post('auth/password-reset', {
        email: me.email,
        code,
        password: NEXT_PASSWORD,
      }).then((r) => r);
      await untilBlocked(tx);
      await tx.customerPasswordResetCode.updateMany({
        where: { customerId: me.id },
        data: { expiresAt: new Date() },
      });
    });
    expect(codeOf(await reset)).toBe('CODE_EXPIRED');
  });

  it.each([
    ['끝난', { revokedAt: new Date() }],
    ['만료된', { expiresAt: new Date() }],
  ])(
    '탈퇴를 기다리는 사이에 접속이 %s 기기는 탈퇴할 수 없다',
    async (_, ended) => {
      const me = await join();
      let withdrawal!: Promise<request.Response>;
      await prisma.$transaction(async (tx) => {
        // 다른 기기의 비밀번호 재설정이 회원 행을 잠근 채 이 접속을 끝내는 순간
        await tx.$queryRaw`SELECT 1 FROM customers WHERE customer_id = ${me.id} FOR UPDATE`;
        withdrawal = post(
          'me/withdrawal',
          { reasons: ['REJOIN'] },
          me.accessToken,
        ).then((r) => r);
        await untilBlocked(tx);
        await tx.customerSession.updateMany({
          where: { customerId: me.id },
          data: ended,
        });
      });
      expect((await withdrawal).status).toBe(401);
      const row = await prisma.customer.findUniqueOrThrow({
        where: { customerId: me.id },
      });
      expect(row.status).toBe('ACTIVE');
    },
  );

  it('비밀번호 변경을 기다리는 사이에 로그아웃된 기기는 바꿀 수 없다', async () => {
    const me = await join();
    const before = await prisma.customer.findUniqueOrThrow({
      where: { customerId: me.id },
    });
    let change!: Promise<request.Response>;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM customers WHERE customer_id = ${me.id} FOR UPDATE`;
      change = request(app.getHttpServer())
        .put('/pickup/me/password')
        .set('Authorization', `Bearer ${me.accessToken}`)
        .send({ currentPassword: PASSWORD, newPassword: NEXT_PASSWORD })
        .then((r) => r);
      await untilBlocked(tx);
      await tx.customerSession.updateMany({
        where: { customerId: me.id },
        data: { revokedAt: new Date() },
      });
    });
    expect((await change).status).toBe(401);
    const row = await prisma.customer.findUniqueOrThrow({
      where: { customerId: me.id },
    });
    expect(row.passwordHash).toBe(before.passwordHash);
  });

  it('비밀번호를 바꾸는 사이에 확인한 인증번호는 쓸 수 없다', async () => {
    const me = await join();
    await post('auth/password-reset-codes', { email: me.email }).expect(204);
    const { code } = mails.at(-1)!;
    let reset!: Promise<request.Response>;
    await prisma.$transaction(async (tx) => {
      // 내 정보의 비밀번호 변경이 회원 행을 잠근 채 인증번호를 무효로 만드는 순간
      await tx.$queryRaw`SELECT 1 FROM customers WHERE customer_id = ${me.id} FOR UPDATE`;
      reset = post('auth/password-reset', {
        email: me.email,
        code,
        password: NEXT_PASSWORD,
      }).then((r) => r);
      await untilBlocked(tx);
      await tx.customerPasswordResetCode.updateMany({
        where: { customerId: me.id },
        data: { usedAt: new Date() },
      });
    });
    expect(codeOf(await reset)).toBe('CODE_EXPIRED');
    await get('/pickup/auth/me', me.accessToken).expect(200);
  });

  describe('탈퇴', () => {
    it('개인정보 · 위치 동의 · 찜을 삭제하고 의견은 회원과 연결하지 않으며 바로 다시 가입할 수 있다', async () => {
      const me = await join();
      await request(app.getHttpServer())
        .patch('/pickup/me/consents')
        .auth(me.accessToken, { type: 'bearer' })
        .send({ consent: 'LOCATION', agreed: true, termsVersion: 'v0.1' })
        .expect(200);
      const comment = `의견 ${randomInt(1e9)}`;
      await post(
        'me/withdrawal',
        { reasons: ['REJOIN'], comment },
        me.accessToken,
      ).expect(204);
      expect(
        await prisma.customer.findUnique({ where: { customerId: me.id } }),
      ).toMatchObject({
        status: 'WITHDRAWN',
        email: null,
        passwordHash: null,
        name: null,
        phone: null,
        marketingPushAgreed: null,
        locationAgreed: null,
        withdrawalReasons: ['REJOIN', 'DIRECT_INPUT'],
      });
      const left = await prisma.customerTermsAgreement.findMany({
        where: { customerId: me.id },
        include: { termsVersion: true },
      });
      expect(left.map((a) => a.termsVersion.termsTypeCode)).not.toContain(
        'PICKUP_LOCATION',
      );
      expect(
        await prisma.customerWithdrawalComment.deleteMany({
          where: { comment },
        }),
      ).toEqual({ count: 1 });
      await get('/pickup/auth/me', me.accessToken).expect(401);
      await post('auth/refresh', { refreshToken: me.refreshToken }).expect(401);
      expect(codeOf(await login(me.email).expect(401))).toBe('LOGIN_FAILED');
      await join({ email: me.email });
    });

    describe('주문이 있는 회원', () => {
      let bpCodeId: number;
      let storeId: number;
      beforeAll(async () => {
        ({ bpCodeId } = await createBp(prisma, {
          data: {
            bpCode: `BP${randomInt(100_000, 999_999)}`,
            accountStatusCode: 'ACTIVE',
          },
        }));
        ({ storeId } = await prisma.store.create({
          data: {
            storeCode: await freeStoreCode(prisma),
            bpCodeId,
            storeTypeCode: 'DIRECT',
            name: '픽업 1호점',
            storeStatusCode: 'OPERATING',
          },
        }));
      });
      afterAll(async () => {
        const order = { bpCodeId };
        await prisma.pickupRefund.deleteMany({ where: { order } });
        await prisma.pickupPayment.deleteMany({ where: { order } });
        await prisma.pickupClaim.deleteMany({ where: { order } });
        await prisma.pickupOrderStatusHistory.deleteMany({ where: { order } });
        await prisma.pickupOrderEvent.deleteMany({ where: { order } });
        await prisma.pickupOrder.deleteMany({ where: order });
        await prisma.store.deleteMany({ where: { storeId } });
        await deleteBps(prisma, [bpCodeId]);
      });

      const at = new Date();
      let seq = 0;
      const order = async (
        customerId: number,
        status: PickupOrderStatus,
        payment: PickupPaymentStatus,
      ) => {
        seq += 1;
        const key = `${Date.now()}-${seq}`;
        const isPaid = !['PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(status);
        const { pickupOrderId } = await prisma.pickupOrder.create({
          data: {
            bpCodeId,
            storeId,
            customerId,
            status,
            pickupMinutes: 10,
            customerName: '김지영',
            customerPhone: '01012345678',
            storeName: '픽업 1호점',
            itemsAmount: 10000,
            paymentAmount: 10000,
            taxableAmount: 9091,
            vatAmount: 909,
            consentedAt: at,
            updatedAt: at,
            ...(isPaid
              ? {
                  orderNumber: `${Date.now()}${100 + seq}`,
                  pickupNumber: 900,
                  paidAt: at,
                  arrivalAt: at,
                  autoCancelAt: at,
                }
              : {}),
          },
        });
        const { pickupPaymentId } = await prisma.pickupPayment.create({
          data: {
            pickupOrderId,
            storeId,
            method: 'CARD',
            status: payment,
            pgOrderId: `PK${key}`,
            amount: 10000,
            ...(payment === 'READY'
              ? {}
              : { authTid: `AUTH${key}`, authenticatedAt: at }),
            ...(payment === 'APPROVED'
              ? { tid: `TID${key}`, approvedAt: at }
              : {}),
          },
        });
        return { pickupOrderId, pickupPaymentId };
      };
      const leave = (token: string) =>
        post('me/withdrawal', { reasons: [] }, token);

      it.each([
        ['WAITING_ACCEPTANCE', 'APPROVED'],
        ['PREPARING', 'APPROVED'],
        ['READY', 'APPROVED'],
        ['PAYMENT_PENDING', 'APPROVING'],
      ] as const)(
        '주문 %s · 결제 %s 면 탈퇴할 수 없다',
        async (status, paid) => {
          const me = await join();
          const { pickupOrderId } = await order(me.id, status, paid);
          expect(codeOf(await leave(me.accessToken).expect(409))).toBe(
            'ORDER_IN_PROGRESS',
          );
          await get('/pickup/auth/me', me.accessToken).expect(200);
          // 거절하면 결제 대기 주문도 버리지 않는다
          expect(
            await prisma.pickupOrder.findUnique({ where: { pickupOrderId } }),
          ).toMatchObject({ status });
        },
      );

      it('환불이 끝나지 않으면 탈퇴할 수 없고, 끝나면 할 수 있다', async () => {
        const me = await join();
        const { pickupOrderId } = await order(
          me.id,
          'WAITING_ACCEPTANCE',
          'APPROVED',
        );
        await prisma.$transaction(async (tx) =>
          cancelWaitingOrder(
            tx,
            app.get(RefundsService),
            await tx.pickupOrder.findUniqueOrThrow({
              where: { pickupOrderId },
            }),
            {
              toStatus: 'STORE_CANCELED',
              actor: 'STORE',
              claimType: 'STORE_REJECT',
              reason: '재료 소진',
            },
          ),
        );
        expect(codeOf(await leave(me.accessToken).expect(409))).toBe(
          'ORDER_IN_PROGRESS',
        );
        await prisma.pickupRefund.deleteMany({ where: { pickupOrderId } });
        await leave(me.accessToken).expect(204);
      });

      it('결제창만 연 주문은 버리고 탈퇴하며 찜 · 장바구니를 삭제한다', async () => {
        const me = await join();
        const { pickupOrderId } = await order(
          me.id,
          'PAYMENT_PENDING',
          'READY',
        );
        await prisma.pickupStoreFavorite.create({
          data: { customerId: me.id, storeId },
        });
        await prisma.pickupCart.create({
          data: { customerId: me.id, storeId },
        });
        await leave(me.accessToken).expect(204);
        expect(
          await prisma.pickupCart.count({ where: { customerId: me.id } }),
        ).toBe(0);
        expect(
          await prisma.pickupOrder.findUnique({ where: { pickupOrderId } }),
        ).toMatchObject({ status: 'PAYMENT_FAILED' });
        expect(
          await prisma.pickupStoreFavorite.count({
            where: { customerId: me.id },
          }),
        ).toBe(0);
      });
    });

    it('인증번호 재발송과 동시에 탈퇴해도 멈추지 않고 회원과 연결된 번호가 없다', async () => {
      for (let i = 0; i < 5; i += 1) {
        const me = await join();
        const send = () =>
          post('auth/password-reset-codes', { email: me.email });
        await send().expect(204);
        await prisma.customerPasswordResetCode.updateMany({
          where: { customerId: me.id },
          data: { issuedAt: new Date(Date.now() - 2 * MINUTE) },
        });
        const [left, sent] = await Promise.all([
          post('me/withdrawal', { reasons: [] }, me.accessToken),
          send(),
        ]);
        expect([left.status, sent.status]).toEqual([204, 204]);
        expect(
          await prisma.customerPasswordResetCode.count({
            where: { customerId: me.id },
          }),
        ).toBe(0);
      }
    });

    it('보존 기간이 지난 로그인 기록과 거래 없는 탈퇴 회원을 삭제한다', async () => {
      const active = await join();
      const gone = await join();
      await post('me/withdrawal', { reasons: [] }, gone.accessToken).expect(
        204,
      );
      const exists = (customerId: number) =>
        prisma.customer.count({ where: { customerId } });
      await prisma.$transaction((tx) => purgeCustomerRecords(tx));
      expect(await exists(gone.id)).toBe(1); // 로그인 기록이 아직 3개월 안이다
      await prisma.customerLoginHistory.updateMany({
        where: { customerId: { in: [active.id, gone.id] } },
        data: { attemptedAt: new Date(Date.now() - 100 * 24 * 60 * MINUTE) },
      });
      await prisma.$transaction((tx) => purgeCustomerRecords(tx));
      expect(await exists(gone.id)).toBe(0);
      expect(await exists(active.id)).toBe(1);
    });
  });

  it('약관은 로그인 없이 보이고 모르는 종류는 400 이다', async () => {
    const res = await get('/pickup/terms/PICKUP_SERVICE').expect(200);
    const terms = res.body as PickupTermsResponseDto;
    expect(terms).toMatchObject({ title: '서비스 이용약관', version: 'v0.1' });
    expect(terms.content).toContain('## 제1조 (목적)');
    await get('/pickup/terms/TERMS_SERVICE').expect(400);
  });
});
