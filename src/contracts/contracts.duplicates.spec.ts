import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { STORAGE } from '../storage/storage.module';
import { PERSONAL_DATA_KEY } from '../common/personal-data-key.provider';
import { ContractDeliveryService } from './contract-delivery.service';
import { ContractFilesService } from './contract-files.service';
import { ContractsService } from './contracts.service';
import { CreateContractDto } from './dto/create-contract.dto';

// 계약 중복 검사(WHALEERP-129)가 저장 · 이어 쓰기 흐름에 끼는 자리. 검사 함수 자체는 contract-duplicates.spec.
// 보내기(ContractDeliveryService)는 따로 시험한다 — 여기서는 무엇을 넘기는지만 본다. 기본은 앱으로 받음(보낼 것 없음)
const delivery = {
  prepare: jest.fn<
    Promise<unknown>,
    [unknown, Record<string, unknown>, Date]
  >(),
  dispatch: jest.fn<Promise<boolean>, [unknown, number]>(),
};
beforeEach(() => {
  delivery.prepare.mockReset().mockResolvedValue(null);
  // 보냈거나 보낼 것이 없다(true). 그사이 초대가 무효가 돼 보내지 않은 경우는 false 로 따로 본다
  delivery.dispatch.mockReset().mockResolvedValue(true);
});

describe('ContractsService 계약 중복 검사', () => {
  let service: ContractsService;
  let db: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
    store: { findFirst: jest.Mock };
    account: { findMany: jest.Mock };
    adminAccount: { findFirst: jest.Mock };
    roleGroupMenu: { count: jest.Mock };
    staffMember: {
      findMany: jest.Mock;
      findFirst: jest.Mock<Promise<unknown>, [Prisma.StaffMemberFindFirstArgs]>;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      deleteMany: jest.Mock;
    };
    contract: {
      findMany: jest.Mock<Promise<unknown>, [Prisma.ContractFindManyArgs]>;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock<Promise<unknown>, [Prisma.ContractCreateArgs]>;
      updateMany: jest.Mock;
      deleteMany: jest.Mock;
    };
    contractWorkDay: { deleteMany: jest.Mock; createMany: jest.Mock };
    contractParty: { deleteMany: jest.Mock; upsert: jest.Mock };
    contractStatusHistory: {
      deleteMany: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
    };
    invitation: { updateMany: jest.Mock };
  };

  const dto = (over: Partial<CreateContractDto> = {}): CreateContractDto => ({
    name: '남도현',
    phone: '01090145563',
    birthDate: '1998-07-12',
    storeId: 11,
    jobTitle: '바리스타',
    employmentType: 'PART_TIME',
    contractMethod: 'ELECTRONIC',
    startDate: '2026-11-01',
    wageAmount: 11200,
    workDays: [{ weekday: 'MON', startTime: '10:00', endTime: '16:00' }],
    payMonth: 'NEXT_MONTH',
    payDay: 10,
    isHealthPensionInsured: true,
    isEmploymentInjuryInsured: true,
    ...over,
  });

  // 같은 점포 진행 중 계약 조회는 첫 인자로 받는다. 다른 점포 계약 조회(WHALEERP-797 에서 뺀 근무 시간 겹침 검사)가 되살아나면
  // 겹치는 행(overlapping)을 받아 테스트가 실패하도록 두 번째 인자로 남긴다.
  const contractRows = (inProgress: unknown[], otherStores: unknown[] = []) =>
    db.contract.findMany.mockImplementation((args) =>
      Promise.resolve(
        typeof args.where?.storeId === 'number' ? inProgress : otherStores,
      ),
    );
  // 다른 점포 계약 조회(예전 근무 시간 겹침 검사, WHALEERP-797 에서 뺌) — 점포를 숫자 하나로 좁히지 않은 contract.findMany.
  // { not: … } · { notIn: … } · NOT 어느 모양으로 되살아나도 잡는다
  const otherStoreQueries = () =>
    (
      db.contract.findMany.mock.calls as [
        { where?: { storeId?: unknown; NOT?: unknown } },
      ][]
    )
      .map(([args]) => args)
      .filter(
        (args) =>
          args.where?.NOT !== undefined ||
          (args.where?.storeId !== undefined &&
            typeof args.where.storeId !== 'number'),
      );
  const t = (hm: string) => new Date(`1970-01-01T${hm}:00.000Z`);
  const overlapping = {
    startDate: new Date('2026-09-01T00:00:00.000Z'),
    endDate: null,
    staffMember: { retiredDate: null },
    contractWorkDays: [
      { weekday: 'MON', startTime: t('12:00'), endTime: t('18:00') },
    ],
  };

  beforeEach(async () => {
    db = {
      $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>) =>
        work(db),
      ),
      // 재입사 사슬 조회(linkedRecords) — 기본은 이은 레코드가 없다
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      store: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ storeStatusCode: 'OPERATING' }),
      },
      account: { findMany: jest.fn().mockResolvedValue([]) },
      // 근로계약 관리 메뉴 권한(WHALEERP-592) — 기본은 있다
      adminAccount: {
        findFirst: jest.fn().mockResolvedValue({ roleGroupId: 7 }),
      },
      roleGroupMenu: { count: jest.fn().mockResolvedValue(1) },
      staffMember: {
        findMany: jest.fn().mockResolvedValue([]),
        // 첫 번째는 재직 확인, 두 번째는 다시 쓸 가입 전 레코드 — 기본은 둘 다 없다
        findFirst: jest
          .fn<Promise<unknown>, [Prisma.StaffMemberFindFirstArgs]>()
          .mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          staffMemberId: 3,
          contracts: [{ contractId: 7 }],
        }),
        update: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      contract: {
        // 같은 점포 가입 재직 직원의 최근 체결 계약(자동 재계약) — 없다
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest
          .fn<Promise<unknown>, [Prisma.ContractFindManyArgs]>()
          .mockResolvedValue([]),
        // 이어 쓰는 계약 · 대체할 계약을 잠근 뒤 다시 읽은 값. 기본은 같은 점포 · 같은 번호의 임시저장이다.
        findUnique: jest.fn().mockResolvedValue({
          status: 'DRAFT',
          staffMemberId: 3,
          storeId: 11,
          staffMember: { phone: '01090145563' },
        }),
        create: jest
          .fn<Promise<unknown>, [Prisma.ContractCreateArgs]>()
          .mockResolvedValue({ contractId: 20 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      contractWorkDay: { deleteMany: jest.fn(), createMany: jest.fn() },
      contractParty: { deleteMany: jest.fn(), upsert: jest.fn() },
      contractStatusHistory: {
        deleteMany: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
      },
      invitation: { updateMany: jest.fn() },
    };
    service = await build(null);
  });

  /** 서비스를 만든다 — 날인본 저장소는 종이 계약 등록 사례만 넣는다 */
  const build = async (storage: unknown) => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContractsService,
        { provide: PrismaService, useValue: db },
        {
          provide: AdminScopeService,
          useValue: { canManageStaffAt: jest.fn().mockResolvedValue(true) },
        },
        { provide: STORAGE, useValue: storage },
        { provide: ContractDeliveryService, useValue: delivery },
        { provide: ContractFilesService, useValue: { afterSent: jest.fn() } },
        { provide: PERSONAL_DATA_KEY, useValue: null },
      ],
    }).compile();
    return module.get(ContractsService);
  };

  describe('저장 (POST)', () => {
    it('같은 점포에 진행 중 계약이 있으면 409 로 묻고 아무것도 만들지 않는다', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'PENDING_SEND',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);

      const run = service.create(dto(), 1);
      await expect(run).rejects.toThrow(ConflictException);
      await expect(run).rejects.toMatchObject({
        response: {
          code: 'CONTRACT_IN_PROGRESS',
          contracts: [{ contractId: 5, status: 'PENDING_SEND' }],
        },
      });
      expect(db.contract.findMany.mock.calls[0][0]).toMatchObject({
        where: {
          storeId: 11,
          status: {
            in: [
              'DRAFT',
              'PENDING_SEND',
              'PENDING_SIGNATURE',
              'CORRECTION_REQUESTED',
            ],
          },
          staffMember: { phone: '01090145563' },
        },
      });
      expect(db.staffMember.create).not.toHaveBeenCalled();
      expect(db.contract.create).not.toHaveBeenCalled();
    });

    it('대체할 계약이 있으면 수정 권한도 있어야 한다 — 작성 권한만 있으면 403, 기존 계약을 닫지 않는다(WHALEERP-592)', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'PENDING_SEND',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.roleGroupMenu.count.mockResolvedValue(0);
      await expect(
        service.create(dto({ replaceContractIds: [5] }), 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.roleGroupMenu.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          roleGroupId: 7,
          OR: [{ isUpdatable: true }],
          menu: expect.objectContaining({ url: '/contracts' }) as unknown,
        }) as unknown,
      });
      expect(db.contract.updateMany).not.toHaveBeenCalled();
    });

    it('잘못 올린 계약 바로잡기도 수정 권한이 없으면 403 — 체결 완료를 닫지 않는다(WHALEERP-157 · 592)', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'SIGNED',
          staffMemberId: 2,
          startDate: new Date('2026-11-01T00:00:00.000Z'),
          endDate: null,
          previousContractId: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.roleGroupMenu.count.mockResolvedValue(0);
      // 종이 계약 등록은 날인본 저장소가 있어야 한다(없으면 먼저 503) — 이 사례만 저장소를 넣어 만든다
      const error = await (
        await build({ put: jest.fn(), delete: jest.fn() })
      )
        .create(
          dto({
            contractMethod: 'PAPER',
            correctSignedContracts: true,
            replaceContractIds: [5],
          }),
          1,
          [
            {
              kind: 'PAPER_EMPLOYMENT_CONTRACT',
              fileName: '근로계약서.pdf',
              buffer: Buffer.from('%PDF-1.7'),
              fileType: 'PDF',
            },
          ],
        )
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ForbiddenException);
      expect(String((error as ForbiddenException).message)).toContain(
        '서명 완료되었거나 진행 중인',
      );
      // 근로계약 관리 메뉴의 수정 권한을 묻는다 — 다른 메뉴 · 다른 권한 그룹이 아니다
      expect(db.roleGroupMenu.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          roleGroupId: 7,
          OR: [{ isUpdatable: true }],
          menu: expect.objectContaining({ url: '/contracts' }) as unknown,
        }) as unknown,
      });
      expect(db.contract.updateMany).not.toHaveBeenCalled();
    });

    it('수정 권한이 없으면 대체를 묻기(409) 전에 403 — 기존 계약의 이름을 보이지 않는다', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'PENDING_SEND',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.roleGroupMenu.count.mockResolvedValue(0);
      const error = await service.create(dto(), 1).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ForbiddenException);
      expect(
        JSON.stringify((error as ForbiddenException).getResponse()),
      ).not.toContain('남도현');
    });

    it('대체할 계약에 임시저장이 있으면 삭제 권한도 있어야 한다 — 없으면 403, 임시저장을 지우지 않는다(api #97 리뷰)', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'DRAFT',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.roleGroupMenu.count.mockImplementation(
        ({ where }: { where: { OR: Record<string, boolean>[] } }) =>
          Promise.resolve(where.OR.some((o) => o.isDeletable) ? 0 : 1),
      );
      await expect(
        service.create(dto({ replaceContractIds: [5] }), 1),
      ).rejects.toThrow('삭제 권한');
      expect(db.contract.deleteMany).not.toHaveBeenCalled();
      expect(db.contractWorkDay.deleteMany).not.toHaveBeenCalled();
    });

    it('임시저장만 대체하면 수정 권한 없이 삭제 권한으로 된다 — 닫는 계약이 없다(code-review)', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'DRAFT',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.roleGroupMenu.count.mockImplementation(
        ({ where }: { where: { OR: Record<string, boolean>[] } }) =>
          Promise.resolve(where.OR.some((o) => o.isUpdatable) ? 0 : 1),
      );
      await service.create(dto({ replaceContractIds: [5] }), 1);
      expect(db.contract.deleteMany).toHaveBeenCalledWith({
        where: { contractId: 5, status: 'DRAFT' },
      });
    });

    it('번호를 잠근 다음, 대체할 수 있는 직원 행을 id 순으로 한 번에 잠근다 — 하루 배치와 같은 순서(api #150 리뷰)', async () => {
      await service.create(dto(), 1);

      const calls = db.$executeRaw.mock.calls as [
        TemplateStringsArray,
        ...unknown[],
      ][];
      expect(calls[0].slice(1)).toEqual(['contracts:01090145563']);
      expect(calls[1][0].join('?')).toMatch(
        /FROM staff_members[\s\S]*ORDER BY staff_member_id\s+FOR NO KEY UPDATE$/,
      );
      // 자기 직원 레코드는 아직 없다 · 이 점포 · 이 번호
      expect(calls[1].slice(1)).toEqual([null, 11, '01090145563']);
      expect(db.$executeRaw.mock.invocationCallOrder[1]).toBeLessThan(
        db.contract.findMany.mock.invocationCallOrder[0],
      );
    });

    it('대체할 계약이 없으면 권한을 다시 묻지 않는다 — 가드의 작성 권한으로 충분하다', async () => {
      await service.create(dto(), 1);
      expect(db.roleGroupMenu.count).not.toHaveBeenCalled();
    });

    it('대체를 확인하면 기존 계약을 닫고, 그 가입 전 레코드에 새 계약을 잇는다', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'PENDING_SEND',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.staffMember.findFirst
        .mockResolvedValueOnce(null) // 재직 확인
        .mockResolvedValueOnce({ staffMemberId: 2 }); // 다시 쓸 레코드
      db.contract.findUnique.mockResolvedValue({
        status: 'PENDING_SEND',
        storeId: 11,
        staffMember: { phone: '01090145563' },
      });

      await expect(
        service.create(dto({ replaceContractIds: [5] }), 1),
      ).resolves.toEqual({
        contractId: 20,
        staffMemberId: 2,
        status: 'PENDING_SEND',
        draftAction: 'SIGNUP_INVITE',
      });

      expect(db.contract.updateMany).toHaveBeenCalledWith({
        where: { contractId: 5, status: 'PENDING_SEND' },
        data: { status: 'ENDED' },
      });
      expect(db.staffMember.update).toHaveBeenCalledWith({
        where: { staffMemberId: 2 },
        data: expect.objectContaining({
          name: '남도현',
          jobTitle: '바리스타',
        }) as unknown,
      });
      expect(db.contract.create.mock.calls[0][0].data).toMatchObject({
        staffMemberId: 2,
        status: 'PENDING_SEND',
        contractStatusHistories: {
          create: { toStatus: 'PENDING_SEND', actor: 'ADMIN' },
        },
      });
      expect(db.staffMember.create).not.toHaveBeenCalled();
      // 새 계약이 쓰는 레코드라 지울 후보가 없다
      expect(db.staffMember.deleteMany).not.toHaveBeenCalled();
      // 종료 이유는 대체 — 새 계약을 만들기 전에 닫아 링크는 비워 두고, 새 계약(20)을 만든 뒤 채운다(WHALEERP-786)
      expect(db.contractStatusHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          contractId: 5,
          toStatus: 'ENDED',
          endReason: 'REPLACED',
          replacedByContractId: null,
        }) as unknown,
      });
      expect(db.contractStatusHistory.updateMany).toHaveBeenCalledWith({
        where: {
          contractId: { in: [5] },
          toStatus: 'ENDED',
          endReason: 'REPLACED',
          replacedByContractId: null,
        },
        data: { replacedByContractId: 20 },
      });
      expect(
        db.contractStatusHistory.updateMany.mock.invocationCallOrder[0],
      ).toBeGreaterThan(db.contract.create.mock.invocationCallOrder[0]);
    });

    it('새 레코드를 만들어 대체해도(이름이 다름) 그 새 계약을 종료 이력에 채운다(WHALEERP-786)', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'PENDING_SIGNATURE',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.contract.findUnique.mockResolvedValue({
        status: 'PENDING_SIGNATURE',
        storeId: 11,
        staffMember: { phone: '01090145563' },
      });

      await service.create(dto({ name: '김새봄', replaceContractIds: [5] }), 1);

      expect(db.staffMember.create).toHaveBeenCalled();
      expect(db.contractStatusHistory.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { replacedByContractId: 7 },
        }) as unknown,
      );
    });

    it('진행 중 계약이 없어도 같은 번호 · 같은 이름의 가입 전 레코드가 있으면 다시 쓴다 (거부 · 만료 뒤 새 초안)', async () => {
      db.staffMember.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ staffMemberId: 4 });

      await service.create(dto({ isTemporarySave: true }), 1);

      expect(db.staffMember.findFirst.mock.calls[1][0]).toEqual({
        where: {
          storeId: 11,
          phone: '01090145563',
          name: '남도현',
          joinStatus: { not: 'JOINED' },
          // 퇴직(예정) 레코드는 다시 쓰지 않는다 — 다시 입사하면 새 레코드에 새 계약(2026-10-19 김민식)
          employmentStatus: 'EMPLOYED',
          retiredDate: null,
        },
        select: {
          staffMemberId: true,
          joinStatus: true,
          candidateAccountId: true,
        },
        orderBy: { staffMemberId: 'desc' },
      });
      expect(db.contract.create.mock.calls[0][0].data.staffMemberId).toBe(4);
      expect(db.staffMember.create).not.toHaveBeenCalled();
    });

    it('같은 번호라도 이름이 다르면(번호를 넘겨받은 다른 사람) 앞사람 레코드를 고치지 않고 새로 만든다', async () => {
      // 이름까지 맞는 레코드가 없다 — 두 번째 findFirst 도 null
      await service.create(dto({ name: '김새봄', isTemporarySave: true }), 1);

      expect(db.staffMember.findFirst.mock.calls[1][0].where).toMatchObject({
        name: '김새봄',
      });
      expect(db.staffMember.update).not.toHaveBeenCalled();
      expect(db.staffMember.create).toHaveBeenCalled();
    });

    it('이름이 달라 새 레코드를 만들어도, 대체로 계약을 잃은 옛 가입 전 레코드는 지운다', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'DRAFT',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);

      await service.create(
        dto({ name: '김새봄', isTemporarySave: true, replaceContractIds: [5] }),
        1,
      );

      expect(db.staffMember.create).toHaveBeenCalled();
      expect(db.staffMember.deleteMany).toHaveBeenCalledWith({
        where: {
          staffMemberId: { in: [2] },
          joinStatus: { not: 'JOINED' },
          contracts: { none: {} },
        },
      });
    });

    it('초안 저장은 다른 점포 근무 시간을 보지 않는다 — 겹쳐도 막지 않는다(WHALEERP-797)', async () => {
      contractRows([], [overlapping]);

      await service.create(dto(), 1);

      expect(db.staffMember.create).toHaveBeenCalled();
      expect(otherStoreQueries()).toEqual([]);
    });

    it('임시저장은 다른 점포 근무 시간을 보지 않는다', async () => {
      contractRows([], [overlapping]);

      await expect(
        service.create(dto({ isTemporarySave: true }), 1),
      ).resolves.toEqual({
        contractId: 7,
        staffMemberId: 3,
        status: 'DRAFT',
        draftAction: null,
      });
      // 진행 중 계약 조회 한 번뿐이다
      expect(db.contract.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('이어 쓰기 (PUT)', () => {
    it('자기 자신은 빼고 같은 점포의 다른 진행 중 계약을 묻는다', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'DRAFT',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);

      await expect(
        service.update(9, 7, dto({ isTemporarySave: true })),
      ).rejects.toMatchObject({ response: { code: 'CONTRACT_IN_PROGRESS' } });
      expect(db.contract.findMany.mock.calls[0][0].where).toMatchObject({
        contractId: { not: 7 },
      });
      expect(db.contract.updateMany).not.toHaveBeenCalled();
    });

    it('이어 쓰는 계약이 대체한 계약이다 — 종료 이력에 이유와 이어 쓰는 계약을 바로 남긴다(WHALEERP-786)', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'PENDING_SEND',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.contract.findUnique.mockImplementation(
        ({ where }: { where: { contractId: number } }) =>
          Promise.resolve(
            where.contractId === 5
              ? {
                  status: 'PENDING_SEND',
                  storeId: 11,
                  staffMember: { phone: '01090145563' },
                }
              : {
                  status: 'DRAFT',
                  staffMemberId: 3,
                  storeId: 11,
                  staffMember: { phone: '01090145563' },
                },
          ),
      );

      await service.update(
        9,
        7,
        dto({ isTemporarySave: true, replaceContractIds: [5] }),
      );

      expect(db.contractStatusHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          contractId: 5,
          toStatus: 'ENDED',
          endReason: 'REPLACED',
          replacedByContractId: 7,
        }) as unknown,
      });
      expect(db.contractStatusHistory.updateMany).not.toHaveBeenCalled();
    });

    it('임시저장의 번호를 바꾸면 이 계약을 가리키던 대체 링크를 먼저 비운다 — 새 번호의 대체는 그 뒤에 남긴다(WHALEERP-786)', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'PENDING_SEND',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);
      db.contract.findUnique.mockImplementation(
        ({ where }: { where: { contractId: number } }) =>
          Promise.resolve(
            where.contractId === 5
              ? {
                  status: 'PENDING_SEND',
                  storeId: 11,
                  staffMember: { phone: '01011112222' },
                }
              : {
                  status: 'DRAFT',
                  staffMemberId: 3,
                  storeId: 11,
                  staffMember: { phone: '01090145563' },
                },
          ),
      );

      await service.update(
        9,
        7,
        dto({
          phone: '01011112222',
          isTemporarySave: true,
          replaceContractIds: [5],
        }),
      );

      expect(db.contractStatusHistory.updateMany).toHaveBeenCalledWith({
        where: { replacedByContractId: 7 },
        data: { replacedByContractId: null },
      });
      expect(
        db.contractStatusHistory.updateMany.mock.invocationCallOrder[0],
      ).toBeLessThan(
        db.contractStatusHistory.create.mock.invocationCallOrder[0],
      );
    });

    it('근무지 · 번호가 그대로면 대체 링크를 건드리지 않는다(WHALEERP-786)', async () => {
      await service.update(9, 7, dto({ isTemporarySave: true }));
      expect(db.contractStatusHistory.updateMany).not.toHaveBeenCalled();
    });

    it('대체를 확인하면 기존 임시저장을 지우고, 계약이 남지 않은 그 레코드도 지운다', async () => {
      contractRows([
        {
          contractId: 5,
          status: 'DRAFT',
          staffMemberId: 2,
          startDate: null,
          endDate: null,
          staffMember: { name: '남도현' },
        },
      ]);

      await service.update(
        9,
        7,
        dto({ isTemporarySave: true, replaceContractIds: [5] }),
      );

      expect(db.contract.deleteMany).toHaveBeenCalledWith({
        where: { contractId: 5, status: 'DRAFT' },
      });
      expect(db.staffMember.deleteMany).toHaveBeenCalledWith({
        where: {
          staffMemberId: { in: [2] },
          joinStatus: { not: 'JOINED' },
          contracts: { none: {} },
        },
      });
      expect(db.contract.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { contractId: 7, status: 'DRAFT' },
        }) as unknown,
      );
    });

    it('지금 번호와 새 번호를 둘 다, 정한 순서(오름차순)로 잠근 뒤 직원 행 · 계약 행을 잠근다', async () => {
      db.contract.findUnique.mockResolvedValue({
        status: 'DRAFT',
        staffMemberId: 3,
        storeId: 11,
        staffMember: { phone: '01099998888' },
      });

      await service.update(
        9,
        7,
        dto({ phone: '01011112222', isTemporarySave: true }),
      );

      const locks = db.$executeRaw.mock.calls.map((c: unknown[]) =>
        (c as [TemplateStringsArray, ...unknown[]]).slice(1).join(','),
      );
      expect(locks.slice(0, 4)).toEqual([
        'contracts:01011112222',
        'contracts:01099998888',
        // 직원 행 — 계약 행보다 먼저(api #104). 자기 레코드와 새 번호로 대체할 수 있는 레코드를 함께(api #150 리뷰)
        '3,11,01011112222',
        '7',
      ]);
    });

    it('잠그기 전에 읽은 번호가 잠근 뒤 바뀌었으면 409 — 다른 요청이 먼저 고쳤다', async () => {
      db.contract.findUnique
        // 범위 확인(트랜잭션 밖)
        .mockResolvedValueOnce({
          storeId: 11,
          staffMember: { account: { isHqSharingConsented: false } },
        })
        .mockResolvedValueOnce({ staffMember: { phone: '01090145563' } })
        .mockResolvedValueOnce({
          status: 'DRAFT',
          staffMemberId: 3,
          storeId: 11,
          staffMember: { phone: '01077776666' },
        });

      await expect(
        service.update(9, 7, dto({ isTemporarySave: true })),
      ).rejects.toThrow(
        '다른 요청이 먼저 근로계약을 고쳤습니다. 다시 열어 주세요.',
      );
      expect(db.contract.updateMany).not.toHaveBeenCalled();
    });

    it('초안 저장으로 넘길 때도 다른 점포 근무 시간을 보지 않는다(WHALEERP-797)', async () => {
      contractRows([], [overlapping]);

      await service.update(9, 7, dto({ isTemporarySave: false }));

      expect(db.contract.updateMany).toHaveBeenCalled();
      expect(otherStoreQueries()).toEqual([]);
    });
  });
});
