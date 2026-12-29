// mock 의 호출 인자를 깊이 들여다보는 검사라 any 를 그대로 읽는다.
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import {
  ACCESS_DENIED_MESSAGE,
  ACCOUNT_UNAVAILABLE_MESSAGE,
} from '../auth/access-messages';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { STORAGE } from '../storage/storage.module';
import type { CreateStoreDto, UpdateStoreDto } from './dto/save-store.dto';
import { STORE_BUSINESS_VERIFIER } from './store-business-verifier';
import { canTransition } from './store-format';
import {
  STORE_IMAGE_THUMBNAIL,
  StoreManagementService,
} from './store-management.service';
import { SIGNED_ONCE } from '../contracts/signed-contract';
import {
  STORE_CLOSING_TRANSACTION_TIMEOUT_MS,
  StoreClosingsService,
} from '../store-closings/store-closings.service';

/** 호출한 관리자 계정 id. 서비스가 이 id 로 계정(권한 유형 · 소속 BP · 점포 범위)을 직접 읽는다. */
const BM = 7;
const PM = 1;
const FM = 9;
/**
 * 헤더 없이 부른 요청에 가드가 정하는 대상 BP — 소속 BP 다. 기본 계정 목(account)은 PM 을 포함해 모두 고객 BP(3)
 * 소속이라 가드는 늘 이 값을 넘긴다. 비플랫폼 계정의 서비스는 이 값이 아니라 DB 의 소속 BP 를 쓴다.
 */
const OWN_BP: TargetBpContext = { bpCodeId: 3, isPlatformCaller: false };
/** 플랫폼 계정(platformAccount, 플랫폼 BP 1)이 헤더 없이 부른 요청 — 가드는 소속 플랫폼 BP 를 넘긴다 */
const PLATFORM_NO_HEADER: TargetBpContext = {
  bpCodeId: 1,
  isPlatformCaller: true,
};
/** 플랫폼 계정이 상단 「웨일ERP」에서 고객 BP 8 을 고른 요청(X-Bp-Code-Id: 8) */
const PICKED_BP: TargetBpContext = { bpCodeId: 8, isPlatformCaller: true };
/** 플랫폼 BP(1) 소속 PM — 플랫폼 계정 */
const platformAccount = () =>
  account(PM, {
    bpCodeId: 1,
    isAllStores: true,
    roleTypeCode: 'PM',
    bpCode: { isPlatform: true },
  });
const UPDATED_AT = '2026-10-14T01:00:00.000Z';

/** 사용 중인 관리자 계정 한 행. 서비스가 adminAccount.findFirst 한 번으로 읽는 모양. */
function account(adminAccountId: number, overrides: Record<string, unknown>) {
  return {
    adminAccountId,
    roleGroupId: 2,
    bpCodeId: 3,
    isAllStores: true,
    roleTypeCode: 'BM',
    bpCode: { isPlatform: false },
    ...overrides,
  };
}

/** 상세 · 수정 · 삭제가 읽는 점포 한 행 */
function storeRow(overrides: Record<string, unknown> = {}) {
  return {
    storeId: 11,
    storeCode: 'ST000011',
    name: '모리커피 서초점',
    storeTypeCode: 'DIRECT',
    storeStatusCode: 'NOT_OPERATING',
    closedDate: null,
    bpCodeId: 3,
    phone: '0212345678',
    zipCode: '06611',
    address: '서울특별시 서초구 서초대로 1',
    addressDetail: '1층',
    latitude: new Prisma.Decimal('37.491234'),
    longitude: new Prisma.Decimal('127.012345'),
    isLocationApplied: true,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    updatedAt: new Date(UPDATED_AT),
    updatedBy: null,
    bpCode: {
      bpCode: 'BP000003',
      stores: [{ businessProfile: { bizTradeName: '모리커피' } }],
      accountStatusCode: 'ACTIVE',
    },
    creator: { name: '김본사' },
    updater: null,
    businessProfile: null,
    floors: [],
    imageFiles: [],
    introduction: null,
    snsUrl: null,
    noticeContent: null,
    noticeStartDate: null,
    noticeEndDate: null,
    businessHours: [],
    amenities: [],
    ...overrides,
  };
}

function updateDto(overrides: Partial<UpdateStoreDto> = {}): UpdateStoreDto {
  return {
    name: '모리커피 서초점',
    phone: '0212345678',
    zipCode: '06611',
    address: '서울특별시 서초구 서초대로 1',
    addressDetail: '1층',
    latitude: 37.491234,
    longitude: 127.012345,
    isLocationApplied: true,
    floors: [],
    business: {},
    businessHours: [],
    breakTimes: {},
    amenities: [],
    storeStatus: 'NOT_OPERATING',
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

/** fn 이 처음 불린 순서. 불리지 않았으면 Infinity. */
// 여기 넘기는 mock 들은 Record<string, any> 에서 꺼낸 값이라 any 로 받는다.
const firstCall = (fn: any): number =>
  (fn as jest.Mock).mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;

const closingCounts = (blocked = false) => ({
  openCheckIns: { count: 0, hiddenCount: blocked ? 1 : 0 },
  retiringStaff: 0,
  draftContracts: 0,
  pendingSendContracts: 0,
  pendingSignatureContracts: 0,
  unconfirmedPayslips: 0,
  isBlocked: blocked,
});
const closingCheck = (blocked = false) => ({
  stores: [
    {
      storeId: 11,
      storeName: '강남점',
      storeCode: 'ST000011',
      ...closingCounts(blocked),
    },
  ],
  total: closingCounts(blocked),
  isBlocked: blocked,
});
const RETIREMENT = {
  retiringStaff: 2,
  pulledForwardStaff: 0,
  draftContracts: 1,
  pendingSendContracts: 0,
  pendingSignatureContracts: 0,
  expiredInvitations: 0,
};
const CLOSING_RESULT = {
  stores: [
    { storeId: 11, storeName: '강남점', storeCode: 'ST000011', ...RETIREMENT },
  ],
  total: RETIREMENT,
};

describe('StoreManagementService', () => {
  let service: StoreManagementService;
  let verifier: { verify: jest.Mock } | null;
  let storage: {
    put: jest.Mock;
    delete: jest.Mock;
    downloadUrl: jest.Mock;
    thumbnailUrl: jest.Mock;
  } | null;
  let prisma: Record<string, any>;
  /** 폐점 서비스 — 확인 · 저장은 그 서비스 spec 이 본다. 여기서는 부르는 자리 · 인자 · 결과 전달만 본다. */
  let closings: { check: jest.Mock; close: jest.Mock };
  /** 트랜잭션 안에서만 쓰는 잠금 · 다시 세기. 밖의 prisma 와 갈라 「안에서 다시 봤다」를 확인한다. */
  let tx: Record<string, any>;

  async function build() {
    const module = await Test.createTestingModule({
      providers: [
        StoreManagementService,
        { provide: PrismaService, useValue: prisma },
        { provide: STORE_BUSINESS_VERIFIER, useValue: verifier },
        { provide: STORAGE, useValue: storage },
        { provide: StoreClosingsService, useValue: closings },
      ],
    }).compile();
    service = module.get(StoreManagementService);
  }

  beforeEach(async () => {
    closings = {
      check: jest.fn().mockResolvedValue(closingCheck()),
      close: jest.fn().mockResolvedValue(CLOSING_RESULT),
    };
    verifier = { verify: jest.fn().mockResolvedValue(true) };
    storage = {
      put: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
      thumbnailUrl: jest
        .fn()
        .mockImplementation((key: string) =>
          Promise.resolve(`https://thumb/${key}`),
        ),
      downloadUrl: jest
        .fn()
        .mockImplementation((key: string) =>
          Promise.resolve(`https://signed/${key}`),
        ),
    };
    prisma = {
      adminAccount: {
        // 기본은 고객 BP(3) 전체 점포 계정이다. FM(9)만 가맹마스터다.
        findFirst: jest
          .fn()
          .mockImplementation(
            ({ where }: { where: { adminAccountId: number } }) =>
              Promise.resolve(
                account(where.adminAccountId, {
                  roleTypeCode: where.adminAccountId === FM ? 'FM' : 'BM',
                }),
              ),
          ),
        update: jest.fn().mockResolvedValue({}),
      },
      bpCode: {
        findFirst: jest.fn().mockResolvedValue({ accountStatusCode: 'ACTIVE' }),
      },
      store: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(storeRow()),
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ storeId: 50, storeCode: data.storeCode }),
          ),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      staffMember: { groupBy: jest.fn().mockResolvedValue([]) },
      contract: { count: jest.fn().mockResolvedValue(0) },
      contractTemplate: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      storeBusinessProfile: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({}),
      },
      storeFloor: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      adminStoreMapping: { create: jest.fn().mockResolvedValue({}) },
      productList: {
        findFirst: jest.fn().mockResolvedValue({ productListId: 9 }),
      },
      productListSchedule: {
        createManyAndReturn: jest.fn(({ data }: { data: object[] }) =>
          Promise.resolve(
            data.map((row, i) => ({ ...row, productListScheduleId: 70 + i })),
          ),
        ),
      },
      productListScheduleHistory: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      storeBusinessHour: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      storeAmenity: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      storeImageFile: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({
            fileId: 70,
            fileName: data.fileName,
            fileType: data.fileType,
            sizeBytes: data.sizeBytes,
            storageKey: data.storageKey,
          }),
        ),
      },
      storeChangeHistory: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    tx = {
      ...prisma,
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { storeStatusCode: 'NOT_OPERATING', isDeleted: false },
        ]),
      contract: { count: jest.fn().mockResolvedValue(0) },
      storeBusinessProfile: {
        ...prisma.storeBusinessProfile,
        count: jest.fn().mockResolvedValue(0),
      },
    };
    prisma.$transaction = jest.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    );
    await build();
  });

  function historyRows(): {
    field: string;
    beforeValue: unknown;
    afterValue: unknown;
  }[] {
    return prisma.storeChangeHistory.createMany.mock.calls.flatMap(
      ([{ data }]) => data,
    );
  }

  describe('list', () => {
    it('BP 전체 점포 계정은 자기 BP 의 지우지 않은 점포를, 기본으로 미운영 · 운영만, 등록일 최신순(+ id)으로 본다', async () => {
      prisma.store.findMany.mockResolvedValue([
        {
          storeId: 11,
          storeCode: 'ST000011',
          name: '서초점',
          storeTypeCode: 'DIRECT',
          storeStatusCode: 'OPERATING',
          bpCodeId: 3,
          phone: null,
          address: '서울특별시 서초구 서초대로 1',
          createdAt: new Date('2026-10-01T00:00:00Z'),
          bpCode: {
            stores: [{ businessProfile: { bizTradeName: '모리커피' } }],
          },
          businessProfile: { bizRegistrationNumber: '1234567890' },
          imageFiles: [],
        },
      ]);
      prisma.store.count.mockResolvedValue(1);
      prisma.staffMember.groupBy.mockResolvedValue([
        { storeId: 11, _count: { _all: 4 } },
      ]);

      await expect(
        service.list(BM, OWN_BP, { page: 2, pageSize: 20 }),
      ).resolves.toEqual({
        items: [
          {
            storeId: 11,
            storeCode: 'ST000011',
            name: '서초점',
            storeTypeCode: 'DIRECT',
            storeStatusCode: 'OPERATING',
            bpCodeId: 3,
            bpTradeName: '모리커피',
            bizRegistrationNumber: '1234567890',
            phone: null,
            region: '서울특별시 서초구',
            staffCount: 4,
            imageUrl: null,
            createdAt: new Date('2026-10-01T00:00:00Z'),
          },
        ],
        total: 1,
      });

      const args = prisma.store.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        AND: [
          { isDeleted: false, isHq: false, bpCodeId: 3 },
          {
            storeStatusCode: { in: ['NOT_OPERATING', 'OPERATING'] },
            storeTypeCode: { in: ['DIRECT', 'FRANCHISE'] },
          },
        ],
      });
      expect(args.orderBy).toEqual([
        { createdAt: 'desc' },
        { storeId: 'desc' },
      ]);
      expect(args.skip).toBe(20);
      expect(args.take).toBe(20);
      expect(prisma.store.count.mock.calls[0][0]).toEqual({
        where: args.where,
      });
      // 재직 직원 — 퇴직하지 않았고 체결 완료 근로계약이 있는 레코드. 체결 완료가 없으면 세지 않는다(WHALEERP-138)
      expect(prisma.staffMember.groupBy.mock.calls[0][0].where).toEqual({
        storeId: { in: [11] },
        employmentStatus: 'EMPLOYED',
        // 체결을 거친 계약 — 하루 배치가 종료일 지난 체결 완료를 종료로 바꿔도 계속 일하는 직원을 센다(api #150 리뷰)
        contracts: { some: SIGNED_ONCE },
      });
    });

    it('일부 점포 계정은 매핑된 점포만 본다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(FM, {
          bpCodeId: 3,
          isAllStores: false,
          roleTypeCode: 'FM',
          bpCode: { isPlatform: false },
        }),
      );
      await service.list(FM, OWN_BP, { page: 1, pageSize: 20 });
      expect(prisma.store.findMany.mock.calls[0][0].where.AND[0]).toEqual({
        isDeleted: false,
        isHq: false,
        bpCodeId: 3,
        adminMappings: { some: { adminAccountId: 9, isDeleted: false } },
      });
    });

    it('플랫폼 계정이 상단에서 BP 를 고르면 그 BP 의 점포만 본다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
      await service.list(PM, PICKED_BP, { page: 1, pageSize: 20 });
      expect(prisma.store.findMany.mock.calls[0][0].where.AND[0]).toEqual({
        isDeleted: false,
        isHq: false,
        bpCodeId: 8,
      });
    });

    it('일부 점포만 맡은 플랫폼 계정도 고른 BP 의 모든 점포를 본다 — 매핑으로 거르지 않는다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue({
        ...platformAccount(),
        isAllStores: false,
      });
      await service.list(PM, PICKED_BP, { page: 1, pageSize: 20 });
      expect(prisma.store.findMany.mock.calls[0][0].where.AND[0]).toEqual({
        isDeleted: false,
        isHq: false,
        bpCodeId: 8,
      });
    });

    it('플랫폼 계정이 BP 를 고르지 않고(헤더 없음) 부르면 400 이고 점포를 읽지 않는다 — BP 권한 그룹과 같다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
      await expect(
        service.list(PM, PLATFORM_NO_HEADER, { page: 1, pageSize: 20 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.store.findMany).not.toHaveBeenCalled();
    });

    it('플랫폼 계정의 검색 조건은 고른 BP 안에서 그대로 건다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
      await service.list(PM, PICKED_BP, {
        page: 1,
        pageSize: 20,
        storeIds: [11, 12],
        keyword: '서초',
        bizRegistrationNumber: '12345',
        statuses: ['CLOSED'],
        storeTypes: ['FRANCHISE'],
      });
      expect(prisma.store.findMany.mock.calls[0][0].where).toEqual({
        AND: [
          { isDeleted: false, isHq: false, bpCodeId: 8 },
          {
            storeStatusCode: { in: ['CLOSED'] },
            storeTypeCode: { in: ['FRANCHISE'] },
            storeId: { in: [11, 12] },
            OR: [
              { name: { contains: '서초', mode: 'insensitive' } },
              { storeCode: { contains: '서초', mode: 'insensitive' } },
            ],
            businessProfile: {
              is: { bizRegistrationNumber: { contains: '12345' } },
            },
          },
        ],
      });
    });

    it('소속 BP 의 is_platform 을 함께 읽는다 — 권한 유형만으로 플랫폼 계정을 가리지 않는다', async () => {
      await service.list(BM, OWN_BP, { page: 1, pageSize: 20 });
      expect(prisma.adminAccount.findFirst.mock.calls[0][0].select).toEqual({
        adminAccountId: true,
        roleGroupId: true,
        bpCodeId: true,
        isAllStores: true,
        roleTypeCode: true,
        bpCode: { select: { isPlatform: true } },
      });
    });

    it('고객 BP 소속 PM 은 플랫폼 계정이 아니다 — 자기 BP 의 점포만 본다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(PM, {
          bpCodeId: 3,
          isAllStores: true,
          roleTypeCode: 'PM',
          bpCode: { isPlatform: false },
        }),
      );
      await service.list(PM, OWN_BP, { page: 1, pageSize: 20 });
      expect(prisma.store.findMany.mock.calls[0][0].where.AND[0]).toEqual({
        isDeleted: false,
        isHq: false,
        bpCodeId: 3,
      });
    });

    it('고객 BP 소속 PA 가 일부 점포 계정이면 매핑된 점포만 본다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(PM, {
          bpCodeId: 3,
          isAllStores: false,
          roleTypeCode: 'PA',
          bpCode: { isPlatform: false },
        }),
      );
      await service.list(PM, OWN_BP, { page: 1, pageSize: 20 });
      expect(prisma.store.findMany.mock.calls[0][0].where.AND[0]).toEqual({
        isDeleted: false,
        isHq: false,
        bpCodeId: 3,
        adminMappings: { some: { adminAccountId: 1, isDeleted: false } },
      });
    });

    it('검색어의 % · _ · \\ 는 와일드카드가 아니라 글자로 찾는다 — _ 하나로 모든 점포가 나오지 않게', async () => {
      await service.list(BM, OWN_BP, {
        page: 1,
        pageSize: 20,
        keyword: '50%_A\\',
      });
      const escaped = '50\\%\\_A\\\\';
      expect(prisma.store.findMany.mock.calls[0][0].where.AND[1].OR).toEqual([
        { name: { contains: escaped, mode: 'insensitive' } },
        { storeCode: { contains: escaped, mode: 'insensitive' } },
      ]);
    });

    it('사용 중인 관리자 계정이 아니면 403', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(null);
      await expect(
        service.list(BM, OWN_BP, { page: 1, pageSize: 20 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('플랫폼 계정의 대상 BP', () => {
    const verification = {
      bizRegistrationNumber: '1234567890',
      ceoName: '김대표',
      openDate: '2020-03-02',
    };
    const image = {
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      size: 4,
      originalname: 'a.jpg',
      mimetype: 'image/jpeg',
    };

    // 헤더가 없으면 가드는 소속 BP(플랫폼 BP)를 정한다 — 플랫폼 BP 의 점포는 없으니 고르라고 답한다(BP 권한 그룹과 같다).
    it.each([
      [
        'list',
        (s: StoreManagementService) =>
          s.list(PM, PLATFORM_NO_HEADER, { page: 1, pageSize: 20 }),
      ],
      [
        'excelCount',
        (s: StoreManagementService) => s.excelCount(PM, PLATFORM_NO_HEADER, {}),
      ],
      [
        'detail',
        (s: StoreManagementService) => s.detail(PM, PLATFORM_NO_HEADER, 11),
      ],
      [
        'histories',
        (s: StoreManagementService) =>
          s.histories(PM, PLATFORM_NO_HEADER, 11, { page: 1, pageSize: 10 }),
      ],
      [
        'transitionCheck',
        (s: StoreManagementService) =>
          s.transitionCheck(PM, PLATFORM_NO_HEADER, 11),
      ],
      [
        'create',
        (s: StoreManagementService) =>
          s.create(PM, PLATFORM_NO_HEADER, {
            ...updateDto(),
            storeTypeCode: 'DIRECT',
            bpCodeId: 8,
          }),
      ],
      [
        'update',
        (s: StoreManagementService) =>
          s.update(PM, PLATFORM_NO_HEADER, 11, updateDto()),
      ],
      [
        'remove',
        (s: StoreManagementService) => s.remove(PM, PLATFORM_NO_HEADER, 11),
      ],
      [
        'verifyBusiness',
        (s: StoreManagementService) =>
          s.verifyBusiness(PM, PLATFORM_NO_HEADER, verification),
      ],
      [
        'putImage',
        (s: StoreManagementService) =>
          s.putImage(PM, PLATFORM_NO_HEADER, 11, image as never),
      ],
      [
        'removeImage',
        (s: StoreManagementService) =>
          s.removeImage(PM, PLATFORM_NO_HEADER, 11),
      ],
    ])(
      '%s 는 BP 를 고르지 않은 플랫폼 계정에게 400 — 점포를 읽지 않는다',
      async (_, call) => {
        prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
        await expect(call(service)).rejects.toMatchObject({
          constructor: BadRequestException,
          message: '점포를 볼 BP 를 골라 주세요.',
        });
        expect(prisma.store.findFirst).not.toHaveBeenCalled();
        expect(prisma.store.findMany).not.toHaveBeenCalled();
        expect(prisma.store.count).not.toHaveBeenCalled();
        // 판정이 맨 앞이다 — 국세청 할당량 · 저장소 · BP 조회를 쓰기 전에 막는다
        expect(verifier!.verify).not.toHaveBeenCalled();
        expect(storage!.put).not.toHaveBeenCalled();
        expect(prisma.bpCode.findFirst).not.toHaveBeenCalled();
      },
    );
  });

  describe('detail', () => {
    it('범위 밖이거나 지운 점포는 404', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await expect(service.detail(BM, OWN_BP, 11)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.store.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ isDeleted: false, isHq: false, bpCodeId: 3 }, { storeId: 11 }],
      });
    });

    it('플랫폼 계정은 상단에서 고른 BP 밖의 점포를 ID 로도 보지 못한다 — 404', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
      prisma.store.findFirst.mockResolvedValue(null);
      await expect(service.detail(PM, PICKED_BP, 99)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.store.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ isDeleted: false, isHq: false, bpCodeId: 8 }, { storeId: 99 }],
      });
    });

    it('고객 BP 소속 PM 은 다른 BP 의 점포를 ID 로도 보지 못한다 — 자기 BP 로 거른다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(PM, {
          bpCodeId: 3,
          isAllStores: true,
          roleTypeCode: 'PM',
          bpCode: { isPlatform: false },
        }),
      );
      prisma.store.findFirst.mockResolvedValue(null);
      await expect(service.detail(PM, OWN_BP, 99)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.store.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ isDeleted: false, isHq: false, bpCodeId: 3 }, { storeId: 99 }],
      });
    });

    it('좌표는 숫자로, 사업자정보와 전환 가능 여부를 함께 준다', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          floors: [
            {
              storeFloorId: 5,
              floorTypeCode: 'GROUND',
              floorNumber: 1,
              floorAreaPyeong: new Prisma.Decimal('18.0'),
              floorAreaSqm: null,
              seatCount: 24,
            },
          ],
        }),
      );
      prisma.staffMember.groupBy.mockResolvedValue([
        { storeId: 11, _count: { _all: 2 } },
      ]);
      const detail = await service.detail(BM, OWN_BP, 11);
      expect(detail).toMatchObject({
        storeCode: 'ST000011',
        latitude: 37.491234,
        longitude: 127.012345,
        bpAccountStatusCode: 'ACTIVE',
        staffCount: 2,
        createdByName: '김본사',
        updatedByName: null,
        floors: [
          {
            storeFloorId: 5,
            floorTypeCode: 'GROUND',
            floorNumber: 1,
            floorAreaPyeong: 18,
            floorAreaSqm: null,
            seatCount: 24,
          },
        ],
        business: { isVerified: false, bizRegistrationNumber: null },
        transitions: {
          missingForOperation: ['BUSINESS_VERIFICATION'],
          inProgressContractCount: 0,
          canClose: true,
          canDelete: true,
          isSubscriptionChecked: false,
          closing: closingCheck(),
        },
      });
      expect(closings.check).toHaveBeenCalledWith(prisma, [11]);
      expect(prisma.contract.count.mock.calls[0][0]).toEqual({
        where: {
          storeId: 11,
          status: {
            in: [
              'DRAFT',
              'PENDING_SEND',
              'PENDING_SIGNATURE',
              'CORRECTION_REQUESTED',
              'SIGNED',
            ],
          },
        },
      });
    });

    it('소속 BP 가 미사용이면 운영 · 폐점 · 삭제를 할 수 없다고 준다', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          bpCode: {
            bpCode: 'BP000003',
            stores: [{ businessProfile: { bizTradeName: '모리커피' } }],
            accountStatusCode: 'INACTIVE',
          },
        }),
      );
      const { transitions } = await service.detail(BM, OWN_BP, 11);
      expect(transitions).toMatchObject({
        canClose: false,
        canDelete: false,
      });
      expect(transitions.missingForOperation).toContain('BP_INACTIVE');
    });
  });

  describe('create', () => {
    const dto: CreateStoreDto = {
      storeTypeCode: 'DIRECT',
      name: '서초점',
      isLocationApplied: true,
      floors: [],
      business: {},
      businessHours: [],
      breakTimes: {},
      amenities: [],
    };

    it('가맹 역할은 권한과 상관없이 403 이고 아무것도 쓰지 않는다', async () => {
      await expect(service.create(FM, OWN_BP, dto)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.store.create).not.toHaveBeenCalled();
    });

    it('점포코드를 마지막 코드(지운 것 포함) 다음으로 잠근 채 채번하고, 늘 미운영으로 만든다', async () => {
      prisma.store.findFirst.mockResolvedValue({ storeCode: 'ST000042' });
      await expect(service.create(BM, OWN_BP, dto)).resolves.toEqual({
        storeId: 50,
        storeCode: 'ST000043',
      });
      expect(prisma.store.findFirst.mock.calls[0][0]).toEqual({
        orderBy: { storeCode: 'desc' },
        select: { storeCode: true },
      });
      expect(tx.$executeRaw).toHaveBeenCalled();
      expect(prisma.store.create.mock.calls[0][0].data).toMatchObject({
        storeCode: 'ST000043',
        bpCodeId: 3,
        storeTypeCode: 'DIRECT',
        name: '서초점',
        storeStatusCode: 'NOT_OPERATING',
        createdBy: 7,
      });
      expect(historyRows()).toEqual([
        {
          storeId: 50,
          field: '등록',
          beforeValue: null,
          afterValue: '서초점',
          changedBy: 7,
          retainEndDate: expect.any(Date),
        },
      ]);
    });

    it('표준 상품 리스트를 기본 리스트로 건다 — 상품 잠금은 모든 BP 가 줄을 서는 점포코드 잠금보다 먼저', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(BM, OWN_BP, dto);
      expect(
        prisma.productListSchedule.createManyAndReturn,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              storeId: 50,
              productListId: 9,
              listRole: 'DEFAULT',
              createdBy: BM,
            }),
          ],
        }),
      );
      // 점포를 만들 때의 기본 줄도 등록 이력에 기록한다
      expect(prisma.productListScheduleHistory.createMany).toHaveBeenCalledWith(
        {
          data: [
            expect.objectContaining({
              productListScheduleId: 70,
              changeType: 'CREATE',
              storeId: 50,
              productListId: 9,
              createdBy: BM,
            }),
          ],
        },
      );
      const locks = tx.$executeRaw.mock.calls.map((call) =>
        call.flat().join(' '),
      );
      const product = locks.findIndex((l) => l.includes('products:'));
      expect(product).toBeGreaterThanOrEqual(0);
      expect(product).toBeLessThan(
        locks.findIndex((l) => l.includes('stores:store_code')),
      );
    });

    it('첫 점포는 ST000001', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await expect(service.create(BM, OWN_BP, dto)).resolves.toMatchObject({
        storeCode: 'ST000001',
      });
    });

    it('전체 점포 계정이 아니면 등록한 사람을 그 점포에 매핑한다 — 자기가 만든 점포를 보게', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(BM, {
          bpCodeId: 3,
          isAllStores: false,
          roleTypeCode: 'BA',
          bpCode: { isPlatform: false },
        }),
      );
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(BM, OWN_BP, dto);
      expect(prisma.adminStoreMapping.create).toHaveBeenCalledWith({
        data: { adminAccountId: 7, storeId: 50, createdBy: 7 },
      });
    });

    it('담당 점포를 더하면 등록자 계정의 수정자(@updatedAt)를 올린다 — 열어 둔 관리자 수정 화면의 저장이 409 가 되게', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(BM, {
          bpCodeId: 3,
          isAllStores: false,
          roleTypeCode: 'BA',
          bpCode: { isPlatform: false },
        }),
      );
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(BM, OWN_BP, dto);
      expect(prisma.adminAccount.update).toHaveBeenCalledWith({
        where: { adminAccountId: 7 },
        data: { updatedBy: 7 },
      });
    });

    it('전체 점포 계정은 매핑을 만들지 않으니 계정도 고치지 않는다', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(BM, OWN_BP, dto);
      expect(prisma.adminStoreMapping.create).not.toHaveBeenCalled();
      expect(prisma.adminAccount.update).not.toHaveBeenCalled();
    });

    it('층별 정보와 직접 넣은 사업자정보를 함께 저장한다', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(BM, OWN_BP, {
        ...dto,
        floors: [{ floorTypeCode: 'GROUND', floorNumber: 1, seatCount: 10 }],
        business: { tradeName: '모리', category: '음식점업' },
      });
      expect(prisma.storeFloor.createMany.mock.calls[0][0].data).toEqual([
        {
          storeId: 50,
          floorTypeCode: 'GROUND',
          floorNumber: 1,
          floorAreaPyeong: null,
          floorAreaSqm: null,
          seatCount: 10,
          createdBy: 7,
        },
      ]);
      expect(
        prisma.storeBusinessProfile.create.mock.calls[0][0].data,
      ).toMatchObject({
        storeId: 50,
        bizTradeName: '모리',
        bizCategory: '음식점업',
        bizRegistrationNumber: null,
        createdBy: 7,
      });
    });

    it('플랫폼 계정은 상단에서 고른 고객 BP 에 만든다 — 본문의 같은 BP 는 받아 준다(front 가 아직 보낸다)', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(PM, PICKED_BP, { ...dto, bpCodeId: 8 });
      expect(prisma.bpCode.findFirst.mock.calls[0][0].where).toEqual({
        bpCodeId: 8,
        isDeleted: false,
        isPlatform: false,
      });
      expect(prisma.store.create.mock.calls[0][0].data.bpCodeId).toBe(8);
      expect(prisma.adminStoreMapping.create).not.toHaveBeenCalled();
    });

    it('플랫폼 계정이 본문에 BP 를 보내지 않아도 상단에서 고른 BP 에 만든다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(PM, PICKED_BP, dto);
      expect(prisma.store.create.mock.calls[0][0].data.bpCodeId).toBe(8);
    });

    it('플랫폼 계정이 상단에서 고른 BP 와 다른 BP 를 보내면 400', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
      // 같은 400 인 「BP 를 골라 주세요」 · 「없는 BP 입니다.」와 가르려고 문구까지 본다
      await expect(
        service.create(PM, PICKED_BP, { ...dto, bpCodeId: 9 }),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message: '다른 BP 에 점포를 등록할 수 없습니다.',
      });
      expect(prisma.store.create).not.toHaveBeenCalled();
    });

    it('일부 점포만 맡은 플랫폼 계정이 등록해도 매핑을 만들지 않는다 — 고객 BP 점포에 플랫폼 계정을 걸지 않는다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue({
        ...platformAccount(),
        isAllStores: false,
      });
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(PM, PICKED_BP, dto);
      expect(prisma.store.create.mock.calls[0][0].data.bpCodeId).toBe(8);
      expect(prisma.adminStoreMapping.create).not.toHaveBeenCalled();
    });

    it('플랫폼 계정이 고른 BP 가 미사용이면 등록은 409', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(platformAccount());
      prisma.bpCode.findFirst.mockResolvedValue({
        accountStatusCode: 'INACTIVE',
      });
      await expect(service.create(PM, PICKED_BP, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.bpCode.findFirst.mock.calls[0][0].where.bpCodeId).toBe(8);
      expect(prisma.store.create).not.toHaveBeenCalled();
    });

    it('고객 BP 소속 PM 은 다른 BP 에 등록하지 못한다 — 400', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(PM, {
          bpCodeId: 3,
          isAllStores: true,
          roleTypeCode: 'PM',
          bpCode: { isPlatform: false },
        }),
      );
      await expect(
        service.create(PM, OWN_BP, { ...dto, bpCodeId: 8 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.store.create).not.toHaveBeenCalled();
    });

    it('고객 BP 소속 PM 은 BP 를 고르지 않아도 자기 BP 에 등록한다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(PM, {
          bpCodeId: 3,
          isAllStores: true,
          roleTypeCode: 'PM',
          bpCode: { isPlatform: false },
        }),
      );
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(PM, OWN_BP, dto);
      expect(prisma.store.create.mock.calls[0][0].data.bpCodeId).toBe(3);
    });

    it('BP 쪽 계정이 다른 BP 를 보내면 400', async () => {
      await expect(
        service.create(BM, OWN_BP, { ...dto, bpCodeId: 8 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('소속 BP 가 미사용이면 409', async () => {
      prisma.bpCode.findFirst.mockResolvedValue({
        accountStatusCode: 'INACTIVE',
      });
      await expect(service.create(BM, OWN_BP, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.store.create).not.toHaveBeenCalled();
    });

    describe('사업자 인증', () => {
      const withIdentity: CreateStoreDto = {
        ...dto,
        businessVerification: {
          bizRegistrationNumber: '1234567890',
          ceoName: '김대표',
          openDate: '2020-03-02',
        },
      };

      it('미운영 · 운영 점포가 쓰는 번호면 국세청에 묻기 전에 409', async () => {
        prisma.storeBusinessProfile.count.mockResolvedValue(1);
        await expect(
          service.create(BM, OWN_BP, withIdentity),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(verifier!.verify).not.toHaveBeenCalled();
        expect(prisma.storeBusinessProfile.count.mock.calls[0][0]).toEqual({
          where: {
            bizRegistrationNumber: '1234567890',
            store: {
              isDeleted: false,
              storeStatusCode: { in: ['NOT_OPERATING', 'OPERATING'] },
              NOT: { isHq: true, bpCodeId: 3 },
              bpCode: { isPlatform: false },
            },
          },
        });
      });

      it('다른 BP(의 본사)가 쓰는 번호면 국세청에 묻기 전에 409 — 소속 BP 의 본사는 뺀다', async () => {
        // BP 번호는 본사 점포 사업자정보에 있다 — 다른 BP 의 본사도 같은 점포 사업자정보 건수로 걸린다
        prisma.storeBusinessProfile.count.mockResolvedValue(1);
        await expect(service.create(BM, OWN_BP, withIdentity)).rejects.toThrow(
          new ConflictException('이미 등록된 사업자등록번호입니다.'),
        );
        expect(verifier!.verify).not.toHaveBeenCalled();
        expect(
          prisma.storeBusinessProfile.count.mock.calls[0][0].where.store.NOT,
        ).toEqual({ isHq: true, bpCodeId: 3 });
      });

      it('플랫폼이 등록하면 탭 BP 를 소속 BP 로 빼고 본다', async () => {
        prisma.adminAccount.findFirst.mockResolvedValue(
          account(PM, {
            roleTypeCode: 'PM',
            bpCodeId: 1,
            bpCode: { isPlatform: true },
          }),
        );
        prisma.store.findFirst.mockResolvedValue(null);
        await service.create(PM, PICKED_BP, withIdentity);
        expect(
          prisma.storeBusinessProfile.count.mock.calls[0][0].where.store.NOT,
        ).toEqual({ isHq: true, bpCodeId: 8 });
      });

      it('잠그고 다시 볼 때도 다른 BP 의 본사 번호를 본다', async () => {
        prisma.store.findFirst.mockResolvedValue(null);
        tx.storeBusinessProfile.count.mockResolvedValue(1);
        await expect(
          service.create(BM, OWN_BP, withIdentity),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.store.create).not.toHaveBeenCalled();
        // 잠근 뒤 다시 셀 때도 소속 BP 의 본사만 뺀다
        expect(
          tx.storeBusinessProfile.count.mock.calls[0][0].where.store.NOT,
        ).toEqual({ isHq: true, bpCodeId: 3 });
      });

      it('국세청 정보와 맞지 않으면 400', async () => {
        verifier!.verify.mockResolvedValue(false);
        await expect(
          service.create(BM, OWN_BP, withIdentity),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.store.create).not.toHaveBeenCalled();
      });

      it('연동이 없거나 실패하면 503', async () => {
        verifier!.verify.mockRejectedValue(new Error('timeout'));
        await expect(
          service.create(BM, OWN_BP, withIdentity),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
        verifier = null;
        await build();
        await expect(
          service.create(BM, OWN_BP, withIdentity),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(prisma.store.create).not.toHaveBeenCalled();
      });

      it('맞으면 번호 · 대표자명 · 개업일자 · 인증일시를 저장하고, 잠근 뒤 중복을 다시 본다', async () => {
        prisma.store.findFirst.mockResolvedValue(null);
        await service.create(BM, OWN_BP, withIdentity);
        expect(verifier!.verify).toHaveBeenCalledWith({
          bizRegistrationNumber: '1234567890',
          ceoName: '김대표',
          openDate: new Date('2020-03-02T00:00:00Z'),
        });
        expect(prisma.storeBusinessProfile.count).toHaveBeenCalledTimes(1);
        expect(tx.storeBusinessProfile.count).toHaveBeenCalledTimes(1);
        // 이 번호로 잠근 뒤에 다시 센다 — 점포코드 잠금만으로는 이 테스트가 통과하지 않는다.
        const lockCall = tx.$executeRaw.mock.calls.findIndex((call) =>
          call.slice(1).includes('stores:biz:1234567890'),
        );
        expect(lockCall).toBeGreaterThanOrEqual(0);
        const lockedAt: number =
          tx.$executeRaw.mock.invocationCallOrder[lockCall];
        const recountedAt: number =
          tx.storeBusinessProfile.count.mock.invocationCallOrder[0];
        expect(lockedAt).toBeLessThan(recountedAt);
        expect(
          prisma.storeBusinessProfile.create.mock.calls[0][0].data,
        ).toMatchObject({
          bizRegistrationNumber: '1234567890',
          bizCeoName: '김대표',
          bizOpenDate: new Date('2020-03-02T00:00:00Z'),
          bizVerifiedAt: expect.any(Date),
        });
      });

      it('잠그고 다시 보니 그 사이 다른 점포가 번호를 가져갔으면 409', async () => {
        tx.storeBusinessProfile.count.mockResolvedValue(1);
        await expect(
          service.create(BM, OWN_BP, withIdentity),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.store.create).not.toHaveBeenCalled();
      });
    });
  });

  describe('update', () => {
    it('최초 인증은 부르는 사람이 아니라 그 점포의 소속 BP 의 본사를 빼고 번호를 본다 — 다른 BP 의 본사와 겹치면 409', async () => {
      // 플랫폼 관리자(소속 BP 1)가 BP 3 의 점포를 고친다
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(PM, {
          roleTypeCode: 'PM',
          bpCodeId: 1,
          bpCode: { isPlatform: true },
        }),
      );
      prisma.storeBusinessProfile.count.mockResolvedValue(1);
      await expect(
        service.update(
          PM,
          PICKED_BP,
          11,
          updateDto({
            businessVerification: {
              bizRegistrationNumber: '1234567890',
              ceoName: '김대표',
              openDate: '2020-03-02',
            },
          }),
        ),
      ).rejects.toThrow(
        new ConflictException('이미 등록된 사업자등록번호입니다.'),
      );
      expect(
        prisma.storeBusinessProfile.count.mock.calls[0][0].where,
      ).toMatchObject({
        storeId: { not: 11 },
        store: { NOT: { isHq: true, bpCodeId: 3 } },
      });
      expect(verifier!.verify).not.toHaveBeenCalled();
    });

    it('폐점한 점포는 409', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({ storeStatusCode: 'CLOSED' }),
      );
      await expect(
        service.update(BM, OWN_BP, 11, updateDto({ storeStatus: 'CLOSED' })),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.store.updateMany).not.toHaveBeenCalled();
    });

    it('소속 BP 가 미사용이면 409', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          bpCode: {
            bpCode: 'BP000003',
            stores: [{ businessProfile: { bizTradeName: '모리커피' } }],
            accountStatusCode: 'INACTIVE',
          },
        }),
      );
      await expect(
        service.update(BM, OWN_BP, 11, updateDto()),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('범위 밖 점포는 404', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await expect(
        service.update(BM, OWN_BP, 11, updateDto()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('운영에서 미운영으로는 되돌리지 못한다 — 400', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          storeStatusCode: 'OPERATING',
          businessProfile: { bizRegistrationNumber: '1234567890' },
        }),
      );
      await expect(
        service.update(BM, OWN_BP, 11, updateDto()),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('운영은 인증과 좌표가 있어야 한다 — 모자라면 400', async () => {
      await expect(
        service.update(
          BM,
          OWN_BP,
          11,
          updateDto({
            storeStatus: 'OPERATING',
            latitude: null,
            longitude: null,
          }),
        ),
      ).rejects.toThrow(/사업자정보 인증.*좌표/);
    });

    it('운영 점포에서 좌표를 지우고 저장하는 것도 막는다', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          storeStatusCode: 'OPERATING',
          businessProfile: { bizRegistrationNumber: '1234567890' },
        }),
      );
      await expect(
        service.update(
          BM,
          OWN_BP,
          11,
          updateDto({
            storeStatus: 'OPERATING',
            latitude: null,
            longitude: null,
          }),
        ),
      ).rejects.toThrow('운영 중인 점포의 좌표는 지울 수 없습니다.');
    });

    // 진위확인 연동이 없어 인증을 채울 수 없다 — 이미 운영 중인 점포(공용 DB 11곳)는 그대로 고칠 수 있어야 한다.
    it('사업자번호가 없는 운영 점포도 다른 칸은 고칠 수 있다 — 운영 조건은 운영으로 바꿀 때만 본다', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({ storeStatusCode: 'OPERATING', businessProfile: null }),
      );
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ storeStatus: 'OPERATING', phone: '0298765432' }),
      );
      expect(prisma.store.updateMany).toHaveBeenCalled();
      expect(verifier!.verify).not.toHaveBeenCalled();
    });

    it('좌표가 없던 운영 점포도 좌표 없이 저장할 수 있다', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          storeStatusCode: 'OPERATING',
          latitude: null,
          longitude: null,
          businessProfile: null,
        }),
      );
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          storeStatus: 'OPERATING',
          name: '새 이름',
          latitude: null,
          longitude: null,
        }),
      );
      expect(prisma.store.updateMany).toHaveBeenCalled();
    });

    it('인증된 미운영 점포는 운영으로 바꾸고 이력을 남긴다', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({ businessProfile: { bizRegistrationNumber: '1234567890' } }),
      );
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ storeStatus: 'OPERATING' }),
      );
      const args = prisma.store.updateMany.mock.calls[0][0];
      expect(args.where).toEqual({
        storeId: 11,
        isDeleted: false,
        storeStatusCode: 'NOT_OPERATING',
        updatedAt: {
          gte: new Date(UPDATED_AT),
          lt: new Date(new Date(UPDATED_AT).getTime() + 1),
        },
      });
      expect(args.data).toMatchObject({
        storeStatusCode: 'OPERATING',
        updatedBy: 7,
      });
      expect(args.data.closedDate).toBeUndefined();
      expect(historyRows()).toEqual([
        expect.objectContaining({
          field: '점포상태',
          beforeValue: '미운영',
          afterValue: '운영',
        }),
      ]);
    });

    it('진행 중인 근로계약이 있어도 폐점한다 — 폐점은 계약을 세지 않고, 대기 계약은 폐점 서비스가 닫는다', async () => {
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ storeStatus: 'CLOSED' }),
      );
      expect(closings.close).toHaveBeenCalledWith(tx, [11], BM);
      expect(prisma.contract.count).not.toHaveBeenCalled();
      expect(tx.contract.count).not.toHaveBeenCalled();
    });

    it('폐점은 같은 트랜잭션에서 칸을 먼저 저장(동시 수정 확인)한 뒤 폐점 서비스를 부르고 결과를 돌려준다', async () => {
      const result = await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ storeStatus: 'CLOSED', name: '새 이름' }),
      );
      expect(result).toEqual({ closing: CLOSING_RESULT });
      expect(firstCall(prisma.store.updateMany)).toBeLessThan(
        firstCall(closings.close),
      );
      // 상태 · 폐점일 · 점포상태 이력은 폐점 서비스가 쓴다 — 여기서 쓰면 겹친다
      const args = prisma.store.updateMany.mock.calls[0][0];
      expect(args.where.storeStatusCode).toBe('NOT_OPERATING');
      expect(args.data.storeStatusCode).toBeUndefined();
      expect(args.data.closedDate).toBeUndefined();
      expect(args.data.name).toBe('새 이름');
      expect(historyRows().map((h) => h.field)).toEqual(['점포명']);
    });

    it('폐점 트랜잭션은 제한 시간을 늘린다', async () => {
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ storeStatus: 'CLOSED' }),
      );
      expect(prisma.$transaction.mock.calls[0][1]).toEqual({
        timeout: STORE_CLOSING_TRANSACTION_TIMEOUT_MS,
      });
    });

    it('폐점 서비스가 실패하면(열린 출근 409) 그대로 던진다', async () => {
      const error = new ConflictException({ code: 'OPEN_CHECK_IN' });
      closings.close.mockRejectedValue(error);
      await expect(
        service.update(BM, OWN_BP, 11, updateDto({ storeStatus: 'CLOSED' })),
      ).rejects.toBe(error);
    });

    it('폐점 중 교착(40P01)이면 한 번 다시 한다', async () => {
      closings.close
        .mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('deadlock', {
            code: 'P2034',
            clientVersion: 'test',
          }),
        )
        .mockResolvedValueOnce(CLOSING_RESULT);
      await expect(
        service.update(BM, OWN_BP, 11, updateDto({ storeStatus: 'CLOSED' })),
      ).resolves.toEqual({ closing: CLOSING_RESULT });
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it('교착으로 다시 할 때 칸 저장(동시 수정 확인)부터 다시 하고, 국세청 확인은 트랜잭션 밖에서 한 번만 한다', async () => {
      closings.close
        .mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('deadlock', {
            code: 'P2034',
            clientVersion: 'test',
          }),
        )
        .mockResolvedValueOnce(CLOSING_RESULT);
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          storeStatus: 'CLOSED',
          businessVerification: {
            bizRegistrationNumber: '1234567890',
            ceoName: '김대표',
            openDate: '2020-03-02',
          },
        }),
      );
      expect(prisma.store.updateMany).toHaveBeenCalledTimes(2);
      expect(closings.close).toHaveBeenCalledTimes(2);
      expect(verifier!.verify).toHaveBeenCalledTimes(1);
    });

    it('폐점이 아닌 수정은 교착이어도 다시 하지 않는다', async () => {
      const deadlock = new Prisma.PrismaClientKnownRequestError('deadlock', {
        code: 'P2034',
        clientVersion: 'test',
      });
      prisma.store.updateMany.mockRejectedValueOnce(deadlock);
      await expect(
        service.update(BM, OWN_BP, 11, updateDto({ name: '새 이름' })),
      ).rejects.toBe(deadlock);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('폐점이 아니면 폐점 서비스를 부르지 않고 closing 은 null', async () => {
      const result = await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ name: '새 이름' }),
      );
      expect(result).toEqual({ closing: null });
      expect(closings.close).not.toHaveBeenCalled();
      expect(prisma.$transaction.mock.calls[0][1]).toBeUndefined();
    });

    it('그 사이 다른 사람이 고쳤으면 409', async () => {
      prisma.store.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.update(BM, OWN_BP, 11, updateDto({ name: '새 이름' })),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.storeChangeHistory.createMany).not.toHaveBeenCalled();
    });

    it('바뀐 항목만 이력에 남기고, 층별 정보는 바뀌었을 때만 갈아 끼운다', async () => {
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          name: '서초 2호점',
          phone: null,
          isLocationApplied: false,
        }),
      );
      expect(
        historyRows().map((h) => [h.field, h.beforeValue, h.afterValue]),
      ).toEqual([
        ['점포명', '모리커피 서초점', '서초 2호점'],
        ['점포 연락처', '0212345678', null],
        ['위치 적용 여부', '사용', '미사용'],
      ]);
      expect(prisma.storeFloor.updateMany).not.toHaveBeenCalled();
      expect(prisma.storeBusinessProfile.upsert).not.toHaveBeenCalled();

      prisma.storeChangeHistory.createMany.mockClear();
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ floors: [{ floorTypeCode: 'GROUND', floorNumber: 2 }] }),
      );
      expect(prisma.storeFloor.updateMany).toHaveBeenCalledWith({
        where: { storeId: 11, isDeleted: false },
        data: { isDeleted: true, updatedBy: 7 },
      });
      expect(historyRows()).toEqual([
        expect.objectContaining({
          field: '층별 정보',
          beforeValue: null,
          afterValue: '지상 2층',
        }),
      ]);
    });

    it('재인증은 번호 · 개업일자가 저장된 값과 같아야 한다 — 다르면 400', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          businessProfile: {
            bizRegistrationNumber: '1234567890',
            bizOpenDate: new Date('2020-03-02T00:00:00Z'),
            bizCeoName: '김대표',
          },
        }),
      );
      await expect(
        service.update(
          BM,
          OWN_BP,
          11,
          updateDto({
            businessVerification: {
              bizRegistrationNumber: '9999999999',
              ceoName: '이대표',
              openDate: '2020-03-02',
            },
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(verifier!.verify).not.toHaveBeenCalled();
    });

    it('재인증은 번호 중복을 다시 보지 않고, 대표자명 · 인증일시를 바꾼다', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          businessProfile: {
            bizRegistrationNumber: '1234567890',
            bizOpenDate: new Date('2020-03-02T00:00:00Z'),
            bizCeoName: '김대표',
          },
        }),
      );
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          businessVerification: {
            bizRegistrationNumber: '1234567890',
            ceoName: '이대표',
            openDate: '2020-03-02',
          },
        }),
      );
      expect(prisma.storeBusinessProfile.count).not.toHaveBeenCalled();
      expect(
        prisma.storeBusinessProfile.upsert.mock.calls[0][0].update,
      ).toMatchObject({
        bizCeoName: '이대표',
        bizVerifiedAt: expect.any(Date),
      });
      expect(historyRows()).toEqual([
        expect.objectContaining({
          field: '대표자명',
          beforeValue: '김대표',
          afterValue: '이대표',
        }),
      ]);
    });

    it('최초 인증은 자기 점포를 빼고 번호 중복을 본다', async () => {
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          businessVerification: {
            bizRegistrationNumber: '1234567890',
            ceoName: '김대표',
            openDate: '2020-03-02',
          },
        }),
      );
      expect(
        prisma.storeBusinessProfile.count.mock.calls[0][0].where.storeId,
      ).toEqual({ not: 11 });
      expect(historyRows().map((h) => h.field)).toEqual([
        '사업자등록번호',
        '대표자명',
        '개업일자',
      ]);
    });
  });

  describe('remove', () => {
    it('운영 점포는 지우지 못한다 — 409', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({ storeStatusCode: 'OPERATING' }),
      );
      await expect(service.remove(BM, OWN_BP, 11)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('진행 중인 근로계약이 있으면 409', async () => {
      prisma.contract.count.mockResolvedValue(1);
      await expect(service.remove(BM, OWN_BP, 11)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.store.updateMany).not.toHaveBeenCalled();
    });

    it('점포 행을 잠근 뒤 트랜잭션 안에서 계약을 다시 센다 — 그사이 생긴 계약이 있으면 409', async () => {
      tx.contract.count.mockResolvedValue(1);
      await expect(service.remove(BM, OWN_BP, 11)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(tx.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
      expect(prisma.store.updateMany).not.toHaveBeenCalled();
    });

    it('미운영 점포를 지움 표시하고 삭제 이력을 남긴다', async () => {
      await service.remove(BM, OWN_BP, 11);
      expect(prisma.store.updateMany).toHaveBeenCalledWith({
        where: {
          storeId: 11,
          isDeleted: false,
          storeStatusCode: 'NOT_OPERATING',
        },
        data: { isDeleted: true, updatedBy: 7 },
      });
      expect(prisma.contractTemplate.deleteMany).toHaveBeenCalledWith({
        where: { storeId: 11 },
      });
      expect(historyRows()).toEqual([
        expect.objectContaining({
          field: '삭제',
          beforeValue: '모리커피 서초점',
          afterValue: null,
        }),
      ]);
    });

    it('그 사이 지워지거나 상태가 바뀌었으면 409', async () => {
      prisma.store.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.remove(BM, OWN_BP, 11)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.contractTemplate.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('histories', () => {
    it('보존 기한 안의 이력을 최신순으로 쪽 나눠 준다', async () => {
      prisma.storeChangeHistory.findMany.mockResolvedValue([
        {
          changeId: 3,
          field: '점포명',
          beforeValue: 'a',
          afterValue: 'b',
          changedAt: new Date('2026-10-02T00:00:00Z'),
          changer: { name: '김본사' },
        },
      ]);
      prisma.storeChangeHistory.count.mockResolvedValue(11);
      await expect(
        service.histories(BM, OWN_BP, 11, { page: 2, pageSize: 10 }),
      ).resolves.toEqual({
        items: [
          {
            changeId: 3,
            field: '점포명',
            beforeValue: 'a',
            afterValue: 'b',
            changedAt: new Date('2026-10-02T00:00:00Z'),
            changedByName: '김본사',
          },
        ],
        total: 11,
      });
      const args = prisma.storeChangeHistory.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        storeId: 11,
        retainEndDate: { gte: expect.any(Date) },
      });
      expect(args.orderBy).toEqual([
        { changedAt: 'desc' },
        { changeId: 'desc' },
      ]);
      expect(args.skip).toBe(10);
    });
  });

  // 국세청 키 · 하루 할당량을 모든 BP 가 함께 쓴다. 인증 확인 · 등록 · 수정이 국세청을 실제로 부를 때만
  // 관리자별 한 시간 10번으로 센다 — 일반 저장은 막지 않는다(#51 ⑤ 블로커).
  describe('국세청 호출 한도', () => {
    const input = {
      bizRegistrationNumber: '1234567890',
      ceoName: '김대표',
      openDate: '2020-03-02',
    };
    let now: jest.SpyInstance;
    beforeEach(() => {
      now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    });
    afterEach(() => now.mockRestore());

    const verifyTimes = async (caller: number, times: number) => {
      for (let i = 0; i < times; i++)
        await service.verifyBusiness(caller, OWN_BP, input);
    };

    it('한 관리자는 한 시간에 10번까지 — 11번째는 429 이고 국세청에 묻지 않는다', async () => {
      await verifyTimes(BM, 10);
      await expect(
        service.verifyBusiness(BM, OWN_BP, input),
      ).rejects.toMatchObject({
        status: 429,
      });
      expect(verifier!.verify).toHaveBeenCalledTimes(10);
    });

    it('다른 관리자는 따로 세고, 한 시간이 지나면 다시 된다', async () => {
      await verifyTimes(BM, 10);
      await expect(service.verifyBusiness(PM, OWN_BP, input)).resolves.toEqual({
        result: 'VERIFIED',
      });
      now.mockReturnValue(1_000_000 + 3_600_000);
      await expect(service.verifyBusiness(BM, OWN_BP, input)).resolves.toEqual({
        result: 'VERIFIED',
      });
    });

    it('등록 · 수정 안의 인증도 같은 10번에서 센다 — 저장 경로로 한도를 돌아가지 못하게', async () => {
      await verifyTimes(BM, 10);
      // 확인한 적 없는 값이라 저장이 국세청을 새로 불러야 한다.
      await expect(
        service.update(
          BM,
          OWN_BP,
          11,
          updateDto({ businessVerification: { ...input, ceoName: '이대표' } }),
        ),
      ).rejects.toMatchObject({ status: 429 });
      expect(verifier!.verify).toHaveBeenCalledTimes(10);
    });

    it('한도를 다 써도 사업자 인증 없는 일반 저장은 된다', async () => {
      await verifyTimes(BM, 10);
      await expect(
        service.update(BM, OWN_BP, 11, updateDto()),
      ).resolves.toEqual({ closing: null });
    });

    // 화면은 「인증하기」로 한 번 묻고 저장 때 서버가 다시 묻는다. 같은 관리자가 10분 안에 일치를 받은 같은
    // 세 값이면 저장 때 다시 묻지 않는다 — 점포 하나가 호출 하나가 되게. 서버가 직접 받은 결과만 믿는다.
    it('10분 안에 같은 관리자가 일치를 받은 같은 값이면 저장 때 국세청에 다시 묻지 않는다', async () => {
      await service.verifyBusiness(BM, OWN_BP, input);
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ businessVerification: input }),
      );
      expect(verifier!.verify).toHaveBeenCalledTimes(1);
    });

    it('다른 관리자 · 다른 대표자명 · 10분이 지난 뒤 · 일치가 아니었던 값은 다시 묻는다', async () => {
      await service.verifyBusiness(BM, OWN_BP, input);
      await service.update(
        PM,
        OWN_BP,
        11,
        updateDto({ businessVerification: input }),
      );
      expect(verifier!.verify).toHaveBeenCalledTimes(2);

      await service
        .update(
          BM,
          OWN_BP,
          11,
          updateDto({ businessVerification: { ...input, ceoName: '이대표' } }),
        )
        .catch(() => undefined);
      expect(verifier!.verify).toHaveBeenCalledTimes(3);

      now.mockReturnValue(1_000_000 + 600_000);
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ businessVerification: input }),
      );
      expect(verifier!.verify).toHaveBeenCalledTimes(4);

      verifier!.verify.mockResolvedValue(false);
      await service.verifyBusiness(FM, OWN_BP, input).catch(() => undefined);
      await service
        .update(FM, OWN_BP, 11, updateDto({ businessVerification: input }))
        .catch(() => undefined);
      expect(verifier!.verify).toHaveBeenCalledTimes(6);
    });

    it('국세청에 묻지 않고 끝난 요청(번호 중복)은 세지 않는다', async () => {
      prisma.storeBusinessProfile.count.mockResolvedValue(1);
      await verifyTimes(BM, 10);
      prisma.storeBusinessProfile.count.mockResolvedValue(0);
      await expect(service.verifyBusiness(BM, OWN_BP, input)).resolves.toEqual({
        result: 'VERIFIED',
      });
    });
  });

  describe('verifyBusiness', () => {
    const input = {
      bizRegistrationNumber: '1234567890',
      ceoName: '김대표',
      openDate: '2020-03-02',
    };

    it('사용 중인 관리자 계정이 아니면 점포를 고르지 않았어도 403 — 국세청에 묻지 않는다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(null);
      await expect(
        service.verifyBusiness(BM, OWN_BP, input),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(verifier!.verify).not.toHaveBeenCalled();
    });

    it('번호가 겹치면 DUPLICATE — 국세청에 묻지 않는다', async () => {
      prisma.storeBusinessProfile.count.mockResolvedValue(1);
      await expect(service.verifyBusiness(BM, OWN_BP, input)).resolves.toEqual({
        result: 'DUPLICATE',
      });
      expect(verifier!.verify).not.toHaveBeenCalled();
    });

    it('맞으면 VERIFIED, 다르면 UNVERIFIABLE', async () => {
      await expect(service.verifyBusiness(BM, OWN_BP, input)).resolves.toEqual({
        result: 'VERIFIED',
      });
      verifier!.verify.mockResolvedValue(false);
      await expect(service.verifyBusiness(BM, OWN_BP, input)).resolves.toEqual({
        result: 'UNVERIFIABLE',
      });
    });

    it('수정 중인 점포는 범위 안이어야 하고, 그 점포를 빼고 중복을 본다', async () => {
      prisma.store.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.verifyBusiness(BM, OWN_BP, { ...input, storeId: 11 }),
      ).rejects.toBeInstanceOf(NotFoundException);

      await service.verifyBusiness(BM, OWN_BP, { ...input, storeId: 11 });
      expect(
        prisma.storeBusinessProfile.count.mock.calls[0][0].where.storeId,
      ).toEqual({ not: 11 });
    });

    it('다른 BP(의 본사)가 쓰는 번호면 DUPLICATE — BP 측은 자기 BP 의 본사를, 수정이면 그 점포의 BP 의 본사를 뺀다', async () => {
      prisma.storeBusinessProfile.count.mockResolvedValueOnce(1);
      await expect(service.verifyBusiness(BM, OWN_BP, input)).resolves.toEqual({
        result: 'DUPLICATE',
      });
      expect(verifier!.verify).not.toHaveBeenCalled();
      expect(
        prisma.storeBusinessProfile.count.mock.calls[0][0].where.store.NOT,
      ).toEqual({ isHq: true, bpCodeId: 3 });

      prisma.store.findFirst.mockResolvedValue(storeRow({ bpCodeId: 8 }));
      await service.verifyBusiness(BM, OWN_BP, { ...input, storeId: 11 });
      expect(
        prisma.storeBusinessProfile.count.mock.calls[1][0].where.store.NOT,
      ).toEqual({ isHq: true, bpCodeId: 8 });
    });

    it('플랫폼은 탭 BP 를 소속 BP 로 빼고 본다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(PM, {
          roleTypeCode: 'PM',
          bpCodeId: 1,
          bpCode: { isPlatform: true },
        }),
      );
      await service.verifyBusiness(PM, PICKED_BP, input);
      expect(
        prisma.storeBusinessProfile.count.mock.calls[0][0].where.store.NOT,
      ).toEqual({ isHq: true, bpCodeId: 8 });
    });

    it('인증 확인은 기억해 국세청을 한 번만 부르고(#51), 저장은 그 점포의 소속 BP 로 중복을 다시 봐 다른 BP 의 본사 번호를 막는다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(PM, {
          roleTypeCode: 'PM',
          bpCodeId: 1,
          bpCode: { isPlatform: true },
        }),
      );
      await service.verifyBusiness(PM, PICKED_BP, input);
      prisma.storeBusinessProfile.count.mockResolvedValue(1);
      await expect(
        service.update(
          PM,
          PICKED_BP,
          11,
          updateDto({ businessVerification: input }),
        ),
      ).rejects.toThrow(
        new ConflictException('이미 등록된 사업자등록번호입니다.'),
      );
      expect(
        prisma.storeBusinessProfile.count.mock.calls[1][0].where.store.NOT,
      ).toEqual({ isHq: true, bpCodeId: 3 });
      expect(verifier!.verify).toHaveBeenCalledTimes(1);
    });

    it('연동이 없으면 503', async () => {
      verifier = null;
      await build();
      await expect(
        service.verifyBusiness(BM, OWN_BP, input),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  // 1분 제한 · 1만 건 기준 · 생성 중 거절 · 이력은 공통 엑셀(ExcelExportsService)이 맡는다 — test/excel-exports.e2e-spec.ts.
  describe('엑셀 — 건수 · 파일', () => {
    const excelRow = {
      storeId: 11,
      storeCode: 'ST000011',
      name: '서초점',
      storeTypeCode: 'DIRECT',
      storeStatusCode: 'OPERATING',
      phone: null,
      zipCode: null,
      address: null,
      addressDetail: null,
      createdAt: new Date('2026-10-01T00:00:00Z'),
      bpCode: { stores: [{ businessProfile: { bizTradeName: '모리커피' } }] },
      businessProfile: null,
    };
    const where = {
      AND: [
        { isDeleted: false, isHq: false, bpCodeId: 3 },
        {
          storeStatusCode: { in: ['CLOSED'] },
          storeTypeCode: { in: ['DIRECT', 'FRANCHISE'] },
        },
      ],
    };

    beforeEach(() => {
      prisma.store.findMany.mockResolvedValue([excelRow]);
      prisma.store.count.mockResolvedValue(12_480);
    });

    it('건수는 목록과 같은 조건으로 센다 — 1만 건이 넘어도 그대로 돌려준다(예약 생성은 공통이 정한다)', async () => {
      await expect(
        service.excelCount(BM, OWN_BP, { statuses: ['CLOSED'] }),
      ).resolves.toBe(12_480);
      expect(prisma.store.count).toHaveBeenCalledWith({ where });
      expect(prisma.store.findMany).not.toHaveBeenCalled();
    });

    it('파일은 목록과 같은 조건 · 순서로 전부 읽어 xlsx 를 만든다(쪽 나눔 없음)', async () => {
      prisma.staffMember.groupBy.mockResolvedValue([
        { storeId: 11, _count: { _all: 3 } },
      ]);
      const buffer = await service.excelFile(BM, OWN_BP, {
        statuses: ['CLOSED'],
      });

      // xlsx 는 zip 이다.
      expect(buffer.subarray(0, 2).toString()).toBe('PK');
      const args = prisma.store.findMany.mock.calls[0][0];
      expect(args.where).toEqual(where);
      expect(args.orderBy).toEqual([
        { createdAt: 'desc' },
        { storeId: 'desc' },
      ]);
      expect(args.skip).toBeUndefined();
      expect(args.take).toBeUndefined();
      expect(args.select.businessProfile).toBeTruthy();
    });

    it('줄은 화면 [표] 보기의 값이다 — 사업자등록번호 · 시 · 구 주소 · 재직직원', async () => {
      prisma.store.findMany.mockResolvedValue([
        {
          storeId: 11,
          storeCode: 'ST000011',
          name: '서초점',
          storeTypeCode: 'DIRECT',
          storeStatusCode: 'OPERATING',
          phone: null,
          address: '서울특별시 서초구 서초대로 1',
          createdAt: new Date('2026-10-01T15:30:00Z'),
          businessProfile: { bizRegistrationNumber: '1234567890' },
        },
      ]);
      prisma.staffMember.groupBy.mockResolvedValue([
        { storeId: 11, _count: { _all: 3 } },
      ]);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(
        (await service.excelFile(BM, OWN_BP, {})) as unknown as ArrayBuffer,
      );
      expect(
        (workbook.worksheets[0].getRow(2).values as unknown[]).slice(1),
      ).toEqual([
        1,
        'ST000011',
        '서초점',
        '직영점포',
        '운영',
        '123-45-67890',
        '-',
        '서울특별시 서초구',
        3,
        '2026-10-02',
      ]);
    });

    // 예약 생성 파일은 24시간 받을 수 있다 — 받을 때 지금 범위가 만든 때와 같은지 이 지문으로 견준다.
    describe('범위 지문(excelScopeKey)', () => {
      beforeEach(() => {
        (prisma.adminStoreMapping as Record<string, jest.Mock>).findMany = jest
          .fn()
          .mockResolvedValue([{ storeId: 12 }, { storeId: 4 }]);
      });

      it('전체 점포 계정은 대상 BP 와 「전체」만 — 매핑은 읽지 않는다', async () => {
        await expect(service.excelScopeKey(BM, OWN_BP)).resolves.toBe(
          JSON.stringify({ bp: 3, all: true }),
        );
        expect(prisma.adminStoreMapping.findMany).not.toHaveBeenCalled();
      });

      it('일부 점포 계정은 지운 것을 뺀 매핑 점포를 정렬해 담는다 — 매핑이 줄면 지문이 바뀐다', async () => {
        prisma.adminAccount.findFirst.mockResolvedValueOnce(
          account(BM, { isAllStores: false }),
        );
        await expect(service.excelScopeKey(BM, OWN_BP)).resolves.toBe(
          JSON.stringify({ bp: 3, all: false, stores: [4, 12] }),
        );
        expect(prisma.adminStoreMapping.findMany).toHaveBeenCalledWith({
          where: { adminAccountId: BM, isDeleted: false },
          select: { storeId: true },
        });
      });

      it('플랫폼 계정은 고른 BP 의 전체다', async () => {
        prisma.adminAccount.findFirst.mockResolvedValueOnce(platformAccount());
        await expect(service.excelScopeKey(PM, PICKED_BP)).resolves.toBe(
          JSON.stringify({ bp: 8, all: true }),
        );
      });

      it('사용 중인 계정이 아니면 403', async () => {
        prisma.adminAccount.findFirst.mockResolvedValueOnce(null);
        await expect(service.excelScopeKey(BM, OWN_BP)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
      });
    });

    it('사용 중인 관리자 계정이 아니면 403 — 건수 · 파일 모두', async () => {
      prisma.adminAccount.findFirst.mockResolvedValueOnce(null);
      await expect(service.excelCount(BM, OWN_BP, {})).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      prisma.adminAccount.findFirst.mockResolvedValueOnce(null);
      await expect(service.excelFile(BM, OWN_BP, {})).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('대표 이미지', () => {
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const GIF = Buffer.from('GIF89a');
    const upload = (overrides: Record<string, unknown> = {}) => ({
      buffer: PNG,
      size: 1024,
      originalname: '서초점 외관.png',
      ...overrides,
    });
    const KEY = /^stores\/11\/[0-9a-f-]{36}\.png$/;
    const savedImage = {
      fileId: 60,
      fileName: '예전.jpg',
      fileType: 'JPG',
      sizeBytes: 2048,
      storageKey: 'stores/11/00000000-0000-4000-8000-000000000000.jpg',
      imageKind: 'MAIN',
      displayOrder: null,
    };

    describe('조회', () => {
      it('목록은 썸네일 주소다 — 원본(최대 5MB)을 카드마다 받지 않게', async () => {
        prisma.store.findMany.mockResolvedValue([
          {
            storeId: 11,
            storeCode: 'ST000011',
            name: '서초점',
            storeTypeCode: 'DIRECT',
            storeStatusCode: 'OPERATING',
            bpCodeId: 3,
            phone: null,
            address: null,
            createdAt: new Date('2026-10-01T00:00:00Z'),
            bpCode: {
              stores: [{ businessProfile: { bizTradeName: '모리커피' } }],
            },
            businessProfile: null,
            imageFiles: [savedImage],
          },
        ]);
        const { items } = await service.list(BM, OWN_BP, {
          page: 1,
          pageSize: 20,
        });
        expect(items[0].imageUrl).toBe(
          `https://thumb/${savedImage.storageKey}`,
        );
        expect(storage!.thumbnailUrl).toHaveBeenCalledWith(
          savedImage.storageKey,
        );
        expect(storage!.downloadUrl).not.toHaveBeenCalled();
        // 서브 이미지는 목록 카드에 쓰지 않는다 — 대표만 읽는다
        expect(
          prisma.store.findMany.mock.calls[0][0].select.imageFiles.where,
        ).toEqual({ isDeleted: false, imageKind: 'MAIN' });
      });

      it('상세는 지우지 않은 이미지 한 장과 서명한 주소를 준다', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ imageFiles: [savedImage] }),
        );
        const { image } = await service.detail(BM, OWN_BP, 11);
        expect(image).toEqual({
          fileId: 60,
          fileName: '예전.jpg',
          fileType: 'JPG',
          sizeBytes: 2048,
          url: `https://signed/${savedImage.storageKey}`,
        });
      });

      it('저장소 설정이 없거나 서명이 실패해도 조회는 되고 주소만 null', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ imageFiles: [savedImage] }),
        );
        storage!.downloadUrl.mockRejectedValueOnce(new Error('no credentials'));
        expect((await service.detail(BM, OWN_BP, 11)).image?.url).toBeNull();

        storage = null;
        await build();
        expect((await service.detail(BM, OWN_BP, 11)).image).toMatchObject({
          fileId: 60,
          url: null,
        });
      });
    });

    describe('putImage', () => {
      it('내용으로 판정한 종류로 stores/{점포}/{uuid} 에 올리고, 옛 이미지를 지움 표시한 뒤 새 행과 이력을 남긴다', async () => {
        prisma.storeImageFile.findFirst.mockResolvedValue({
          fileId: 60,
          fileName: '예전.jpg',
        });
        const image = await service.putImage(BM, OWN_BP, 11, upload());

        const [key, body, kind, options] = storage!.put.mock.calls[0];
        expect(key).toMatch(KEY);
        expect(body).toBe(PNG);
        expect(kind).toBe('PNG');
        // 목록 카드가 쓸 썸네일 사본을 함께 만든다 — 점포 이미지는 늘 이 옵션으로 올린다.
        expect(options).toEqual({ thumbnail: STORE_IMAGE_THUMBNAIL });
        // 같은 점포의 이미지 교체를 점포 행 잠금으로 줄 세운다.
        expect(tx.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
        // 바꾸는 것은 대표 이미지뿐이다 — 서브 이미지는 그대로 둔다
        expect(prisma.storeImageFile.findFirst.mock.calls[0][0].where).toEqual({
          storeId: 11,
          isDeleted: false,
          imageKind: 'MAIN',
        });
        expect(prisma.storeImageFile.update).toHaveBeenCalledWith({
          where: { fileId: 60 },
          data: { isDeleted: true, updatedBy: 7 },
        });
        expect(prisma.storeImageFile.create.mock.calls[0][0].data).toEqual({
          storeId: 11,
          imageKind: 'MAIN',
          fileName: '서초점 외관.png',
          fileType: 'PNG',
          sizeBytes: 1024,
          storageKey: key,
          createdBy: 7,
        });
        expect(historyRows()).toEqual([
          expect.objectContaining({
            field: '대표 이미지',
            beforeValue: '예전.jpg',
            afterValue: '서초점 외관.png',
          }),
        ]);
        expect(image).toEqual({
          fileId: 70,
          fileName: '서초점 외관.png',
          fileType: 'PNG',
          sizeBytes: 1024,
          url: `https://signed/${key}`,
        });
      });

      it('파일 이름의 제어 문자를 빼고 255자로 자른다', async () => {
        await service.putImage(
          BM,
          OWN_BP,
          11,
          upload({ originalname: `a\u0000b\u001f${'가'.repeat(300)}.png` }),
        );
        const { fileName } = prisma.storeImageFile.create.mock.calls[0][0].data;
        expect(fileName).toHaveLength(255);
        expect(fileName.startsWith('ab가')).toBe(true);
        expect(historyRows()[0].afterValue).toBe(fileName);
      });

      it('제어 문자를 빼면 남는 것이 없으면 image.png 로 둔다', async () => {
        await service.putImage(
          BM,
          OWN_BP,
          11,
          upload({ originalname: '\u0000 ' }),
        );
        expect(
          prisma.storeImageFile.create.mock.calls[0][0].data.fileName,
        ).toBe('image.png');
      });

      it('처음 올리면 지울 행 없이 이력의 이전 값이 비어 있다', async () => {
        await service.putImage(BM, OWN_BP, 11, upload());
        expect(prisma.storeImageFile.update).not.toHaveBeenCalled();
        expect(historyRows()[0]).toMatchObject({ beforeValue: null });
      });

      it('파일이 없으면 400', async () => {
        await expect(
          service.putImage(BM, OWN_BP, 11, undefined),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(storage!.put).not.toHaveBeenCalled();
      });

      it('JPG · PNG 가 아니면 확장자와 상관없이 400', async () => {
        await expect(
          service.putImage(
            BM,
            OWN_BP,
            11,
            upload({ buffer: GIF, originalname: 'a.png' }),
          ),
        ).rejects.toThrow('JPG · PNG 파일만 올릴 수 있습니다.');
        expect(storage!.put).not.toHaveBeenCalled();
      });

      it('5MB 를 넘으면 400', async () => {
        await expect(
          service.putImage(
            BM,
            OWN_BP,
            11,
            upload({ size: 5 * 1024 * 1024 + 1 }),
          ),
        ).rejects.toThrow('파일은 5MB까지 올릴 수 있습니다.');
      });

      it('저장소 설정이 없으면 503', async () => {
        storage = null;
        await build();
        await expect(
          service.putImage(BM, OWN_BP, 11, upload()),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
      });

      it('범위 밖 점포는 404, 올리지 않는다', async () => {
        prisma.store.findFirst.mockResolvedValue(null);
        await expect(
          service.putImage(BM, OWN_BP, 11, upload()),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(storage!.put).not.toHaveBeenCalled();
      });

      it.each([
        ['폐점한 점포', storeRow({ storeStatusCode: 'CLOSED' })],
        [
          '소속 BP 가 미사용인 점포',
          storeRow({
            bpCode: {
              bpCode: 'BP000003',
              stores: [{ businessProfile: { bizTradeName: '모리커피' } }],
              accountStatusCode: 'INACTIVE',
            },
          }),
        ],
      ])('%s는 409, 올리지 않는다', async (_, row) => {
        prisma.store.findFirst.mockResolvedValue(row);
        await expect(
          service.putImage(BM, OWN_BP, 11, upload()),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(storage!.put).not.toHaveBeenCalled();
      });

      it.each([
        ['깨진 이미지', '이미지를 읽을 수 없습니다.'],
        ['화소가 너무 큰 이미지', '이미지가 너무 큽니다.'],
      ])(
        '썸네일을 만들 수 없는 %s 는 503 이 아니라 그대로 400 이다',
        async (_, message) => {
          storage!.put.mockRejectedValue(new BadRequestException(message));
          await expect(
            service.putImage(BM, OWN_BP, 11, upload()),
          ).rejects.toThrow(message);
          expect(prisma.storeImageFile.create).not.toHaveBeenCalled();
        },
      );

      it('저장소가 없어도 범위 밖 점포는 404 다 — 503 이 404 · 403 을 가리지 않게', async () => {
        storage = null;
        await build();
        prisma.store.findFirst.mockResolvedValue(null);
        await expect(
          service.putImage(BM, OWN_BP, 11, upload()),
        ).rejects.toBeInstanceOf(NotFoundException);
      });

      it('올리기가 실패하면 503, DB 는 건드리지 않는다', async () => {
        storage!.put.mockRejectedValue(new Error('S3 down'));
        await expect(
          service.putImage(BM, OWN_BP, 11, upload()),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(prisma.storeImageFile.create).not.toHaveBeenCalled();
      });

      it('잠근 뒤 보니 그사이 폐점했으면 409, 올린 파일을 지운다', async () => {
        tx.$queryRaw.mockResolvedValue([
          { storeStatusCode: 'CLOSED', isDeleted: false },
        ]);
        await expect(
          service.putImage(BM, OWN_BP, 11, upload()),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.storeImageFile.create).not.toHaveBeenCalled();
        expect(storage!.delete).toHaveBeenCalledWith(
          storage!.put.mock.calls[0][0],
        );
      });

      it('잠근 뒤 보니 그사이 지워졌으면 404, 올린 파일을 지운다', async () => {
        tx.$queryRaw.mockResolvedValue([
          { storeStatusCode: 'NOT_OPERATING', isDeleted: true },
        ]);
        await expect(
          service.putImage(BM, OWN_BP, 11, upload()),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(storage!.delete).toHaveBeenCalled();
      });

      it('DB 저장이 실패하면 올린 파일을 지우고 원래 오류를 낸다 — 지우기가 실패해도', async () => {
        const failure = new Error('db down');
        prisma.storeImageFile.create.mockRejectedValue(failure);
        storage!.delete.mockRejectedValue(new Error('S3 down'));
        await expect(service.putImage(BM, OWN_BP, 11, upload())).rejects.toBe(
          failure,
        );
        expect(storage!.delete).toHaveBeenCalledWith(
          storage!.put.mock.calls[0][0],
        );
      });
    });

    describe('removeImage', () => {
      it('지우지 않은 이미지를 지움 표시하고 이력을 남긴다. 저장소의 파일은 남긴다', async () => {
        prisma.storeImageFile.findFirst.mockResolvedValue({
          fileId: 60,
          fileName: '예전.jpg',
        });
        await service.removeImage(BM, OWN_BP, 11);
        expect(tx.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
        expect(prisma.storeImageFile.update).toHaveBeenCalledWith({
          where: { fileId: 60 },
          data: { isDeleted: true, updatedBy: 7 },
        });
        expect(historyRows()).toEqual([
          expect.objectContaining({
            field: '대표 이미지',
            beforeValue: '예전.jpg',
            afterValue: null,
          }),
        ]);
        expect(storage!.delete).not.toHaveBeenCalled();
      });

      it('이미지가 없으면 아무것도 하지 않는다', async () => {
        await service.removeImage(BM, OWN_BP, 11);
        expect(prisma.storeImageFile.update).not.toHaveBeenCalled();
        expect(historyRows()).toEqual([]);
      });

      it('저장소 설정이 없어도 지울 수 있다', async () => {
        storage = null;
        await build();
        prisma.storeImageFile.findFirst.mockResolvedValue({
          fileId: 60,
          fileName: '예전.jpg',
        });
        await service.removeImage(BM, OWN_BP, 11);
        expect(prisma.storeImageFile.update).toHaveBeenCalled();
      });

      it('폐점한 점포는 409', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ storeStatusCode: 'CLOSED' }),
        );
        await expect(
          service.removeImage(BM, OWN_BP, 11),
        ).rejects.toBeInstanceOf(ConflictException);
      });
    });
  });

  describe('리뷰 반영 — 빠진 분기', () => {
    const identity = {
      bizRegistrationNumber: '1234567890',
      ceoName: '김대표',
      openDate: '2020-03-02',
    };
    const createDto: CreateStoreDto = {
      storeTypeCode: 'DIRECT',
      name: '서초점',
      isLocationApplied: true,
      floors: [],
      business: {},
      businessHours: [],
      breakTimes: {},
      amenities: [],
    };

    it('가맹관리자(FA)도 등록하지 못한다', async () => {
      prisma.adminAccount.findFirst.mockResolvedValue(
        account(FM, { roleTypeCode: 'FA' }),
      );
      await expect(
        service.create(FM, OWN_BP, createDto),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    // 관리자 웹은 403 문구로 화면 동작을 가른다(auth/access-messages) — 업무마다 문구를 짓지 않는다.
    it('403 문구는 관리자 API 공용 문구다', async () => {
      await expect(service.create(FM, OWN_BP, createDto)).rejects.toThrow(
        ACCESS_DENIED_MESSAGE,
      );
      prisma.adminAccount.findFirst.mockResolvedValue(null);
      await expect(service.detail(BM, OWN_BP, 11)).rejects.toThrow(
        ACCOUNT_UNAVAILABLE_MESSAGE,
      );
    });

    it('없는 BP(지운 BP · 플랫폼 BP 포함)에는 등록하지 못한다 — 400', async () => {
      prisma.bpCode.findFirst.mockResolvedValue(null);
      await expect(
        service.create(BM, OWN_BP, createDto),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.store.create).not.toHaveBeenCalled();
    });

    it('점포코드를 다 쓰면(ST999999 다음) 409', async () => {
      prisma.store.findFirst.mockResolvedValue({ storeCode: 'ST999999' });
      await expect(
        service.create(BM, OWN_BP, createDto),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('점포코드가 겹쳐 고유 제약에 걸리면(채번 잠금을 거치지 않은 등록) 500 이 아니라 409', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      prisma.store.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.create(BM, OWN_BP, createDto),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('모든 칸이 빈 층 줄은 저장하지 않는다', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(BM, OWN_BP, {
        ...createDto,
        floors: [{}, { floorTypeCode: 'GROUND', floorNumber: 1 }, {}],
      });
      expect(prisma.storeFloor.createMany.mock.calls[0][0].data).toHaveLength(
        1,
      );
    });

    it('수정에서도 빈 층 줄은 버린다 — 빈 줄만 보내면 층 정보는 그대로다', async () => {
      await service.update(BM, OWN_BP, 11, updateDto({ floors: [{}, {}] }));
      expect(prisma.storeFloor.updateMany).not.toHaveBeenCalled();
      expect(historyRows()).toEqual([]);
    });

    it('최초 인증과 운영 전환을 한 번에 보내면 이번 인증으로 운영 조건을 채운다', async () => {
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ storeStatus: 'OPERATING', businessVerification: identity }),
      );
      expect(prisma.store.updateMany.mock.calls[0][0].data).toMatchObject({
        storeStatusCode: 'OPERATING',
      });
    });

    it('수정의 최초 인증도 잠근 뒤 다시 세어, 그사이 번호를 가져갔으면 409', async () => {
      tx.storeBusinessProfile.count.mockResolvedValue(1);
      await expect(
        service.update(
          BM,
          OWN_BP,
          11,
          updateDto({ businessVerification: identity }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.store.updateMany).not.toHaveBeenCalled();
    });

    it('PUT 은 전체 교체다 — 빠진 사업자 칸은 지우고 이력을 남긴다(인증한 번호는 남는다)', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          businessProfile: {
            bizRegistrationNumber: '1234567890',
            bizCeoName: '김대표',
            bizOpenDate: new Date('2020-03-02T00:00:00Z'),
            bizVerifiedAt: new Date('2026-10-01T00:00:00Z'),
            bizTradeName: '모리',
            bizCeoPhone: null,
            bizZipCode: null,
            bizAddress: null,
            bizAddressDetail: null,
            bizCategory: '음식점업',
            bizItem: null,
          },
        }),
      );
      await service.update(BM, OWN_BP, 11, updateDto({ business: {} }));
      expect(
        tx.storeBusinessProfile.upsert.mock.calls[0][0].update,
      ).toMatchObject({
        bizTradeName: null,
        bizCategory: null,
        bizRegistrationNumber: '1234567890',
        bizCeoName: '김대표',
      });
      expect(historyRows().map((h) => h.field)).toEqual(['상호명', '업태']);
    });

    it.each([
      ['미운영 · 계약 없음', 'NOT_OPERATING', 0, false, true, true],
      [
        '미운영 · 계약 있음 — 폐점은 되고 삭제는 안 됨',
        'NOT_OPERATING',
        1,
        false,
        true,
        false,
      ],
      ['운영 · 계약 없음', 'OPERATING', 0, false, true, false],
      ['운영 · 퇴근하지 않은 출근 있음', 'OPERATING', 0, true, false, false],
      // 열린 출근은 폐점만 막고 삭제는 막지 않는다 — 삭제는 진행 중인 근로계약만 본다
      [
        '미운영 · 퇴근하지 않은 출근 있음 — 폐점은 안 되고 삭제는 됨',
        'NOT_OPERATING',
        0,
        true,
        false,
        true,
      ],
      ['폐점', 'CLOSED', 0, false, false, false],
    ])(
      '상세의 전환 가능 여부 — %s',
      async (_, storeStatusCode, contracts, blocked, canClose, canDelete) => {
        prisma.store.findFirst.mockResolvedValue(storeRow({ storeStatusCode }));
        prisma.contract.count.mockResolvedValue(contracts);
        closings.check.mockResolvedValue(closingCheck(blocked));
        const { transitions } = await service.detail(BM, OWN_BP, 11);
        expect(transitions).toMatchObject({ canClose, canDelete });
      },
    );

    it('transition-check 도 폐점 확인을 실어 준다', async () => {
      closings.check.mockResolvedValue(closingCheck(true));
      const result = await service.transitionCheck(BM, OWN_BP, 11);
      expect(closings.check).toHaveBeenCalledWith(prisma, [11]);
      expect(result).toMatchObject({
        canClose: false,
        closing: closingCheck(true),
      });
    });

    it('폐점한 점포는 폐점 확인을 하지 않고 closing 은 null', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({ storeStatusCode: 'CLOSED' }),
      );
      const { transitions } = await service.detail(BM, OWN_BP, 11);
      expect(transitions.closing).toBeNull();
      expect(closings.check).not.toHaveBeenCalled();
    });

    it('이력은 오늘(한국 날짜) 이후까지 보존하는 것만 본다', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date('2026-10-14T15:30:00Z'));
      try {
        await service.histories(BM, OWN_BP, 11, { page: 1, pageSize: 10 });
      } finally {
        jest.useRealTimers();
      }
      const { where } = prisma.storeChangeHistory.findMany.mock.calls[0][0];
      expect(where.retainEndDate.gte.toISOString().slice(0, 10)).toBe(
        '2026-10-15',
      );
    });

    it.each([
      ['위도만', { latitude: 37.5, longitude: null }],
      ['경도만', { latitude: null, longitude: 127.0 }],
    ])(
      '좌표는 위도 · 경도를 함께 넣는다 — %s 있으면 400',
      async (_, coords) => {
        await expect(
          service.update(BM, OWN_BP, 11, updateDto(coords)),
        ).rejects.toBeInstanceOf(BadRequestException);
        prisma.store.findFirst.mockResolvedValue(null);
        await expect(
          service.create(BM, OWN_BP, { ...createDto, ...coords }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.store.updateMany).not.toHaveBeenCalled();
        expect(prisma.store.create).not.toHaveBeenCalled();
      },
    );

    describe('remove', () => {
      it('소속 BP 가 미사용이면 409', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({
            bpCode: {
              bpCode: 'BP000003',
              stores: [{ businessProfile: { bizTradeName: '모리커피' } }],
              accountStatusCode: 'INACTIVE',
            },
          }),
        );
        await expect(service.remove(BM, OWN_BP, 11)).rejects.toBeInstanceOf(
          ConflictException,
        );
        expect(prisma.store.updateMany).not.toHaveBeenCalled();
      });

      it('폐점한 점포는 지우지 못한다 — 409', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ storeStatusCode: 'CLOSED' }),
        );
        await expect(service.remove(BM, OWN_BP, 11)).rejects.toBeInstanceOf(
          ConflictException,
        );
      });
    });

    describe('removeImage', () => {
      it('소속 BP 가 미사용이면 409', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({
            bpCode: {
              bpCode: 'BP000003',
              stores: [{ businessProfile: { bizTradeName: '모리커피' } }],
              accountStatusCode: 'INACTIVE',
            },
          }),
        );
        await expect(
          service.removeImage(BM, OWN_BP, 11),
        ).rejects.toBeInstanceOf(ConflictException);
      });

      it('잠근 뒤 보니 그사이 폐점했으면 409, 아무것도 지우지 않는다', async () => {
        tx.$queryRaw.mockResolvedValue([
          { storeStatusCode: 'CLOSED', isDeleted: false },
        ]);
        await expect(
          service.removeImage(BM, OWN_BP, 11),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.storeImageFile.update).not.toHaveBeenCalled();
      });
    });
  });

  describe('2차 리뷰 반영 — 잠금 순서 · 원자성 · 빈틈', () => {
    const identity = {
      bizRegistrationNumber: '1234567890',
      ceoName: '김대표',
      openDate: '2020-03-02',
    };
    const createDto: CreateStoreDto = {
      storeTypeCode: 'DIRECT',
      name: '서초점',
      isLocationApplied: true,
      floors: [],
      business: {},
      businessHours: [],
      breakTimes: {},
      amenities: [],
    };
    // tx 의 쓰기를 prisma 와 다른 mock 으로 갈라, 쓰기가 트랜잭션 밖(this.prisma)으로 새면 잡는다.
    function splitWrites() {
      const fresh = () => ({
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        upsert: jest.fn().mockResolvedValue({}),
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ fileId: 70, ...data }),
          ),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(null),
      });
      tx.store = { ...prisma.store, updateMany: fresh().updateMany };
      tx.storeFloor = fresh();
      tx.storeChangeHistory = { createMany: fresh().createMany };
      tx.storeBusinessProfile = {
        ...tx.storeBusinessProfile,
        upsert: fresh().upsert,
      };
      tx.storeImageFile = fresh();
    }
    function expectNoWriteOutsideTransaction() {
      expect(prisma.store.updateMany).not.toHaveBeenCalled();
      expect(prisma.storeFloor.updateMany).not.toHaveBeenCalled();
      expect(prisma.storeFloor.createMany).not.toHaveBeenCalled();
      expect(prisma.storeChangeHistory.createMany).not.toHaveBeenCalled();
      expect(prisma.storeBusinessProfile.upsert).not.toHaveBeenCalled();
      expect(prisma.storeImageFile.create).not.toHaveBeenCalled();
      expect(prisma.storeImageFile.update).not.toHaveBeenCalled();
    }

    it('수정의 쓰기는 모두 트랜잭션 안이다 — 점포 · 층 · 사업자정보 · 이력', async () => {
      splitWrites();
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          name: '새 이름',
          floors: [{ floorTypeCode: 'GROUND', floorNumber: 1 }],
          business: { tradeName: '모리' },
        }),
      );
      expect(tx.store.updateMany).toHaveBeenCalled();
      expect(tx.storeFloor.createMany).toHaveBeenCalled();
      expect(tx.storeBusinessProfile.upsert).toHaveBeenCalled();
      expect(tx.storeChangeHistory.createMany).toHaveBeenCalled();
      expectNoWriteOutsideTransaction();
    });

    it('폐점의 쓰기도 모두 트랜잭션 안이다 — 칸 · 이력은 tx, 폐점 서비스에도 tx 를 넘긴다', async () => {
      splitWrites();
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          name: '새 이름',
          storeStatus: 'CLOSED',
          floors: [{ floorTypeCode: 'GROUND', floorNumber: 1 }],
        }),
      );
      expect(tx.store.updateMany).toHaveBeenCalled();
      expect(tx.storeChangeHistory.createMany).toHaveBeenCalled();
      expect(closings.close).toHaveBeenCalledWith(tx, [11], BM);
      expectNoWriteOutsideTransaction();
    });

    it('이미지 교체의 쓰기도 모두 트랜잭션 안이다', async () => {
      splitWrites();
      tx.storeImageFile.findFirst.mockResolvedValue({
        fileId: 60,
        fileName: '예전.jpg',
      });
      const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      await service.putImage(BM, OWN_BP, 11, {
        buffer: PNG,
        size: 8,
        originalname: 'a.png',
      });
      expect(tx.storeImageFile.update).toHaveBeenCalled();
      expect(tx.storeImageFile.create).toHaveBeenCalled();
      expect(tx.storeChangeHistory.createMany).toHaveBeenCalled();
      expectNoWriteOutsideTransaction();
    });

    it('DB 의 층 값(Decimal)과 같은 층을 보내면 층을 갈아 끼우지 않고 이력도 없다', async () => {
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          floors: [
            {
              storeFloorId: 5,
              floorTypeCode: 'GROUND',
              floorNumber: 1,
              floorAreaPyeong: new Prisma.Decimal('18.0'),
              floorAreaSqm: new Prisma.Decimal('59.50'),
              seatCount: 24,
            },
          ],
        }),
      );
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          floors: [
            {
              floorTypeCode: 'GROUND',
              floorNumber: 1,
              floorAreaPyeong: 18,
              floorAreaSqm: 59.5,
              seatCount: 24,
            },
          ],
        }),
      );
      expect(prisma.storeFloor.updateMany).not.toHaveBeenCalled();
      expect(historyRows()).toEqual([]);
    });

    it('등록은 점포코드 잠금을 잡은 뒤에 마지막 코드를 읽는다', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      await service.create(BM, OWN_BP, createDto);
      const lockCall = tx.$executeRaw.mock.calls.findIndex((call) =>
        call[0].join('').includes("'stores:store_code'"),
      );
      expect(lockCall).toBeGreaterThanOrEqual(0);
      const lockedAt: number =
        tx.$executeRaw.mock.invocationCallOrder[lockCall];
      expect(lockedAt).toBeLessThan(firstCall(prisma.store.findFirst));
    });

    it('삭제는 점포 행을 잠근 뒤에 근로계약을 다시 센다', async () => {
      await service.remove(BM, OWN_BP, 11);
      expect(firstCall(tx.$queryRaw)).toBeLessThan(
        firstCall(tx.contract.count),
      );
    });

    it('수정의 최초 인증도 번호로 잠근 뒤 다시 센다', async () => {
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({ businessVerification: identity }),
      );
      const lockCall = tx.$executeRaw.mock.calls.findIndex((call) =>
        call.slice(1).includes('stores:biz:1234567890'),
      );
      expect(lockCall).toBeGreaterThanOrEqual(0);
      const lockedAt: number =
        tx.$executeRaw.mock.invocationCallOrder[lockCall];
      expect(lockedAt).toBeLessThan(firstCall(tx.storeBusinessProfile.count));
    });

    describe('재인증', () => {
      const verified = storeRow({
        businessProfile: {
          bizRegistrationNumber: '1234567890',
          bizCeoName: '김대표',
          bizOpenDate: new Date('2020-03-02T00:00:00Z'),
          bizVerifiedAt: new Date('2026-10-01T00:00:00Z'),
          bizTradeName: null,
          bizCeoPhone: null,
          bizZipCode: null,
          bizAddress: null,
          bizAddressDetail: null,
          bizCategory: null,
          bizItem: null,
        },
      });

      it('개업일자만 달라도 400 이고 국세청에 묻지 않는다', async () => {
        prisma.store.findFirst.mockResolvedValue(verified);
        await expect(
          service.update(
            BM,
            OWN_BP,
            11,
            updateDto({
              businessVerification: { ...identity, openDate: '2021-01-01' },
            }),
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(verifier!.verify).not.toHaveBeenCalled();
      });

      it('대표자명이 같은 재인증은 인증일시만 바꾸고 이력을 남기지 않는다', async () => {
        prisma.store.findFirst.mockResolvedValue(verified);
        await service.update(
          BM,
          OWN_BP,
          11,
          updateDto({ businessVerification: identity }),
        );
        const { update } = prisma.storeBusinessProfile.upsert.mock.calls[0][0];
        expect(update.bizVerifiedAt.getTime()).toBeGreaterThan(
          new Date('2026-10-01T00:00:00Z').getTime(),
        );
        expect(historyRows()).toEqual([]);
      });

      it('국세청 정보와 맞지 않으면 400 이고 아무것도 쓰지 않는다', async () => {
        verifier!.verify.mockResolvedValue(false);
        await expect(
          service.update(
            BM,
            OWN_BP,
            11,
            updateDto({ businessVerification: identity }),
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.store.updateMany).not.toHaveBeenCalled();
      });
    });

    it('주소 · 위도 · 경도 이력은 한 줄 표기다', async () => {
      await service.update(
        BM,
        OWN_BP,
        11,
        updateDto({
          zipCode: '06612',
          address: '서울특별시 서초구 서초대로 2',
          addressDetail: null,
          latitude: 37.5,
          longitude: 127.1,
        }),
      );
      const byField = Object.fromEntries(
        historyRows().map((h) => [h.field, [h.beforeValue, h.afterValue]]),
      );
      expect(byField['주소']).toEqual([
        '(06611) 서울특별시 서초구 서초대로 1 1층',
        '(06612) 서울특별시 서초구 서초대로 2',
      ]);
      expect(byField['위도 · 경도']).toEqual([
        '37.491234, 127.012345',
        '37.5, 127.1',
      ]);
    });

    it('삭제를 잠근 뒤 보니 그사이 지워졌으면 404', async () => {
      tx.$queryRaw.mockResolvedValue([
        { storeStatusCode: 'NOT_OPERATING', isDeleted: true },
      ]);
      await expect(service.remove(BM, OWN_BP, 11)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.store.updateMany).not.toHaveBeenCalled();
    });

    it('폐점한 점포는 다시 폐점으로 저장할 수도 없다 — 상태 규칙이 스스로 막는다', () => {
      expect(canTransition('CLOSED', 'CLOSED')).toBe(false);
    });

    it('점포 등록 트랜잭션이 시간을 넘기면(P2028) 500 이 아니라 503 이다', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      prisma.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('timeout', {
          code: 'P2028',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.create(BM, OWN_BP, createDto),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('P2002 가 아닌 Prisma 오류는 409 로 바꾸지 않는다', async () => {
      prisma.store.findFirst.mockResolvedValue(null);
      const failure = new Prisma.PrismaClientKnownRequestError('fk', {
        code: 'P2003',
        clientVersion: 'test',
      });
      prisma.store.create.mockRejectedValue(failure);
      await expect(service.create(BM, OWN_BP, createDto)).rejects.toBe(failure);
    });
  });

  describe('리뷰 반영 — 원인을 남긴다', () => {
    let error: jest.SpyInstance;
    let warn: jest.SpyInstance;
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const upload = { buffer: PNG, size: 8, originalname: 'a.png' };

    beforeEach(() => {
      error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => {
      error.mockRestore();
      warn.mockRestore();
    });

    it('서명 주소를 못 만들면 null 로 두되 저장소 키와 원인을 warn 으로 남긴다', async () => {
      const key = 'stores/11/00000000-0000-4000-8000-000000000000.jpg';
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          imageFiles: [
            {
              fileId: 1,
              fileName: 'a.jpg',
              fileType: 'JPG',
              sizeBytes: 1,
              storageKey: key,
              imageKind: 'MAIN',
              displayOrder: null,
            },
          ],
        }),
      );
      storage!.downloadUrl.mockRejectedValue(new Error('no credentials'));
      expect((await service.detail(BM, OWN_BP, 11)).image?.url).toBeNull();
      expect(warn.mock.calls[0][0]).toContain(key);
      expect(String(warn.mock.calls[0][1])).toContain('no credentials');
    });

    // 서브 이미지가 생겨 상세 한 번에 서명이 10건까지 된다 — 자격 증명이 깨지면 모두 실패하므로, 목록 썸네일처럼 건수와 첫 원인을
    // 한 줄로 남긴다.
    it('상세의 대표 · 서브 이미지 서명이 모두 실패해도 warn 은 한 줄 — 건수 · 첫 저장소 키 · 원인', async () => {
      const file = (fileId: number, kind: string, order: number | null) => ({
        fileId,
        fileName: `${fileId}.png`,
        fileType: 'PNG',
        sizeBytes: 1,
        storageKey: `stores/11/${fileId}.png`,
        imageKind: kind,
        displayOrder: order,
      });
      prisma.store.findFirst.mockResolvedValue(
        storeRow({
          imageFiles: [
            file(1, 'MAIN', null),
            file(2, 'SUB', 1),
            file(3, 'SUB', 2),
          ],
        }),
      );
      storage!.downloadUrl.mockRejectedValue(new Error('no credentials'));
      const detail = await service.detail(BM, OWN_BP, 11);
      expect(detail.image?.url).toBeNull();
      expect(detail.subImages.map((i) => i.url)).toEqual([null, null]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('3/3건');
      expect(warn.mock.calls[0][0]).toContain('stores/11/1.png');
      expect(String(warn.mock.calls[0][1])).toContain('no credentials');
    });

    it('S3 올리기 실패는 503 으로 바꾸기 전에 원인을 error 로 남긴다', async () => {
      storage!.put.mockRejectedValue(new Error('AccessDenied'));
      await expect(
        service.putImage(BM, OWN_BP, 11, upload),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(error.mock.calls[0][0]).toContain('storeId=11');
      expect(String(error.mock.calls[0][1])).toContain('AccessDenied');
    });

    it('올린 파일을 지우지 못하면 그 키를 error 로 남기고, 원래 오류를 낸다', async () => {
      const failure = new Error('db down');
      prisma.storeImageFile.create.mockRejectedValue(failure);
      storage!.delete.mockRejectedValue(new Error('delete denied'));
      await expect(service.putImage(BM, OWN_BP, 11, upload)).rejects.toBe(
        failure,
      );
      const key = storage!.put.mock.calls[0][0] as string;
      const logged = error.mock.calls.find(([m]) => String(m).includes(key));
      expect(logged).toBeDefined();
      expect(String(logged![1])).toContain('delete denied');
    });

    it('진위확인 연동 오류는 503 전에 사업자번호와 원인을 남긴다 — 대표자명은 남기지 않는다', async () => {
      verifier!.verify.mockRejectedValue(new Error('quota exceeded'));
      await expect(
        service.verifyBusiness(BM, OWN_BP, {
          bizRegistrationNumber: '1234567890',
          ceoName: '김대표',
          openDate: '2020-03-02',
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(error.mock.calls[0][0]).toContain('1234567890');
      expect(error.mock.calls[0][0]).not.toContain('김대표');
      expect(String(error.mock.calls[0][1])).toContain('quota exceeded');
    });

    it('진위확인 연동이 없으면 기동할 때 warn 으로 알린다', async () => {
      verifier = null;
      await build();
      service.onModuleInit();
      expect(warn.mock.calls[0][0]).toContain('진위확인');
    });

    it('연동 · 저장소가 다 있으면 기동 경고를 남기지 않는다', () => {
      service.onModuleInit();
      expect(warn).not.toHaveBeenCalled();
    });

    it('저장소 설정이 없으면 기동할 때 warn 으로 알린다 — 조회의 이미지가 조용히 사라지지 않게', async () => {
      storage = null;
      await build();
      service.onModuleInit();
      expect(warn.mock.calls.map(([m]) => String(m)).join('\n')).toContain(
        '저장소',
      );
    });

    it('목록에서 서명이 여러 건 실패해도 warn 은 한 줄이다 — 몇 건인지와 첫 원인', async () => {
      const row = (storeId: number) => ({
        storeId,
        storeCode: `ST0000${storeId}`,
        name: '서초점',
        storeTypeCode: 'DIRECT',
        storeStatusCode: 'OPERATING',
        bpCodeId: 3,
        phone: null,
        address: null,
        createdAt: new Date('2026-10-01T00:00:00Z'),
        bpCode: { stores: [{ businessProfile: { bizTradeName: '모리커피' } }] },
        businessProfile: null,
        imageFiles: [
          {
            fileId: storeId,
            fileName: 'a.jpg',
            fileType: 'JPG',
            sizeBytes: 1,
            storageKey: `stores/${storeId}/00000000-0000-4000-8000-000000000000.jpg`,
          },
        ],
      });
      prisma.store.findMany.mockResolvedValue([row(11), row(12)]);
      storage!.thumbnailUrl.mockRejectedValue(new Error('no credentials'));
      const { items } = await service.list(BM, OWN_BP, {
        page: 1,
        pageSize: 20,
      });
      expect(items.map((i) => i.imageUrl)).toEqual([null, null]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('2/2');
      expect(String(warn.mock.calls[0][1])).toContain('no credentials');
    });

    it('DB 오류가 났어도 행이 이미 그 파일을 가리키면(커밋 뒤 연결 끊김) 파일을 지우지 않는다', async () => {
      const failure = new Error('connection lost after commit');
      prisma.storeImageFile.create.mockRejectedValue(failure);
      prisma.storeImageFile.count.mockResolvedValue(1);
      await expect(service.putImage(BM, OWN_BP, 11, upload)).rejects.toBe(
        failure,
      );
      expect(storage!.delete).not.toHaveBeenCalled();
    });
  });

  // 점포 운영정보(2026-12-02) — 점포 소개 · 영업시간 · 브레이크 타임 · 편의시설 · 서브 이미지, 운영 조건 주소 · 연락처
  describe('운영정보', () => {
    const week = (
      open: string | null = '09:00',
      close: string | null = '18:00',
    ) =>
      (['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const).map(
        (dayOfWeek) => ({
          dayOfWeek,
          isRegularHoliday: dayOfWeek === 'SUN',
          openTime: open,
          closeTime: close,
        }),
      );
    const t = (hm: string) => new Date(`1970-01-01T${hm}:00.000Z`);
    /** DB 에서 읽은 영업시간 행 — 월~일 09:00~18:00, 일요일 정기휴무, 평일 브레이크 15:00~16:00 */
    const savedHours = () =>
      week().map((d) => ({
        dayOfWeek: d.dayOfWeek,
        isRegularHoliday: d.isRegularHoliday,
        openTime: t('09:00'),
        closeTime: t('18:00'),
        isOpen24Hours: false,
        closesNextDay: false,
        breakStartTime: ['SAT', 'SUN'].includes(d.dayOfWeek)
          ? null
          : t('15:00'),
        breakEndTime: ['SAT', 'SUN'].includes(d.dayOfWeek) ? null : t('16:00'),
      }));

    describe('update', () => {
      it('점포 소개 · 영업시간 · 브레이크 타임 · 편의시설을 저장하고 바뀐 것마다 이력을 남긴다', async () => {
        await service.update(
          BM,
          OWN_BP,
          11,
          updateDto({
            introduction: '첫 줄\n둘째 줄',
            businessHours: week(),
            breakTimes: { weekday: { startTime: '15:00', endTime: '16:00' } },
            amenities: ['WIFI', 'PARKING'],
          }),
        );
        expect(prisma.store.updateMany.mock.calls[0][0].data.introduction).toBe(
          '첫 줄\n둘째 줄',
        );
        expect(prisma.storeBusinessHour.deleteMany).toHaveBeenCalledWith({
          where: { storeId: 11 },
        });
        const hourRows = prisma.storeBusinessHour.createMany.mock.calls[0][0]
          .data as Record<string, unknown>[];
        expect(hourRows).toHaveLength(7);
        expect(hourRows[0]).toEqual({
          storeId: 11,
          dayOfWeek: 'MON',
          isRegularHoliday: false,
          openTime: t('09:00'),
          closeTime: t('18:00'),
          isOpen24Hours: false,
          closesNextDay: false,
          breakStartTime: t('15:00'),
          breakEndTime: t('16:00'),
          createdBy: 7,
          updatedBy: 7,
        });
        expect(hourRows[6]).toMatchObject({
          dayOfWeek: 'SUN',
          isRegularHoliday: true,
          breakStartTime: null,
        });
        expect(prisma.storeAmenity.deleteMany).toHaveBeenCalledWith({
          where: { storeId: 11 },
        });
        expect(prisma.storeAmenity.createMany).toHaveBeenCalledWith({
          data: [
            { storeId: 11, amenity: 'PARKING', createdBy: 7 },
            { storeId: 11, amenity: 'WIFI', createdBy: 7 },
          ],
        });
        expect(historyRows()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              field: '점포 소개',
              beforeValue: null,
              afterValue: '첫 줄\n둘째 줄',
            }),
            expect.objectContaining({
              field: '영업시간',
              beforeValue: null,
              afterValue:
                '월 09:00~18:00 / 화 09:00~18:00 / 수 09:00~18:00 / 목 09:00~18:00 / 금 09:00~18:00 / 토 09:00~18:00 / 일 정기휴무 09:00~18:00',
            }),
            expect.objectContaining({
              field: '브레이크 타임',
              beforeValue: null,
              afterValue: '평일 15:00~16:00 / 주말 -',
            }),
            expect.objectContaining({
              field: '편의시설',
              beforeValue: null,
              afterValue: '주차 · 무선 인터넷',
            }),
          ]),
        );
      });

      it('바뀌지 않았으면 영업시간 · 편의시설을 다시 쓰지 않고 이력도 남기지 않는다', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({
            introduction: '소개',
            businessHours: savedHours(),
            amenities: [{ amenity: 'WIFI' }, { amenity: 'PARKING' }],
          }),
        );
        await service.update(
          BM,
          OWN_BP,
          11,
          updateDto({
            introduction: '소개',
            businessHours: week(),
            breakTimes: { weekday: { startTime: '15:00', endTime: '16:00' } },
            amenities: ['PARKING', 'WIFI'],
          }),
        );
        expect(prisma.storeBusinessHour.deleteMany).not.toHaveBeenCalled();
        expect(prisma.storeAmenity.deleteMany).not.toHaveBeenCalled();
        expect(historyRows()).toEqual([]);
      });

      it('수정은 화면 전체다 — 빼고 보내면 영업시간 · 편의시설을 지우고 이력을 남긴다', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({
            businessHours: savedHours(),
            amenities: [{ amenity: 'WIFI' }],
          }),
        );
        await service.update(BM, OWN_BP, 11, updateDto());
        expect(prisma.storeBusinessHour.deleteMany).toHaveBeenCalled();
        expect(prisma.storeBusinessHour.createMany).not.toHaveBeenCalled();
        expect(prisma.storeAmenity.deleteMany).toHaveBeenCalled();
        expect(prisma.storeAmenity.createMany).not.toHaveBeenCalled();
        expect(historyRows().map((h) => [h.field, h.afterValue])).toEqual([
          ['영업시간', null],
          ['브레이크 타임', null],
          ['편의시설', null],
        ]);
      });

      it('영업시간 규칙을 어기면 트랜잭션 전에 400', async () => {
        await expect(
          service.update(
            BM,
            OWN_BP,
            11,
            updateDto({ businessHours: week().slice(0, 3) }),
          ),
        ).rejects.toThrow('영업시간은 월~일 일곱 요일을 함께 보냅니다.');
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });
    });

    describe('운영 조건 — 점포 주소 · 점포 연락처', () => {
      const verified = {
        bizRegistrationNumber: '1234567890',
        bizCeoName: '김대표',
        bizOpenDate: new Date('2020-03-02T00:00:00Z'),
      };

      it('미운영 → 운영은 주소 · 연락처가 있어야 한다', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ businessProfile: verified }),
        );
        await expect(
          service.update(
            BM,
            OWN_BP,
            11,
            updateDto({ storeStatus: 'OPERATING', phone: null, address: null }),
          ),
        ).rejects.toThrow(
          '운영으로 바꾸려면 다음이 필요합니다 — 점포 주소, 점포 연락처.',
        );
      });

      it('운영 중인 점포는 있던 주소 · 연락처를 지울 수 없다', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ storeStatusCode: 'OPERATING', businessProfile: verified }),
        );
        await expect(
          service.update(
            BM,
            OWN_BP,
            11,
            updateDto({ storeStatus: 'OPERATING', address: null }),
          ),
        ).rejects.toThrow('운영 중인 점포의 주소는 지울 수 없습니다.');
        await expect(
          service.update(
            BM,
            OWN_BP,
            11,
            updateDto({ storeStatus: 'OPERATING', phone: null }),
          ),
        ).rejects.toThrow('운영 중인 점포의 연락처는 지울 수 없습니다.');
      });

      // 좌표처럼 폐점으로 저장할 때도 지울 수 없다 — 화면은 주소 · 연락처를 다시 보낸다.
      it('운영 → 폐점으로 저장할 때도 있던 주소 · 연락처를 지울 수 없다', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ storeStatusCode: 'OPERATING', businessProfile: verified }),
        );
        await expect(
          service.update(
            BM,
            OWN_BP,
            11,
            updateDto({ storeStatus: 'CLOSED', address: null }),
          ),
        ).rejects.toThrow('운영 중인 점포의 주소는 지울 수 없습니다.');
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('이미 운영 중인데 주소 · 연락처가 빈 점포는 빈 채로도 저장된다(좌표와 같다, 2026-12-02 사용자 결정)', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({
            storeStatusCode: 'OPERATING',
            businessProfile: verified,
            phone: null,
            address: null,
          }),
        );
        await expect(
          service.update(
            BM,
            OWN_BP,
            11,
            updateDto({ storeStatus: 'OPERATING', phone: null, address: null }),
          ),
        ).resolves.toEqual({ closing: null });
      });

      it('상세 · 전환 확인의 missingForOperation 에 주소 · 연락처가 들어간다', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ businessProfile: verified, phone: null, address: ' ' }),
        );
        const check = await service.transitionCheck(BM, OWN_BP, 11);
        expect(check.missingForOperation).toEqual(['ADDRESS', 'PHONE']);
      });
    });

    describe('create', () => {
      it('점포 소개 · 영업시간 · 편의시설을 함께 저장한다(이력은 「등록」 하나)', async () => {
        await service.create(BM, OWN_BP, {
          ...updateDto(),
          storeTypeCode: 'DIRECT',
          introduction: '소개',
          businessHours: week(),
          breakTimes: {},
          amenities: ['DELIVERY'],
        } as unknown as CreateStoreDto);
        expect(prisma.store.create.mock.calls[0][0].data.introduction).toBe(
          '소개',
        );
        expect(
          prisma.storeBusinessHour.createMany.mock.calls[0][0].data,
        ).toHaveLength(7);
        expect(prisma.storeAmenity.createMany).toHaveBeenCalledWith({
          data: [{ storeId: 50, amenity: 'DELIVERY', createdBy: 7 }],
        });
        expect(historyRows().map((h) => h.field)).toEqual(['등록']);
      });

      it('영업시간 규칙을 어기면 트랜잭션 전에 400', async () => {
        await expect(
          service.create(BM, OWN_BP, {
            ...updateDto(),
            storeTypeCode: 'DIRECT',
            businessHours: week().slice(0, 3),
          } as unknown as CreateStoreDto),
        ).rejects.toThrow('영업시간은 월~일 일곱 요일을 함께 보냅니다.');
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('영업시간이 없으면 행을 만들지 않는다', async () => {
        await service.create(BM, OWN_BP, {
          ...updateDto(),
          storeTypeCode: 'DIRECT',
        } as unknown as CreateStoreDto);
        expect(prisma.storeBusinessHour.createMany).not.toHaveBeenCalled();
        expect(prisma.storeAmenity.createMany).not.toHaveBeenCalled();
      });
    });

    describe('detail', () => {
      it('점포 소개 · 영업시간 7행 · 묶음 브레이크 타임 · 편의시설 · 대표와 서브 이미지(순서대로)를 준다', async () => {
        const image = (fileId: number, kind: string, order: number | null) => ({
          fileId,
          fileName: `${fileId}.png`,
          fileType: 'PNG',
          sizeBytes: 100,
          storageKey: `stores/11/${fileId}.png`,
          imageKind: kind,
          displayOrder: order,
        });
        prisma.store.findFirst.mockResolvedValue(
          storeRow({
            introduction: '소개',
            businessHours: savedHours(),
            amenities: [{ amenity: 'PARKING' }, { amenity: 'WIFI' }],
            imageFiles: [
              image(81, 'SUB', 1),
              image(82, 'SUB', 2),
              image(80, 'MAIN', null),
            ],
          }),
        );
        const detail = await service.detail(BM, OWN_BP, 11);
        expect(detail.introduction).toBe('소개');
        expect(detail.businessHours).toHaveLength(7);
        expect(detail.businessHours[0]).toEqual({
          dayOfWeek: 'MON',
          isRegularHoliday: false,
          openTime: '09:00',
          closeTime: '18:00',
          isOpen24Hours: false,
          closesNextDay: false,
          breakStartTime: '15:00',
          breakEndTime: '16:00',
        });
        expect(detail.breakTimes).toEqual({
          weekday: { startTime: '15:00', endTime: '16:00' },
          weekend: null,
        });
        expect(detail.amenities).toEqual(['PARKING', 'WIFI']);
        expect(detail.image).toMatchObject({ fileId: 80 });
        expect(detail.subImages).toEqual([
          {
            fileId: 81,
            fileName: '81.png',
            fileType: 'PNG',
            sizeBytes: 100,
            displayOrder: 1,
            url: 'https://signed/stores/11/81.png',
          },
          expect.objectContaining({ fileId: 82, displayOrder: 2 }),
        ]);
        expect(
          prisma.store.findFirst.mock.calls[0][0].select.imageFiles.orderBy,
        ).toEqual([{ displayOrder: 'asc' }, { fileId: 'asc' }]);
      });

      it('운영정보가 없으면 null · 빈 목록', async () => {
        const detail = await service.detail(BM, OWN_BP, 11);
        expect(detail).toMatchObject({
          introduction: null,
          businessHours: [],
          breakTimes: { weekday: null, weekend: null },
          amenities: [],
          image: null,
          subImages: [],
        });
      });
    });

    describe('SNS URL · 점포 공지', () => {
      const NOTICE = {
        content: '첫 줄\n둘째 줄',
        startDate: '2026-12-16',
        endDate: '2026-12-31',
      };
      const savedNotice = {
        noticeContent: NOTICE.content,
        noticeStartDate: new Date('2026-12-16T00:00:00Z'),
        noticeEndDate: new Date('2026-12-31T00:00:00Z'),
      };
      const TEXT = '2026-12-16 ~ 2026-12-31\n첫 줄\n둘째 줄';
      /** 잠근 뒤 다시 읽는 공지 */
      const lockedNotice = (row: Record<string, unknown>) =>
        (tx.store = {
          ...prisma.store,
          findUniqueOrThrow: jest.fn().mockResolvedValue(row),
        });
      beforeEach(() => lockedNotice(storeRow()));

      it('SNS URL 을 저장하고 바뀌었을 때만 이력을 남긴다 — 빼면 지운다', async () => {
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ snsUrl: 'https://a.kr' }),
        );
        await service.update(
          BM,
          OWN_BP,
          11,
          updateDto({ snsUrl: 'https://a.kr' }),
        );
        expect(historyRows()).toEqual([]);
        await service.update(BM, OWN_BP, 11, updateDto());
        expect(prisma.store.updateMany.mock.calls[1][0].data.snsUrl).toBeNull();
        expect(historyRows()).toEqual([
          expect.objectContaining({
            field: 'SNS URL',
            beforeValue: 'https://a.kr',
            afterValue: null,
          }),
        ]);
      });

      it('등록도 SNS URL 을 저장한다', async () => {
        tx.$queryRaw.mockResolvedValue([{ storeCode: 'ST000049' }]);
        await service.create(BM, OWN_BP, {
          ...updateDto({ snsUrl: 'https://a.kr' }),
          storeTypeCode: 'DIRECT',
        } as unknown as CreateStoreDto);
        expect(prisma.store.create.mock.calls[0][0].data.snsUrl).toBe(
          'https://a.kr',
        );
      });

      it('점포 등록 · 수정은 공지 칸을 쓰지 않는다 — 공지는 :id/notice 만 바꾼다', async () => {
        prisma.store.findFirst.mockResolvedValue(storeRow(savedNotice));
        await service.update(BM, OWN_BP, 11, updateDto());
        tx.$queryRaw.mockResolvedValue([{ storeCode: 'ST000049' }]);
        await service.create(BM, OWN_BP, {
          ...updateDto(),
          storeTypeCode: 'DIRECT',
        } as unknown as CreateStoreDto);
        for (const data of [
          prisma.store.updateMany.mock.calls[0][0].data,
          prisma.store.create.mock.calls[0][0].data,
        ]) {
          for (const key of Object.keys(savedNotice))
            expect(data).not.toHaveProperty(key);
        }
      });

      it('상세는 SNS URL 과 공지를 주고, 공지 날짜는 YYYY-MM-DD 다', async () => {
        await expect(service.detail(BM, OWN_BP, 11)).resolves.toMatchObject({
          snsUrl: null,
          notice: null,
        });
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ snsUrl: 'https://a.kr', ...savedNotice }),
        );
        await expect(service.detail(BM, OWN_BP, 11)).resolves.toMatchObject({
          snsUrl: 'https://a.kr',
          notice: NOTICE,
        });
      });

      it('공지를 점포 행을 잠근 채 저장하고 이력에 기간 · 내용을 남긴다', async () => {
        await expect(
          service.putNotice(BM, OWN_BP, 11, NOTICE),
        ).resolves.toEqual(NOTICE);
        expect(tx.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
        const [sql, ...values] = tx.$executeRaw.mock.calls[0];
        expect(values).toEqual([
          NOTICE.content,
          NOTICE.startDate,
          NOTICE.endDate,
          11,
        ]);
        // 이미지와 같이 stores.updated_at 을 올리지 않는다 — 열어 둔 수정 화면이 409 가 되지 않게.
        expect(sql.join('')).not.toContain('updated');
        expect(historyRows()).toEqual([
          expect.objectContaining({
            storeId: 11,
            field: '점포 공지',
            beforeValue: null,
            afterValue: TEXT,
            changedBy: 7,
          }),
        ]);
      });

      it('있던 공지는 바꾸고, 잠근 뒤 읽은 값을 이력의 변경 전으로 쓴다', async () => {
        lockedNotice(savedNotice);
        await service.putNotice(BM, OWN_BP, 11, {
          ...NOTICE,
          endDate: NOTICE.startDate,
        });
        expect(historyRows()).toEqual([
          expect.objectContaining({
            beforeValue: TEXT,
            afterValue: '2026-12-16 ~ 2026-12-16\n첫 줄\n둘째 줄',
          }),
        ]);
      });

      it('같은 공지면 쓰지 않고 이력도 없다', async () => {
        lockedNotice(savedNotice);
        await expect(
          service.putNotice(BM, OWN_BP, 11, NOTICE),
        ).resolves.toEqual(NOTICE);
        expect(tx.$executeRaw).not.toHaveBeenCalled();
        expect(historyRows()).toEqual([]);
      });

      it('종료일이 시작일보다 앞서면 400', async () => {
        await expect(
          service.putNotice(BM, OWN_BP, 11, {
            ...NOTICE,
            endDate: '2026-12-15',
          }),
        ).rejects.toThrow(
          new BadRequestException('공지 종료일은 시작일 이후로 선택해 주세요.'),
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('지우면 세 칸을 비우고 이력을 남긴다 — 없으면 아무것도 하지 않는다', async () => {
        await service.removeNotice(BM, OWN_BP, 11);
        expect(tx.$executeRaw).not.toHaveBeenCalled();
        expect(historyRows()).toEqual([]);
        lockedNotice(savedNotice);
        await service.removeNotice(BM, OWN_BP, 11);
        expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual([
          null,
          null,
          null,
          11,
        ]);
        expect(historyRows()).toEqual([
          expect.objectContaining({
            field: '점포 공지',
            beforeValue: TEXT,
            afterValue: null,
          }),
        ]);
      });

      it('폐점(잠근 뒤 폐점 포함) · BP 미사용은 409, 범위 밖 · 그 사이 지운 점포는 404', async () => {
        const both = async (error: Error) => {
          await expect(
            service.putNotice(BM, OWN_BP, 11, NOTICE),
          ).rejects.toThrow(error);
          await expect(service.removeNotice(BM, OWN_BP, 11)).rejects.toThrow(
            error,
          );
        };
        const closed = new ConflictException('폐점한 점포는 고칠 수 없습니다.');
        tx.$queryRaw.mockResolvedValue([
          { storeStatusCode: 'CLOSED', isDeleted: false },
        ]);
        await both(closed);
        tx.$queryRaw.mockResolvedValue([
          { storeStatusCode: 'OPERATING', isDeleted: true },
        ]);
        await both(new NotFoundException('점포를 찾을 수 없습니다'));
        prisma.store.findFirst.mockResolvedValue(
          storeRow({ storeStatusCode: 'CLOSED' }),
        );
        await both(closed);
        prisma.store.findFirst.mockResolvedValue(
          storeRow({
            bpCode: { ...storeRow().bpCode, accountStatusCode: 'INACTIVE' },
          }),
        );
        await both(
          new ConflictException(
            '소속 BP가 미사용 상태여서 이 업무를 할 수 없습니다. 조회는 그대로 됩니다.',
          ),
        );
        prisma.store.findFirst.mockResolvedValue(null);
        await both(new NotFoundException('점포를 찾을 수 없습니다'));
        expect(tx.$executeRaw).not.toHaveBeenCalled();
      });
    });

    describe('서브 이미지', () => {
      const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const upload = { buffer: PNG, size: 1024, originalname: '내부.png' };
      const sub = (fileId: number, displayOrder: number) => ({
        fileId,
        fileName: `${fileId}.png`,
        fileType: 'PNG',
        sizeBytes: 100,
        storageKey: `stores/11/${fileId}.png`,
        displayOrder,
      });

      describe('addSubImage', () => {
        it('맨 뒤 순서로 올리고 이력에 서브 이미지 목록 전후를 남긴다', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue([sub(81, 1), sub(82, 2)]);
          prisma.storeImageFile.create.mockImplementation(
            ({ data }: { data: { displayOrder: number; fileName: string } }) =>
              Promise.resolve({
                ...sub(90, data.displayOrder),
                fileName: data.fileName,
              }),
          );
          const saved = await service.addSubImage(BM, OWN_BP, 11, upload);

          const [key, , kind, options] = storage!.put.mock.calls[0];
          expect(key).toMatch(/^stores\/11\/[0-9a-f-]{36}\.png$/);
          expect(kind).toBe('PNG');
          expect(options).toEqual({ thumbnail: STORE_IMAGE_THUMBNAIL });
          expect(tx.$queryRaw.mock.calls[0][0].join('')).toContain(
            'FOR UPDATE',
          );
          expect(tx.storeImageFile.findMany.mock.calls[0][0].where).toEqual({
            storeId: 11,
            isDeleted: false,
            imageKind: 'SUB',
          });
          expect(prisma.storeImageFile.create.mock.calls[0][0].data).toEqual({
            storeId: 11,
            imageKind: 'SUB',
            displayOrder: 3,
            fileName: '내부.png',
            fileType: 'PNG',
            sizeBytes: 1024,
            storageKey: key,
            createdBy: 7,
          });
          expect(historyRows()).toEqual([
            expect.objectContaining({
              field: '서브 이미지',
              beforeValue: '1. 81.png / 2. 82.png',
              afterValue: '1. 81.png / 2. 82.png / 3. 내부.png',
            }),
          ]);
          expect(saved).toMatchObject({ fileId: 90, displayOrder: 3 });
        });

        // 순서는 지우기가 늘 당겨 두지만, 손으로 고친 DB 처럼 빈틈(1 · 3)이 있으면 「장 수 + 1」이 3 과 겹쳐
        // EXCLUDE 위반(23P01, Prisma 가 P2002 로 바꾸지 않는다)이 500 이 된다 — 붙이기 전에 1부터 다시 매긴다.
        it('순서에 빈틈이 있으면 먼저 1부터 다시 매기고 맨 뒤에 붙인다', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue([sub(81, 1), sub(82, 3)]);
          prisma.storeImageFile.create.mockImplementation(
            ({ data }: { data: { displayOrder: number; fileName: string } }) =>
              Promise.resolve({
                ...sub(90, data.displayOrder),
                fileName: data.fileName,
              }),
          );
          await service.addSubImage(BM, OWN_BP, 11, upload);
          expect(tx.$executeRaw.mock.calls[0][0].values).toEqual([
            7, 81, 1, 82, 2,
          ]);
          expect(
            prisma.storeImageFile.create.mock.calls[0][0].data.displayOrder,
          ).toBe(3);
          expect(historyRows()[0]).toMatchObject({
            beforeValue: '1. 81.png / 2. 82.png',
            afterValue: '1. 81.png / 2. 82.png / 3. 내부.png',
          });
        });

        it('이미 9장이면 올리기 전에 409 — 파일을 저장소에 보내지 않는다', async () => {
          prisma.storeImageFile.count.mockResolvedValue(9);
          await expect(
            service.addSubImage(BM, OWN_BP, 11, upload),
          ).rejects.toThrow(
            new ConflictException('서브 이미지는 9장까지 올릴 수 있습니다.'),
          );
          expect(storage!.put).not.toHaveBeenCalled();
          expect(prisma.storeImageFile.count.mock.calls[0][0].where).toEqual({
            storeId: 11,
            isDeleted: false,
            imageKind: 'SUB',
          });
        });

        it('잠금 안에서 다시 세어 9장이면 409 이고 올린 파일을 지운다', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue(
              Array.from({ length: 9 }, (_, i) => sub(81 + i, i + 1)),
            );
          await expect(
            service.addSubImage(BM, OWN_BP, 11, upload),
          ).rejects.toBeInstanceOf(ConflictException);
          expect(prisma.storeImageFile.create).not.toHaveBeenCalled();
          expect(storage!.delete).toHaveBeenCalledWith(
            storage!.put.mock.calls[0][0],
          );
        });

        it('파일이 없거나 JPG · PNG 가 아니면 400, 폐점한 점포는 409', async () => {
          await expect(
            service.addSubImage(BM, OWN_BP, 11, undefined),
          ).rejects.toThrow('서브 이미지 파일을 골라 주세요.');
          await expect(
            service.addSubImage(BM, OWN_BP, 11, {
              ...upload,
              buffer: Buffer.from('GIF89a'),
            }),
          ).rejects.toBeInstanceOf(BadRequestException);
          prisma.store.findFirst.mockResolvedValue(
            storeRow({ storeStatusCode: 'CLOSED' }),
          );
          await expect(
            service.addSubImage(BM, OWN_BP, 11, upload),
          ).rejects.toBeInstanceOf(ConflictException);
          expect(storage!.put).not.toHaveBeenCalled();
        });
      });

      describe('reorderSubImages', () => {
        it('지금 서브 이미지 전체를 새 순서로 받아 한 문장으로 순서를 바꾸고 이력을 남긴다', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValueOnce([sub(81, 1), sub(82, 2), sub(83, 3)])
            .mockResolvedValueOnce([sub(83, 1), sub(81, 2), sub(82, 3)]);
          const list = await service.reorderSubImages(
            BM,
            OWN_BP,
            11,
            [83, 81, 82],
          );

          expect(tx.$queryRaw.mock.calls[0][0].join('')).toContain(
            'FOR UPDATE',
          );
          const sql = tx.$executeRaw.mock.calls[0][0];
          expect(sql.strings.join('')).toContain('UPDATE store_image_files');
          expect(sql.values).toEqual([7, 83, 1, 81, 2, 82, 3]);
          expect(historyRows()).toEqual([
            expect.objectContaining({
              field: '서브 이미지',
              beforeValue: '1. 81.png / 2. 82.png / 3. 83.png',
              afterValue: '1. 83.png / 2. 81.png / 3. 82.png',
            }),
          ]);
          expect(list.map((i) => [i.fileId, i.displayOrder])).toEqual([
            [83, 1],
            [81, 2],
            [82, 3],
          ]);
        });

        it('지금 목록과 다르면(그 사이 올리거나 지움) 409, 바꾸지 않는다', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue([sub(81, 1), sub(82, 2)]);
          await expect(
            service.reorderSubImages(BM, OWN_BP, 11, [82]),
          ).rejects.toThrow(
            new ConflictException(
              '서브 이미지가 그 사이 바뀌었습니다. 다시 불러온 뒤 순서를 정해 주세요.',
            ),
          );
          await expect(
            service.reorderSubImages(BM, OWN_BP, 11, [82, 99]),
          ).rejects.toBeInstanceOf(ConflictException);
          expect(tx.$executeRaw).not.toHaveBeenCalled();
        });

        // 휴대폰 사진은 이름이 겹치기 쉽다(image.jpg) — 이름만 적으면 전후가 같아 이력이 빠진다.
        it('같은 이름끼리 순서를 바꿔도 이력을 남긴다 — 겹치는 이름에는 파일 id 를 붙인다', async () => {
          const same = (fileId: number, displayOrder: number) => ({
            ...sub(fileId, displayOrder),
            fileName: 'image.jpg',
          });
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValueOnce([same(81, 1), same(82, 2)])
            .mockResolvedValueOnce([same(82, 1), same(81, 2)]);
          await service.reorderSubImages(BM, OWN_BP, 11, [82, 81]);
          expect(historyRows()).toEqual([
            expect.objectContaining({
              field: '서브 이미지',
              beforeValue: '1. image.jpg (#81) / 2. image.jpg (#82)',
              afterValue: '1. image.jpg (#82) / 2. image.jpg (#81)',
            }),
          ]);
        });

        it('순서가 그대로면 아무것도 쓰지 않는다', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue([sub(81, 1), sub(82, 2)]);
          await service.reorderSubImages(BM, OWN_BP, 11, [81, 82]);
          expect(tx.$executeRaw).not.toHaveBeenCalled();
          expect(historyRows()).toEqual([]);
        });
      });

      describe('removeSubImage', () => {
        it('지움 표시하고 남은 것을 1부터 다시 매기며 이력을 남긴다', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue([sub(81, 1), sub(82, 2), sub(83, 3)]);
          await service.removeSubImage(BM, OWN_BP, 11, 82);
          expect(tx.storeImageFile.update).toHaveBeenCalledWith({
            where: { fileId: 82 },
            data: { isDeleted: true, updatedBy: 7 },
          });
          expect(tx.$executeRaw.mock.calls[0][0].values).toEqual([
            7, 81, 1, 83, 2,
          ]);
          expect(historyRows()).toEqual([
            expect.objectContaining({
              field: '서브 이미지',
              beforeValue: '1. 81.png / 2. 82.png / 3. 83.png',
              afterValue: '1. 81.png / 2. 83.png',
            }),
          ]);
        });

        it('맨 뒤를 지우면 다시 매길 것이 없다', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue([sub(81, 1), sub(82, 2)]);
          await service.removeSubImage(BM, OWN_BP, 11, 82);
          expect(tx.$executeRaw).not.toHaveBeenCalled();
        });

        it('이 점포의 이미 지운 서브 이미지면 아무것도 하지 않는다(204 — 두 번 눌러도 같다)', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue([sub(81, 1)]);
          tx.storeImageFile.count = jest.fn().mockResolvedValue(1);
          await service.removeSubImage(BM, OWN_BP, 11, 99);
          expect(tx.storeImageFile.count.mock.calls[0][0].where).toEqual({
            fileId: 99,
            storeId: 11,
            imageKind: 'SUB',
            isDeleted: true,
          });
          expect(tx.storeImageFile.update).not.toHaveBeenCalled();
          expect(historyRows()).toEqual([]);
        });

        // 대표 이미지 id 나 다른 점포 이미지 id 를 204 로 받으면 화면은 지운 줄 알지만 아무것도 지워지지 않는다.
        it('이 점포의 서브 이미지가 아닌 id(대표 · 다른 점포 · 없는 id)는 404', async () => {
          tx.storeImageFile.findMany = jest
            .fn()
            .mockResolvedValue([sub(81, 1)]);
          tx.storeImageFile.count = jest.fn().mockResolvedValue(0);
          await expect(
            service.removeSubImage(BM, OWN_BP, 11, 70),
          ).rejects.toThrow(
            new NotFoundException('서브 이미지를 찾을 수 없습니다'),
          );
          expect(tx.storeImageFile.update).not.toHaveBeenCalled();
        });

        it('폐점한 점포면 순서 바꾸기 · 지우기 모두 409', async () => {
          prisma.store.findFirst.mockResolvedValue(
            storeRow({ storeStatusCode: 'CLOSED' }),
          );
          await expect(
            service.reorderSubImages(BM, OWN_BP, 11, [81]),
          ).rejects.toBeInstanceOf(ConflictException);
          await expect(
            service.removeSubImage(BM, OWN_BP, 11, 81),
          ).rejects.toBeInstanceOf(ConflictException);
          expect(prisma.$transaction).not.toHaveBeenCalled();
        });
      });
    });
  });
});
