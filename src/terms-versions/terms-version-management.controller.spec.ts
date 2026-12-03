import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { USER_TYPES } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import {
  MENU_PERMISSION,
  MenuPermissionGuard,
} from '../auth/menu-permission.guard';
import { TermsAgreementHistoryService } from './terms-agreement-history.service';
import { TermsVersionManagementController } from './terms-version-management.controller';
import { TermsVersionManagementService } from './terms-version-management.service';

describe('TermsVersionManagementController', () => {
  let controller: TermsVersionManagementController;
  let versions: Record<string, jest.Mock>;
  let agreements: Record<string, jest.Mock>;

  const user: AuthUser = { id: 9, type: 'admin', loginId: 'admin', sid: 1 };
  const body = {
    title: 't',
    effectiveDate: '2026-12-15',
    content: 'c',
    isReagreementRequired: false,
  };
  const createBody = {
    ...body,
    termsTypeCode: 'TERMS_SERVICE',
    version: 'v1.1',
  };
  const page = { page: 1, pageSize: 20 };

  beforeEach(async () => {
    versions = {
      types: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      list: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      detail: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({ termsVersionId: 3 }),
      update: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    agreements = {
      list: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    };
    const module = await Test.createTestingModule({
      controllers: [TermsVersionManagementController],
      providers: [
        { provide: TermsVersionManagementService, useValue: versions },
        { provide: TermsAgreementHistoryService, useValue: agreements },
      ],
    })
      // 가드의 판정은 menu-permission.guard.spec 과 e2e 가 본다. 여기서는 붙어 있는지만 본다.
      .overrideGuard(MenuPermissionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(TermsVersionManagementController);
  });

  it('관리자 토큰만 받는다', () => {
    expect(
      Reflect.getMetadata(USER_TYPES, TermsVersionManagementController),
    ).toEqual(['admin']);
  });

  it.each([
    ['types', 'read'],
    ['list', 'read'],
    ['detail', 'read'],
    ['agreements', 'read'],
    ['create', 'create'],
    ['update', 'update'],
    ['remove', 'delete'],
  ] as const)(
    '%s 는 이용약관 관리 %s 권한 · 플랫폼 관리자 전용으로 표시돼 있다',
    (method, action) => {
      expect(
        Reflect.getMetadata(
          MENU_PERMISSION,
          Object.getOwnPropertyDescriptor(
            TermsVersionManagementController.prototype,
            method,
          )!.value as object,
        ),
      ).toEqual({ action, platformOnly: true });
    },
  );

  it('호출자 id 와 경로 id 를 서비스에 넘긴다', async () => {
    await controller.list({ termsTypeCode: 'MARKETING' });
    expect(versions.list).toHaveBeenCalledWith('MARKETING');
    await controller.detail('3');
    expect(versions.detail).toHaveBeenCalledWith(3);
    await expect(controller.create(user, createBody)).resolves.toEqual({
      termsVersionId: 3,
    });
    expect(versions.create).toHaveBeenCalledWith(9, createBody);
    await controller.update(user, '4', body);
    expect(versions.update).toHaveBeenCalledWith(9, 4, body);
    await controller.remove(user, '5');
    expect(versions.remove).toHaveBeenCalledWith(9, 5);
    await controller.agreements('6', page);
    expect(agreements.list).toHaveBeenCalledWith(6, page);
  });

  it.each([
    ['detail', () => controller.detail('2147483648')],
    ['update', () => controller.update(user, '0', body)],
    ['remove', () => controller.remove(user, 'abc')],
    ['agreements', () => controller.agreements('-1', page)],
  ] as const)('%s 는 범위 밖 id 를 DB 에 묻지 않고 404', async (_, call) => {
    await expect(call()).rejects.toBeInstanceOf(NotFoundException);
    expect(versions.detail).not.toHaveBeenCalled();
    expect(versions.update).not.toHaveBeenCalled();
    expect(versions.remove).not.toHaveBeenCalled();
    expect(agreements.list).not.toHaveBeenCalled();
  });
});
