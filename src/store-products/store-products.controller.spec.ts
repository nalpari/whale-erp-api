import { NotFoundException, RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { USER_TYPES } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import {
  MENU_PERMISSION,
  MenuPermissionGuard,
  type TargetBpContext,
} from '../auth/menu-permission.guard';
import { StoreProductsController } from './store-products.controller';
import { StoreProductsService } from './store-products.service';

describe('StoreProductsController', () => {
  let controller: StoreProductsController;
  let service: Record<string, jest.Mock>;
  const user: AuthUser = { id: 9, type: 'admin', loginId: 'bm', sid: 1 };
  const bp: TargetBpContext = { bpCodeId: 17, isPlatformCaller: false };

  beforeEach(async () => {
    service = {
      apply: jest.fn(),
      saveApply: jest.fn(),
      products: jest.fn(),
      scheduleProducts: jest.fn(),
      saveSettings: jest.fn(),
      categories: jest.fn(),
      saveCategories: jest.fn(),
      stores: jest.fn(),
      copy: jest.fn(),
    };
    const module = await Test.createTestingModule({
      controllers: [StoreProductsController],
      providers: [{ provide: StoreProductsService, useValue: service }],
    })
      .overrideGuard(MenuPermissionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(StoreProductsController);
  });

  const handlerOf = (method: keyof StoreProductsController) =>
    Object.getOwnPropertyDescriptor(StoreProductsController.prototype, method)!
      .value as object;

  it('컨트롤러 경로는 store-products 다 — 메뉴 점포 상품 관리(/store-products)로 판정된다', () => {
    expect(Reflect.getMetadata(PATH_METADATA, StoreProductsController)).toBe(
      'store-products',
    );
    expect(Reflect.getMetadata(USER_TYPES, StoreProductsController)).toEqual([
      'admin',
    ]);
  });

  it.each([
    ['apply', 'read', RequestMethod.GET],
    ['saveApply', 'update', RequestMethod.PUT],
  ] as const)('%s 는 %s 권한', (method, action, verb) => {
    const handler = handlerOf(method);
    expect(Reflect.getMetadata(MENU_PERMISSION, handler)).toEqual({ action });
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(verb);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(':storeId');
  });

  it.each([
    ['products', 'read', RequestMethod.GET, ':storeId/products'],
    [
      'scheduleProducts',
      'read',
      RequestMethod.GET,
      ':storeId/schedule-products',
    ],
    ['saveSettings', 'update', RequestMethod.PUT, ':storeId/settings'],
    ['categories', 'read', RequestMethod.GET, ':storeId/categories'],
    ['saveCategories', 'update', RequestMethod.PUT, ':storeId/categories'],
    ['stores', 'read', RequestMethod.GET, 'stores'],
    ['copy', 'update', RequestMethod.POST, ':storeId/copy'],
  ] as const)('%s 는 %s 권한 · 경로 %s', (method, action, verb, path) => {
    const handler = handlerOf(method);
    expect(Reflect.getMetadata(MENU_PERMISSION, handler)).toEqual({ action });
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(verb);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
  });

  it.each(['saveSettings', 'saveCategories'] as const)('%s 는 204', (m) => {
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handlerOf(m))).toBe(204);
  });

  it('stores 는 :storeId 보다 먼저 선언된다 — 아니면 GET stores 가 점포 id 로 잡힌다', () => {
    const order = Object.getOwnPropertyNames(StoreProductsController.prototype);
    expect(order.indexOf('stores')).toBeLessThan(order.indexOf('apply'));
  });

  it('점포 목록 · 복사에 호출자 · BP · 경로 id · 본문을 넘긴다', async () => {
    const body = {
      targetStoreIds: [4],
      includeCategory: true,
      includeSales: false,
      applyFrom: 'TODAY' as const,
      updatedAt: null,
    };
    await controller.stores(user, bp);
    await controller.copy(user, bp, '15', body);
    expect(service.stores).toHaveBeenCalledWith(9, bp);
    expect(service.copy).toHaveBeenCalledWith(9, bp, 15, body);
  });

  it('카테고리 분류에 호출자 · BP · 경로 id · 쿼리 · 본문을 넘긴다', async () => {
    const body = { productListId: 6, isCategoryUsed: false };
    await controller.categories(user, bp, '15', { productListId: 6 });
    await controller.saveCategories(user, bp, '15', body);
    expect(service.categories).toHaveBeenCalledWith(9, bp, 15, 6);
    expect(service.saveCategories).toHaveBeenCalledWith(9, bp, 15, body);
  });

  it('상품 줄 · 판매 설정에 호출자 · BP · 경로 id · 쿼리 · 본문을 넘긴다', async () => {
    const body = { productListId: 6, items: [{ productId: 1 }] };
    await controller.products(user, bp, '15', {
      productListId: 6,
      priceDate: '2026-12-05',
    });
    await controller.saveSettings(user, bp, '15', body);
    expect(service.products).toHaveBeenCalledWith(9, bp, 15, 6, '2026-12-05');
    expect(service.saveSettings).toHaveBeenCalledWith(9, bp, 15, body);
  });

  it('호출자 · BP · 경로 id · 본문을 넘긴다', async () => {
    const body = { base: { productListId: 1 }, periods: [], updatedAt: null };
    await controller.apply(user, bp, '15');
    await controller.saveApply(user, bp, '15', body);
    expect(service.apply).toHaveBeenCalledWith(9, bp, 15);
    expect(service.saveApply).toHaveBeenCalledWith(9, bp, 15, body);
  });

  it.each(['0', '2147483648', 'abc'])('경로 id %p 는 묻기 전에 404', (raw) => {
    expect(() => controller.apply(user, bp, raw)).toThrow(NotFoundException);
    expect(service.apply).not.toHaveBeenCalled();
  });
});
