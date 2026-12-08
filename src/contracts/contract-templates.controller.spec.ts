import { PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC, USER_TYPES } from '../auth/auth.decorators';
import { ContractTemplatesController } from './contract-templates.controller';
import { ContractTemplatesService } from './contract-templates.service';
import { ContractsController } from './contracts.controller';
import { ContractsModule } from './contracts.module';

describe('ContractTemplatesController', () => {
  const service = {
    list: jest.fn(),
    get: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };
  const controller = new ContractTemplatesController(
    service as unknown as ContractTemplatesService,
  );
  const user = { id: 5, type: 'admin' as const, loginId: 'admin', sid: 1 };
  const bp = { bpCodeId: 2, isPlatformCaller: false };
  const body = { name: '주방 파트' };

  it('GET /contracts/templates 는 관리자 id · 대상 BP 로 목록을 준다', async () => {
    const page = { groups: [] };
    service.list.mockResolvedValue(page);
    await expect(controller.list(user, bp)).resolves.toBe(page);
    expect(service.list).toHaveBeenCalledWith(5, bp);
  });

  it('GET /contracts/templates/:id 는 관리자 id · 템플릿 id · 대상 BP 로 하나를 준다', async () => {
    const detail = { contractTemplateId: 7 };
    service.get.mockResolvedValue(detail);
    await expect(controller.get(7, user, bp)).resolves.toBe(detail);
    expect(service.get).toHaveBeenCalledWith(5, 7, bp);
  });

  it('POST /contracts/templates 는 본문 · 관리자 id · 대상 BP 를 넘긴다', async () => {
    const detail = { contractTemplateId: 7 };
    service.create.mockResolvedValue(detail);
    await expect(controller.create(body, user, bp)).resolves.toBe(detail);
    expect(service.create).toHaveBeenCalledWith(body, 5, bp);
  });

  it('PUT /contracts/templates/:id 는 템플릿 id · 본문 · 관리자 id · 대상 BP 를 넘긴다', async () => {
    const detail = { contractTemplateId: 7 };
    service.update.mockResolvedValue(detail);
    await expect(controller.update(7, body, user, bp)).resolves.toBe(detail);
    expect(service.update).toHaveBeenCalledWith(7, body, 5, bp);
  });

  it('DELETE /contracts/templates/:id 는 템플릿 id · 관리자 id · 대상 BP 를 넘긴다', async () => {
    service.remove.mockResolvedValue(undefined);
    await expect(controller.remove(7, user, bp)).resolves.toBeUndefined();
    expect(service.remove).toHaveBeenCalledWith(7, 5, bp);
  });

  it('관리자 토큰만 받는다 (@UserTypes("admin"))', () => {
    expect(
      Reflect.getMetadata(USER_TYPES, ContractTemplatesController),
    ).toEqual(['admin']);
    expect(
      Reflect.getMetadata(IS_PUBLIC, ContractTemplatesController),
    ).toBeUndefined();
  });

  // GET /contracts/:contractId 가 먼저 등록되면 「templates」가 계약 id 로 읽혀 404 가 된다 — Nest 는 등록 순서대로 경로를 맞춘다
  it('모듈에서 근로계약 컨트롤러보다 먼저 등록한다', () => {
    const controllers = Reflect.getMetadata(
      'controllers',
      ContractsModule,
    ) as unknown[];
    expect(controllers.indexOf(ContractTemplatesController)).toBeLessThan(
      controllers.indexOf(ContractsController),
    );
    expect(controllers).toContain(ContractTemplatesController);
    expect(
      Reflect.getMetadata(PATH_METADATA, ContractTemplatesController),
    ).toBe('contracts/templates');
  });
});
