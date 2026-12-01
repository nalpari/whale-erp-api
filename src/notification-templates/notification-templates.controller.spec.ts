import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { USER_TYPES } from '../auth/auth.decorators';
import {
  MENU_PERMISSION,
  MenuPermissionGuard,
} from '../auth/menu-permission.guard';
import { NotificationTemplatesController } from './notification-templates.controller';
import { NotificationTemplatesService } from './notification-templates.service';

describe('NotificationTemplatesController', () => {
  let controller: NotificationTemplatesController;
  let service: Record<
    'list' | 'get' | 'create' | 'update' | 'restore' | 'setActive',
    jest.Mock
  >;
  const admin = { type: 'admin' as const, id: 9, loginId: 'admin', sid: 1 };
  const version = { updatedAt: '2026-10-13T01:02:03.456Z' };

  beforeEach(async () => {
    service = {
      list: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      get: jest.fn().mockResolvedValue({ id: 5 }),
      create: jest.fn().mockResolvedValue({ id: 6 }),
      update: jest.fn().mockResolvedValue({ id: 5 }),
      restore: jest.fn().mockResolvedValue({ id: 5 }),
      setActive: jest.fn().mockResolvedValue({ id: 5 }),
    };
    const module = await Test.createTestingModule({
      controllers: [NotificationTemplatesController],
      providers: [{ provide: NotificationTemplatesService, useValue: service }],
    })
      // 가드의 판정은 menu-permission.guard.spec 과 e2e 가 본다. 여기서는 붙어 있는지만 본다.
      .overrideGuard(MenuPermissionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(NotificationTemplatesController);
  });

  it('관리자 토큰만 받는다', () => {
    expect(
      Reflect.getMetadata(USER_TYPES, NotificationTemplatesController),
    ).toEqual(['admin']);
  });

  // 메뉴(경로로 찾는 /notification-templates) 권한 · 플랫폼 BP 의 PM · PA 판정은 가드가 한다(WHALEERP-737).
  it.each([
    ['list', 'read'],
    ['get', 'read'],
    ['create', 'create'],
    ['update', 'update'],
    ['restore', 'update'],
    ['setActive', 'update'],
  ])(
    '%s 는 메뉴 %s 권한 · 플랫폼 관리자 전용으로 표시돼 있다',
    (name, action) => {
      expect(
        Reflect.getMetadata(
          MENU_PERMISSION,
          Object.getOwnPropertyDescriptor(
            NotificationTemplatesController.prototype,
            name,
          )!.value as object,
        ),
      ).toEqual({ action, platformOnly: true });
    },
  );

  it.each(['0', 'abc', '2147483648', '-1'])(
    '경로 id %s 는 404',
    async (raw) => {
      await expect(controller.get(raw)).rejects.toThrow(NotFoundException);
      expect(service.get).not.toHaveBeenCalled();
    },
  );

  it('관리자 id 를 넘겨 서비스를 부른다', async () => {
    await controller.update(admin, '5', { ...version } as never);
    await controller.setActive(admin, '5', { ...version, isActive: false });
    expect(service.update).toHaveBeenCalledWith(9, 5, expect.anything());
    expect(service.setActive).toHaveBeenCalledWith(9, 5, {
      ...version,
      isActive: false,
    });
  });
});
