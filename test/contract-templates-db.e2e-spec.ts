import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminLoginResponseDto } from '../src/auth/dto/admin-login.response.dto';
import { hashPassword } from '../src/auth/password';
import type {
  ContractTemplateDetailDto,
  ContractTemplateListResponseDto,
} from '../src/contracts/dto/contract-template.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createBp, deleteBps } from './hq-bp';

const PASSWORD = 'Whale-admin-1';

/**
 * 근로계약서 작성 템플릿(WHALEERP-816, /contracts/templates)을 실제 DB 로 — 경로가 근로계약 상세(/contracts/:contractId)에 먹히지
 * 않는지, 근로계약 관리 메뉴 권한, 탭 BP · 관리 점포 범위, 이름 중복 409, 덮어쓰기의 근무 요일 갈아 끼우기, 삭제의 근무 요일 함께 지우기.
 */
describe('근로계약서 작성 템플릿 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bpCodeId: number;
  let foreignBpCodeId: number;
  let storeId: number;
  let otherStoreId: number;
  let closedStoreId: number;
  let emptyRoleGroupId: number;
  const adminIds: number[] = [];
  let bmToken: string;
  let bmAdminId: number;
  /** storeId 만 맡은 BP 관리자 */
  let baToken: string;
  let noMenuToken: string;

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    token = bmToken,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);

  const body = (over: object = {}) => ({
    name: '주방 파트',
    storeId,
    workLocation: '모리커피 서초점 주방',
    employmentType: 'PART_TIME',
    jobTitle: '주방',
    workDays: [
      {
        weekday: 'MON',
        startTime: '09:00',
        endTime: '18:00',
        breakStartTime: '12:00',
        breakEndTime: '13:00',
      },
      { weekday: 'WED', startTime: '10:00', endTime: '14:30' },
    ],
    weeklyHoliday: 'SUN',
    wageAmount: 10320,
    mealAllowanceAmount: 200000,
    monthlyOvertimeHours: 10.5,
    payMonth: 'NEXT_MONTH',
    payDay: 10,
    payMethod: 'ACCOUNT',
    probationMonths: 3,
    probationWageReductionRate: 10,
    annualLeaveTerms: '근로기준법 제60조에 따라 연차유급휴가를 부여함',
    isHealthPensionInsured: true,
    isEmploymentInjuryInsured: false,
    ...over,
  });
  const create = async (over: object = {}, token = bmToken) =>
    (
      await call('post', '/contracts/templates', token)
        .send(body(over))
        .expect(201)
    ).body as ContractTemplateDetailDto;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const n = randomInt(100_000, 999_998);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        tradeName: '템플릿 DB 테스트 BP',
        accountStatusCode: 'ACTIVE',
      },
    }));
    ({ bpCodeId: foreignBpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n + 1}`,
        tradeName: '템플릿 DB 테스트 다른 BP',
        accountStatusCode: 'ACTIVE',
      },
    }));
    const s = randomInt(100_000, 999_995);
    const makeStore = async (code: number, name: string, bp = bpCodeId) =>
      (
        await prisma.store.create({
          data: {
            storeCode: `ST${code}`,
            bpCodeId: bp,
            storeTypeCode: 'DIRECT',
            name,
            storeStatusCode: 'OPERATING',
          },
        })
      ).storeId;
    storeId = await makeStore(s, '모리커피 서초점');
    otherStoreId = await makeStore(s + 1, '모리커피 연남점');
    closedStoreId = await makeStore(s + 2, '모리커피 망원점');
    await prisma.store.update({
      where: { storeId: closedStoreId },
      data: { storeStatusCode: 'NOT_OPERATING' },
    });

    ({ roleGroupId: emptyRoleGroupId } = await prisma.roleGroup.create({
      data: {
        roleCode: `BA${n}`,
        bpCodeId,
        roleTypeCode: 'BA',
        name: `메뉴 없음 ${n}`,
      },
    }));
    const passwordHash = await hashPassword(PASSWORD);
    const loginAs = async (
      roleTypeCode: string,
      isAllStores: boolean,
      roleGroupId?: number,
    ) => {
      roleGroupId ??= (
        await prisma.roleGroup.findFirstOrThrow({
          where: { roleCode: 'BM000001' },
        })
      ).roleGroupId;
      const admin = await prisma.adminAccount.create({
        data: {
          loginId: `tpl${randomInt(10_000_000, 99_999_999)}`,
          bpCodeId,
          name: '김관리',
          passwordHash,
          roleTypeCode,
          roleGroupId,
          joinPathCode: 'PLATFORM_REGISTERED',
          isAllStores,
          accountStatusCode: 'ACTIVE',
        },
      });
      adminIds.push(admin.adminAccountId);
      const res = await request(app.getHttpServer())
        .post('/auth/admin/login')
        .send({ loginId: admin.loginId, password: PASSWORD })
        .expect(200);
      return {
        token: (res.body as AdminLoginResponseDto).accessToken,
        adminAccountId: admin.adminAccountId,
      };
    };
    ({ token: bmToken, adminAccountId: bmAdminId } = await loginAs('BM', true));
    const ba = await loginAs('BA', false);
    baToken = ba.token;
    await prisma.adminStoreMapping.create({
      data: { adminAccountId: ba.adminAccountId, storeId },
    });
    noMenuToken = (await loginAs('BA', true, emptyRoleGroupId)).token;
  });

  afterEach(async () => {
    if (bpCodeId !== undefined)
      await prisma.contractTemplate.deleteMany({
        where: { bpCodeId: { in: [bpCodeId, foreignBpCodeId] } },
      });
  });

  afterAll(async () => {
    // bpCodeId 가 없으면(준비 실패) 아무것도 지우지 않는다 — where 의 undefined 는 조건 없음이다.
    if (prisma && bpCodeId !== undefined) {
      const bpIds = [bpCodeId, foreignBpCodeId].filter(
        (id): id is number => id !== undefined,
      );
      const byStore = {
        storeId: {
          in: [storeId, otherStoreId, closedStoreId].filter(
            (id) => id !== undefined,
          ),
        },
      };
      const byAdmin = { adminAccountId: { in: adminIds } };
      await prisma.contractTemplate.deleteMany({
        where: { bpCodeId: { in: bpIds } },
      });
      await prisma.adminStoreMapping.deleteMany({ where: byStore });
      await prisma.storeChangeHistory.deleteMany({ where: byStore });
      await prisma.store.deleteMany({ where: byStore });
      await prisma.adminLoginLog.deleteMany({ where: byAdmin });
      await prisma.adminSession.deleteMany({ where: byAdmin });
      await prisma.adminAccount.deleteMany({ where: byAdmin });
      if (emptyRoleGroupId !== undefined)
        await prisma.roleGroup.deleteMany({
          where: { roleGroupId: emptyRoleGroupId },
        });
      await deleteBps(prisma, bpIds);
    }
    await app?.close();
  });

  it('목록 경로가 근로계약 상세(/contracts/:contractId)에 먹히지 않는다', async () => {
    const res = await call('get', '/contracts/templates').expect(200);
    expect(res.body).toEqual({ groups: [] });
  });

  it('저장한 값이 하나 · 목록에 그대로 보인다 — 점포명 · 최종수정 관리자 이름과 함께', async () => {
    const created = await create();

    expect(created).toMatchObject({
      name: '주방 파트',
      storeId,
      storeName: '모리커피 서초점',
      modifiedBy: '김관리',
      workLocation: '모리커피 서초점 주방',
      employmentType: 'PART_TIME',
      monthlyOvertimeHours: 10.5,
      baseNightHours: null,
      probationMonths: 3,
      probationWageReductionRate: 10,
      workDays: [
        {
          weekday: 'MON',
          startTime: '09:00',
          endTime: '18:00',
          breakStartTime: '12:00',
          breakEndTime: '13:00',
        },
        {
          weekday: 'WED',
          startTime: '10:00',
          endTime: '14:30',
          breakStartTime: null,
          breakEndTime: null,
        },
      ],
    });
    const detail = (
      await call(
        'get',
        `/contracts/templates/${created.contractTemplateId}`,
      ).expect(200)
    ).body as ContractTemplateDetailDto;
    expect(detail).toEqual(created);
    const list = (await call('get', '/contracts/templates').expect(200))
      .body as ContractTemplateListResponseDto;
    expect(list.groups).toEqual([
      {
        storeId,
        storeName: '모리커피 서초점',
        items: [
          {
            contractTemplateId: created.contractTemplateId,
            name: '주방 파트',
            storeId,
            storeName: '모리커피 서초점',
            employmentType: 'PART_TIME',
            wageAmount: 10320,
            modifiedAt: created.modifiedAt,
            modifiedBy: '김관리',
          },
        ],
      },
    ]);
    const row = await prisma.contractTemplate.findUniqueOrThrow({
      where: { contractTemplateId: created.contractTemplateId },
    });
    expect(row).toMatchObject({
      bpCodeId,
      createdBy: bmAdminId,
      modifiedBy: bmAdminId,
    });
  });

  it('근무지 없이 이름만으로도 저장한다', async () => {
    const res = await call('post', '/contracts/templates')
      .send({ name: '빈 템플릿' })
      .expect(201);
    expect(res.body).toMatchObject({
      storeId: null,
      storeName: null,
      workDays: [],
      wageAmount: null,
    });
  });

  it('근무지를 null 로 보내도 근무지 없이 저장 · 덮어쓴다', async () => {
    const created = await create({ storeId: null });
    expect(created.storeId).toBeNull();

    const withStore = await create({ name: '근무지 비우기' });
    const res = await call(
      'put',
      `/contracts/templates/${withStore.contractTemplateId}`,
    )
      .send(body({ name: '근무지 비우기', storeId: null }))
      .expect(200);
    expect((res.body as ContractTemplateDetailDto).storeId).toBeNull();
  });

  it('같은 이름이면(앞뒤 공백 · NFC 정규화 뒤) 409 CONTRACT_TEMPLATE_NAME_TAKEN 과 그 템플릿 ID', async () => {
    const { contractTemplateId } = await create();

    const res = await call('post', '/contracts/templates')
      .send(body({ name: ' 주방 파트 ' }))
      .expect(409);
    // 「주」를 자모로 나눈 NFD — 정규화하면 같은 이름이다
    await call('post', '/contracts/templates')
      .send(body({ name: '주방 파트'.normalize('NFD') }))
      .expect(409);
    expect(res.body).toMatchObject({
      code: 'CONTRACT_TEMPLATE_NAME_TAKEN',
      contractTemplateId,
    });
  });

  it('덮어쓰면 칸을 본문 값으로 바꾸고 근무 요일을 갈아 끼운다', async () => {
    const { contractTemplateId } = await create();

    const res = await call('put', `/contracts/templates/${contractTemplateId}`)
      .send({
        name: '주방 파트',
        storeId: otherStoreId,
        workDays: [{ weekday: 'TUE', startTime: '08:00', endTime: '12:00' }],
      })
      .expect(200);

    expect(res.body).toMatchObject({
      contractTemplateId,
      storeId: otherStoreId,
      storeName: '모리커피 연남점',
      wageAmount: null,
      probationMonths: null,
      workLocation: null,
      workDays: [{ weekday: 'TUE', startTime: '08:00', endTime: '12:00' }],
    });
    await expect(
      prisma.contractTemplateWorkDay.count({ where: { contractTemplateId } }),
    ).resolves.toBe(1);
  });

  it('다른 템플릿의 이름으로 덮어쓰면 409 이고 바뀌지 않는다', async () => {
    await create({ name: '홀 정직원' });
    const { contractTemplateId } = await create();

    await call('put', `/contracts/templates/${contractTemplateId}`)
      .send({ name: '홀 정직원' })
      .expect(409);
    await expect(
      prisma.contractTemplateWorkDay.count({ where: { contractTemplateId } }),
    ).resolves.toBe(2);
  });

  it('지우면 204 이고 근무 요일도 함께 지워진다', async () => {
    const { contractTemplateId } = await create();

    await call('delete', `/contracts/templates/${contractTemplateId}`).expect(
      204,
    );

    await call('get', `/contracts/templates/${contractTemplateId}`).expect(404);
    await expect(
      prisma.contractTemplateWorkDay.count({ where: { contractTemplateId } }),
    ).resolves.toBe(0);
  });

  it('점포를 지우면 그 점포의 템플릿과 근무 요일도 함께 지워진다', async () => {
    const gone = await create({ name: '망원 템플릿', storeId: closedStoreId });
    const kept = await create({ name: '서초 남김' });

    await call('delete', `/stores/${closedStoreId}`).expect(204);

    await expect(
      prisma.contractTemplate.count({
        where: { contractTemplateId: gone.contractTemplateId },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.contractTemplateWorkDay.count({
        where: { contractTemplateId: gone.contractTemplateId },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.contractTemplate.count({
        where: { contractTemplateId: kept.contractTemplateId },
      }),
    ).resolves.toBe(1);
  });

  describe('범위', () => {
    it('맡지 않은 점포의 템플릿은 목록 · 하나 · 덮어쓰기 · 삭제 모두 보이지 않는다', async () => {
      const other = await create({
        name: '연남 템플릿',
        storeId: otherStoreId,
      });
      const mine = await create({ name: '서초 템플릿' });
      const none = await create({ name: '근무지 없음', storeId: undefined });

      const list = (
        await call('get', '/contracts/templates', baToken).expect(200)
      ).body as ContractTemplateListResponseDto;
      expect(
        list.groups.map((g) => [
          g.storeId,
          g.items.map((t) => t.contractTemplateId),
        ]),
      ).toEqual([
        [null, [none.contractTemplateId]],
        [storeId, [mine.contractTemplateId]],
      ]);
      const path = `/contracts/templates/${other.contractTemplateId}`;
      await call('get', path, baToken).expect(404);
      await call('put', path, baToken).send({ name: '바꿈' }).expect(404);
      await call('delete', path, baToken).expect(404);
    });

    it('맡지 않은 점포로는 저장하지 못한다', async () => {
      await call('post', '/contracts/templates', baToken)
        .send(body({ storeId: otherStoreId }))
        .expect(404);
    });

    it('볼 수 없는 템플릿과 이름이 겹치면 409 에 ID 를 싣지 않는다', async () => {
      await create({ name: '연남 템플릿', storeId: otherStoreId });

      const res = await call('post', '/contracts/templates', baToken)
        .send(body({ name: '연남 템플릿' }))
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'CONTRACT_TEMPLATE_NAME_TAKEN',
        contractTemplateId: null,
      });
    });

    it('다른 BP 의 템플릿은 보이지 않는다', async () => {
      const foreign = await prisma.contractTemplate.create({
        data: {
          bpCodeId: foreignBpCodeId,
          name: '다른 BP',
          createdBy: bmAdminId,
          modifiedBy: bmAdminId,
        },
      });

      await call(
        'get',
        `/contracts/templates/${foreign.contractTemplateId}`,
      ).expect(404);
      const list = (await call('get', '/contracts/templates').expect(200))
        .body as ContractTemplateListResponseDto;
      expect(list.groups).toEqual([]);
    });
  });

  describe('거절', () => {
    it('토큰이 없으면 401, 근로계약 관리 메뉴 권한이 없으면 403', async () => {
      await request(app.getHttpServer())
        .get('/contracts/templates')
        .expect(401);
      await call('get', '/contracts/templates', noMenuToken).expect(403);
      await call('post', '/contracts/templates', noMenuToken)
        .send(body())
        .expect(403);
    });

    it('id 가 정수 범위 밖이면 DB 에 묻기 전에 404', async () => {
      await call('get', '/contracts/templates/abc').expect(404);
      await call('get', '/contracts/templates/2147483648').expect(404);
    });

    it.each([
      ['이름이 공백뿐', { name: '   ' }],
      ['이름이 51자', { name: '가'.repeat(51) }],
      [
        '30분 단위가 아닌 시각',
        {
          workDays: [{ weekday: 'MON', startTime: '09:15', endTime: '18:00' }],
        },
      ],
      [
        '같은 요일 두 번',
        {
          workDays: [
            { weekday: 'MON', startTime: '09:00', endTime: '12:00' },
            { weekday: 'MON', startTime: '13:00', endTime: '18:00' },
          ],
        },
      ],
      [
        '휴게가 근무 밖',
        {
          workDays: [
            {
              weekday: 'MON',
              startTime: '09:00',
              endTime: '12:00',
              breakStartTime: '12:00',
              breakEndTime: '13:00',
            },
          ],
        },
      ],
      ['수습 기간만', { probationWageReductionRate: undefined }],
      ['월 고정 연장근로가 30분 단위가 아님', { monthlyOvertimeHours: 10.2 }],
      ['감액률 11%', { probationWageReductionRate: 11 }],
    ])('%s 이면 400 이고 저장하지 않는다', async (_, over) => {
      await call('post', '/contracts/templates').send(body(over)).expect(400);
      await expect(
        prisma.contractTemplate.count({ where: { bpCodeId } }),
      ).resolves.toBe(0);
    });
  });
});
