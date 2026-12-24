import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminSessionService } from '../src/admin-session/admin-session.service';
import type {
  TemplateDetailDto,
  TemplateListResponseDto,
} from '../src/notification-templates/dto/template.response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps } from './hq-bp';

// 알림 템플릿 관리(WHALEERP-572 · 573 · 581)를 실제 DB 로 확인한다. 기본값 복사 마이그레이션, 채널별 CHECK,
// 템플릿 코드 고유, 이력 · 되돌리기는 목으로 증명되지 않는다.
// 마이그레이션으로 넣은 기본 템플릿 코드(okf conventions/naming.md 「기본 템플릿 코드」) — 운영 알림 11 · 앱 푸시 5 · 메일 29 · 알림톡 2.
// 메일 10건은 처음 운영 알림 10건과 같은 이름이다(NTF-03) — 나중에 더한 NTF_SIGNUP_UNDER_AGE 는 메일 짝이 없다.
const FIRST_NOTIFICATION_CODES = [
  'NTF_INQUIRY_RECEIVED',
  'NTF_LEAD_RECEIVED',
  'NTF_INQUIRY_ANSWERED',
  'NTF_LEAD_ANSWERED',
  'NTF_CONTRACT_SIGNED',
  'NTF_CONTRACT_REJECTED',
  'NTF_CONTRACT_EXPIRED',
  'NTF_LINK_HOLD',
  'NTF_AFFILIATION_REJECTED',
  'NTF_CONTRACT_RENEWAL_DUE',
];
const DEFAULT_NOTIFICATION_CODES = [
  ...FIRST_NOTIFICATION_CODES,
  'NTF_SIGNUP_UNDER_AGE',
  // 직원 앱 회원 탈퇴 근무지 관리자 알림(20261124122247, WHALEERP-770)
  'NTF_STAFF_WITHDRAWN',
];
/** 이 스위트가 만드는 템플릿(…_E2E_…) — 앞선 실행이 정리 전에 죽어 남아도 기본 템플릿 비교에서 뺀다 */
const isSuiteTemplate = (code: string) => code.includes('_E2E_');
const DEFAULT_TEMPLATE_CODES = [
  ...DEFAULT_NOTIFICATION_CODES,
  'PUSH_CONTRACT_SENT',
  'PUSH_SCHEDULE_CHANGED',
  'PUSH_TODO_DUE_SOON',
  'PUSH_PAYSLIP_SENT',
  'PUSH_PAYSLIP_RESENT',
  ...FIRST_NOTIFICATION_CODES.map((c) => c.replace(/^NTF_/, 'EMAIL_')),
  'EMAIL_STAFF_PASSWORD_PIN',
  'EMAIL_STAFF_RESET_LINK',
  'EMAIL_CHANGE_PIN',
  'EMAIL_LEAD_CONFIRMATION',
  'EMAIL_LEAD_REPLY',
  'EMAIL_PAYSLIP_SENT',
  'EMAIL_PAYSLIP_RESENT',
  'EMAIL_SIGNUP_DONE',
  'EMAIL_SIGNUP_ALERT',
  'EMAIL_BP_REGISTER',
  'EMAIL_PLAT_ADMIN_CREATE',
  'EMAIL_BP_ADMIN_CREATE',
  'EMAIL_PASSWORD_RESET',
  'EMAIL_TEMP_PASSWORD',
  'EMAIL_WITHDRAW_DONE',
  // 직원 앱 회원 탈퇴 완료 메일(20261124122247, WHALEERP-770)
  'EMAIL_STAFF_WITHDRAW_DONE',
  // 소속 추가 확인 요청(20261027154954, WHALEERP-130)
  'EMAIL_STAFF_AFFILIATION_REQUEST',
  // 근무스케줄 변경 메일(20261030142820, WHALEERP-639)
  'EMAIL_SCHEDULE_CHANGED',
  // 공통 엑셀 완료 · 실패(20261028140448)
  'EMAIL_EXCEL_READY',
  'EMAIL_EXCEL_FAILED',
  // 픽업오더 고객 비밀번호 찾기 인증번호(20261224151500)
  'EMAIL_PICKUP_RESET_CODE',
  'TALK_STAFF_INVITATION',
  'TALK_STAFF_AFFILIATION_REQUEST',
  // 근로계약서 발송 알림톡(20261102114500, WHALEERP-619)
  'TALK_STAFF_CONTRACT_SENT',
];

describe('알림 템플릿 관리 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let pmId: number;
  let bmId: number;
  let paCodesOnlyId: number;
  let paReadOnlyId: number;
  const paGroupIds: number[] = [];
  let bpCodeId: number;
  const createdIds: number[] = [];
  const n = randomInt(100_000, 999_999);

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const platformBp = await prisma.bpCode.findFirstOrThrow({
      where: { isPlatform: true },
    });
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '템플릿 테스트 BP',
      },
    }));
    const roleGroupId = async (roleCode: string) =>
      (await prisma.roleGroup.findFirstOrThrow({ where: { roleCode } }))
        .roleGroupId;
    const admin = async (
      key: string,
      bp: number,
      roleTypeCode: string,
      roleCode: string,
    ) =>
      (
        await prisma.adminAccount.create({
          data: {
            loginId: `tpl${key}${n}`,
            name: `템플릿${key}`,
            bpCodeId: bp,
            passwordHash: '!',
            roleTypeCode,
            roleGroupId: await roleGroupId(roleCode),
            joinPathCode: 'PLATFORM_REGISTERED',
            accountStatusCode: 'ACTIVE',
            isAllStores: true,
          },
        })
      ).adminAccountId;
    pmId = await admin('pm', platformBp.bpCodeId, 'PM', 'PM000001');
    bmId = await admin('bm', bpCodeId, 'BM', 'BM000001');

    // 메뉴 권한(WHALEERP-737). 공통코드 관리(MN000216) 조회만 있는 PA 와 알림 템플릿 관리 조회만 있는 PA.
    const menuId = async (
      where:
        | { menuCode: string }
        | { url: string; serviceCode: string; status: 'ACTIVE' },
    ) =>
      (
        await prisma.menu.findFirstOrThrow({
          where: { ...where, isDeleted: false },
        })
      ).menuId;
    const paGroup = async (key: string, menu: number) => {
      const { roleGroupId } = await prisma.roleGroup.create({
        data: {
          roleCode: `PA${n + paGroupIds.length}`,
          bpCodeId: platformBp.bpCodeId,
          roleTypeCode: 'PA',
          name: `템플릿 e2e ${key} ${n}`,
        },
      });
      paGroupIds.push(roleGroupId);
      await prisma.roleGroupMenu.create({
        data: { roleGroupId, menuId: menu, isReadable: true },
      });
      return roleGroupId;
    };
    const pa = async (key: string, roleGroupId: number) =>
      (
        await prisma.adminAccount.create({
          data: {
            loginId: `tpl${key}${n}`,
            name: `템플릿${key}`,
            bpCodeId: platformBp.bpCodeId,
            passwordHash: '!',
            roleTypeCode: 'PA',
            roleGroupId,
            joinPathCode: 'PLATFORM_REGISTERED',
            accountStatusCode: 'ACTIVE',
            isAllStores: true,
          },
        })
      ).adminAccountId;
    paCodesOnlyId = await pa(
      'pacode',
      await paGroup('공통코드만', await menuId({ menuCode: 'MN000216' })),
    );
    paReadOnlyId = await pa(
      'paread',
      await paGroup(
        '조회만',
        await menuId({
          url: '/notification-templates',
          serviceCode: 'PLATFORM',
          status: 'ACTIVE',
        }),
      ),
    );
  });

  afterAll(async () => {
    await prisma.notificationTemplateHistory.deleteMany({
      where: { notificationTemplateId: { in: createdIds } },
    });
    await prisma.notificationTemplate.deleteMany({
      where: { notificationTemplateId: { in: createdIds } },
    });
    // 준비가 중간에 멈춰도 만든 것만 지운다 — undefined 가 섞이면 Prisma 가 in 배열을 거부한다.
    const adminIds = [pmId, bmId, paCodesOnlyId, paReadOnlyId].filter(
      (id): id is number => typeof id === 'number',
    );
    await prisma.adminSession.deleteMany({
      where: { adminAccountId: { in: adminIds } },
    });
    await prisma.adminAccount.deleteMany({
      where: { adminAccountId: { in: adminIds } },
    });
    await prisma.roleGroupMenu.deleteMany({
      where: { roleGroupId: { in: paGroupIds } },
    });
    await prisma.roleGroup.deleteMany({
      where: { roleGroupId: { in: paGroupIds } },
    });
    await deleteBps(prisma, { where: { bpCodeId } });
    await app.close();
  });

  // 가드가 관리자 세션을 확인하므로 실제 admin_sessions 행으로 토큰을 낸다.
  const tokenOf = async (sub: number) =>
    (
      await app.get(AdminSessionService).issue({ adminAccountId: sub }, (sid) =>
        app.get(JwtService).signAsync({
          sub,
          type: 'admin',
          loginId: `admin${sub}`,
          typ: 'access',
          sid,
        }),
      )
    ).accessToken;
  const call = async (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    body?: object,
    sub = pmId,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await tokenOf(sub)}`);
    const res = body ? await req.send(body) : await req;
    return { status: res.status, body: res.body as unknown };
  };
  /** 상세에서 수정 요청이 받는 칸만 고른다 */
  const editable = (d: TemplateDetailDto) => ({
    channel: d.channel,
    templateName: d.templateName,
    templateCode: d.templateCode,
    preferenceCategory: d.preferenceCategory,
    title: d.title,
    body: d.body,
    kakaoTemplateCode: d.kakaoTemplateCode,
    variables: d.variables,
  });
  const detail = async (id: number) =>
    (await call('get', `/notification-templates/${id}`))
      .body as TemplateDetailDto;

  // 처음 넣은 40건은 20261013153521 이 복사했고, 41번째 EMAIL_LEAD_REPLY(WHALEERP-588) · 42번째 NTF_SIGNUP_UNDER_AGE
  // (20261021103042, 가입 불가 — 만 19세 미만) · 43 · 44번째 EMAIL_ · TALK_STAFF_AFFILIATION_REQUEST(20261027154954, 소속
  // 추가 확인 요청) · 45 · 46번째 EMAIL_EXCEL_READY · EMAIL_EXCEL_FAILED(20261028140448, 공통 엑셀) · 47번째
  // EMAIL_SCHEDULE_CHANGED(20261030142820, 근무스케줄 변경 메일) · 48번째 TALK_STAFF_CONTRACT_SENT(20261102114500, 근로계약서 발송
  // 알림톡) · 49 · 50번째 NTF_STAFF_WITHDRAWN · EMAIL_STAFF_WITHDRAW_DONE(20261124122247, 직원 앱 회원 탈퇴)는 자기 INSERT 에서
  // 채운다. 건수가 아니라 코드로 본다 — 기본 템플릿을 더하면 okf naming 「기본 템플릿 코드」 표와 함께 이 목록에 더한다
  // (WHALEERP-617).
  it('마이그레이션으로 넣은 기본 템플릿 51건에 기본 문구가 있다 (NOTIFY-17)', async () => {
    const rows = await prisma.notificationTemplate.findMany({
      where: { defaultBody: { not: null } },
      select: { templateCode: true },
    });
    expect(
      rows
        .map((r) => r.templateCode)
        .filter((c) => !isSuiteTemplate(c))
        .sort(),
    ).toEqual([...DEFAULT_TEMPLATE_CODES].sort());
  });

  // 카카오(비즈뿌리오)에 등록한 본문과 글자 · 줄바꿈까지 같아야 알림톡이 나간다(WHALEERP-636, 2026-10-30 등록)
  it('가입 초대 알림톡의 문구 · 카카오 템플릿 코드가 카카오 등록본과 같다', async () => {
    const registered = [
      '#{근무지}에서 근로계약서를 보내려고 합니다.',
      '아래 링크를 누르면 WHALE ERP 직원 근무 앱에서 바로 가입할 수 있습니다.',
      '앱에서 직접 가입할 때는 휴대전화번호와 초대 코드를 입력해 주세요.',
      '초대 코드: #{초대코드}',
      '초대 코드와 링크는 30일 동안 쓸 수 있습니다.',
    ].join('\n');
    const row = await prisma.notificationTemplate.findUniqueOrThrow({
      where: { templateCode: 'TALK_STAFF_INVITATION' },
    });
    expect(row).toMatchObject({
      body: registered,
      defaultBody: registered,
      kakaoTemplateCode: 'TALK_STAFF_INVITATION',
    });
    // 발송 코드가 넘기는 변수(근무지 · 초대코드 · 링크=버튼 링크)만 있고, 버튼 링크 표시는 링크 하나에만
    const variables = row.variables as {
      name: string;
      isButtonLink?: boolean;
    }[];
    expect(variables.map((v) => v.name).sort()).toEqual(
      ['근무지', '링크', '초대코드'].sort(),
    );
    expect(variables.filter((v) => v.isButtonLink).map((v) => v.name)).toEqual([
      '링크',
    ]);
    expect(row.variables).toEqual(row.defaultVariables);
  });

  // 소속 추가 확인 요청 알림톡은 첫 줄 · 버튼을 바꿔 카카오에 새 코드로 다시 등록했다(WHALEERP-745 · 738)
  it('소속 추가 확인 요청 알림톡의 문구 · 카카오 템플릿 코드가 카카오 재등록본과 같다 — 버튼 링크 변수 링크', async () => {
    const registered = [
      '#{근무지}에서 소속 추가를 요청했습니다.',
      '고용 형태: #{고용형태}',
      'WHALE ERP 직원 근무 앱에 로그인해 요청을 확인하고 수락하면 근로계약서를 받을 수 있습니다.',
      '요청은 30일 동안 유효합니다.',
    ].join('\n');
    const row = await prisma.notificationTemplate.findUniqueOrThrow({
      where: { templateCode: 'TALK_STAFF_AFFILIATION_REQUEST' },
    });
    expect(row).toMatchObject({
      channel: 'ALIMTALK',
      title: null,
      body: registered,
      defaultBody: registered,
      kakaoTemplateCode: 'TALK_STAFF_AFFILIATION_V2',
    });
    // 사업자를 뺐고(WHALEERP-745), [요청 확인하기] 버튼 링크 변수 링크를 되돌렸다(WHALEERP-738)
    const variables = row.variables as {
      name: string;
      isButtonLink?: boolean;
    }[];
    expect(variables.map((v) => v.name)).toEqual([
      '근무지',
      '고용형태',
      '링크',
    ]);
    expect(variables.filter((v) => v.isButtonLink).map((v) => v.name)).toEqual([
      '링크',
    ]);
    expect(row.variables).toEqual(row.defaultVariables);
    // 메일도 첫 줄에서 사업자를 뺐고, 링크 버튼은 그대로다
    const mail = await prisma.notificationTemplate.findUniqueOrThrow({
      where: { templateCode: 'EMAIL_STAFF_AFFILIATION_REQUEST' },
    });
    expect(mail.defaultBody).toMatch(
      /^#\{근무지\}에서 소속 추가를 요청했습니다/,
    );
    expect(mail.body).toBe(mail.defaultBody);
    const mailVariables = mail.variables as {
      name: string;
      isButtonLink?: boolean;
    }[];
    expect(mailVariables.map((v) => v.name)).toEqual([
      '근무지',
      '고용형태',
      '링크',
    ]);
    expect(mailVariables.find((v) => v.isButtonLink)?.name).toBe('링크');
  });

  it('근로계약서 발송 알림톡이 카카오 등록본과 같다 — 카카오 코드 PUSH_CONTRACT_SENT, 버튼 · 링크 변수 없음(WHALEERP-619)', async () => {
    const registered = [
      '#{근무지}에서 근로계약서를 보냈습니다.',
      '',
      '- 서명 기한: #{날인기한}',
      '',
      '계약 내용을 확인하고 서명해 주세요.',
    ].join('\n');
    const row = await prisma.notificationTemplate.findUniqueOrThrow({
      where: { templateCode: 'TALK_STAFF_CONTRACT_SENT' },
    });
    expect(row).toMatchObject({
      channel: 'ALIMTALK',
      title: null,
      body: registered,
      defaultBody: registered,
      kakaoTemplateCode: 'PUSH_CONTRACT_SENT',
      preferenceCategory: null,
      isActive: true,
    });
    const variables = row.variables as {
      name: string;
      isButtonLink?: boolean;
    }[];
    expect(variables.map((v) => v.name)).toEqual(['근무지', '날인기한']);
    expect(variables.some((v) => v.isButtonLink)).toBe(false);
    expect(row.variables).toEqual(row.defaultVariables);
  });

  it('채널 하나의 목록을 주고, 플랫폼 관리자가 아니면 403', async () => {
    const { status, body } = await call(
      'get',
      '/notification-templates?channel=NOTIFICATION&pageSize=200',
    );
    expect(status).toBe(200);
    const list = body as TemplateListResponseDto;
    // 기본 운영 알림은 코드로 본다 — 운영자가 등록한 운영 알림(기본 문구 없음)이나 앞선 실행이 남긴 이 스위트의 템플릿이
    // 있어도 깨지지 않게
    expect(list.items.every((i) => i.channel === 'NOTIFICATION')).toBe(true);
    expect(
      list.items
        .filter((i) => i.hasDefault && !isSuiteTemplate(i.templateCode))
        .map((i) => i.templateCode)
        .sort(),
    ).toEqual([...DEFAULT_NOTIFICATION_CODES].sort());

    expect(
      (
        await call(
          'get',
          '/notification-templates?channel=NOTIFICATION',
          undefined,
          bmId,
        )
      ).status,
    ).toBe(403);
    expect(
      (await call('get', '/notification-templates?channel=WRONG')).status,
    ).toBe(400);
  });

  it('메뉴 권한으로 판정한다 — 공통코드 관리만 있는 PA 는 403, 조회만 있는 PA 는 읽기만', async () => {
    const list = '/notification-templates?channel=EMAIL';
    expect((await call('get', list, undefined, paCodesOnlyId)).status).toBe(
      403,
    );
    expect((await call('get', list, undefined, paReadOnlyId)).status).toBe(200);
    const [first] = ((await call('get', list)).body as TemplateListResponseDto)
      .items;
    const found = await detail(first.id);
    expect(
      (
        await call(
          'get',
          `/notification-templates/${first.id}`,
          undefined,
          paReadOnlyId,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          'post',
          `/notification-templates/${first.id}/restore`,
          { updatedAt: found.updatedAt },
          paReadOnlyId,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          'patch',
          `/notification-templates/${first.id}/active`,
          { updatedAt: found.updatedAt, isActive: found.isActive },
          paReadOnlyId,
        )
      ).status,
    ).toBe(403);
    expect(
      (await call('post', '/notification-templates', {}, paReadOnlyId)).status,
    ).toBe(403);
  });

  describe('기본 템플릿 고치기 · 되돌리기', () => {
    let id: number;
    let original: TemplateDetailDto;

    // 공용 기본 템플릿을 고치면 같이 도는 다른 e2e(운영 알림)와 부딪힌다 — 기본 문구가 있는 템플릿을 따로 만든다.
    beforeAll(async () => {
      const variables = [
        {
          name: '직원이름',
          label: '직원 이름',
          isRequired: true,
          sampleValue: '문태경',
        },
        {
          name: '근무지',
          label: '근무지',
          isRequired: false,
          sampleValue: '판교점',
        },
      ];
      const row = await prisma.notificationTemplate.create({
        data: {
          templateCode: `NTF_E2E_BASE_${n}`,
          channel: 'NOTIFICATION',
          templateName: `e2e 기본 ${n}`,
          title: '#{직원이름} 님이 날인했습니다',
          body: '#{근무지} 근로계약',
          variables,
          defaultTitle: '#{직원이름} 님이 날인했습니다',
          defaultBody: '#{근무지} 근로계약',
          defaultVariables: variables,
        },
      });
      id = row.notificationTemplateId;
      createdIds.push(id);
      original = await detail(id);
    });

    it('검사에 걸리면 400 과 고칠 문장, 읽은 시각이 다르면 409', async () => {
      const base = editable(original);
      const bad = await call('put', `/notification-templates/${id}`, {
        ...base,
        body: '#{없는변수}',
        updatedAt: original.updatedAt,
      });
      expect(bad.status).toBe(400);
      expect((bad.body as { message: string[] }).message).toContain(
        '본문 1번째 줄: #{없는변수} 는 변수 목록에 없습니다.',
      );

      const long = await call('put', `/notification-templates/${id}`, {
        ...base,
        title: '가'.repeat(201),
        updatedAt: original.updatedAt,
      });
      expect((long.body as { message: string[] }).message).toContain(
        '제목은 200자를 넘을 수 없습니다.',
      );

      const stale = await call('put', `/notification-templates/${id}`, {
        ...base,
        updatedAt: '2000-01-01T00:00:00.000Z',
      });
      expect(stale.status).toBe(409);
    });

    it('고치면 이력이 쌓이고, 되돌리면 제목 · 본문 · 변수 목록만 기본값으로 돌아간다', async () => {
      const base = editable(original);
      const edited = await call('put', `/notification-templates/${id}`, {
        ...base,
        templateCode: `NTF_E2E_${n}`,
        body: `고친 본문 #{근무지}`,
        updatedAt: original.updatedAt,
      });
      expect(edited.status).toBe(200);
      const after = edited.body as TemplateDetailDto;
      expect(after.updatedByName).toBe('템플릿pm');
      expect(after.histories[0].summary).toBe('템플릿 코드 · 본문');

      const restored = await call(
        'post',
        `/notification-templates/${id}/restore`,
        {
          updatedAt: after.updatedAt,
        },
      );
      expect(restored.status).toBe(200);
      const back = restored.body as TemplateDetailDto;
      expect(back.body).toBe(original.body);
      expect(back.title).toBe(original.title);
      expect(back.templateCode).toBe(`NTF_E2E_${n}`); // 코드는 그대로 (NOTIFY-18)
      expect(back.histories).toHaveLength(2);
    });

    it('채널을 앱 푸시로 바꾼 뒤 되돌리면 지금 채널 규칙으로 검사해 400', async () => {
      const now = await detail(id);
      const pushed = await call('put', `/notification-templates/${id}`, {
        ...editable(now),
        channel: 'PUSH',
        preferenceCategory: 'CONTRACT',
        updatedAt: now.updatedAt,
      });
      expect(pushed.status).toBe(200);
      // 기본 본문을 앱 푸시 100자보다 길게 해 둔다.
      await prisma.notificationTemplate.update({
        where: { notificationTemplateId: id },
        data: { defaultBody: `#{근무지} ${'가'.repeat(101)}` },
      });
      const after = await detail(id);
      const res = await call('post', `/notification-templates/${id}/restore`, {
        updatedAt: after.updatedAt,
      });
      expect(res.status).toBe(400);
      expect((res.body as { message: string[] }).message).toContain(
        '본문은 100자를 넘을 수 없습니다(지금 108자).',
      );
    });
  });

  describe('등록 · 사용 여부', () => {
    let createdId: number;
    const push = () => ({
      channel: 'PUSH',
      templateName: `e2e 푸시 ${n}`,
      templateCode: `PUSH_E2E_${n}`,
      preferenceCategory: 'SCHEDULE',
      title: '근무스케줄이 바뀌었습니다',
      body: '#{날짜} 근무가 바뀌었습니다',
      kakaoTemplateCode: null,
      variables: [
        { name: '날짜', label: '날짜', isRequired: true, sampleValue: '10-14' },
      ],
      isActive: true,
    });

    it('등록하면 기본 문구 없이 만들어지고 되돌리기는 409', async () => {
      const res = await call('post', '/notification-templates', push());
      expect(res.status).toBe(201);
      const created = res.body as TemplateDetailDto;
      createdIds.push(created.id);
      createdId = created.id;
      expect(created.hasDefault).toBe(false);

      const restore = await call(
        'post',
        `/notification-templates/${created.id}/restore`,
        {
          updatedAt: created.updatedAt,
        },
      );
      expect(restore.status).toBe(409);
    });

    it('같은 템플릿 코드로 다시 등록하면 409', async () => {
      expect(
        (await call('post', '/notification-templates', push())).status,
      ).toBe(409);
    });

    it('사용 안 함으로 끄면 이력이 남는다', async () => {
      const id = createdId;
      const before = await detail(id);
      const res = await call('patch', `/notification-templates/${id}/active`, {
        isActive: false,
        updatedAt: before.updatedAt,
      });
      expect(res.status).toBe(200);
      expect((res.body as TemplateDetailDto).isActive).toBe(false);
      expect((res.body as TemplateDetailDto).histories[0].summary).toBe(
        '사용 여부',
      );
    });

    it('범위 밖 id 는 404', async () => {
      expect(
        (await call('get', '/notification-templates/2147483648')).status,
      ).toBe(404);
    });
  });

  // CHECK 위반을 일부러 일으키므로 맨 뒤에 둔다 — PGlite 는 그 뒤 응답 순서가 어긋난다.
  it('DB 도 기본 본문과 기본 변수 목록을 함께만 받는다', async () => {
    await expect(
      prisma.notificationTemplate.create({
        data: {
          templateCode: `NTF_BAD_${n}`,
          channel: 'NOTIFICATION',
          templateName: 'bad',
          title: 't',
          body: 'b',
          variables: [],
          defaultBody: 'b',
        },
      }),
    ).rejects.toThrow();
  });
});
