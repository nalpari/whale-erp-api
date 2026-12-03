import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { STORAGE } from '../storage/storage.module';
import { PERSONAL_DATA_KEY } from '../common/personal-data-key.provider';
import { ContractDeliveryService } from './contract-delivery.service';
import { ContractFilesService } from './contract-files.service';
import { ContractsService, storeNameWhere } from './contracts.service';
import { HQ_SHARING_CONSENTED } from '../admin-scope/hq-sharing';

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

describe('ContractsService', () => {
  let service: ContractsService;
  // 인자 타입을 적어 두어야 mock.calls 가 any 가 아니다.
  let prisma: {
    $transaction: jest.Mock;
    contract: {
      findMany: jest.Mock<Promise<unknown[]>, [Prisma.ContractFindManyArgs]>;
      count: jest.Mock<Promise<number>, [Prisma.ContractCountArgs]>;
      groupBy: jest.Mock<Promise<unknown[]>, [Prisma.ContractGroupByArgs]>;
    };
    store: {
      findMany: jest.Mock<Promise<unknown[]>, [Prisma.StoreFindManyArgs]>;
    };
  };
  let scope: { getManageableStores: jest.Mock };

  const row = {
    contractId: 7,
    staffMemberId: 3,
    storeId: 11,
    employmentType: 'PART_TIME',
    contractMethod: 'ELECTRONIC',
    startDate: new Date('2026-09-01T00:00:00Z'),
    endDate: null,
    wageAmount: 11200,
    status: 'PENDING_SIGNATURE',
    draftAction: 'SIGNUP_INVITE',
    sentAt: new Date('2026-09-01T02:00:00Z'),
    signDeadlineAt: new Date('2026-10-01T02:00:00Z'),
    previousContractId: null,
    contractsAsPrevious: [],
    // 마지막 종료 이력(WHALEERP-786) — 종료되지 않았으면 비어 있다
    contractStatusHistories: [],
    staffMember: {
      name: '권도윤',
      joinStatus: 'INVITED',
      employmentStatus: 'EMPLOYED',
      invitations: [
        {
          invitationId: 1,
          invitationType: 'SIGNUP',
          status: 'SENT',
          sentAt: new Date('2026-09-01T02:00:00Z'),
          linkHolds: [],
        },
      ],
    },
  };
  const zero = {
    DRAFT: 0,
    PENDING_SEND: 0,
    PENDING_SIGNATURE: 0,
    CORRECTION_REQUESTED: 0,
    SIGNED: 0,
    REJECTED: 0,
    EXPIRED: 0,
    ENDED: 0,
  };

  beforeEach(async () => {
    scope = {
      getManageableStores: jest.fn().mockResolvedValue({
        roleTypeCode: 'FM',
        stores: [
          { storeId: 11, storeTypeCode: 'FRANCHISE' },
          { storeId: 12, storeTypeCode: 'FRANCHISE' },
        ],
      }),
    };
    prisma = {
      $transaction: jest.fn((queries: Promise<unknown>[]) =>
        Promise.all(queries),
      ),
      contract: {
        findMany: jest
          .fn<Promise<unknown[]>, [Prisma.ContractFindManyArgs]>()
          .mockResolvedValue([row]),
        count: jest
          .fn<Promise<number>, [Prisma.ContractCountArgs]>()
          .mockResolvedValue(41),
        groupBy: jest
          .fn<Promise<unknown[]>, [Prisma.ContractGroupByArgs]>()
          .mockResolvedValue([
            { status: 'PENDING_SIGNATURE', _count: { _all: 30 } },
            { status: 'SIGNED', _count: { _all: 11 } },
          ]),
      },
      store: {
        findMany: jest
          .fn<Promise<unknown[]>, [Prisma.StoreFindManyArgs]>()
          .mockResolvedValue([{ storeId: 11, name: '모리커피 서초점' }]),
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContractsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminScopeService, useValue: scope },
        { provide: STORAGE, useValue: null },
        { provide: ContractDeliveryService, useValue: delivery },
        { provide: ContractFilesService, useValue: { afterSent: jest.fn() } },
        { provide: PERSONAL_DATA_KEY, useValue: null },
      ],
    }).compile();
    service = module.get(ContractsService);
  });

  it('체결 완료의 갱신 예정일은 종료일 30일 전이고, 이미 재계약했으면 비운다(WHALEERP-156)', async () => {
    const signed = {
      ...row,
      contractId: 8,
      status: 'SIGNED',
      endDate: new Date('2099-12-31T00:00:00Z'),
      previousContractId: 5,
    };
    prisma.contract.findMany.mockResolvedValueOnce([
      signed,
      { ...signed, contractId: 9, contractsAsPrevious: [{ contractId: 10 }] },
    ]);

    const { items } = await service.list(9, { page: 1, pageSize: 20 });

    expect(items.map((i) => [i.renewalDate, i.previousContractId])).toEqual([
      ['2099-12-01', 5],
      [null, 5],
    ]);
  });

  it('한 페이지와 전체 건수를 { items, total } 로 준다', async () => {
    const result = await service.list(9, { page: 1, pageSize: 20 });

    expect(result.total).toBe(41);
    expect(result.items).toEqual([
      {
        contractId: 7,
        staffMemberId: 3,
        staffMemberName: '권도윤',
        storeId: 11,
        storeName: '모리커피 서초점',
        storeIsHq: false,
        employmentType: 'PART_TIME',
        contractMethod: 'ELECTRONIC',
        startDate: '2026-09-01',
        endDate: null,
        wageAmount: 11200,
        status: 'PENDING_SIGNATURE',
        draftAction: 'SIGNUP_INVITE',
        sentAt: '2026-09-01T02:00:00.000Z',
        signDeadlineAt: '2026-10-01T02:00:00.000Z',
        staffJoinState: 'INVITED',
        staffRetired: false,
        // 서명 대기라 갱신 예정이 아니다
        renewalDate: null,
        previousContractId: null,
        endReason: null,
      },
    ]);
    expect(result.statusCounts).toEqual({
      ...zero,
      PENDING_SIGNATURE: 30,
      SIGNED: 11,
    });
  });

  it('종료된 계약은 마지막 종료 이력의 이유를 싣는다 — 대체면 REPLACED, 이유 없는 종료 · 종료가 아닌 계약은 null(WHALEERP-786)', async () => {
    prisma.contract.findMany.mockResolvedValueOnce([
      {
        ...row,
        contractId: 1,
        status: 'ENDED',
        contractStatusHistories: [{ endReason: 'REPLACED' }],
      },
      {
        ...row,
        contractId: 2,
        status: 'ENDED',
        contractStatusHistories: [{ endReason: null }],
      },
      { ...row, contractId: 3, status: 'PENDING_SIGNATURE' },
    ]);
    const result = await service.list(9, { page: 1, pageSize: 20 });
    expect(result.items.map((i) => [i.contractId, i.endReason])).toEqual([
      [1, 'REPLACED'],
      [2, null],
      [3, null],
    ]);
    expect(
      prisma.contract.findMany.mock.calls[0][0].include
        ?.contractStatusHistories,
    ).toEqual({
      where: { toStatus: 'ENDED' },
      orderBy: [{ changedAt: 'desc' }, { contractStatusHistoryId: 'desc' }],
      take: 1,
      select: { endReason: true },
    });
  });

  it('직원의 지금 가입 · 초대 상태와 퇴직 여부를 싣는다 — 저장 때 판별한 초대 유형(draftAction)이 아니라', async () => {
    prisma.contract.findMany.mockResolvedValueOnce([
      {
        ...row,
        status: 'PENDING_SEND',
        staffMember: {
          ...row.staffMember,
          invitations: [
            { ...row.staffMember.invitations[0], status: 'EXPIRED' },
          ],
        },
      },
      {
        ...row,
        contractId: 8,
        status: 'ENDED',
        staffMember: {
          ...row.staffMember,
          joinStatus: 'JOINED',
          employmentStatus: 'RETIRED',
        },
      },
    ]);

    const { items } = await service.list(9, { page: 1, pageSize: 20 });

    expect(
      items.map((i) => [i.draftAction, i.staffJoinState, i.staffRetired]),
    ).toEqual([
      ['SIGNUP_INVITE', 'EXPIRED', false],
      ['SIGNUP_INVITE', 'JOINED', true],
    ]);
    // 미처리 연결 보류만 읽는다(joinStateOf 의 재료 — 직원 목록과 같다)
    expect(
      prisma.contract.findMany.mock.calls[0][0].include?.staffMember,
    ).toMatchObject({
      select: {
        invitations: {
          select: { linkHolds: { where: { resolution: null } } },
        },
      },
    });
  });

  it('상태별 개수는 상태 필터와 상관없이 보이는 계약만 센다 — 가린(본사 제공 동의 안 한) 가맹 직원 계약은 세지 않는다(api #146 리뷰)', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'BM',
      stores: [
        { storeId: 11, storeTypeCode: 'DIRECT' },
        { storeId: 12, storeTypeCode: 'FRANCHISE' },
      ],
    });

    await service.list(9, { page: 1, pageSize: 20, status: ['SIGNED'] });

    expect(prisma.contract.groupBy.mock.calls[0][0].where).toEqual({
      OR: [
        { storeId: { in: [11] } },
        {
          storeId: { in: [12] },
          staffMember: { account: HQ_SHARING_CONSENTED.account },
        },
      ],
    });
  });

  it('상태가 빈 옛 계약은 상태별 개수에 넣지 않는다', async () => {
    prisma.contract.groupBy.mockResolvedValue([
      { status: null, _count: { _all: 2 } },
      { status: 'SIGNED', _count: { _all: 1 } },
    ]);
    const { statusCounts } = await service.list(9, { page: 1, pageSize: 20 });
    expect(statusCounts).toEqual({ ...zero, SIGNED: 1 });
  });

  it('직원명으로 거르면 상태별 개수도 보이는 계약만 센다 — 가린 직원에게 그 이름의 계약이 있는지 드러나지 않게', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'BM',
      stores: [
        { storeId: 11, storeTypeCode: 'DIRECT' },
        { storeId: 12, storeTypeCode: 'FRANCHISE' },
      ],
    });

    await service.list(9, {
      page: 1,
      pageSize: 20,
      status: ['SIGNED'],
      staffMemberName: '도윤',
    });

    expect(prisma.contract.groupBy.mock.calls[0][0].where).toEqual({
      OR: [
        { storeId: { in: [11] } },
        {
          storeId: { in: [12] },
          staffMember: { account: HQ_SHARING_CONSENTED.account },
        },
      ],
      staffMember: { name: { contains: '도윤', mode: 'insensitive' } },
    });
  });

  it('목록과 건수는 같은 where 로, 최신 등록순 + contractId 로 정렬해 자른다', async () => {
    await service.list(9, { page: 3, pageSize: 20 });

    const [findArgs] = prisma.contract.findMany.mock.calls[0];
    const [countArgs] = prisma.contract.count.mock.calls[0];
    expect(findArgs.where).toEqual(countArgs.where);
    expect(findArgs.orderBy).toEqual([
      { createdAt: 'desc' },
      { contractId: 'desc' },
    ]);
    expect(findArgs.skip).toBe(40);
    expect(findArgs.take).toBe(20);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('상태 · 직원 이름으로 거른다', async () => {
    await service.list(9, {
      page: 1,
      pageSize: 20,
      status: ['SIGNED', 'REJECTED'],
      staffMemberName: '도윤',
    });

    const [{ where }] = prisma.contract.findMany.mock.calls[0];
    expect(where).toEqual({
      storeId: { in: [11, 12] },
      status: { in: ['SIGNED', 'REJECTED'] },
      staffMember: { name: { contains: '도윤', mode: 'insensitive' } },
    });
  });

  // stores 는 1팀 테이블이라 Prisma 관계가 없다. 이름으로 점포를 먼저 찾고 그 id 로 거른다.
  it('점포 이름으로 거를 때는 업무 범위 안에서 그 이름의 점포 id 로 거른다', async () => {
    prisma.store.findMany
      .mockResolvedValueOnce([{ storeId: 11 }])
      .mockResolvedValueOnce([{ storeId: 11, name: '모리커피 서초점' }]);

    await service.list(9, { page: 1, pageSize: 20, storeName: '서초' });

    expect(prisma.store.findMany.mock.calls[0][0]).toEqual({
      where: {
        storeId: { in: [11, 12] },
        name: { contains: '서초', mode: 'insensitive' },
      },
      select: { storeId: true },
    });
    const [{ where }] = prisma.contract.findMany.mock.calls[0];
    expect(where).toEqual({ storeId: { in: [11] } });
  });

  it('점포 이름에 맞는 점포가 없으면 계약을 읽지 않고 빈 목록이다', async () => {
    prisma.store.findMany.mockResolvedValueOnce([]);

    const result = await service.list(9, {
      page: 1,
      pageSize: 20,
      storeName: '없는점포',
    });

    expect(result).toEqual({ items: [], total: 0, statusCounts: zero });
    expect(prisma.contract.findMany).not.toHaveBeenCalled();
  });

  describe('고른 점포 · 점포 유형 (WHALEERP-326)', () => {
    beforeEach(() =>
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'PM',
        stores: [
          { storeId: 11, storeTypeCode: 'DIRECT' },
          { storeId: 12, storeTypeCode: 'FRANCHISE' },
          { storeId: 13, storeTypeCode: 'FRANCHISE' },
        ],
      }),
    );
    const listWhere = () => prisma.contract.findMany.mock.calls[0][0].where;

    it('고른 점포 중 업무 범위 안의 것만 거른다 — 범위 밖 id 는 조용히 빠진다', async () => {
      await service.list(9, { page: 1, pageSize: 20, storeIds: [12, 99] });

      expect(listWhere()).toEqual({ storeId: { in: [12] } });
    });

    it('점포 유형으로 거른다', async () => {
      await service.list(9, {
        page: 1,
        pageSize: 20,
        storeTypes: ['FRANCHISE'],
      });

      expect(listWhere()).toEqual({ storeId: { in: [12, 13] } });
    });

    it('고른 점포와 점포 유형은 함께(AND) 건다', async () => {
      await service.list(9, {
        page: 1,
        pageSize: 20,
        storeIds: [11, 12],
        storeTypes: ['DIRECT'],
      });

      expect(listWhere()).toEqual({ storeId: { in: [11] } });
    });

    // 본사 점포(2026-11-17) — HQ 는 본사만, DIRECT 는 본사가 아닌 직영, 유형이 없으면 본사 포함 전부
    it.each([
      [['HQ'], [3]],
      [['DIRECT'], [1]],
      [undefined, [1, 2, 3]],
    ])(
      '점포 유형 %j 이면 점포 %j 의 계약을 읽는다',
      async (storeTypes, ids) => {
        scope.getManageableStores.mockResolvedValue({
          roleTypeCode: 'PM',
          stores: [
            { storeId: 1, storeTypeCode: 'DIRECT', isHq: false },
            { storeId: 2, storeTypeCode: 'FRANCHISE', isHq: false },
            { storeId: 3, storeTypeCode: 'DIRECT', isHq: true },
          ],
        });
        await service.list(9, {
          page: 1,
          pageSize: 20,
          storeTypes: storeTypes as
            ('DIRECT' | 'FRANCHISE' | 'HQ')[] | undefined,
        });

        expect(listWhere()).toEqual({ storeId: { in: ids } });
      },
    );

    it('고른 점포가 모두 범위 밖이면 계약을 읽지 않고 빈 목록이다', async () => {
      await expect(
        service.list(9, { page: 1, pageSize: 20, storeIds: [99] }),
      ).resolves.toEqual({ items: [], total: 0, statusCounts: zero });
      expect(prisma.contract.findMany).not.toHaveBeenCalled();
    });

    it('점포 이름은 고른 점포 안에서 찾는다', async () => {
      prisma.store.findMany.mockResolvedValueOnce([]);

      await service.list(9, {
        page: 1,
        pageSize: 20,
        storeIds: [12],
        storeName: '서초',
      });

      expect(prisma.store.findMany.mock.calls[0][0]?.where).toEqual({
        storeId: { in: [12] },
        name: { contains: '서초', mode: 'insensitive' },
      });
    });
  });

  it('본사 역할에게 직영이 아닌 점포의 계약은 본사 제공 동의한 직원 것만 읽는다 — 직원 목록이 내보내는 계약과 같게', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'BM',
      stores: [
        { storeId: 11, storeTypeCode: 'DIRECT' },
        { storeId: 12, storeTypeCode: 'FRANCHISE' },
      ],
    });

    await service.list(9, { page: 1, pageSize: 20 });

    expect(scope.getManageableStores).toHaveBeenCalledWith(9, undefined);
    const [{ where }] = prisma.contract.findMany.mock.calls[0];
    expect(where).toEqual({
      OR: [
        { storeId: { in: [11] } },
        {
          storeId: { in: [12] },
          staffMember: { account: HQ_SHARING_CONSENTED.account },
        },
      ],
    });
  });

  it('본사 역할에게 폐점한 가맹 점포의 계약은 동의한 직원 것도 읽지 않는다 — 폐점한 직영 점포는 그대로(ATT-30 v227)', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'BM',
      stores: [
        { storeId: 11, storeTypeCode: 'DIRECT', storeStatusCode: 'CLOSED' },
        {
          storeId: 12,
          storeTypeCode: 'FRANCHISE',
          storeStatusCode: 'OPERATING',
        },
        { storeId: 13, storeTypeCode: 'FRANCHISE', storeStatusCode: 'CLOSED' },
      ],
    });

    await service.list(9, { page: 1, pageSize: 20 });

    const [{ where }] = prisma.contract.findMany.mock.calls[0];
    expect(where).toEqual({
      OR: [
        { storeId: { in: [11] } },
        {
          storeId: { in: [12] },
          staffMember: { account: HQ_SHARING_CONSENTED.account },
        },
      ],
    });
  });

  it('점포 유형 · 고른 점포로 좁혀도 본사 역할의 가맹 점포에는 동의 조건이 걸린다 — 좁히는 조건이 동의 조건을 비켜 가지 않게(ATT-30)', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'BM',
      stores: [
        { storeId: 11, storeTypeCode: 'DIRECT' },
        { storeId: 12, storeTypeCode: 'FRANCHISE' },
        { storeId: 13, storeTypeCode: 'FRANCHISE' },
      ],
    });
    const consented = {
      staffMember: { account: HQ_SHARING_CONSENTED.account },
    };

    await service.list(9, {
      page: 1,
      pageSize: 20,
      storeTypes: ['FRANCHISE'],
    });
    await service.list(9, { page: 1, pageSize: 20, storeIds: [11, 13] });

    expect(prisma.contract.findMany.mock.calls[0][0].where).toEqual({
      OR: [
        { storeId: { in: [] } },
        { storeId: { in: [12, 13] }, ...consented },
      ],
    });
    expect(prisma.contract.findMany.mock.calls[1][0].where).toEqual({
      OR: [{ storeId: { in: [11] } }, { storeId: { in: [13] }, ...consented }],
    });
  });

  it('동의 조건과 직원 이름 조건은 함께 걸린다 — 이름으로 동의 안 한 직원 계약이 새지 않게', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'BA',
      stores: [{ storeId: 12, storeTypeCode: 'FRANCHISE' }],
    });

    await service.list(9, { page: 1, pageSize: 20, staffMemberName: '도윤' });

    const [{ where }] = prisma.contract.findMany.mock.calls[0];
    expect(where).toEqual({
      OR: [
        { storeId: { in: [] } },
        {
          storeId: { in: [12] },
          staffMember: { account: HQ_SHARING_CONSENTED.account },
        },
      ],
      staffMember: { name: { contains: '도윤', mode: 'insensitive' } },
    });
  });

  it('관리하는 점포가 없으면 계약을 읽지 않고 빈 목록이다', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'PM',
      stores: [],
    });
    await expect(service.list(9, { page: 1, pageSize: 20 })).resolves.toEqual({
      items: [],
      total: 0,
      statusCounts: zero,
    });
    expect(prisma.contract.findMany).not.toHaveBeenCalled();
  });

  it('사용 중인 관리자 계정이 아니면 403', async () => {
    scope.getManageableStores.mockResolvedValue(null);
    await expect(
      service.list(9, { page: 1, pageSize: 20 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('본사 점포 계약이면 storeIsHq — 화면이 「[본사] 상호」로 보인다(WHALEERP-726 · 750)', async () => {
    prisma.store.findMany.mockResolvedValue([
      { storeId: 11, name: '도레미커피', isHq: true },
    ]);
    const result = await service.list(1, { page: 1, pageSize: 20 });
    expect(result.items[0]).toMatchObject({
      storeName: '도레미커피',
      storeIsHq: true,
    });
  });

  it('점포 이름은 이 페이지에 나온 점포만 한 번에 읽는다', async () => {
    prisma.contract.findMany.mockResolvedValueOnce([
      row,
      { ...row, contractId: 8 },
    ]);

    await service.list(9, { page: 1, pageSize: 20 });

    expect(prisma.store.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.store.findMany).toHaveBeenCalledWith({
      where: { storeId: { in: [11] } },
      select: { storeId: true, name: true, isHq: true },
    });
  });

  it('마지막 페이지를 넘기면 빈 items 와 total 을 준다', async () => {
    prisma.contract.findMany.mockResolvedValueOnce([]);

    const result = await service.list(9, { page: 99, pageSize: 20 });

    expect(result).toEqual({
      items: [],
      total: 41,
      statusCounts: { ...zero, PENDING_SIGNATURE: 30, SIGNED: 11 },
    });
    expect(prisma.store.findMany).not.toHaveBeenCalled();
  });
});

describe('storeNameWhere — 점포 이름 검색(WHALEERP-750)', () => {
  it('보이는 「[본사] 상호」 그대로 쳐도 본사 점포를 찾는다', () => {
    expect(storeNameWhere('[본사] 도레미')).toEqual({
      OR: [
        // 이름에 「[본사]」가 그대로 든 매장도 찾는다
        { name: { contains: '[본사] 도레미', mode: 'insensitive' } },
        { isHq: true, name: { contains: '도레미', mode: 'insensitive' } },
      ],
    });
    expect(storeNameWhere('[본사]')).toEqual({
      OR: [
        { name: { contains: '[본사]', mode: 'insensitive' } },
        { isHq: true },
      ],
    });
  });
  it('「본사」만 치면 이름에 본사가 든 점포와 본사 점포', () => {
    expect(storeNameWhere('본사')).toEqual({
      OR: [{ name: { contains: '본사', mode: 'insensitive' } }, { isHq: true }],
    });
  });
  it('그 밖에는 이름 일부(대소문자 무시)', () => {
    expect(storeNameWhere('서초')).toEqual({
      name: { contains: '서초', mode: 'insensitive' },
    });
  });
});
