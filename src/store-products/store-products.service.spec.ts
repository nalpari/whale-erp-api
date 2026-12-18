import type { AdminScopeService } from '../admin-scope/admin-scope.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { SaveStoreApplyDto } from './dto/store-product.dto';
import { StoreProductsService } from './store-products.service';

describe('StoreProductsService.saveApply', () => {
  const tx = {
    $executeRaw: jest.fn(),
    productList: { findFirst: jest.fn(), findMany: jest.fn() },
    storeMasterDataSetting: { findUnique: jest.fn(), upsert: jest.fn() },
    productListSchedule: { deleteMany: jest.fn(), createMany: jest.fn() },
  };
  const prisma = {
    adminAccount: { findFirst: jest.fn() },
    store: { findFirst: jest.fn() },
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
      { productListId: 6, startDate: '2026-12-20', endDate: '2026-12-31' },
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
      message: '폐점 점포는 보기만 할 수 있습니다.',
    });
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

  it('정상 저장 — 줄을 모두 지우고 다시 넣고 새 버전을 준다', async () => {
    tx.storeMasterDataSetting.findUnique.mockResolvedValue(null);
    await expect(save(dto({ updatedAt: null }))).resolves.toEqual({
      updatedAt: '2026-12-18T02:00:00.000Z',
    });
    expect(tx.productListSchedule.deleteMany).toHaveBeenCalledWith({
      where: { storeId: 3 },
    });
    const by = { createdBy: 1, updatedBy: 1 };
    expect(tx.productListSchedule.createMany).toHaveBeenCalledWith({
      data: [
        {
          storeId: 3,
          productListId: 5,
          listRole: 'DEFAULT',
          generalPriceListId: null,
          promotionPriceListId: null,
          ...by,
        },
        {
          storeId: 3,
          productListId: 6,
          listRole: 'PERIOD',
          startDate: new Date('2026-12-20T00:00:00.000Z'),
          endDate: new Date('2026-12-31T00:00:00.000Z'),
          generalPriceListId: null,
          promotionPriceListId: null,
          ...by,
        },
      ],
    });
    expect(tx.storeMasterDataSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { updatedBy: 1 } }),
    );
  });
});
