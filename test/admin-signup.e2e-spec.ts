import { randomBytes } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { SignupThrottlerGuard } from '../src/admin-signup/admin-signup.controller';
import type { SignupBusinessVerificationResponseDto } from '../src/admin-signup/dto/signup-business-verification.response.dto';
import { NtsBusinessClient } from '../src/nts/nts-business.client';
import type { SignupResponseDto } from '../src/admin-signup/dto/signup.response.dto';
import { verifyPassword } from '../src/auth/password';
import { OPTIONAL_MAIL_SERVICE } from '../src/mail/mail.module';
import type { SendMailInput } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { kstToday } from '../src/staff-members/kst-date';
import { deleteBps, deleteHqStores, findHq } from './hq-bp';

const PASSWORD = 'whale-2026!';

/** Gmail 대신 보낸 메일을 모아 둔다. */
class CapturingMail {
  readonly sent: SendMailInput[] = [];
  send(input: SendMailInput) {
    this.sent.push(input);
    return Promise.resolve({ messageId: 'test' });
  }
}

// BP 회원가입을 실제 DB 로 확인한다. 고유 위반의 409 변환, BP 코드 채번 잠금, 약관 동의 기록은
// 목으로 증명되지 않는다. 요청 제한 가드는 끈다(throttle.spec 이 다룬다).
describe('BP 회원가입 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const mail = new CapturingMail();
  const nts = { verify: jest.fn().mockResolvedValue('MATCH') };
  const loginIds: string[] = [];
  /** 가입 복사를 보려고 이 파일이 만든 공통코드 그룹. 그룹 코드는 전역 PK 라 매번 새로 짓는다(20자 이내). */
  const groupCodes: string[] = [];
  // 가입 메일은 ADMIN_WEB_URL 이 있어야 나간다(없으면 건너뛴다). 메일을 보는 경우가 환경에 따라
  // 갈리지 않게 비어 있을 때만 채우고 끝나면 되돌린다.
  const adminWebUrlBefore = process.env.ADMIN_WEB_URL;

  beforeAll(async () => {
    process.env.ADMIN_WEB_URL ||= 'http://localhost:3000';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideGuard(SignupThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(OPTIONAL_MAIL_SERVICE)
      .useValue(mail)
      // 국세청은 부르지 않는다 — 키 없이도 돌고, 진위 판정은 nts-business.client.spec 이 다룬다.
      .overrideProvider(NtsBusinessClient)
      .useValue(nts)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    // 이 파일이 만든 행만 지운다. 외래키가 RESTRICT 라 자식부터 지운다.
    const accounts = await prisma.adminAccount.findMany({
      where: { loginId: { in: loginIds } },
      select: {
        adminAccountId: true,
        bpCodeId: true,
        bpCode: { select: { bpCode: true } },
      },
    });
    const adminAccountId = { in: accounts.map((a) => a.adminAccountId) };
    await prisma.termsAgreementLog.deleteMany({ where: { adminAccountId } });
    // 가입이 복사한 공통코드 행(이 파일이 만든 그룹 것 · 그때 DB 에 있던 다른 플랫폼제공 그룹 것)과 이 파일의 그룹.
    // 복사한 행의 created_by 가 가입 계정을 가리키므로 계정보다 먼저 지운다.
    await prisma.codeItem.deleteMany({
      where: {
        OR: [
          { bpCode: { in: accounts.map((a) => a.bpCode.bpCode) } },
          { groupCode: { in: groupCodes } },
        ],
      },
    });
    await prisma.codeGroup.deleteMany({
      where: { groupCode: { in: groupCodes } },
    });
    // 가입이 만든 본사 점포(이력 · 사업자정보 포함)는 등록자가 가입 계정이라 계정보다 먼저 지운다.
    await deleteHqStores(
      prisma,
      accounts.map((a) => a.bpCodeId),
    );
    await prisma.adminAccount.deleteMany({ where: { adminAccountId } });
    await deleteBps(prisma, {
      where: { bpCodeId: { in: accounts.map((a) => a.bpCodeId) } },
    });
    await app.close();
    if (adminWebUrlBefore === undefined) delete process.env.ADMIN_WEB_URL;
    else process.env.ADMIN_WEB_URL = adminWebUrlBefore;
  });

  const api = () => request(app.getHttpServer());
  const newLoginId = () => {
    const loginId = `e2e${randomBytes(6).toString('hex')}`;
    loginIds.push(loginId);
    return loginId;
  };
  const body = (overrides: Record<string, unknown> = {}) => {
    const loginId = newLoginId();
    return {
      loginId,
      password: PASSWORD,
      name: '정하윤',
      phone: '01048217730',
      email: `${loginId}@test.invalid`,
      tradeName: '㈜한강상회',
      agreeTermsOfUse: true,
      agreePrivacy: true,
      ...overrides,
    };
  };
  const signup = (payload: Record<string, unknown>) =>
    api().post('/auth/signup').send(payload);

  it('지우지 않은 플랫폼제공 그룹의 원본을 새 BP 의 행으로 복사한다 — 적용 여부와 관계없이, 사용중지는 상태 그대로', async () => {
    const tag = randomBytes(3).toString('hex').toUpperCase();
    const provided = `E2ESU${tag}_PV`;
    const stoppedGroup = `E2ESU${tag}_ST`;
    const fixed = `E2ESU${tag}_FX`;
    groupCodes.push(provided, stoppedGroup, fixed);
    const group = (
      groupCode: string,
      manageOwnerCode: string,
      status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE',
    ) => ({
      groupCode,
      groupName: `가입 복사 e2e ${groupCode}`,
      manageOwnerCode,
      // 적용하지 않은 그룹이다 — 가입은 적용 여부를 보지 않는다.
      isBpApplied: false,
      status,
      sortOrder: 1,
    });
    await prisma.codeGroup.createMany({
      data: [
        group(provided, 'PLATFORM_PROVIDED'),
        group(stoppedGroup, 'PLATFORM_PROVIDED', 'INACTIVE'),
        group(fixed, 'PLATFORM_FIXED'),
      ],
    });
    const original = (
      groupCode: string,
      itemCode: string,
      manageOwnerCode: string,
      extra: { status?: 'ACTIVE' | 'INACTIVE'; isDeleted?: boolean } = {},
    ) => ({
      groupCode,
      itemCode,
      bpCode: 'BP000000',
      label: `코드 ${itemCode}`,
      manageOwnerCode,
      status: 'ACTIVE' as const,
      sortOrder: 1,
      ...extra,
    });
    await prisma.codeItem.createMany({
      data: [
        original(provided, 'FULL', 'PLATFORM_PROVIDED'),
        original(provided, 'PART', 'PLATFORM_PROVIDED', { status: 'INACTIVE' }),
        original(provided, 'GONE', 'PLATFORM_PROVIDED', { isDeleted: true }),
        original(stoppedGroup, 'ONE', 'PLATFORM_PROVIDED'),
        original(fixed, 'KEEP', 'PLATFORM_FIXED'),
      ],
    });

    const payload = body();
    await signup(payload).expect(201);

    const account = await prisma.adminAccount.findUniqueOrThrow({
      where: { loginId: payload.loginId },
      select: { adminAccountId: true, bpCode: { select: { bpCode: true } } },
    });
    const rows = await prisma.codeItem.findMany({
      where: {
        bpCode: account.bpCode.bpCode,
        groupCode: { in: [provided, stoppedGroup, fixed] },
      },
      select: {
        groupCode: true,
        itemCode: true,
        status: true,
        manageOwnerCode: true,
        createdBy: true,
      },
      orderBy: [{ groupCode: 'asc' }, { itemCode: 'asc' }],
    });
    // 지운 원본 · 플랫폼고정 그룹은 오지 않는다. 사용중지 그룹 · 사용중지 코드는 상태 그대로 온다.
    const copied = (groupCode: string, itemCode: string, status: string) => ({
      groupCode,
      itemCode,
      status,
      manageOwnerCode: 'PLATFORM_PROVIDED',
      createdBy: account.adminAccountId,
    });
    expect(rows).toEqual([
      copied(provided, 'FULL', 'ACTIVE'),
      copied(provided, 'PART', 'INACTIVE'),
      copied(stoppedGroup, 'ONE', 'ACTIVE'),
    ]);
  });

  it('BP 와 BP 마스터 계정을 함께 만들고 가입 완료 토큰을 준다', async () => {
    const payload = body({ loginId: undefined });
    const loginId = newLoginId();
    payload.loginId = loginId.toUpperCase();
    payload.email = `${loginId.toUpperCase()}@Test.Invalid`;

    const res = await signup(payload).expect(201);
    const result = res.body as SignupResponseDto;
    expect(result).toEqual({
      signupToken: expect.any(String) as unknown,
      tradeName: '㈜한강상회',
      loginId,
      email: `${loginId}@test.invalid`,
    });

    const account = await prisma.adminAccount.findUniqueOrThrow({
      where: { loginId },
      include: { bpCode: true, roleGroup: true, termsAgreementLogs: true },
    });
    expect(account).toMatchObject({
      roleTypeCode: 'BM',
      joinPathCode: 'SIGNUP',
      accountStatusCode: 'ACTIVE',
      isAllStores: true,
      email: `${loginId}@test.invalid`,
      bpCode: { isPlatform: false, accountStatusCode: 'ACTIVE' },
      roleGroup: { roleCode: 'BM000001' },
    });
    // 상호명은 BP 가 아니라 가입이 함께 만든 본사 점포(직영 · 미운영) 하나의 사업자정보에 있다.
    const hqStores = await prisma.store.findMany({
      where: { bpCodeId: account.bpCodeId, isHq: true },
      include: { businessProfile: true },
    });
    expect(hqStores).toHaveLength(1);
    expect(hqStores[0]).toMatchObject({
      isHq: true,
      isDeleted: false,
      storeTypeCode: 'DIRECT',
      storeStatusCode: 'NOT_OPERATING',
      name: '㈜한강상회',
      businessProfile: { bizTradeName: '㈜한강상회' },
    });
    expect(hqStores[0].storeCode).toMatch(/^ST[0-9]{6}$/);
    const standard = { bpCodeId: account.bpCodeId, isStandard: true };
    expect(await prisma.productList.count({ where: standard })).toBe(1);
    expect(await prisma.categoryList.count({ where: standard })).toBe(1);
    expect(account.bpCode.bpCode).toMatch(/^BP[0-9]{6}$/);
    expect(account.bpCode.bpCode).not.toBe('BP000000');
    await expect(verifyPassword(PASSWORD, account.passwordHash)).resolves.toBe(
      true,
    );
    expect(account.termsAgreementLogs).toHaveLength(2);
    expect(
      account.termsAgreementLogs.every(
        (log) =>
          log.channel === 'SIGNUP' &&
          log.isAgreed &&
          log.clientAddress !== null,
      ),
    ).toBe(true);
    // 동의 기록은 지금 시행 중인 두 약관을 하나씩 가리킨다 — 같은 버전 둘이나 예전 버전이면 증빙이 틀린다.
    const inForce = (termsTypeCode: string) =>
      prisma.termsVersion.findFirstOrThrow({
        where: {
          termsTypeCode,
          isActive: true,
          isDeleted: false,
          effectiveDate: { lte: kstToday() },
        },
        orderBy: [{ effectiveDate: 'desc' }, { termsVersionId: 'desc' }],
        select: { termsVersionId: true },
      });
    const [termsOfUse, privacy] = await Promise.all([
      inForce('TERMS_SERVICE'),
      inForce('PRIVACY_COLLECT'),
    ]);
    expect(account.termsOfUseVersionId).toBe(termsOfUse.termsVersionId);
    expect(account.privacyVersionId).toBe(privacy.termsVersionId);
    expect(
      account.termsAgreementLogs.map((log) => log.termsVersionId).sort(),
    ).toEqual([termsOfUse.termsVersionId, privacy.termsVersionId].sort());

    // 메일은 응답 뒤에 나간다.
    await new Promise((r) => setTimeout(r, 200));
    expect(
      mail.sent.filter((m) => m.accountId === account.adminAccountId),
    ).toEqual([
      expect.objectContaining({
        templateCode: 'EMAIL_SIGNUP_DONE',
        to: `${loginId}@test.invalid`,
      }),
    ]);
  });

  it('가입 완료 토큰으로는 API 를 부를 수 없다', async () => {
    const res = await signup(body()).expect(201);
    const { signupToken } = res.body as SignupResponseDto;
    await api()
      .post('/auth/account/logout')
      .set('Authorization', `Bearer ${signupToken}`)
      .expect(401);
  });

  it('아이디는 대소문자를 가리지 않고 중복이다', async () => {
    const first = body();
    await signup(first).expect(201);
    const res = await signup(
      body({ loginId: String(first.loginId).toUpperCase() }),
    ).expect(409);
    expect((res.body as { message: string }).message).toBe(
      '사용할 수 없는 아이디입니다.',
    );
  });

  it('대소문자가 섞인 기존 아이디(플랫폼 관리자 등록은 대소문자를 그대로 둔다)도 중복이다', async () => {
    const first = body();
    await signup(first).expect(201);
    const loginId = String(first.loginId);
    const mixed = loginId.charAt(0).toUpperCase() + loginId.slice(1);
    await prisma.adminAccount.update({
      where: { loginId },
      data: { loginId: mixed },
    });
    loginIds.push(mixed);

    await api()
      .post('/auth/signup/login-id-availability')
      .send({ loginId })
      .expect(200, { available: false });
    await signup(body({ loginId })).expect(409);
  });

  it('이메일이 쓰이고 있으면 409 다', async () => {
    const first = body();
    await signup(first).expect(201);
    const res = await signup(body({ email: first.email })).expect(409);
    expect((res.body as { message: string }).message).toBe(
      '이미 등록된 이메일입니다.',
    );
  });

  it('동시에 같은 아이디로 가입하면 하나만 되고, 진 쪽의 BP 는 남지 않는다', async () => {
    const first = body();
    // 상호명을 이 경우에만 쓰는 값으로 둬 BP 행을 셀 수 있게 한다.
    const tradeName = `e2e-${String(first.loginId)}`;
    first.tradeName = tradeName;
    const second = body({ loginId: first.loginId, tradeName });
    const statuses = (await Promise.all([signup(first), signup(second)])).map(
      (r) => r.status,
    );
    expect(statuses.sort()).toEqual([201, 409]);
    // BP 를 먼저 만들고 계정에서 고유 위반이 나므로, 트랜잭션이 되돌리지 않으면 계정 없는 BP 가 남는다.
    await expect(
      prisma.storeBusinessProfile.count({
        where: { bizTradeName: tradeName, store: { isHq: true } },
      }),
    ).resolves.toBe(1);
  });

  it('동시에 가입한 BP 는 서로 다른 BP 코드를 받는다', async () => {
    const payloads = [body(), body(), body()];
    const responses = await Promise.all(payloads.map(signup));
    expect(responses.map((r) => r.status)).toEqual([201, 201, 201]);
    const accounts = await prisma.adminAccount.findMany({
      where: { loginId: { in: payloads.map((p) => String(p.loginId)) } },
      select: { bpCode: { select: { bpCode: true } } },
    });
    expect(new Set(accounts.map((a) => a.bpCode.bpCode)).size).toBe(3);
  });

  it('비밀번호 규칙에 맞지 않으면 400 이다', async () => {
    const res = await signup(body({ password: 'whale2026' })).expect(400);
    expect((res.body as { message: string }).message).toBe(
      '영문·숫자·특수문자를 모두 포함해 8~20자로 입력해 주세요.',
    );
  });

  it('필수 약관에 동의하지 않으면 400 이다', () =>
    signup(body({ agreePrivacy: false })).expect(400));

  it('모르는 칸이 오면 400 이다', () =>
    signup(body({ bizRegistrationNumber: '2118701234' })).expect(400));

  describe('사업자정보 인증', () => {
    // 실제 사업자등록번호와 겹치지 않게 매번 새 번호를 쓴다.
    const newBizNumber = () =>
      `9${String(randomBytes(4).readUInt32BE()).padStart(9, '0').slice(0, 9)}`;
    const verify = (bizRegistrationNumber: string) =>
      api().post('/auth/signup/business-verifications').send({
        bizRegistrationNumber,
        bizCeoName: '정하윤',
        bizOpenDate: '2020-03-02',
      });

    it('인증 토큰으로 가입하면 본사 점포 사업자정보에 사업자정보와 인증 시각이 남는다', async () => {
      const bizRegistrationNumber = newBizNumber();
      const res = await verify(bizRegistrationNumber).expect(200);
      const { verificationToken } =
        res.body as SignupBusinessVerificationResponseDto;

      const payload = body({ bizVerificationToken: verificationToken });
      await signup(payload).expect(201);
      const account = await prisma.adminAccount.findUniqueOrThrow({
        where: { loginId: String(payload.loginId) },
      });
      const { businessProfile } = await findHq(prisma, account.bpCodeId);
      expect(businessProfile).toMatchObject({
        bizRegistrationNumber,
        bizCeoName: '정하윤',
        bizOpenDate: new Date('2020-03-02T00:00:00.000Z'),
      });
      expect(businessProfile?.bizVerifiedAt).toBeInstanceOf(Date);
    });

    it('다른 BP 가 쓰는 번호는 인증에서도, 인증 뒤 가입에서도 409 다', async () => {
      const bizRegistrationNumber = newBizNumber();
      const tokens = await Promise.all(
        [1, 2].map(async () => {
          const res = await verify(bizRegistrationNumber).expect(200);
          return (res.body as SignupBusinessVerificationResponseDto)
            .verificationToken;
        }),
      );
      await signup(body({ bizVerificationToken: tokens[0] })).expect(201);

      const again = await verify(bizRegistrationNumber).expect(409);
      expect((again.body as { message: string }).message).toBe(
        '이미 등록된 사업자등록번호입니다.',
      );
      const late = body({ bizVerificationToken: tokens[1] });
      await signup(late).expect(409);
      // 트랜잭션 안에서 막히므로 진 쪽의 계정 · BP 는 남지 않는다.
      await expect(
        prisma.adminAccount.count({ where: { loginId: String(late.loginId) } }),
      ).resolves.toBe(0);
      await expect(
        prisma.storeBusinessProfile.count({ where: { bizRegistrationNumber } }),
      ).resolves.toBe(1);
    });

    it('국세청이 불일치라고 하면 422 다', async () => {
      nts.verify.mockResolvedValueOnce('MISMATCH');
      await verify(newBizNumber()).expect(422);
    });

    it('토큰이 아닌 값으로 가입하면 400 이고 BP 를 만들지 않는다', async () => {
      const payload = body({ bizVerificationToken: 'not-a-token' });
      await signup(payload).expect(400);
      await expect(
        prisma.adminAccount.count({
          where: { loginId: String(payload.loginId) },
        }),
      ).resolves.toBe(0);
    });
  });

  describe('중복 확인', () => {
    it('쓰는 아이디와 안 쓰는 아이디를 가른다', async () => {
      const first = body();
      await signup(first).expect(201);
      await api()
        .post('/auth/signup/login-id-availability')
        .send({ loginId: first.loginId })
        .expect(200, { available: false });
      await api()
        .post('/auth/signup/login-id-availability')
        .send({ loginId: newLoginId() })
        .expect(200, { available: true });
    });

    it('탈퇴한 계정의 이메일은 다시 쓸 수 있다', async () => {
      const first = body();
      await signup(first).expect(201);
      await api()
        .post('/auth/signup/email-availability')
        .send({ email: first.email })
        .expect(200, { available: false });
      await prisma.adminAccount.update({
        where: { loginId: String(first.loginId) },
        data: { accountStatusCode: 'WITHDRAWN' },
      });
      await api()
        .post('/auth/signup/email-availability')
        .send({ email: first.email })
        .expect(200, { available: true });
      await signup(body({ email: first.email })).expect(201);
    });

    it('형식이 틀리면 400 이다', () =>
      api()
        .post('/auth/signup/login-id-availability')
        .send({ loginId: '1234' })
        .expect(400));
  });
});
