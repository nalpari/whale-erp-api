import type { AdminScopeService } from '../admin-scope/admin-scope.service';
import { coversWhere } from '../base-info/store-schedule';
import { dateOnly } from '../common/date-only';
import type { PrismaService } from '../prisma/prisma.service';
import * as kstDate from '../staff-members/kst-date';
import { addDays, kstToday } from '../staff-members/kst-date';
import type {
  SaveStoreApplyDto,
  StoreProductSettingInputDto,
} from './dto/store-product.dto';
import { StoreProductsService } from './store-products.service';

describe('StoreProductsService.saveApply', () => {
  const tx = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    productList: { findFirst: jest.fn(), findMany: jest.fn() },
    storeMasterDataSetting: { findUnique: jest.fn(), upsert: jest.fn() },
    productListSchedule: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      createManyAndReturn: jest.fn(({ data }: { data: object[] }) =>
        Promise.resolve(
          data.map((row, i) => ({ ...row, productListScheduleId: 900 + i })),
        ),
      ),
      update: jest.fn(),
    },
    productListScheduleHistory: {
      findMany: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
  };
  const prisma = {
    adminAccount: { findFirst: jest.fn() },
    store: { findFirst: jest.fn() },
    productList: { findFirst: jest.fn(), findMany: jest.fn() },
    productListSchedule: { findMany: jest.fn() },
    productListScheduleHistory: { findMany: jest.fn() },
    storeMasterDataSetting: { findUnique: jest.fn() },
    $transaction: jest.fn((work: (t: typeof tx) => unknown) => work(tx)),
  };
  const scope = { getManageableStores: jest.fn() };
  const service = new StoreProductsService(
    prisma as unknown as PrismaService,
    scope as unknown as AdminScopeService,
  );
  const bp = { bpCodeId: 7, isPlatformCaller: false };
  const savedAt = new Date('2026-12-18T01:00:00.000Z');
  const dto = (over: Partial<SaveStoreApplyDto> = {}): SaveStoreApplyDto => ({
    base: { productListId: 5 },
    periods: [
      { productListId: 6, startDate: '2099-12-20', endDate: '2099-12-31' },
    ],
    updatedAt: savedAt.toISOString(),
    ...over,
  });
  const save = (body = dto()) => service.saveApply(1, bp, 3, body);
  const given = (roleTypeCode: string, storeStatusCode = 'OPERATING') => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode,
      stores: [{ storeId: 3, isHq: false }],
    });
    prisma.store.findFirst.mockResolvedValue({ storeId: 3, storeStatusCode });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.adminAccount.findFirst.mockResolvedValue({
      bpCodeId: 7,
      roleTypeCode: 'BM',
      bpCode: { isPlatform: false },
    });
    given('BM');
    tx.productList.findFirst.mockResolvedValue({ productListId: 5 });
    tx.productList.findMany.mockResolvedValue([
      { productListId: 5, name: '표준', isStandard: true, priceLists: [] },
      { productListId: 6, name: '겨울', isStandard: false, priceLists: [] },
    ]);
    tx.storeMasterDataSetting.findUnique.mockResolvedValue({
      updatedAt: savedAt,
    });
    tx.storeMasterDataSetting.upsert.mockResolvedValue({
      updatedAt: new Date('2026-12-18T02:00:00.000Z'),
    });
    tx.productListSchedule.findMany.mockResolvedValue([]);
    tx.productListScheduleHistory.findMany.mockResolvedValue([]);
  });

  const appliedFrom = new Date('2026-12-01T00:00:00.000Z');
  const savedDefault = (productListId: number, id = 11) => ({
    productListScheduleId: id,
    listRole: 'DEFAULT',
    productListId,
    startDate: null,
    endDate: null,
    generalPriceListId: null,
    promotionPriceListId: null,
    createdAt: appliedFrom,
  });
  const savedPeriod = {
    ...savedDefault(6, 12),
    listRole: 'PERIOD',
    startDate: new Date('2099-12-20T00:00:00.000Z'),
    endDate: new Date('2099-12-31T00:00:00.000Z'),
  };

  describe('예정된 기본(익일부터 복사)이 있을 때 — A안(2026-12-24)', () => {
    const day = (n: number) => addDays(kstToday(), n);
    // 지난 기본(10) · 오늘 기본(11, 오늘 끝남) · 예정된 기본(12, 익일부터)
    const rows = () => [
      { ...savedDefault(5, 10), endDate: day(-3) as Date | null },
      { ...savedDefault(6, 11), startDate: day(-2), endDate: day(0) },
      { ...savedDefault(5, 12), startDate: day(1) },
    ];

    it('기본을 그대로 두고 저장하면 예정된 기본도 그대로', async () => {
      tx.productListSchedule.findMany.mockResolvedValue(rows());
      await save(dto({ base: { productListId: 6 }, periods: [] }));
      expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
      expect(tx.productListSchedule.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('기본을 바꿔 저장하면 오늘부터 새 기본, 예정된 기본은 없어진다 — 새 기본은 오늘 기본의 시작일을 잇는다', async () => {
      tx.productListSchedule.findMany.mockResolvedValue(rows());
      await save(dto({ base: { productListId: 5 }, periods: [] }));
      // 예정된 기본은 삭제, 오늘 기본은 제자리에서 새 기본으로(시작일은 그대로)
      expect(tx.productListSchedule.deleteMany).toHaveBeenCalledWith({
        where: { productListScheduleId: { in: [12] } },
      });
      expect(tx.productListSchedule.update).toHaveBeenCalledWith({
        where: { productListScheduleId: 11 },
        data: expect.objectContaining({
          listRole: 'DEFAULT',
          productListId: 5,
          startDate: day(-2),
          endDate: null,
        }) as object,
      });
      expect(tx.productListSchedule.createManyAndReturn).not.toHaveBeenCalled();
      const [[{ data: histories }]] = tx.productListScheduleHistory.createMany
        .mock.calls as [[{ data: Record<string, unknown>[] }]];
      expect(
        histories.map((h) => [
          h.productListScheduleId,
          h.changeType,
          h.productListId,
        ]),
      ).toEqual([
        [12, 'DELETE', 5],
        [11, 'UPDATE', 5],
      ]);
    });
  });

  it('바뀐 줄만 고친다 — 기본은 제자리에서 고치고 바뀐 뒤 값을 이력에 기록한다', async () => {
    tx.productListSchedule.findMany.mockResolvedValue([
      savedDefault(6),
      savedPeriod,
    ]);
    await save();
    expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
    expect(tx.productListSchedule.createManyAndReturn).not.toHaveBeenCalled();
    expect(tx.productListSchedule.update).toHaveBeenCalledWith({
      where: { productListScheduleId: 11 },
      data: expect.objectContaining({
        productListId: 5,
        updatedBy: 1,
      }) as object,
    });
    // 기간 줄은 그대로 — 이력은 기본 하나
    expect(tx.productListScheduleHistory.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          productListScheduleId: 11,
          changeType: 'UPDATE',
          storeId: 3,
          listRole: 'DEFAULT',
          productListId: 5,
          createdBy: 1,
        }),
      ],
    });
  });

  it('기간 줄의 줄 번호로 짝짓는다 — 같은 리스트의 기간 둘을 한 번에 고쳐도 그 줄이 고쳐진다', async () => {
    const later = {
      ...savedPeriod,
      productListScheduleId: 13,
      startDate: new Date('2099-12-25T00:00:00.000Z'),
      endDate: new Date('2099-12-31T00:00:00.000Z'),
    };
    const first = {
      ...savedPeriod,
      productListScheduleId: 12,
      startDate: new Date('2099-12-20T00:00:00.000Z'),
      endDate: new Date('2099-12-22T00:00:00.000Z'),
    };
    tx.productListSchedule.findMany.mockResolvedValue([
      savedDefault(5),
      later,
      first,
    ]);
    await save(
      dto({
        periods: [
          {
            productListScheduleId: 12,
            productListId: 6,
            startDate: '2099-12-20',
            endDate: '2099-12-23',
          },
          {
            productListScheduleId: 13,
            productListId: 6,
            startDate: '2099-12-25',
            endDate: '2100-01-05',
          },
        ],
      }),
    );
    const updates = (
      tx.productListSchedule.update.mock.calls as [
        { where: { productListScheduleId: number }; data: { endDate: Date } },
      ][]
    ).map(([u]) => [u.where.productListScheduleId, u.data.endDate]);
    expect(updates).toEqual([
      [12, new Date('2099-12-23T00:00:00.000Z')],
      [13, new Date('2100-01-05T00:00:00.000Z')],
    ]);
  });

  it.each([
    ['저장된 줄이 아닌 번호', [99]],
    ['기본 줄의 번호', [11]],
    ['같은 번호 두 번', [12, 12]],
  ])('기간 줄 번호가 %s 이면 400', async (_, ids) => {
    tx.productListSchedule.findMany.mockResolvedValue([
      savedDefault(5),
      savedPeriod,
    ]);
    await expect(
      save(
        dto({
          periods: ids.map((id, i) => ({
            productListScheduleId: id,
            productListId: 6,
            startDate: `2099-12-2${i}`,
            endDate: `2099-12-2${i}`,
          })),
        }),
      ),
    ).rejects.toMatchObject({
      status: 400,
      message: '저장된 기간 줄을 찾을 수 없습니다. 화면을 다시 불러와 주세요.',
    });
    expect(tx.productListSchedule.update).not.toHaveBeenCalled();
  });

  it('바뀐 줄이 없으면 이력 · 줄을 쓰지 않는다', async () => {
    tx.productListSchedule.findMany.mockResolvedValue([
      savedDefault(5),
      savedPeriod,
    ]);
    await save();
    expect(tx.productListScheduleHistory.createMany).not.toHaveBeenCalled();
    expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
    expect(tx.productListSchedule.createManyAndReturn).not.toHaveBeenCalled();
  });

  const endedPeriod = {
    ...savedDefault(6, 13),
    listRole: 'PERIOD',
    startDate: new Date('2020-01-01T00:00:00.000Z'),
    endDate: new Date('2020-01-31T00:00:00.000Z'),
  };

  it('끝난 기간 줄은 보내지 않아도 그대로 유지된다 — 보내도 같다', async () => {
    tx.productListSchedule.findMany.mockResolvedValue([
      savedDefault(5),
      savedPeriod,
      endedPeriod,
    ]);
    await save();
    await save(
      dto({
        periods: [
          ...dto().periods,
          { productListId: 6, startDate: '2020-01-01', endDate: '2020-01-31' },
        ],
      }),
    );
    expect(tx.productListScheduleHistory.createMany).not.toHaveBeenCalled();
    expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
    expect(tx.productListSchedule.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('끝난 줄을 빼고 진행 중 · 예정 기간 줄이 200줄을 넘으면 400 — 끝난 줄은 세지 않는다', async () => {
    const periods = (n: number) =>
      Array.from({ length: n }, (_, i) => {
        const day = new Date(Date.UTC(2090, 0, 1 + i * 2))
          .toISOString()
          .slice(0, 10);
        return { productListId: 6, startDate: day, endDate: day };
      });
    tx.productListSchedule.findMany.mockResolvedValue([
      savedDefault(5),
      ...Array.from({ length: 300 }, (_, i) => ({
        ...endedPeriod,
        productListScheduleId: 1000 + i,
        startDate: new Date(Date.UTC(2000, 0, 1 + i * 2)),
        endDate: new Date(Date.UTC(2000, 0, 1 + i * 2)),
      })),
    ]);
    await expect(save(dto({ periods: periods(201) }))).rejects.toThrow(
      '기간 상품 리스트는 200개까지 저장할 수 있습니다.',
    );
    await expect(save(dto({ periods: periods(200) }))).resolves.toBeDefined();
  });

  it('점포 적용 조회는 지난 기본을 날짜 구간으로 싣는다 — 삭제된 리스트도 삭제 표시와 함께', async () => {
    prisma.productList.findFirst.mockResolvedValue({ productListId: 5 });
    prisma.productList.findMany.mockResolvedValue([
      { productListId: 5, name: '표준', isStandard: true, priceLists: [] },
    ]);
    prisma.storeMasterDataSetting.findUnique.mockResolvedValue(null);
    const changedAt = new Date('2026-12-22T01:00:00.000Z'); // 한국 12-22 10시
    prisma.productListSchedule.findMany.mockResolvedValue([
      {
        ...savedDefault(5),
        createdAt: changedAt,
        productList: { name: '표준', isStandard: true },
        generalPriceList: null,
        promotionPriceList: null,
      },
    ]);
    // 같은 기본 줄(11)을 12-01 에 겨울로 등록하고 12-22 10시에 표준으로 수정
    prisma.productListScheduleHistory.findMany.mockResolvedValue([
      {
        ...savedDefault(6),
        productListScheduleHistoryId: 1,
        changeType: 'CREATE',
        createdAt: appliedFrom,
        productList: { name: '겨울', isDeleted: true },
        generalPriceList: { name: '겨울가', isDeleted: true },
        promotionPriceList: null,
      },
      {
        ...savedDefault(5),
        productListScheduleHistoryId: 2,
        changeType: 'UPDATE',
        createdAt: changedAt,
        productList: { name: '표준', isDeleted: false },
        generalPriceList: null,
        promotionPriceList: null,
      },
    ]);
    const res = await service.apply(1, bp, 3);
    expect(res.baseHistories).toEqual([
      {
        productListId: 6,
        productListName: '겨울',
        isProductListDeleted: true,
        startDate: null,
        endDate: '2026-12-21',
        generalPriceListName: '겨울가',
        isGeneralPriceListDeleted: true,
        promotionPriceListName: null,
        isPromotionPriceListDeleted: false,
      },
    ]);
  });

  it.each(['FM', 'FA'])('가맹 역할 %s 는 403', async (role) => {
    given(role);
    await expect(save()).rejects.toMatchObject({ status: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('폐점 점포는 409', async () => {
    given('BA', 'CLOSED');
    await expect(save()).rejects.toMatchObject({
      status: 409,
      message: '폐점 점포는 조회만 할 수 있습니다.',
    });
  });

  it('확인 뒤 저장 전에 폐점됐으면 409 — 트랜잭션 안에서 점포 행을 잠그고 다시 본다', async () => {
    given('BA');
    tx.$queryRaw.mockResolvedValueOnce([{ storeStatusCode: 'CLOSED' }]);
    await expect(save()).rejects.toMatchObject({
      status: 409,
      message: '폐점 점포는 조회만 할 수 있습니다.',
    });
    expect(tx.productListSchedule.findMany).not.toHaveBeenCalled();
  });

  it('확인 뒤 저장 전에 삭제됐으면 404', async () => {
    given('BA');
    tx.$queryRaw.mockResolvedValueOnce([
      { storeStatusCode: 'OPERATING', isDeleted: true },
    ]);
    await expect(save()).rejects.toMatchObject({
      status: 404,
      message: '점포를 찾을 수 없습니다.',
    });
    expect(tx.productListSchedule.findMany).not.toHaveBeenCalled();
  });

  it('관리 범위 밖은 404', async () => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode: 'BM',
      stores: [],
    });
    await expect(save()).rejects.toMatchObject({ status: 404 });
    expect(prisma.store.findFirst).not.toHaveBeenCalled();
  });

  it('본사 · 다른 BP 점포는 찾지 않아 404', async () => {
    prisma.store.findFirst.mockResolvedValue(null);
    await expect(save()).rejects.toMatchObject({ status: 404 });
    expect(prisma.store.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { storeId: 3, bpCodeId: 7, isDeleted: false, isHq: false },
      }),
    );
  });

  it.each([
    ['다른 시각', '2026-12-18T00:59:00.000Z'],
    ['처음 저장이라며 null', null],
  ])('버전 충돌(%s)은 409 이고 쓰지 않는다', async (_name, updatedAt) => {
    await expect(save(dto({ updatedAt }))).rejects.toMatchObject({
      status: 409,
      message: '다른 사람이 먼저 바꿨습니다. 새로 고친 뒤 다시 저장해 주세요.',
    });
    expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
  });

  it('고를 수 없는 리스트는 400', async () => {
    await expect(
      save(dto({ base: { productListId: 99 } })),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('저장된 줄과 같은 줄은 지금 고를 수 없는 리스트여도 저장된다', async () => {
    tx.productListSchedule.findMany.mockResolvedValue([
      {
        listRole: 'PERIOD',
        productListId: 99,
        startDate: new Date('2027-01-01T00:00:00.000Z'),
        endDate: new Date('2027-01-31T00:00:00.000Z'),
        generalPriceListId: null,
        promotionPriceListId: null,
      },
    ]);
    await expect(
      save(
        dto({
          periods: [
            {
              productListId: 99,
              startDate: '2027-01-01',
              endDate: '2027-01-31',
            },
          ],
        }),
      ),
    ).resolves.toEqual({ updatedAt: '2026-12-18T02:00:00.000Z' });
    expect(tx.productListSchedule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { storeId: 3 } }),
    );
  });

  it('정상 저장 — 처음 저장하면 줄을 모두 넣고 새 버전을 준다', async () => {
    tx.storeMasterDataSetting.findUnique.mockResolvedValue(null);
    await expect(save(dto({ updatedAt: null }))).resolves.toEqual({
      updatedAt: '2026-12-18T02:00:00.000Z',
    });
    expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
    const by = {
      createdBy: 1,
      updatedBy: 1,
      createdAt: expect.any(Date) as Date,
    };
    expect(tx.productListSchedule.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          {
            storeId: 3,
            productListId: 5,
            listRole: 'DEFAULT',
            startDate: null,
            endDate: null,
            generalPriceListId: null,
            promotionPriceListId: null,
            ...by,
          },
          {
            storeId: 3,
            productListId: 6,
            listRole: 'PERIOD',
            startDate: new Date('2099-12-20T00:00:00.000Z'),
            endDate: new Date('2099-12-31T00:00:00.000Z'),
            generalPriceListId: null,
            promotionPriceListId: null,
            ...by,
          },
        ],
      }),
    );
    // 새 줄마다 등록 이력
    const [[{ data: histories }]] = tx.productListScheduleHistory.createMany
      .mock.calls as [
      [{ data: { changeType: string; productListScheduleId: number }[] }],
    ];
    expect(
      histories.map((h) => [h.productListScheduleId, h.changeType]),
    ).toEqual([
      [900, 'CREATE'],
      [901, 'CREATE'],
    ]);
    expect(tx.storeMasterDataSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { updatedBy: 1 } }),
    );
  });
});

describe('StoreProductsService 상품 줄 · 판매 설정', () => {
  const tx = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    product: { findMany: jest.fn() },
    productList: { findFirst: jest.fn() },
    productOption: { findMany: jest.fn() },
    storeProductSetting: {
      findMany: jest.fn(),
      createManyAndReturn: jest.fn(),
      updateMany: jest.fn(),
    },
    storeProductServiceSetting: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const prisma = {
    adminAccount: { findFirst: jest.fn() },
    store: { findFirst: jest.fn() },
    productListSchedule: { findMany: jest.fn(), findFirst: jest.fn() },
    productListScheduleHistory: { findMany: jest.fn() },
    productList: { findFirst: jest.fn() },
    categoryList: { findFirst: jest.fn() },
    priceListItem: { findMany: jest.fn() },
    product: { findMany: jest.fn() },
    $transaction: jest.fn((work: (t: typeof tx) => unknown) => work(tx)),
  };
  const scope = { getManageableStores: jest.fn() };
  const service = new StoreProductsService(
    prisma as unknown as PrismaService,
    scope as unknown as AdminScopeService,
  );
  const bp = { bpCodeId: 7, isPlatformCaller: false };
  const given = (roleTypeCode: string, storeStatusCode = 'OPERATING') => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode,
      stores: [{ storeId: 3, isHq: false }],
    });
    prisma.store.findFirst.mockResolvedValue({ storeId: 3, storeStatusCode });
  };
  const list = (over: Record<string, unknown> = {}) => ({
    productListId: 6,
    isStandard: false,
    isActive: true,
    isDeleted: false,
    storeProductLists: [{ isCategoryUsed: true }],
    ...over,
  });
  const priceList = (priceListId: number, over = {}) => ({
    priceListId,
    name: `가격${priceListId}`,
    isDeleted: false,
    startDate: null,
    endDate: null,
    ...over,
  });

  type ProductQuery = {
    where: unknown;
    include: {
      categoryProducts: { where: unknown };
      priceListItems: { where: unknown };
      productOptionSets: { where: unknown };
      storeProductSettings: { where: unknown };
    };
  };
  const productQuery = () =>
    (prisma.product.findMany.mock.calls as ProductQuery[][])[0][0];

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.adminAccount.findFirst.mockResolvedValue({
      bpCodeId: 7,
      roleTypeCode: 'BM',
      bpCode: { isPlatform: false },
    });
    given('BM');
    prisma.productList.findFirst.mockResolvedValue(list());
    prisma.product.findMany.mockResolvedValue([]);
    prisma.productListScheduleHistory.findMany.mockResolvedValue([]);
  });

  describe('products', () => {
    const OLD = new Date('2026-01-01T00:00:00Z');
    const PAST = new Date('2026-01-20T00:00:00Z');
    const rows = (productListId = 6, priceDate?: string) =>
      service.products(1, bp, 3, productListId, priceDate);

    it('그 점포 스케줄 줄의 리스트가 아니면 400', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          listRole: 'DEFAULT',
          createdAt: OLD,
          productListId: 5,
          generalPriceList: null,
          promotionPriceList: null,
        },
      ]);
      await expect(rows()).rejects.toMatchObject({
        status: 400,
        message: '이 점포에 적용되지 않은 상품 리스트입니다.',
      });
      expect(prisma.product.findMany).not.toHaveBeenCalled();
    });

    it('기본 줄이 없는 옛 데이터는 표준 상품 리스트가 적용된 것으로 본다', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([]);
      prisma.productList.findFirst.mockResolvedValue(
        list({ productListId: 5, isStandard: true, storeProductLists: [] }),
      );
      await expect(rows(5)).resolves.toMatchObject({
        productListId: 5,
        isStandard: true,
        serviceCodes: [
          'POS',
          'KIOSK',
          'TABLE_ORDER',
          'PICK_UP_ORDER',
          'QR_ORDER',
        ],
        priceDate: dateOnly(kstToday()),
        priceSchedule: {
          listRole: 'DEFAULT',
          startDate: null,
          endDate: null,
          generalPriceListName: null,
          promotionPriceListName: null,
        },
        items: [],
      });
      // 표준이면 BP 의 모든 단위 상품
      expect(prisma.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { bpCodeId: 7 } }),
      );
    });

    it('다른 BP 의 리스트는 400', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([]);
      prisma.productList.findFirst.mockResolvedValue(null);
      await expect(rows(5)).rejects.toMatchObject({ status: 400 });
      expect(prisma.productList.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { productListId: 5, bpCodeId: 7 },
        }),
      );
    });

    it('기준일에 걸린 줄의 가격 리스트로 셈하고, 리스트 상품만 읽는다', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          listRole: 'DEFAULT',
          createdAt: OLD,
          productListId: 6,
          generalPriceList: priceList(11),
          promotionPriceList: priceList(12, {
            startDate: new Date('2026-12-01T00:00:00Z'),
            endDate: new Date('2026-12-31T00:00:00Z'),
          }),
        },
        {
          listRole: 'PERIOD',
          createdAt: OLD,
          productListId: 6,
          startDate: new Date('2027-01-01T00:00:00Z'),
          endDate: new Date('2027-01-31T00:00:00Z'),
          generalPriceList: priceList(21),
          promotionPriceList: null,
        },
        {
          listRole: 'PERIOD',
          createdAt: OLD,
          productListId: 8,
          startDate: new Date('2027-02-01T00:00:00Z'),
          endDate: new Date('2027-02-28T00:00:00Z'),
          generalPriceList: null,
          promotionPriceList: null,
        },
      ]);
      prisma.product.findMany.mockResolvedValue([
        {
          productId: 10,
          productCode: 'PD000010',
          name: '아메리카노',
          isActive: true,
          isAllStores: true,
          standardPriceAmount: 3000,
          productStoreMappings: [],
          categoryProducts: [],
          priceListItems: [
            { priceListId: 11, basePriceAmount: 2500 },
            { priceListId: 12, basePriceAmount: 2000 },
          ],
          storeProductSettings: [],
          productOptionSets: [],
        },
      ]);
      const result = await rows(6, '2026-12-31');
      const query = productQuery();
      expect(query.where).toEqual({
        bpCodeId: 7,
        productListItems: { some: { productListId: 6 } },
      });
      expect(query.include.priceListItems.where).toEqual({
        priceListId: { in: [11, 12] },
      });
      expect(result.items[0]).toMatchObject({
        priceAmount: 2500,
        priceSource: 'GENERAL',
        promotion: {
          amount: 2000,
          startDate: '2026-12-01',
          endDate: '2026-12-31',
        },
      });
      expect(result).toMatchObject({
        priceDate: '2026-12-31',
        priceSchedule: {
          listRole: 'DEFAULT',
          startDate: null,
          endDate: null,
          generalPriceListName: '가격11',
          promotionPriceListName: '가격12',
        },
      });

      // 프로모션 기간 밖 — 줄은 같고 프로모션만 빠진다
      const outside = await rows(6, '2026-11-30');
      expect(outside.priceSchedule?.promotionPriceListName).toBe('가격12');
      expect(outside.items[0]).toMatchObject({
        priceAmount: 2500,
        promotion: null,
      });

      // 같은 리스트의 기간 줄
      expect((await rows(6, '2027-01-01')).priceSchedule).toEqual({
        listRole: 'PERIOD',
        startDate: '2027-01-01',
        endDate: '2027-01-31',
        generalPriceListName: '가격21',
        isGeneralPriceListDeleted: false,
        promotionPriceListName: null,
        isPromotionPriceListDeleted: false,
      });

      // 다른 기간 리스트가 걸린 날 — 상품 줄은 나가고 표준가격이다
      expect(await rows(6, '2027-02-01')).toMatchObject({
        priceSchedule: null,
        items: [
          { priceAmount: 3000, priceSource: 'STANDARD', promotion: null },
        ],
      });
    });

    it('지난 기준일은 그 날이 끝날 때 적용 중이던 줄이다 — 가격 리스트만 바뀐 기본', async () => {
      const changedAt = new Date('2026-12-10T01:00:00Z');
      // 기본 줄 1 — 처음엔 가격31, 12-10 10시에 가격11 로 수정
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          productListScheduleId: 1,
          listRole: 'DEFAULT',
          createdAt: OLD,
          productListId: 6,
          generalPriceList: priceList(11),
          promotionPriceList: null,
        },
      ]);
      const version = (id: number, type: string, at: Date, price: number) => ({
        productListScheduleHistoryId: id,
        productListScheduleId: 1,
        changeType: type,
        listRole: 'DEFAULT',
        startDate: null,
        endDate: null,
        createdAt: at,
        productListId: 6,
        generalPriceList: priceList(price),
        promotionPriceList: null,
      });
      prisma.productListScheduleHistory.findMany.mockResolvedValue([
        version(1, 'CREATE', OLD, 31),
        version(2, 'UPDATE', changedAt, 11),
      ]);
      const res = await rows(6, '2026-12-01');
      expect(res.priceSchedule).toEqual({
        listRole: 'DEFAULT',
        startDate: null,
        endDate: null,
        generalPriceListName: '가격31',
        isGeneralPriceListDeleted: false,
        promotionPriceListName: null,
        isPromotionPriceListDeleted: false,
      });
      expect(productQuery().include.priceListItems.where).toEqual({
        priceListId: { in: [31] },
      });
      // 바꾼 날은 새 기본이다
      expect((await rows(6, '2026-12-10')).priceSchedule).toMatchObject({
        generalPriceListName: '가격11',
      });
    });

    it('익일부터 복사한 날 — 오늘은 오늘 끝나는 기본, 예정된 기본 리스트는 그 시작일(익일)의 가격', async () => {
      const today = kstToday();
      const tomorrow = addDays(today, 1);
      const now = new Date();
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          productListScheduleId: 1,
          listRole: 'DEFAULT',
          startDate: null,
          endDate: today,
          createdAt: now,
          productListId: 5,
          generalPriceList: null,
          promotionPriceList: null,
        },
        {
          productListScheduleId: 2,
          listRole: 'DEFAULT',
          startDate: tomorrow,
          endDate: null,
          createdAt: now,
          productListId: 6,
          generalPriceList: priceList(11),
          promotionPriceList: null,
        },
      ]);
      expect(await rows(6)).toMatchObject({
        priceDate: dateOnly(tomorrow),
        priceSchedule: {
          listRole: 'DEFAULT',
          startDate: dateOnly(tomorrow),
          generalPriceListName: '가격11',
        },
      });
      // 오늘을 기준일로 보면 리스트 6 은 아직 걸려 있지 않다
      expect(await rows(6, dateOnly(today))).toMatchObject({
        priceSchedule: null,
      });
    });

    it('그 날 쓴 가격 리스트는 그 뒤 삭제됐어도 그 날의 가격이다 — 삭제 표시와 함께', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          listRole: 'DEFAULT',
          createdAt: OLD,
          productListId: 6,
          generalPriceList: priceList(11, { isDeleted: true }),
          promotionPriceList: null,
        },
      ]);
      const res = await rows();
      expect(productQuery().include.priceListItems.where).toEqual({
        priceListId: { in: [11] },
      });
      expect(res.priceSchedule).toMatchObject({
        generalPriceListName: '가격11',
        isGeneralPriceListDeleted: true,
      });
    });

    it('지금 판매하는 상품 리스트의 오늘은 지운 카테고리 리스트를 쓰지 않는다 — 연결된 것이 없으면 분류 없음', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        { listRole: 'DEFAULT', productListId: 6, createdAt: OLD },
      ]);
      // 지운 카테고리 리스트가 있어도 묻지 않는다 — 기본 mock 이 그 리스트를 돌려주게 해 둔다
      prisma.categoryList.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ categoryListId: 60 });
      await rows();
      expect(prisma.categoryList.findFirst).toHaveBeenCalledTimes(1);
      prisma.categoryList.findFirst.mockResolvedValue(null);
      expect(productQuery().include.categoryProducts.where).toEqual({
        category: { categoryListId: 0, isDeleted: false },
      });
    });

    it.each<[string, { endDate: Date | null }[], string | undefined]>([
      ['끝난 줄뿐이면', [{ endDate: PAST }], undefined],
      [
        '지금 판매해도 지난 기준일이면',
        [{ endDate: PAST }, { endDate: null }],
        '2026-01-10',
      ],
    ])(
      '%s 상품 리스트가 살아 있어도 지운 카테고리 리스트의 분류를 보인다',
      async (_, ends, priceDate) => {
        prisma.productListSchedule.findMany.mockResolvedValue(
          ends.map((end) => ({
            listRole: 'PERIOD',
            productListId: 6,
            createdAt: OLD,
            startDate: OLD,
            ...end,
          })),
        );
        prisma.categoryList.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ categoryListId: 60 });
        await rows(6, priceDate);
        prisma.categoryList.findFirst.mockReset().mockResolvedValue(null);
        expect(productQuery().include.categoryProducts.where).toEqual({
          category: { categoryListId: 60, isDeleted: false },
        });
      },
    );

    it('삭제된 상품 리스트도 끝난 줄에 있으면 조회된다 — 지운 카테고리 리스트의 분류로', async () => {
      prisma.productList.findFirst.mockResolvedValue(list({ isDeleted: true }));
      prisma.productListSchedule.findMany.mockResolvedValue([
        { listRole: 'PERIOD', productListId: 6, createdAt: OLD },
      ]);
      // 살아 있는 카테고리 리스트는 없고, 지운 것이 있다
      prisma.categoryList.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ categoryListId: 60 });
      await expect(rows()).resolves.toMatchObject({
        productListId: 6,
        isProductListDeleted: true,
      });
      expect(prisma.categoryList.findFirst).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { bpCodeId: 7, deletedProductListId: 6 },
        }),
      );
      expect(productQuery().include.categoryProducts.where).toEqual({
        category: { categoryListId: 60, isDeleted: false },
      });
    });

    it('삭제된 상품 리스트라도 줄에 없으면 400', async () => {
      prisma.productList.findFirst.mockResolvedValue(list({ isDeleted: true }));
      prisma.productListSchedule.findMany.mockResolvedValue([
        { listRole: 'PERIOD', productListId: 5, createdAt: OLD },
      ]);
      await expect(rows()).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('scheduleProducts', () => {
    const rows = (productListScheduleId?: number) =>
      service.scheduleProducts(1, bp, 3, productListScheduleId);
    const schedule = (over = {}) => ({
      productListScheduleId: 40,
      listRole: 'PERIOD',
      productListId: 6,
      startDate: new Date('2026-12-01T00:00:00Z'),
      endDate: new Date('2026-12-31T00:00:00Z'),
      generalPriceList: priceList(11),
      promotionPriceList: priceList(12, {
        startDate: new Date('2026-12-10T00:00:00Z'),
        endDate: new Date('2026-12-20T00:00:00Z'),
      }),
      ...over,
    });
    const product = (productId: number, priceListItems: object[] = []) => ({
      productId,
      productCode: `PD0000${productId}`,
      name: `상품${productId}`,
      isActive: true,
      isAllStores: true,
      standardPriceAmount: 3000,
      productStoreMappings: [],
      categoryProducts: [],
      priceListItems,
      storeProductSettings: [],
      productOptionSets: [],
    });

    beforeEach(() => {
      prisma.productList.findFirst.mockResolvedValue(list({ name: '겨울' }));
      prisma.productListSchedule.findFirst.mockResolvedValue(schedule());
      prisma.priceListItem.findMany.mockResolvedValue([]);
    });

    it('프로모션 기간이 일정의 일부여도 프로모션 가격을 내려 준다 — 채널별 가격만 있는 상품도', async () => {
      prisma.product.findMany.mockResolvedValue([
        {
          ...product(10, [{ priceListId: 11, basePriceAmount: 2500 }]),
          categoryProducts: [
            {
              category: {
                name: '커피',
                isActive: true,
                categoryList: { isActive: true },
                storeCategorySettings: [],
                parentCategory: {
                  name: '음료',
                  isActive: true,
                  storeCategorySettings: [],
                },
              },
            },
          ],
        },
        product(11),
        product(12),
      ]);
      prisma.priceListItem.findMany.mockResolvedValue([
        {
          productId: 10,
          basePriceAmount: 0,
          priceListItemServicePrices: [],
        },
        {
          productId: 11,
          basePriceAmount: null,
          priceListItemServicePrices: [
            { serviceCode: 'KIOSK', priceAmount: 1900 },
            { serviceCode: 'POS', priceAmount: 0 },
          ],
        },
      ]);
      expect(await rows(40)).toEqual({
        productListScheduleId: 40,
        listRole: 'PERIOD',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        productListId: 6,
        productListName: '겨울',
        isStandard: false,
        isProductListDeleted: false,
        generalPriceListName: '가격11',
        isGeneralPriceListDeleted: false,
        promotion: {
          name: '가격12',
          startDate: '2026-12-10',
          endDate: '2026-12-20',
          isDeleted: false,
        },
        serviceCodes: [
          'POS',
          'KIOSK',
          'TABLE_ORDER',
          'PICK_UP_ORDER',
          'QR_ORDER',
        ],
        items: [
          {
            productId: 10,
            productCode: 'PD000010',
            name: '상품10',
            categoryPaths: ['음료 › 커피'],
            visibility: 'VISIBLE',
            priceAmount: 2500,
            priceSource: 'GENERAL',
            // 0 은 무료 — 비어 있음(null)과 다르다
            promotionAmount: 0,
            promotionServicePrices: [],
          },
          expect.objectContaining({
            productId: 11,
            visibility: 'HIDDEN',
            priceAmount: 3000,
            priceSource: 'STANDARD',
            promotionAmount: null,
            // serviceCodes 순서
            promotionServicePrices: [
              { serviceCode: 'POS', priceAmount: 0 },
              { serviceCode: 'KIOSK', priceAmount: 1900 },
            ],
          }),
          expect.objectContaining({
            productId: 12,
            promotionAmount: null,
            promotionServicePrices: [],
          }),
        ],
      });
      expect(prisma.priceListItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { priceListId: { in: [12] } } }),
      );
      const { where, include } = productQuery();
      expect(where).toEqual({
        bpCodeId: 7,
        productListItems: { some: { productListId: 6 } },
      });
      // 일정 줄의 일반 가격 리스트로 읽는다
      expect(include.priceListItems.where).toEqual({
        priceListId: { in: [11] },
      });
      // 응답에 없는 옵션은 읽지 않는다
      expect(include.productOptionSets.where).toEqual({
        productOptionSetId: { in: [] },
      });
      expect(include.storeProductSettings.where).toEqual({
        storeId: 3,
        productListId: 6,
        productOptionId: null,
      });
    });

    it('프로모션이 없는 줄은 promotion null', async () => {
      prisma.productListSchedule.findFirst.mockResolvedValue(
        schedule({ promotionPriceList: null }),
      );
      expect(await rows(40)).toMatchObject({ promotion: null });
      expect(prisma.priceListItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { priceListId: { in: [] } } }),
      );
    });

    it('줄은 그 점포 것만 찾고, 없으면 404', async () => {
      prisma.productListSchedule.findFirst.mockResolvedValue(null);
      await expect(rows(40)).rejects.toMatchObject({
        status: 404,
        message: '상품 리스트 일정을 찾을 수 없습니다.',
      });
      expect(prisma.productListSchedule.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { storeId: 3, productListScheduleId: 40 },
        }),
      );
    });

    it('상품 리스트가 삭제된 줄도 조회된다 — 삭제 표시와 함께', async () => {
      prisma.productList.findFirst.mockResolvedValue(list({ isDeleted: true }));
      await expect(rows(40)).resolves.toMatchObject({
        productListId: 6,
        isProductListDeleted: true,
      });
    });

    it('삭제된 가격 리스트는 삭제 표시와 함께 그 금액을 내려 준다', async () => {
      prisma.productListSchedule.findFirst.mockResolvedValue(
        schedule({
          generalPriceList: priceList(11, { isDeleted: true }),
          promotionPriceList: priceList(12, {
            isDeleted: true,
            startDate: new Date('2026-12-10T00:00:00Z'),
            endDate: new Date('2026-12-20T00:00:00Z'),
          }),
        }),
      );
      expect(await rows(40)).toMatchObject({
        isGeneralPriceListDeleted: true,
        promotion: { isDeleted: true },
      });
    });

    it('기본 줄이 없는 옛 데이터는 표준 상품 리스트 · 표준가격', async () => {
      prisma.productListSchedule.findFirst.mockResolvedValue(null);
      prisma.productList.findFirst.mockResolvedValue(
        list({
          productListId: 5,
          name: '표준',
          isStandard: true,
          storeProductLists: [],
        }),
      );
      prisma.product.findMany.mockResolvedValue([product(10)]);
      expect(await rows()).toMatchObject({
        productListScheduleId: null,
        listRole: 'DEFAULT',
        startDate: null,
        endDate: null,
        productListId: 5,
        productListName: '표준',
        isStandard: true,
        generalPriceListName: null,
        isGeneralPriceListDeleted: false,
        promotion: null,
        items: [{ priceAmount: 3000, priceSource: 'STANDARD' }],
      });
      expect(productQuery().where).toEqual({ bpCodeId: 7 });
      // 줄 번호를 빼면 오늘을 덮는 기본 줄만 찾는다
      expect(prisma.productListSchedule.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            storeId: 3,
            listRole: 'DEFAULT',
            ...coversWhere(kstToday()),
          },
        }),
      );
    });

    it('폐점 점포도 조회한다 · 관리 범위 밖은 404', async () => {
      given('FM', 'CLOSED');
      await expect(rows(40)).resolves.toBeDefined();
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'FM',
        stores: [],
      });
      await expect(rows(40)).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('saveSettings', () => {
    const save = (items: StoreProductSettingInputDto[], productListId = 6) =>
      service.saveSettings(1, bp, 3, { productListId, items });

    beforeEach(() => {
      tx.productList.findFirst.mockResolvedValue({ isStandard: false });
      tx.product.findMany.mockResolvedValue([{ productId: 10 }]);
      tx.productOption.findMany.mockResolvedValue([
        { productOptionId: 7, productOptionSet: { productId: 10 } },
      ]);
      tx.storeProductSetting.findMany.mockResolvedValue([]);
      tx.storeProductSetting.createManyAndReturn.mockResolvedValue([]);
    });

    it('폐점 점포는 409', async () => {
      given('FM', 'CLOSED');
      await expect(save([{ productId: 10 }])).rejects.toMatchObject({
        status: 409,
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('표준이거나 이 점포에 매핑된, 삭제되지 않은 리스트가 아니면 400', async () => {
      tx.productList.findFirst.mockResolvedValue(null);
      await expect(save([{ productId: 10 }])).rejects.toMatchObject({
        status: 400,
        message: '이 점포에서 쓸 수 없는 상품 리스트입니다.',
      });
      expect(tx.productList.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            productListId: 6,
            bpCodeId: 7,
            isDeleted: false,
            OR: [
              { isStandard: true },
              { storeProductLists: { some: { storeId: 3 } } },
            ],
          },
        }),
      );
      expect(tx.storeProductSetting.findMany).not.toHaveBeenCalled();
    });

    it('그 리스트에 든 상품이 아니면 400 — 표준이면 BP 의 상품이면 된다', async () => {
      tx.product.findMany.mockResolvedValue([]);
      await expect(save([{ productId: 10 }])).rejects.toMatchObject({
        status: 400,
        message: '이 상품 리스트의 상품이 아닙니다.',
      });
      expect(tx.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            bpCodeId: 7,
            productId: { in: [10] },
            productListItems: { some: { productListId: 6 } },
          },
        }),
      );
      tx.productList.findFirst.mockResolvedValue({ isStandard: true });
      await expect(save([{ productId: 10 }], 1)).rejects.toMatchObject({
        status: 400,
        message: '이 BP 의 상품이 아닙니다.',
      });
      expect(tx.product.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { bpCodeId: 7, productId: { in: [10] } },
        }),
      );
    });

    it('그 상품의 옵션이 아니면 400 — 줄 조회에 보이는 옵션만 찾는다', async () => {
      tx.productOption.findMany.mockResolvedValue([
        { productOptionId: 7, productOptionSet: { productId: 99 } },
      ]);
      await expect(
        save([{ productId: 10, productOptionId: 7 }]),
      ).rejects.toMatchObject({ status: 400 });
      expect(tx.productOption.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            productOptionId: { in: [7] },
            isActive: true,
            optionProduct: { isDeleted: false },
            productOptionSet: { isActive: true, productComponentId: null },
          },
        }),
      );
      expect(tx.storeProductSetting.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('같은 (상품, 옵션)을 두 번 보내면 400 — 빈 옵션끼리도', async () => {
      await expect(
        save([{ productId: 10 }, { productId: 10, productOptionId: null }]),
      ).rejects.toMatchObject({
        status: 400,
        message: '같은 상품 · 옵션 줄을 두 번 보냈습니다.',
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each(['FM', 'FA'])(
      '가맹 역할 %s 도 저장한다 — 없는 줄은 한 번에 만들고 품절 기본 false',
      async (role) => {
        given(role);
        tx.storeProductSetting.createManyAndReturn.mockResolvedValue([
          { storeProductSettingId: 50, productId: 10, productOptionId: null },
          { storeProductSettingId: 51, productId: 10, productOptionId: 7 },
        ]);
        await save([
          {
            productId: 10,
            services: [{ serviceCode: 'POS', isOnSale: false }],
          },
          { productId: 10, productOptionId: 7, isSoldOut: true },
        ]);
        expect(tx.storeProductSetting.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { storeId: 3, productListId: 6, productId: { in: [10] } },
          }),
        );
        expect(tx.storeProductSetting.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              {
                storeId: 3,
                productListId: 6,
                productId: 10,
                productOptionId: null,
                isSoldOut: false,
                updatedBy: 1,
              },
              {
                storeId: 3,
                productListId: 6,
                productId: 10,
                productOptionId: 7,
                isSoldOut: true,
                updatedBy: 1,
              },
            ],
          }),
        );
        // 새 줄의 품절은 만들 때 정했다 — 다시 고치지 않는다
        expect(tx.storeProductSetting.updateMany).not.toHaveBeenCalled();
        expect(tx.storeProductServiceSetting.createMany).toHaveBeenCalledWith({
          data: [
            {
              storeProductSettingId: 50,
              serviceCode: 'POS',
              isOnSale: false,
              updatedBy: 1,
            },
          ],
          skipDuplicates: true,
        });
        expect(tx.storeProductServiceSetting.updateMany).toHaveBeenCalledWith({
          where: { serviceCode: 'POS', storeProductSettingId: { in: [50] } },
          data: { isOnSale: false, updatedBy: 1 },
        });
      },
    );

    it('있는 줄은 짝지어 값별로 한 번씩 고친다 — 빠진 칸은 그대로', async () => {
      tx.storeProductSetting.findMany.mockResolvedValue([
        { storeProductSettingId: 40, productId: 10, productOptionId: null },
        { storeProductSettingId: 41, productId: 10, productOptionId: 7 },
        { storeProductSettingId: 42, productId: 11, productOptionId: null },
      ]);
      tx.product.findMany.mockResolvedValue([
        { productId: 10 },
        { productId: 11 },
      ]);
      await save([
        { productId: 10, isSoldOut: true },
        {
          productId: 10,
          productOptionId: 7,
          services: [
            { serviceCode: 'POS', isOnSale: true },
            { serviceCode: 'KIOSK', isOnSale: false },
          ],
        },
        { productId: 11, isSoldOut: false },
      ]);
      expect(tx.storeProductSetting.createManyAndReturn).not.toHaveBeenCalled();
      expect(tx.storeProductSetting.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.storeProductSetting.updateMany).toHaveBeenCalledWith({
        where: { storeProductSettingId: { in: [40] } },
        data: { isSoldOut: true, updatedBy: 1 },
      });
      expect(tx.storeProductSetting.updateMany).toHaveBeenCalledWith({
        where: { storeProductSettingId: { in: [42] } },
        data: { isSoldOut: false, updatedBy: 1 },
      });
      expect(tx.storeProductServiceSetting.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.storeProductServiceSetting.updateMany).toHaveBeenCalledWith({
        where: { serviceCode: 'KIOSK', storeProductSettingId: { in: [41] } },
        data: { isOnSale: false, updatedBy: 1 },
      });
    });

    it('줄 수와 상관없이 쿼리 수가 같다', async () => {
      const ids = Array.from({ length: 1000 }, (_, i) => i + 1);
      tx.product.findMany.mockResolvedValue(
        ids.map((productId) => ({ productId })),
      );
      tx.storeProductSetting.findMany.mockResolvedValue(
        ids.map((productId) => ({
          storeProductSettingId: productId,
          productId,
          productOptionId: null,
        })),
      );
      await save(
        ids.map((productId) => ({
          productId,
          isSoldOut: productId % 2 === 0,
          services: [{ serviceCode: 'POS', isOnSale: false }],
        })),
      );
      expect(tx.storeProductSetting.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.storeProductServiceSetting.createMany).toHaveBeenCalledTimes(1);
      expect(tx.storeProductServiceSetting.updateMany).toHaveBeenCalledTimes(1);
    });
  });
});

describe('StoreProductsService 카테고리 분류 사용', () => {
  const tx = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    category: { findMany: jest.fn() },
    productList: { findFirst: jest.fn() },
    storeProductList: { updateMany: jest.fn() },
    storeCategorySetting: { createMany: jest.fn(), updateMany: jest.fn() },
  };
  const prisma = {
    adminAccount: { findFirst: jest.fn() },
    store: { findFirst: jest.fn() },
    productListSchedule: { findMany: jest.fn() },
    productList: { findFirst: jest.fn() },
    categoryList: { findFirst: jest.fn() },
    $transaction: jest.fn((work: (t: typeof tx) => unknown) => work(tx)),
  };
  const scope = { getManageableStores: jest.fn() };
  const service = new StoreProductsService(
    prisma as unknown as PrismaService,
    scope as unknown as AdminScopeService,
  );
  const bp = { bpCodeId: 7, isPlatformCaller: false };
  const given = (roleTypeCode: string, storeStatusCode = 'OPERATING') => {
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode,
      stores: [{ storeId: 3, isHq: false }],
    });
    prisma.store.findFirst.mockResolvedValue({ storeId: 3, storeStatusCode });
  };
  const list = (over: Record<string, unknown> = {}) => ({
    productListId: 6,
    isStandard: false,
    isActive: true,
    isDeleted: false,
    storeProductLists: [{ isCategoryUsed: false }],
    ...over,
  });
  const category = (
    categoryId: number,
    over: Record<string, unknown> = {},
  ) => ({
    categoryId,
    name: `분류${categoryId}`,
    isActive: true,
    _count: { categoryProducts: 2 },
    storeCategorySettings: [],
    ...over,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.adminAccount.findFirst.mockResolvedValue({
      bpCodeId: 7,
      roleTypeCode: 'BM',
      bpCode: { isPlatform: false },
    });
    given('FA');
    prisma.productListSchedule.findMany.mockResolvedValue([
      {
        listRole: 'DEFAULT',
        productListId: 6,
        generalPriceList: null,
        promotionPriceList: null,
      },
    ]);
    prisma.productList.findFirst.mockResolvedValue(list());
    const on = { isActive: true };
    tx.category.findMany.mockResolvedValue([
      {
        categoryId: 31,
        isActive: true,
        categoryList: on,
        parentCategory: null,
      },
      {
        categoryId: 32,
        isActive: false,
        categoryList: on,
        parentCategory: null,
      },
      // 자기는 켜져 있어도 상위가 꺼졌다
      {
        categoryId: 33,
        isActive: true,
        categoryList: on,
        parentCategory: { isActive: false },
      },
      // 카테고리 리스트가 꺼졌다
      {
        categoryId: 34,
        isActive: true,
        categoryList: { isActive: false },
        parentCategory: null,
      },
    ]);
    tx.productList.findFirst.mockResolvedValue({ productListId: 6 });
    tx.storeProductList.updateMany.mockResolvedValue({ count: 1 });
  });

  describe('categories', () => {
    const PAST = new Date('2026-01-20T00:00:00Z');
    const read = (productListId = 6) =>
      service.categories(1, bp, 3, productListId);

    it('그 점포에 적용되지 않은 리스트는 400', async () => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        {
          listRole: 'DEFAULT',
          productListId: 5,
          generalPriceList: null,
          promotionPriceList: null,
        },
      ]);
      await expect(read()).rejects.toMatchObject({ status: 400 });
    });

    it('노출 순서 — 1단계 다음 그 아래 2단계, 2단계가 있는 1단계의 상품 수는 null, 설정이 없으면 사용', async () => {
      prisma.categoryList.findFirst.mockResolvedValue({
        name: '겨울 카테고리',
        isActive: true,
        categories: [
          category(10, {
            children: [
              category(11, { storeCategorySettings: [{ isUsed: false }] }),
              category(12, { isActive: false }),
            ],
          }),
          category(20, { children: [], _count: { categoryProducts: 0 } }),
        ],
      });
      await expect(read()).resolves.toEqual({
        productListId: 6,
        isStandard: false,
        isProductListDeleted: false,
        categoryListName: '겨울 카테고리',
        isCategoryListDeleted: false,
        isCategoryUsed: false,
        items: [
          {
            categoryId: 10,
            parentCategoryId: null,
            depth: 1,
            name: '분류10',
            productCount: null,
            isHqActive: true,
            isUsed: true,
          },
          {
            categoryId: 11,
            parentCategoryId: 10,
            depth: 2,
            name: '분류11',
            productCount: 2,
            isHqActive: true,
            isUsed: false,
          },
          {
            categoryId: 12,
            parentCategoryId: 10,
            depth: 2,
            name: '분류12',
            productCount: 2,
            isHqActive: false,
            isUsed: true,
          },
          {
            categoryId: 20,
            parentCategoryId: null,
            depth: 1,
            name: '분류20',
            productCount: 0,
            isHqActive: true,
            isUsed: true,
          },
        ],
      });
      expect(prisma.categoryList.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { bpCodeId: 7, productListId: 6 } }),
      );
    });

    it('본사 사용은 상품 노출과 같다 — 상위가 꺼지면 하위도, 카테고리 리스트가 꺼지면 모두 false', async () => {
      const tree = (isActive: boolean) => ({
        name: '겨울 카테고리',
        isActive,
        categories: [
          category(10, { isActive: false, children: [category(11)] }),
          category(20, { children: [] }),
        ],
      });
      prisma.categoryList.findFirst.mockResolvedValue(tree(true));
      const hq = async () =>
        (await read()).items.map((i) => [i.categoryId, i.isHqActive]);
      await expect(hq()).resolves.toEqual([
        [10, false],
        [11, false],
        [20, true],
      ]);
      prisma.categoryList.findFirst.mockResolvedValue(tree(false));
      await expect(hq()).resolves.toEqual([
        [10, false],
        [11, false],
        [20, false],
      ]);
    });

    it('표준은 표준 카테고리 · isCategoryUsed null, 카테고리 리스트가 없으면 빈 목록', async () => {
      prisma.productList.findFirst.mockResolvedValue(
        list({ productListId: 5, isStandard: true, storeProductLists: [] }),
      );
      prisma.productListSchedule.findMany.mockResolvedValue([]);
      prisma.categoryList.findFirst.mockResolvedValue(null);
      await expect(read(5)).resolves.toEqual({
        productListId: 5,
        isStandard: true,
        isProductListDeleted: false,
        categoryListName: '',
        isCategoryListDeleted: false,
        isCategoryUsed: null,
        items: [],
      });
      expect(prisma.categoryList.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { bpCodeId: 7, isStandard: true } }),
      );
    });

    it.each([
      ['끝난 줄뿐이면 지운 카테고리 리스트의 분류를 보인다', PAST, true],
      ['끝나지 않은 줄이 있으면 지운 것을 보이지 않는다', null, false],
    ])('%s — 상품 리스트는 살아 있다', async (_, endDate, isShown) => {
      prisma.productListSchedule.findMany.mockResolvedValue([
        { listRole: 'PERIOD', productListId: 6, endDate },
        // 다른 리스트의 끝나지 않은 줄은 상관없다
        { listRole: 'DEFAULT', productListId: 5, endDate: null },
      ]);
      const deleted = {
        categoryListId: 60,
        name: '겨울 카테고리',
        isActive: true,
        isDeleted: true,
        categories: [category(10, { children: [] })],
      };
      prisma.categoryList.findFirst.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            where.deletedProductListId === 6 || where.categoryListId === 60
              ? deleted
              : null,
          ),
      );
      const found = await read();
      prisma.categoryList.findFirst.mockReset();
      expect(found).toMatchObject({
        isProductListDeleted: false,
        isCategoryListDeleted: isShown,
        categoryListName: isShown ? '겨울 카테고리' : '',
      });
      expect(found.items.map((i) => i.categoryId)).toEqual(isShown ? [10] : []);
    });

    it('폐점 점포는 종료일 없는 줄이 있어도 지운 카테고리 리스트를 찾는다 — 더는 팔지 않는다', async () => {
      given('FA', 'CLOSED');
      prisma.categoryList.findFirst.mockResolvedValue(null);
      await read();
      expect(prisma.categoryList.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { bpCodeId: 7, deletedProductListId: 6 },
        }),
      );
    });

    it('매핑 행이 없는 리스트의 isCategoryUsed 는 true', async () => {
      prisma.productList.findFirst.mockResolvedValue(
        list({ storeProductLists: [] }),
      );
      prisma.categoryList.findFirst.mockResolvedValue(null);
      await expect(read()).resolves.toMatchObject({ isCategoryUsed: true });
    });
  });

  describe('saveCategories', () => {
    const save = (body: Record<string, unknown>) =>
      service.saveCategories(1, bp, 3, { productListId: 6, ...body });

    it('폐점 점포는 409', async () => {
      given('FM', 'CLOSED');
      await expect(save({ isCategoryUsed: true })).rejects.toMatchObject({
        status: 409,
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('바꿀 것이 없으면 400', async () => {
      await expect(save({})).rejects.toMatchObject({ status: 400 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('그 카테고리 리스트의 분류가 아니면 400', async () => {
      await expect(
        save({ categories: [{ categoryId: 99, isUsed: true }] }),
      ).rejects.toMatchObject({
        status: 400,
        message: '이 카테고리 리스트의 분류가 아닙니다.',
      });
      expect(tx.category.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            categoryId: { in: [99] },
            categoryList: { bpCodeId: 7, productListId: 6 },
            isDeleted: false,
          },
        }),
      );
    });

    it('본사에서 미사용으로 설정한 분류를 사용으로 하면 400', async () => {
      await expect(
        save({ categories: [{ categoryId: 32, isUsed: true }] }),
      ).rejects.toMatchObject({
        status: 400,
        message: '본사에서 미사용으로 설정한 분류입니다.',
      });
      expect(tx.storeCategorySetting.createMany).not.toHaveBeenCalled();
    });

    it.each([33, 34])(
      '상위 · 카테고리 리스트가 꺼진 분류 %i 도 켜면 400, 끄기는 된다',
      async (categoryId) => {
        await expect(
          save({ categories: [{ categoryId, isUsed: true }] }),
        ).rejects.toMatchObject({
          status: 400,
          message: '본사에서 미사용으로 설정한 분류입니다.',
        });
        await expect(
          save({ categories: [{ categoryId, isUsed: false }] }),
        ).resolves.toBeUndefined();
      },
    );

    it('관리 범위 밖 점포는 본문이 비어도 404', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [],
      });
      await expect(save({})).rejects.toMatchObject({ status: 404 });
    });

    it('표준 상품 리스트에 isCategoryUsed 를 보내면 400', async () => {
      prisma.productList.findFirst.mockResolvedValue(
        list({ productListId: 6, isStandard: true, storeProductLists: [] }),
      );
      await expect(save({ isCategoryUsed: false })).rejects.toMatchObject({
        status: 400,
      });
    });

    it('리스트 매핑 행이 없으면 isCategoryUsed 저장은 409', async () => {
      prisma.productList.findFirst.mockResolvedValue(
        list({ storeProductLists: [] }),
      );
      await expect(save({ isCategoryUsed: false })).rejects.toMatchObject({
        status: 409,
      });
      expect(tx.storeProductList.updateMany).not.toHaveBeenCalled();
    });

    it('그 사이 매핑이 빠졌으면 409', async () => {
      tx.storeProductList.updateMany.mockResolvedValue({ count: 0 });
      await expect(save({ isCategoryUsed: false })).rejects.toMatchObject({
        status: 409,
      });
    });

    it('잠금을 기다리는 사이 상품 리스트가 삭제됐으면 400 — 유지된 매핑의 카테고리 사용을 바꾸지 않는다', async () => {
      tx.productList.findFirst.mockResolvedValueOnce(null);
      await expect(
        save({
          isCategoryUsed: false,
          categories: [{ categoryId: 31, isUsed: true }],
        }),
      ).rejects.toMatchObject({
        status: 400,
        message: '삭제된 상품 리스트는 조회만 할 수 있습니다.',
      });
      expect(tx.productList.findFirst).toHaveBeenCalledWith({
        where: { productListId: 6, bpCodeId: 7, isDeleted: false },
        select: { productListId: true },
      });
      expect(tx.storeProductList.updateMany).not.toHaveBeenCalled();
      expect(tx.storeCategorySetting.createMany).not.toHaveBeenCalled();
    });

    it('가맹 역할도 저장한다 — 분류 사용은 묶어서, 카테고리 사용은 매핑에', async () => {
      await save({
        isCategoryUsed: false,
        categories: [
          { categoryId: 31, isUsed: true },
          { categoryId: 32, isUsed: false },
        ],
      });
      expect(tx.storeProductList.updateMany).toHaveBeenCalledWith({
        where: { storeId: 3, productListId: 6 },
        data: { isCategoryUsed: false },
      });
      expect(tx.storeCategorySetting.createMany).toHaveBeenCalledWith({
        data: [
          { storeId: 3, categoryId: 31, isUsed: true, updatedBy: 1 },
          { storeId: 3, categoryId: 32, isUsed: false, updatedBy: 1 },
        ],
        skipDuplicates: true,
      });
      expect(tx.storeCategorySetting.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.storeCategorySetting.updateMany).toHaveBeenCalledWith({
        where: { storeId: 3, categoryId: { in: [32] } },
        data: { isUsed: false, updatedBy: 1 },
      });
    });
  });
});

describe('StoreProductsService 점포 목록 · 복사', () => {
  const tx = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    productList: { findFirst: jest.fn() },
    storeMasterDataSetting: {
      findUnique: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
    productListSchedule: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      createManyAndReturn: jest.fn(({ data }: { data: object[] }) =>
        Promise.resolve(
          data.map((row, i) => ({ ...row, productListScheduleId: 900 + i })),
        ),
      ),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    productListScheduleHistory: {
      findMany: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    storeProductList: { findMany: jest.fn(), updateMany: jest.fn() },
    category: { findMany: jest.fn() },
    storeCategorySetting: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    storeProductSetting: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      createManyAndReturn: jest.fn(),
    },
    storeProductServiceSetting: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    productListItem: { findMany: jest.fn() },
  };
  const prisma = {
    adminAccount: { findFirst: jest.fn() },
    store: { findFirst: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn((work: (t: typeof tx) => unknown) => work(tx)),
  };
  const scope = { getManageableStores: jest.fn() };
  const service = new StoreProductsService(
    prisma as unknown as PrismaService,
    scope as unknown as AdminScopeService,
  );
  const bp = { bpCodeId: 7, isPlatformCaller: false };
  const savedAt = new Date('2026-12-18T01:00:00.000Z');
  const managed = (roleTypeCode: string, ids = [3, 4, 5, 9]) =>
    scope.getManageableStores.mockResolvedValue({
      roleTypeCode,
      stores: ids.map((storeId) => ({ storeId, isHq: false })),
    });
  const target = (storeId: number, name = `점포${storeId}`) => ({
    storeId,
    name,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.adminAccount.findFirst.mockResolvedValue({
      bpCodeId: 7,
      roleTypeCode: 'BM',
      bpCode: { isPlatform: false },
    });
    managed('BM');
    prisma.store.findFirst.mockResolvedValue({
      storeId: 3,
      storeStatusCode: 'OPERATING',
    });
    prisma.store.findMany.mockResolvedValue([target(4), target(5)]);
    tx.productList.findFirst.mockResolvedValue({ productListId: 1 });
    tx.storeMasterDataSetting.findUnique.mockResolvedValue({
      updatedAt: savedAt,
    });
    tx.productListSchedule.findMany.mockResolvedValue([
      {
        listRole: 'DEFAULT',
        productListId: 1,
        startDate: null,
        endDate: null,
        generalPriceListId: null,
        promotionPriceListId: null,
        productList: { name: '표준' },
      },
      {
        listRole: 'PERIOD',
        productListId: 6,
        startDate: new Date('2099-12-20T00:00:00Z'),
        endDate: new Date('2099-12-31T00:00:00Z'),
        generalPriceListId: 11,
        promotionPriceListId: null,
        productList: { name: '겨울' },
      },
    ]);
    // 점포 4 에만 겨울 리스트가 매핑돼 있다
    tx.storeProductList.findMany.mockResolvedValue([
      { storeId: 4, productListId: 6, isCategoryUsed: true },
    ]);
    tx.category.findMany.mockResolvedValue([]);
    tx.storeCategorySetting.findMany.mockResolvedValue([]);
    tx.storeProductSetting.findMany.mockResolvedValue([]);
    tx.storeProductSetting.createManyAndReturn.mockResolvedValue([]);
    tx.productListItem.findMany.mockResolvedValue([]);
    tx.productListScheduleHistory.findMany.mockResolvedValue([]);
  });

  describe('stores', () => {
    it('관리 범위 안 · 본사 제외 · 폐점 포함, 직영 먼저 이름순', async () => {
      prisma.store.findMany.mockResolvedValue([
        { storeId: 4, name: '가', storeTypeCode: 'FRANCHISE' },
        { storeId: 9, name: '나', storeTypeCode: 'DIRECT' },
        { storeId: 3, name: '다', storeTypeCode: 'DIRECT' },
      ]);
      const { items } = await service.stores(1, bp);
      expect(items.map((s) => s.storeId)).toEqual([9, 3, 4]);
      expect(prisma.store.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            storeId: { in: [3, 4, 5, 9] },
            bpCodeId: 7,
            isDeleted: false,
            isHq: false,
          },
          orderBy: [{ name: 'asc' }, { storeId: 'asc' }],
        }),
      );
    });
  });

  describe('copy', () => {
    const body = (over = {}) => ({
      targetStoreIds: [4, 5],
      includeCategory: false,
      includeSales: false,
      applyFrom: 'TODAY' as const,
      updatedAt: savedAt.toISOString(),
      ...over,
    });
    const copy = (over = {}) => service.copy(1, bp, 3, body(over));

    it.each(['FM', 'FA'])('가맹 역할 %s 는 403', async (role) => {
      managed(role);
      await expect(copy()).rejects.toMatchObject({ status: 403 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('원본이 폐점이면 409', async () => {
      prisma.store.findFirst.mockResolvedValue({
        storeId: 3,
        storeStatusCode: 'CLOSED',
      });
      await expect(copy()).rejects.toMatchObject({ status: 409 });
    });

    it.each([
      ['대상에 폐점 점포(찾는 조건에서 빠짐)', [4, 5], [target(4)]],
      ['관리 범위 밖', [4, 8], [target(4), target(8)]],
      ['원본 자신', [3, 4], [target(3), target(4)]],
      ['중복', [4, 4], [target(4)]],
    ])('%s 는 400', async (_name, targetStoreIds, found) => {
      prisma.store.findMany.mockResolvedValue(found);
      await expect(copy({ targetStoreIds })).rejects.toMatchObject({
        status: 400,
        message: '복사할 수 없는 점포가 있습니다.',
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('대상은 같은 BP · 본사 아님 · 폐점 아님으로 찾는다', async () => {
      await copy();
      expect(prisma.store.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            storeId: { in: [4, 5] },
            bpCodeId: 7,
            isDeleted: false,
            isHq: false,
            storeStatusCode: { not: 'CLOSED' },
          },
        }),
      );
    });

    it('원본 버전이 다르면 409 · 쓰지 않는다', async () => {
      await expect(
        copy({ updatedAt: '2026-12-18T00:59:00.000Z' }),
      ).rejects.toMatchObject({ status: 409 });
      expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
    });

    it('매핑된 대상은 ALL, 기간 하나가 빠진 대상은 PARTIAL — 스케줄은 한 번에 덮는다', async () => {
      await expect(copy()).resolves.toEqual({
        results: [
          { storeId: 4, storeName: '점포4', result: 'ALL', skipped: [] },
          {
            storeId: 5,
            storeName: '점포5',
            result: 'PARTIAL',
            skipped: [
              {
                productListName: '겨울',
                listRole: 'PERIOD',
                startDate: '2099-12-20',
                endDate: '2099-12-31',
              },
            ],
          },
        ],
      });
      // 대상에 줄이 없었으니 지우지 않고 한 번에 넣는다
      expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
      // 새 줄마다 등록 이력
      const [[{ data: created }]] = tx.productListScheduleHistory.createMany
        .mock.calls as [[{ data: { changeType: string }[] }]];
      expect(created.every((h) => h.changeType === 'CREATE')).toBe(true);
      expect(tx.productListSchedule.createManyAndReturn).toHaveBeenCalledTimes(
        1,
      );
      const [[{ data }]] = tx.productListSchedule.createManyAndReturn.mock
        .calls as [[{ data: { storeId: number; productListId: number }[] }]];
      expect(data.map((r) => [r.storeId, r.productListId])).toEqual([
        [4, 1],
        [4, 6],
        [5, 1],
      ]);
      // 버전은 대상마다 올린다
      expect(tx.storeMasterDataSetting.createMany).toHaveBeenCalledWith({
        data: [
          { storeId: 4, updatedBy: 1 },
          { storeId: 5, updatedBy: 1 },
        ],
        skipDuplicates: true,
      });
      expect(tx.storeMasterDataSetting.updateMany).toHaveBeenCalledWith({
        where: { storeId: { in: [4, 5] } },
        data: { updatedBy: 1 },
      });
      // 고르지 않은 것은 건드리지 않는다
      expect(tx.storeCategorySetting.deleteMany).not.toHaveBeenCalled();
      expect(tx.storeProductSetting.deleteMany).not.toHaveBeenCalled();
    });

    it('익일부터 — 대상의 오늘 줄은 제자리에서 오늘로 끝내고 새 줄은 익일부터, 바뀐 줄만 지금 시각으로 이력에 기록한다, 원본 이력은 읽지 않는다', async () => {
      const sourceRows = (await tx.productListSchedule.findMany()) as unknown[];
      const OLD = new Date('2026-12-01T00:00:00Z');
      const today = kstToday();
      const tomorrow = addDays(today, 1);
      const row = (over: object) => ({
        listRole: 'DEFAULT',
        startDate: null,
        endDate: null,
        generalPriceListId: null,
        promotionPriceListId: null,
        createdAt: OLD,
        ...over,
      });
      tx.productListSchedule.findMany.mockImplementation(
        (args: { where: { storeId: number | { in: number[] } } }) =>
          Promise.resolve(
            typeof args.where.storeId === 'number'
              ? sourceRows
              : [
                  // 점포 4 는 리스트 6 이 기본이었고 진행 중 기간이 있다, 점포 5 는 원본과 같은 표준 기본이다
                  row({
                    productListScheduleId: 41,
                    storeId: 4,
                    productListId: 6,
                    generalPriceListId: 11,
                  }),
                  row({
                    productListScheduleId: 42,
                    storeId: 4,
                    productListId: 6,
                    listRole: 'PERIOD',
                    startDate: new Date('2026-12-01T00:00:00Z'),
                    endDate: new Date('2099-12-10T00:00:00Z'),
                  }),
                  row({
                    productListScheduleId: 51,
                    storeId: 5,
                    productListId: 1,
                  }),
                ],
          ),
      );
      await copy({ applyFrom: 'TOMORROW' });
      expect(tx.productListScheduleHistory.findMany).not.toHaveBeenCalled();
      // 오늘 기본 · 걸친 기간은 제자리에서 오늘로 끝내고, 원본의 기본은 익일부터 · 기간은 그대로 새로 넣는다. 점포 5 는 같은 표준
      // 기본이 이어져 줄이 그대로다(이력 없음)
      expect(tx.productListSchedule.deleteMany).not.toHaveBeenCalled();
      const updates = tx.productListSchedule.update.mock.calls as [
        {
          where: { productListScheduleId: number };
          data: Record<string, unknown>;
        },
      ][];
      expect(
        updates.map(([u]) => [u.where.productListScheduleId, u.data.endDate]),
      ).toEqual([
        [41, today],
        [42, today],
      ]);
      const [[{ data }]] = tx.productListSchedule.createManyAndReturn.mock
        .calls as [[{ data: Record<string, unknown>[] }]];
      expect(data).toEqual([
        expect.objectContaining({
          storeId: 4,
          listRole: 'DEFAULT',
          productListId: 1,
          startDate: tomorrow,
          endDate: null,
        }),
        expect.objectContaining({
          storeId: 4,
          listRole: 'PERIOD',
          productListId: 6,
          startDate: new Date('2099-12-20T00:00:00Z'),
        }),
      ]);
      const [[{ data: histories }]] = tx.productListScheduleHistory.createMany
        .mock.calls as [[{ data: Record<string, unknown>[] }]];
      expect(
        histories.map((h) => [
          h.productListScheduleId,
          h.changeType,
          h.storeId,
        ]),
      ).toEqual([
        [41, 'UPDATE', 4],
        [42, 'UPDATE', 4],
        [900, 'CREATE', 4],
        [901, 'CREATE', 4],
      ]);
      expect(new Set(histories.map((h) => h.createdAt)).size).toBe(1);
    });

    it('잠금을 기다리는 사이 자정이 지나도 적용 시작일과 오늘은 같은 날 기준이다 — 지난 날의 줄을 바꾸지 않는다', async () => {
      const sourceRows = (await tx.productListSchedule.findMany()) as unknown[];
      const before = kstToday();
      const after = addDays(before, 1);
      // 트랜잭션(BP 잠금)에 들어간 뒤에는 다음 날이다
      let inside = false;
      const realTransaction = prisma.$transaction.getMockImplementation()!;
      prisma.$transaction.mockImplementation((work) => {
        inside = true;
        return realTransaction(work);
      });
      const spy = jest
        .spyOn(kstDate, 'kstToday')
        .mockImplementation(() => (inside ? after : before));
      const row = (over: object) => ({
        listRole: 'DEFAULT',
        startDate: null,
        endDate: null,
        generalPriceListId: null,
        promotionPriceListId: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        ...over,
      });
      tx.productListSchedule.findMany.mockImplementation(
        (args: { where: { storeId: number | { in: number[] } } }) =>
          Promise.resolve(
            typeof args.where.storeId === 'number'
              ? sourceRows
              : [
                  row({
                    productListScheduleId: 41,
                    storeId: 4,
                    productListId: 6,
                    generalPriceListId: 11,
                  }),
                  row({
                    productListScheduleId: 51,
                    storeId: 5,
                    productListId: 1,
                  }),
                ],
          ),
      );
      try {
        await copy({ applyFrom: 'TOMORROW' });
      } finally {
        spy.mockRestore();
        prisma.$transaction.mockImplementation(realTransaction);
      }
      // 처리된 날(after)로 끝내고 그다음 날부터 — 시작일을 잠금 전 날짜로 셈하면 오늘(after)부터 새 기본이 된다
      const updates = tx.productListSchedule.update.mock.calls as [
        { where: { productListScheduleId: number }; data: { endDate: Date } },
      ][];
      expect(
        updates.map(([u]) => [u.where.productListScheduleId, u.data.endDate]),
      ).toEqual([[41, after]]);
      const [[{ data }]] = tx.productListSchedule.createManyAndReturn.mock
        .calls as [[{ data: Record<string, unknown>[] }]];
      expect(data[0]).toMatchObject({
        storeId: 4,
        listRole: 'DEFAULT',
        startDate: addDays(after, 1),
      });
    });

    it('카테고리 — 대상에 남은 리스트의 isCategoryUsed 와 그 분류 · 표준 분류의 설정을 원본으로 덮는다', async () => {
      tx.storeProductList.findMany.mockResolvedValue([
        { storeId: 3, productListId: 6, isCategoryUsed: false },
        { storeId: 4, productListId: 6, isCategoryUsed: true },
      ]);
      tx.category.findMany.mockResolvedValue([
        { categoryId: 100, categoryList: { productListId: null } },
        { categoryId: 600, categoryList: { productListId: 6 } },
      ]);
      tx.storeCategorySetting.findMany.mockResolvedValue([
        { categoryId: 600, isUsed: false },
      ]);
      await copy({ includeCategory: true });
      expect(tx.storeProductList.updateMany).toHaveBeenCalledWith({
        where: { storeId: { in: [4] }, productListId: 6 },
        data: { isCategoryUsed: false },
      });
      // 점포 5 에는 겨울 리스트가 없어 표준 분류만 — 분류 범위가 같은 대상끼리 한 번씩 지운다
      expect(tx.storeCategorySetting.deleteMany).toHaveBeenCalledTimes(2);
      expect(tx.storeCategorySetting.deleteMany).toHaveBeenCalledWith({
        where: { storeId: { in: [4] }, categoryId: { in: [100, 600] } },
      });
      expect(tx.storeCategorySetting.deleteMany).toHaveBeenCalledWith({
        where: { storeId: { in: [5] }, categoryId: { in: [100] } },
      });
      expect(tx.storeCategorySetting.createMany).toHaveBeenCalledWith({
        data: [{ storeId: 4, categoryId: 600, isUsed: false, updatedBy: 1 }],
      });
    });

    it('대상이 많아도 분류 범위가 같으면 지우기는 한 번 — 바인드 변수가 대상 × 분류로 늘지 않는다', async () => {
      const ids = Array.from({ length: 50 }, (_, i) => i + 10);
      managed('BM', [3, ...ids]);
      prisma.store.findMany.mockResolvedValue(ids.map((id) => target(id)));
      tx.storeProductList.findMany.mockResolvedValue([]);
      tx.category.findMany.mockResolvedValue(
        Array.from({ length: 165 }, (_, i) => ({
          categoryId: 1000 + i,
          categoryList: { productListId: null },
        })),
      );
      await copy({ targetStoreIds: ids, includeCategory: true });
      expect(tx.storeCategorySetting.deleteMany).toHaveBeenCalledTimes(1);
      expect(tx.storeCategorySetting.deleteMany).toHaveBeenCalledWith({
        where: {
          storeId: { in: ids },
          categoryId: { in: Array.from({ length: 165 }, (_, i) => 1000 + i) },
        },
      });
    });

    it('판매 상태 · 품절 — 리스트별로, 대상에 매핑된 리스트와 표준의 설정만 옮긴다', async () => {
      // 표준 = 1. 점포 4 는 봄(7) · 겨울(6), 점포 5 는 봄(7)만 매핑. 9 는 어디에도 매핑되지 않았다
      tx.storeProductList.findMany.mockResolvedValue([
        { storeId: 4, productListId: 7, isCategoryUsed: true },
        { storeId: 5, productListId: 7, isCategoryUsed: true },
        { storeId: 4, productListId: 6, isCategoryUsed: true },
      ]);
      const setting = (productListId: number, productId: number) => ({
        productListId,
        productId,
        productOptionId: null,
        isSoldOut: true,
        storeProductServiceSettings: [],
      });
      tx.storeProductSetting.findMany.mockResolvedValue([
        setting(1, 10),
        setting(7, 10),
        setting(6, 11),
        setting(9, 12),
      ]);
      await copy({ includeSales: true });
      const [[{ data }]] = tx.storeProductSetting.createManyAndReturn.mock
        .calls as [
        [
          {
            data: {
              storeId: number;
              productListId: number;
              productId: number;
            }[];
          },
        ],
      ];
      expect(
        data.map((r) => [r.storeId, r.productListId, r.productId]),
      ).toEqual([
        [4, 1, 10],
        [4, 7, 10],
        [4, 6, 11],
        [5, 1, 10],
        [5, 7, 10],
      ]);
      // 옮길 리스트의 대상 설정만 지운다 — 매핑을 뺀 리스트의 설정은 유지된다
      const lists = {
        OR: [
          { storeId: 4, productListId: { in: [1, 7, 6] } },
          { storeId: 5, productListId: { in: [1, 7] } },
        ],
      };
      expect(tx.storeProductSetting.deleteMany).toHaveBeenCalledWith({
        where: lists,
      });
      expect(tx.storeProductServiceSetting.deleteMany).toHaveBeenCalledWith({
        where: { storeProductSetting: lists },
      });
      // 대상의 리스트는 점포 적용 · 카테고리 복사와 같은 조건 — 미사용 리스트의 설정은 덮지 않는다
      expect(tx.storeProductList.findMany).toHaveBeenCalledWith({
        where: {
          storeId: { in: [4, 5] },
          productList: { isActive: true, isDeleted: false },
        },
        select: { storeId: true, productListId: true },
      });
    });

    it('판매 상태 · 품절 — 채널 설정도 같은 리스트 · 상품 · 옵션 줄로 옮긴다', async () => {
      tx.storeProductList.findMany.mockResolvedValue([]);
      tx.storeProductSetting.findMany.mockResolvedValue([
        {
          productListId: 1,
          productId: 10,
          productOptionId: null,
          isSoldOut: true,
          storeProductServiceSettings: [
            { serviceCode: 'POS', isOnSale: false },
          ],
        },
      ]);
      tx.storeProductSetting.createManyAndReturn.mockResolvedValue([
        {
          storeProductSettingId: 80,
          productListId: 1,
          productId: 10,
          productOptionId: null,
        },
        {
          storeProductSettingId: 81,
          productListId: 1,
          productId: 10,
          productOptionId: null,
        },
      ]);
      await copy({ includeSales: true });
      expect(tx.storeProductServiceSetting.createMany).toHaveBeenCalledWith({
        data: [
          {
            storeProductSettingId: 80,
            serviceCode: 'POS',
            isOnSale: false,
            updatedBy: 1,
          },
          {
            storeProductSettingId: 81,
            serviceCode: 'POS',
            isOnSale: false,
            updatedBy: 1,
          },
        ],
      });
    });
  });
});
