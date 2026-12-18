import { NotFoundException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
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
    service = { apply: jest.fn(), saveApply: jest.fn() };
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
