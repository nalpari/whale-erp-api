import { HttpStatus, RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import {
  MENU_PERMISSION,
  MenuPermissionGuard,
} from '../auth/menu-permission.guard';
import { AttendanceEditService } from './attendance-edit.service';
import { AttendanceRecordsController } from './attendance-records.controller';
import { AttendanceRecordsService } from './attendance-records.service';

// 일괄 보정(WHALEERP-792) 핸들러의 경로 · 상태 코드 · 권한과 서비스 위임만 본다. 줄마다의 판정은 attendance-edit.service.spec 이 본다.
describe('AttendanceRecordsController bulkCorrect', () => {
  const handler = Object.getOwnPropertyDescriptor(
    AttendanceRecordsController.prototype,
    'bulkCorrect',
  )?.value as object;

  it('POST corrections 이고 줄이 전부 실패해도 200', () => {
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('corrections');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(
      HttpStatus.OK,
    );
  });

  it('출·퇴근 현황(MN000025) 수정 권한 — 단건 보정과 같다', () =>
    expect(Reflect.getMetadata(MENU_PERMISSION, handler)).toEqual({
      action: 'update',
    }));

  it('관리자 · 본문 · 탭 BP 를 서비스에 그대로 넘긴다', async () => {
    const edit = { bulkCorrect: jest.fn().mockResolvedValue({ ok: 1 }) };
    const module = await Test.createTestingModule({
      controllers: [AttendanceRecordsController],
      providers: [
        { provide: AttendanceRecordsService, useValue: {} },
        { provide: AttendanceEditService, useValue: edit },
      ],
    })
      .overrideGuard(MenuPermissionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AttendanceRecordsController);
    const dto = { items: [{ recordId: 1, checkInTime: '09:00' }], reason: 'r' };
    const bp = { bpCodeId: 3, isPlatformCaller: true };

    await expect(
      controller.bulkCorrect(
        dto,
        { type: 'admin', id: 9, loginId: 'bm', sid: 1 },
        bp,
      ),
    ).resolves.toEqual({ ok: 1 });
    expect(edit.bulkCorrect).toHaveBeenCalledWith(9, dto, bp);
  });
});
