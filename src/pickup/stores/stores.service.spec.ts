import { HttpException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CatalogMenu } from '../catalog/store-catalog.service';
import type { StoreCatalogService } from '../catalog/store-catalog.service';
import { StoresService } from './stores.service';

/** 토스 POS 플러그인의 메뉴 — 토큰의 점포를 POS 판매 채널로 읽는다. 픽업 앱 노출(구독 · 운영 중)은 보지 않는다. */
describe('StoresService POS 메뉴', () => {
  const now = new Date('2026-12-29T03:00:00Z');
  const menu: CatalogMenu = {
    productId: 50,
    name: '흑임자크림라떼',
    isTaxFree: false,
    priceAmount: 4200,
    listPriceAmount: null,
    isVisible: true,
    isSoldOut: false,
    optionSets: [],
    description: null,
    image: { storageKey: 'products/50/a.jpg', fileName: 'a.jpg' },
    badges: [],
  };

  function setup(store: { storeId: number; bpCodeId: number } | null) {
    const catalog = {
      findPosStore: jest.fn().mockResolvedValue(store),
      findMenus: jest.fn().mockResolvedValue({
        sections: [
          {
            categoryId: 1,
            name: 'COFFEE',
            menus: [menu],
            groups: [],
          },
        ],
        uncategorized: [],
      }),
      findMenu: jest.fn().mockResolvedValue(menu),
      findStore: jest.fn(),
    };
    const storage = {
      thumbnailUrl: jest.fn().mockResolvedValue('https://img/thumb'),
      downloadUrl: jest.fn().mockResolvedValue('https://img/full'),
    };
    const service = new StoresService(
      {} as PrismaService,
      catalog as unknown as StoreCatalogService,
      storage as never,
    );
    return { service, catalog };
  }

  it('목록은 POS 채널로 읽고 픽업 노출 점포 판정을 쓰지 않는다', async () => {
    const { service, catalog } = setup({ storeId: 7, bpCodeId: 8 });
    const res = await service.posMenus(7, now);
    expect(catalog.findPosStore).toHaveBeenCalledWith(7);
    expect(catalog.findStore).not.toHaveBeenCalled();
    expect(catalog.findMenus).toHaveBeenCalledWith(
      { storeId: 7, bpCodeId: 8 },
      now,
      'POS',
    );
    expect(res.sections[0].menus[0]).toMatchObject({
      productId: 50,
      imageUrl: 'https://img/thumb',
    });
  });

  it('상세는 POS 채널로 읽고 영업 여부 칸이 없다', async () => {
    const { service, catalog } = setup({ storeId: 7, bpCodeId: 8 });
    const res = await service.posMenu(7, 50, now);
    expect(catalog.findMenu).toHaveBeenCalledWith(
      { storeId: 7, bpCodeId: 8 },
      50,
      now,
      'POS',
    );
    expect(res).toMatchObject({ productId: 50, imageUrl: 'https://img/full' });
    expect(res).not.toHaveProperty('isOpen');
  });

  it('점포가 닫혔거나 지워졌으면 404 STORE_NOT_FOUND', async () => {
    const { service } = setup(null);
    await expect(service.posMenus(7, now)).rejects.toMatchObject({
      status: 404,
      response: { code: 'STORE_NOT_FOUND' },
    });
  });

  it('이 점포 POS 메뉴가 아니면 404 MENU_NOT_FOUND', async () => {
    const { service, catalog } = setup({ storeId: 7, bpCodeId: 8 });
    catalog.findMenu.mockResolvedValue(null);
    const error = await service.posMenu(7, 999, now).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect(error).toMatchObject({
      status: 404,
      response: { code: 'MENU_NOT_FOUND' },
    });
  });
});
