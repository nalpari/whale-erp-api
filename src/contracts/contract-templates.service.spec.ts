import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { ContractTemplatesService } from './contract-templates.service';
import { ContractsService } from './contracts.service';
import type { SaveContractTemplateDto } from './dto/contract-template.dto';

// 근로계약서 작성 템플릿(WHALEERP-816). 탭 BP 단위이고, 근무지가 없거나 근무지가 내 관리 범위(근무지 선택지와 같은 기준) 안인
// 템플릿만 보고 고친다.
describe('근로계약서 작성 템플릿', () => {
  let service: ContractTemplatesService;
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    contractTemplate: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      deleteMany: jest.Mock;
    };
    contractTemplateWorkDay: { deleteMany: jest.Mock };
    store: { findMany: jest.Mock };
    adminAccount: { findMany: jest.Mock };
  };
  let scope: { getManageableStores: jest.Mock };
  let contracts: { checkTargetBp: jest.Mock; taxFreeLimits: jest.Mock };
  const bp = { bpCodeId: 3, isPlatformCaller: false };
  const modifiedAt = new Date('2026-12-08T02:00:00.000Z');
  const time = (hm: string) => new Date(`1970-01-01T${hm}:00.000Z`);

  /** DB 한 줄 — 칸은 모두 비어 있고 근무지 11 */
  const row = (over: Record<string, unknown> = {}) => ({
    contractTemplateId: 7,
    bpCodeId: 3,
    name: '주방 파트',
    storeId: 11,
    workLocation: null,
    employmentType: null,
    jobTitle: null,
    weeklyHoliday: null,
    wageAmount: null,
    mealAllowanceAmount: null,
    carAllowanceAmount: null,
    childcareAllowanceAmount: null,
    monthlyOvertimeHours: null,
    baseNightHours: null,
    payMonth: null,
    payDay: null,
    payMethod: null,
    probationMonths: null,
    probationWageReductionRate: null,
    annualLeaveTerms: null,
    severancePayTerms: null,
    isHealthPensionInsured: null,
    isEmploymentInjuryInsured: null,
    createdBy: 9,
    createdAt: modifiedAt,
    modifiedBy: 9,
    modifiedAt,
    workDays: [],
    ...over,
  });

  /** 근무지 11(가맹)은 보이고, 12(가맹)는 본사 역할이 아니어도 관리 범위 밖이라 없다 */
  const manageable = (
    roleTypeCode = 'FM',
    stores: { storeId: number; storeTypeCode?: string }[] = [{ storeId: 11 }],
  ) => ({
    roleTypeCode,
    stores: stores.map((s) => ({
      storeTypeCode: 'FRANCHISE',
      storeStatusCode: 'OPEN',
      isHq: false,
      ...s,
    })),
  });

  beforeEach(async () => {
    scope = {
      getManageableStores: jest.fn().mockResolvedValue(manageable()),
    };
    contracts = {
      checkTargetBp: jest.fn().mockResolvedValue(undefined),
      // 비과세 상한 공통코드 TAX_FREE_LIMIT(WHALEERP-817) — 식대 · 자가운전보조금 각 200,000원
      taxFreeLimits: jest.fn().mockResolvedValue({
        mealAllowanceAmount: { limit: 200000 },
        carAllowanceAmount: { limit: 200000 },
      }),
    };
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      // 근무지 점포 잠금(지우지 않은 점포) · 템플릿 행 잠금
      $queryRaw: jest.fn().mockResolvedValue([{ isDeleted: false }]),
      contractTemplate: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(row()),
        update: jest.fn().mockResolvedValue(row()),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      contractTemplateWorkDay: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      store: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ storeId: 11, name: '모리커피 서초점' }]),
      },
      adminAccount: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { adminAccountId: 9, name: '김관리', loginId: 'kim01' },
          ]),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        ContractTemplatesService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminScopeService, useValue: scope },
        { provide: ContractsService, useValue: contracts },
      ],
    }).compile();
    service = module.get(ContractTemplatesService);
  });

  /** 보이는 템플릿 조건 — 탭 BP 이고 근무지가 없거나 보이는 근무지 */
  const visibleWhere = (storeIds: number[]) => ({
    bpCodeId: 3,
    OR: [{ storeId: null }, { storeId: { in: storeIds } }],
  });

  describe('목록', () => {
    it('탭 BP 에서 근무지가 없거나 관리 범위 안인 템플릿을 근무지별로 묶어, 점포명 · 최종수정 관리자 이름과 함께 준다', async () => {
      prisma.contractTemplate.findMany.mockResolvedValue([
        row({ employmentType: 'PART_TIME', wageAmount: 10320 }),
        row({ contractTemplateId: 8, name: '홀 정직원', storeId: null }),
      ]);

      await expect(service.list(9, bp)).resolves.toEqual({
        groups: [
          {
            storeId: null,
            storeName: null,
            items: [
              {
                contractTemplateId: 8,
                name: '홀 정직원',
                storeId: null,
                storeName: null,
                employmentType: null,
                wageAmount: null,
                modifiedAt: '2026-12-08T02:00:00.000Z',
                modifiedBy: '김관리',
              },
            ],
          },
          {
            storeId: 11,
            storeName: '모리커피 서초점',
            items: [
              {
                contractTemplateId: 7,
                name: '주방 파트',
                storeId: 11,
                storeName: '모리커피 서초점',
                employmentType: 'PART_TIME',
                wageAmount: 10320,
                modifiedAt: '2026-12-08T02:00:00.000Z',
                modifiedBy: '김관리',
              },
            ],
          },
        ],
      });
      expect(contracts.checkTargetBp).toHaveBeenCalledWith(bp);
      expect(scope.getManageableStores).toHaveBeenCalledWith(9, bp);
      const [args] = prisma.contractTemplate.findMany.mock.calls[0] as [
        Prisma.ContractTemplateFindManyArgs,
      ];
      expect(args.where).toEqual(visibleWhere([11]));
      expect(args.orderBy).toEqual([
        { name: 'asc' },
        { contractTemplateId: 'asc' },
      ]);
    });

    it('본사 역할에게 개인정보가 가려지는 가맹 점포는 근무지 선택지처럼 빼고 본다', async () => {
      scope.getManageableStores.mockResolvedValue(
        manageable('BM', [
          { storeId: 11 },
          { storeId: 12, storeTypeCode: 'DIRECT' },
        ]),
      );

      await service.list(9, bp);

      const [args] = prisma.contractTemplate.findMany.mock.calls[0] as [
        Prisma.ContractTemplateFindManyArgs,
      ];
      expect(args.where).toEqual(visibleWhere([12]));
    });

    it('이름이 없는 관리자는 로그인 아이디로 보인다', async () => {
      prisma.contractTemplate.findMany.mockResolvedValue([row()]);
      prisma.adminAccount.findMany.mockResolvedValue([
        { adminAccountId: 9, name: null, loginId: 'kim01' },
      ]);

      const { groups } = await service.list(9, bp);

      expect(groups[0].items[0].modifiedBy).toBe('kim01');
    });

    it('묶음은 근무지 없는 묶음이 맨 앞, 그다음 점포 이름순(같으면 점포 ID 순), 묶음 안은 조회 순서(이름순) 그대로', async () => {
      scope.getManageableStores.mockResolvedValue(
        manageable('BM', [
          { storeId: 11, storeTypeCode: 'DIRECT' },
          { storeId: 12, storeTypeCode: 'DIRECT' },
          { storeId: 13, storeTypeCode: 'DIRECT' },
        ]),
      );
      prisma.contractTemplate.findMany.mockResolvedValue([
        row({ contractTemplateId: 1, name: '가', storeId: 11 }),
        row({ contractTemplateId: 2, name: '나', storeId: 13 }),
        row({ contractTemplateId: 3, name: '다', storeId: null }),
        row({ contractTemplateId: 4, name: '라', storeId: 12 }),
        row({ contractTemplateId: 5, name: '마', storeId: 11 }),
      ]);
      prisma.store.findMany.mockResolvedValue([
        { storeId: 11, name: '서초점' },
        { storeId: 12, name: '강남점' },
        { storeId: 13, name: '강남점' },
      ]);

      const { groups } = await service.list(9, bp);

      expect(
        groups.map((g) => [
          g.storeId,
          g.items.map((t) => t.contractTemplateId),
        ]),
      ).toEqual([
        [null, [3]],
        [12, [4]],
        [13, [2]],
        [11, [1, 5]],
      ]);
    });

    it('사용 중인 관리자 계정이 아니면 403', async () => {
      scope.getManageableStores.mockResolvedValue(null);

      await expect(service.list(9, bp)).rejects.toThrow(ForbiddenException);
    });

    it('BP 를 고르지 않은 플랫폼 계정이면 그 400 을 그대로 낸다', async () => {
      contracts.checkTargetBp.mockRejectedValue(new BadRequestException());

      await expect(service.list(9, bp)).rejects.toThrow(BadRequestException);
      expect(prisma.contractTemplate.findMany).not.toHaveBeenCalled();
    });
  });

  describe('하나', () => {
    it('보이는 템플릿이면 근무 요일(HH:mm) · 시간(숫자)과 함께 준다', async () => {
      prisma.contractTemplate.findFirst.mockResolvedValue(
        row({
          monthlyOvertimeHours: new Prisma.Decimal('10.5'),
          workDays: [
            {
              weekday: 'MON',
              startTime: time('09:00'),
              endTime: time('18:00'),
              breakStartTime: time('12:00'),
              breakEndTime: time('13:00'),
            },
            {
              weekday: 'TUE',
              startTime: time('10:00'),
              endTime: time('14:30'),
              breakStartTime: null,
              breakEndTime: null,
            },
          ],
        }),
      );

      const detail = await service.get(9, 7, bp);

      expect(detail).toMatchObject({
        contractTemplateId: 7,
        storeName: '모리커피 서초점',
        monthlyOvertimeHours: 10.5,
        baseNightHours: null,
        workDays: [
          {
            weekday: 'MON',
            startTime: '09:00',
            endTime: '18:00',
            breakStartTime: '12:00',
            breakEndTime: '13:00',
          },
          {
            weekday: 'TUE',
            startTime: '10:00',
            endTime: '14:30',
            breakStartTime: null,
            breakEndTime: null,
          },
        ],
      });
      const [args] = prisma.contractTemplate.findFirst.mock.calls[0] as [
        Prisma.ContractTemplateFindFirstArgs,
      ];
      expect(args.where).toEqual({
        contractTemplateId: 7,
        ...visibleWhere([11]),
      });
    });

    it('없거나 다른 BP · 관리 범위 밖이면 404', async () => {
      await expect(service.get(9, 7, bp)).rejects.toThrow(NotFoundException);
    });
  });

  describe('저장', () => {
    const dto = (
      over: Partial<SaveContractTemplateDto> = {},
    ): SaveContractTemplateDto => ({
      name: '주방 파트',
      storeId: 11,
      workDays: [
        {
          weekday: 'MON',
          startTime: '09:00',
          endTime: '18:00',
          breakStartTime: '12:00',
          breakEndTime: '13:00',
        },
      ],
      wageAmount: 10320,
      ...over,
    });

    it('탭 BP 에 등록 관리자 · 최종수정 관리자를 나로 두고 근무 요일과 함께 만든다', async () => {
      prisma.contractTemplate.create.mockResolvedValue(row());

      await expect(service.create(dto(), 9, bp)).resolves.toMatchObject({
        contractTemplateId: 7,
      });

      const [args] = prisma.contractTemplate.create.mock.calls[0] as [
        Prisma.ContractTemplateCreateArgs,
      ];
      expect(args.data).toMatchObject({
        bpCodeId: 3,
        name: '주방 파트',
        storeId: 11,
        wageAmount: 10320,
        employmentType: null,
        createdBy: 9,
        modifiedBy: 9,
        workDays: {
          create: [
            {
              weekday: 'MON',
              startTime: time('09:00'),
              endTime: time('18:00'),
              breakStartTime: time('12:00'),
              breakEndTime: time('13:00'),
            },
          ],
        },
      });
    });

    it('근무지 없이도 만든다', async () => {
      await service.create(dto({ storeId: undefined }), 9, bp);

      const [args] = prisma.contractTemplate.create.mock.calls[0] as [
        Prisma.ContractTemplateCreateArgs,
      ];
      expect(args.data.storeId).toBeNull();
    });

    it('근무 요일은 요일 순서(MON → SUN)로 읽어 돌려준다', async () => {
      await service.create(dto(), 9, bp);

      const [args] = prisma.contractTemplate.create.mock.calls[0] as [
        Prisma.ContractTemplateCreateArgs,
      ];
      expect(args.include).toEqual({
        workDays: { orderBy: { weekday: 'asc' } },
      });
    });

    it('근무지가 관리 범위 밖이면 404 이고 만들지 않는다', async () => {
      await expect(service.create(dto({ storeId: 12 }), 9, bp)).rejects.toThrow(
        new NotFoundException('근무지 점포를 찾을 수 없습니다.'),
      );
      expect(prisma.contractTemplate.create).not.toHaveBeenCalled();
    });

    it.each([
      [
        '같은 요일 두 번',
        {
          workDays: [
            { weekday: 'MON' as const, startTime: '09:00', endTime: '12:00' },
            { weekday: 'MON' as const, startTime: '13:00', endTime: '18:00' },
          ],
        },
        '같은 요일을 두 번 넣었습니다.',
      ],
      [
        '종업이 시업보다 앞',
        {
          workDays: [
            { weekday: 'MON' as const, startTime: '18:00', endTime: '09:00' },
          ],
        },
        'MON: 종업은 시업보다 뒤여야 합니다.',
      ],
      [
        '수습 기간만',
        { probationMonths: 3 },
        '수습 기간과 임금 감액률은 함께 넣습니다.',
      ],
      // 불러온 값이 작성 화면의 입력 상한을 넘지 않게 템플릿도 비과세 상한을 본다(WHALEERP-817)
      [
        '식대가 비과세 상한 초과',
        { mealAllowanceAmount: 200001 },
        '식대는 월 200,000원 이하로 입력하세요.',
      ],
    ])('%s 이면 400', async (_, over, message) => {
      await expect(service.create(dto(over), 9, bp)).rejects.toThrow(
        new BadRequestException(message),
      );
      expect(prisma.contractTemplate.create).not.toHaveBeenCalled();
    });

    it('비과세 상한 공통코드를 쓸 수 없어도 저장한다 — 작성 중인 값처럼', async () => {
      contracts.taxFreeLimits.mockResolvedValue({
        mealAllowanceAmount: { problem: '없음.' },
        carAllowanceAmount: { problem: '없음.' },
      });
      await service.create(dto({ mealAllowanceAmount: 1000 }), 9, bp);
      expect(prisma.contractTemplate.create).toHaveBeenCalled();
    });

    it('같은 이름이 있으면 만들지 않고 409 CONTRACT_TEMPLATE_NAME_TAKEN 과 그 템플릿 ID 를 준다', async () => {
      prisma.contractTemplate.findFirst.mockResolvedValue({
        contractTemplateId: 5,
        storeId: 11,
      });

      const error = await service.create(dto(), 9, bp).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'CONTRACT_TEMPLATE_NAME_TAKEN',
        contractTemplateId: 5,
      });
      expect(prisma.contractTemplate.create).not.toHaveBeenCalled();
      const [args] = prisma.contractTemplate.findFirst.mock.calls[0] as [
        Prisma.ContractTemplateFindFirstArgs,
      ];
      // 이름은 BP 안에서 고유하다 — 볼 수 없는 템플릿도 찾는다
      expect(args.where).toEqual({ bpCodeId: 3, name: '주방 파트' });
    });

    it('같은 이름이 내가 볼 수 없는 템플릿(관리 범위 밖 근무지)이면 409 에 ID 를 싣지 않는다 — 덮어쓸 수 없다', async () => {
      prisma.contractTemplate.findFirst.mockResolvedValue({
        contractTemplateId: 5,
        storeId: 12,
      });

      const error = await service.create(dto(), 9, bp).catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'CONTRACT_TEMPLATE_NAME_TAKEN',
        contractTemplateId: null,
      });
    });

    /** pg 어댑터가 담는 고유 위반 — 제약 이름으로 어느 인덱스인지 본다 */
    const uniqueViolation = (index: string) =>
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { driverAdapterError: { cause: { constraint: { index } } } },
      });

    /** 잠근 행 — [SQL, 값] 들 */
    const locks = () =>
      prisma.$queryRaw.mock.calls as [TemplateStringsArray, ...unknown[]][];

    it('탭 BP → 근무지 점포를 잠근 뒤 만든다 — 그사이 점포가 지워졌으면 404 이고 만들지 않는다', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([{ isDeleted: false }])
        .mockResolvedValueOnce([{ isDeleted: true }]);

      await expect(service.create(dto(), 9, bp)).rejects.toThrow(
        new NotFoundException('근무지 점포를 찾을 수 없습니다.'),
      );
      const [[bpSql, bpCodeId], [storeSql, storeId]] = locks();
      expect(bpSql.join('?')).toMatch(/FROM bp_codes[\s\S]*FOR SHARE/);
      expect(bpCodeId).toBe(3);
      expect(storeSql.join('?')).toMatch(/FROM stores[\s\S]*FOR SHARE/);
      expect(storeId).toBe(11);
      expect(prisma.contractTemplate.create).not.toHaveBeenCalled();
    });

    it('그사이 탭 BP 가 지워졌으면 404 이고 만들지 않는다 — 근무지가 없어도', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([{ isDeleted: true }]);

      await expect(
        service.create(dto({ storeId: undefined }), 9, bp),
      ).rejects.toThrow(new NotFoundException('BP 를 찾을 수 없습니다.'));
      expect(prisma.contractTemplate.create).not.toHaveBeenCalled();
    });

    it.each([undefined, null])(
      '근무지가 없으면(%s) 점포를 잠그지 않는다',
      async (storeId) => {
        await service.create(
          dto({ storeId: storeId as unknown as number }),
          9,
          bp,
        );

        expect(locks()).toHaveLength(1);
        expect(prisma.contractTemplate.create).toHaveBeenCalled();
      },
    );

    it('검사 뒤 다른 요청이 같은 이름을 먼저 저장했으면(고유 인덱스) ID 없이 409', async () => {
      prisma.contractTemplate.create.mockRejectedValue(
        uniqueViolation('contract_templates_bp_code_id_name_key'),
      );

      const error = await service.create(dto(), 9, bp).catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'CONTRACT_TEMPLATE_NAME_TAKEN',
        contractTemplateId: null,
      });
    });

    it('이름이 아닌 고유 위반은 이름 409 로 바꾸지 않는다', async () => {
      const failure = uniqueViolation('contract_template_work_days_pkey');
      prisma.contractTemplate.create.mockRejectedValue(failure);

      await expect(service.create(dto(), 9, bp)).rejects.toBe(failure);
    });

    it('그 밖의 저장 오류는 그대로 낸다', async () => {
      const failure = new Error('connection lost');
      prisma.contractTemplate.create.mockRejectedValue(failure);

      await expect(service.create(dto(), 9, bp)).rejects.toBe(failure);
    });
  });

  describe('덮어쓰기', () => {
    const dto: SaveContractTemplateDto = {
      name: '주방 파트',
      storeId: 11,
      workDays: [{ weekday: 'TUE', startTime: '10:00', endTime: '14:00' }],
    };

    it('보이는 템플릿의 칸을 모두 바꾸고 근무 요일을 갈아 끼운다 — 최종수정 관리자 · 일시도', async () => {
      // 덮어쓸 템플릿 → 이름 겹침(자기 자신은 빼고 찾는다) 없음 → 잠근 뒤 다시 본 템플릿
      prisma.contractTemplate.findFirst
        .mockResolvedValueOnce(row())
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ contractTemplateId: 7 });

      await service.update(7, dto, 9, bp);

      // BP → 점포 → 템플릿 행 → 근무 요일 순서로 잠근다(BP · 점포 삭제와 같은 순서, 동시 덮어쓰기는 템플릿 행에서 줄 선다)
      const [[bpSql], [storeSql], [templateSql, templateId]] = prisma.$queryRaw
        .mock.calls as [TemplateStringsArray, ...unknown[]][];
      expect(bpSql.join('?')).toMatch(/FROM bp_codes[\s\S]*FOR SHARE/);
      expect(storeSql.join('?')).toMatch(/FROM stores[\s\S]*FOR SHARE/);
      expect(templateSql.join('?')).toMatch(
        /FROM contract_templates[\s\S]*FOR UPDATE/,
      );
      expect(templateId).toBe(7);
      // 잠근 뒤에도 내가 보는 템플릿인지 같은 조건으로 다시 본다
      expect(prisma.contractTemplate.findFirst.mock.calls[2]).toEqual([
        {
          where: { contractTemplateId: 7, ...visibleWhere([11]) },
          select: { contractTemplateId: true },
        },
      ]);
      const [templateLock] = prisma.$queryRaw.mock.invocationCallOrder.slice(2);
      const [daysDeleted] =
        prisma.contractTemplateWorkDay.deleteMany.mock.invocationCallOrder;
      expect(templateLock).toBeLessThan(daysDeleted);
      expect(prisma.contractTemplateWorkDay.deleteMany).toHaveBeenCalledWith({
        where: { contractTemplateId: 7 },
      });
      const [args] = prisma.contractTemplate.update.mock.calls[0] as [
        Prisma.ContractTemplateUpdateArgs,
      ];
      expect(args.where).toEqual({ contractTemplateId: 7 });
      expect(args.data).toMatchObject({
        name: '주방 파트',
        storeId: 11,
        wageAmount: null,
        modifiedBy: 9,
        workDays: {
          create: [
            {
              weekday: 'TUE',
              startTime: time('10:00'),
              endTime: time('14:00'),
              breakStartTime: null,
              breakEndTime: null,
            },
          ],
        },
      });
      expect(args.data.modifiedAt).toBeInstanceOf(Date);
      expect(args.data).not.toHaveProperty('createdBy');
      const [nameArgs] = prisma.contractTemplate.findFirst.mock.calls[1] as [
        Prisma.ContractTemplateFindFirstArgs,
      ];
      expect(nameArgs.where).toEqual({
        bpCodeId: 3,
        name: '주방 파트',
        NOT: { contractTemplateId: 7 },
      });
    });

    it('보이지 않는 템플릿이면 404', async () => {
      await expect(service.update(7, dto, 9, bp)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.contractTemplate.update).not.toHaveBeenCalled();
    });

    it('다른 템플릿의 이름으로 바꾸면 409 이고 바꾸지 않는다', async () => {
      prisma.contractTemplate.findFirst
        .mockResolvedValueOnce(row())
        .mockResolvedValueOnce({ contractTemplateId: 8, storeId: null });

      const error = await service
        .update(7, dto, 9, bp)
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'CONTRACT_TEMPLATE_NAME_TAKEN',
        contractTemplateId: 8,
      });
      expect(prisma.contractTemplate.update).not.toHaveBeenCalled();
    });
  });

  it('잠근 뒤 보니 그사이 내 범위 밖 근무지로 옮겨졌거나 지워졌으면 404 이고 바꾸지 않는다', async () => {
    prisma.contractTemplate.findFirst.mockResolvedValueOnce(row());

    await expect(
      service.update(7, { name: '주방 파트' }, 9, bp),
    ).rejects.toThrow(
      new NotFoundException('근로계약서 템플릿을 찾을 수 없습니다.'),
    );
    expect(prisma.contractTemplate.update).not.toHaveBeenCalled();
  });

  it('덮어쓰기 확인 뒤 다른 요청이 템플릿을 지웠으면(P2025) 404', async () => {
    prisma.contractTemplate.findFirst
      .mockResolvedValueOnce(row())
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ contractTemplateId: 7 });
    prisma.contractTemplate.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('gone', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );

    await expect(
      service.update(7, { name: '주방 파트' }, 9, bp),
    ).rejects.toThrow(NotFoundException);
  });

  // 덮어쓰기도 저장과 같은 검사(checkSave)를 거친다 — 비과세 상한(WHALEERP-817)
  it('덮어쓰기도 식대가 비과세 상한을 넘으면 400 이고 고치지 않는다', async () => {
    prisma.contractTemplate.findFirst.mockResolvedValueOnce(row());

    await expect(
      service.update(
        7,
        { name: '주방 파트', mealAllowanceAmount: 200001 },
        9,
        bp,
      ),
    ).rejects.toThrow('식대는 월 200,000원 이하로 입력하세요.');
    expect(prisma.contractTemplate.update).not.toHaveBeenCalled();
  });

  describe('삭제', () => {
    it('보이는 템플릿을 지운다(근무 요일은 DB 가 함께 지운다)', async () => {
      prisma.contractTemplate.findFirst.mockResolvedValue(row());

      await service.remove(7, 9, bp);

      // 확인과 같은 조건으로 지운다 — 그사이 범위 밖 근무지로 옮겨졌으면 지우지 않는다
      expect(prisma.contractTemplate.deleteMany).toHaveBeenCalledWith({
        where: { contractTemplateId: 7, ...visibleWhere([11]) },
      });
    });

    it('확인 뒤 다른 요청이 먼저 지웠거나 범위 밖으로 옮겼으면 404', async () => {
      prisma.contractTemplate.findFirst.mockResolvedValue(row());
      prisma.contractTemplate.deleteMany.mockResolvedValue({ count: 0 });

      await expect(service.remove(7, 9, bp)).rejects.toThrow(
        new NotFoundException('근로계약서 템플릿을 찾을 수 없습니다.'),
      );
    });

    it('보이지 않는 템플릿이면 404', async () => {
      await expect(service.remove(7, 9, bp)).rejects.toThrow(NotFoundException);
      expect(prisma.contractTemplate.deleteMany).not.toHaveBeenCalled();
    });
  });
});
