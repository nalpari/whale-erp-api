import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync, type ValidationError } from 'class-validator';
import {
  BULK_CORRECTION_MAX,
  BulkCorrectAttendanceDto,
} from './attendance-edit.dto';

// ValidationPipe 처럼 바꾸고 검사한다. 걸린 칸이 곧 요청 전체 400 이다.
const check = (plain: object) => {
  const dto = plainToInstance(BulkCorrectAttendanceDto, plain);
  const errors = validateSync(dto);
  const messages = (list: ValidationError[]): string[] =>
    list.flatMap((e) => [
      ...Object.values(e.constraints ?? {}),
      ...messages(e.children ?? []),
    ]);
  return {
    dto,
    failed: errors.map((e) => e.property),
    messages: messages(errors),
  };
};
const item = (recordId: number, extra: object = {}) => ({
  recordId,
  checkInTime: '09:00',
  checkOutTime: '18:00',
  ...extra,
});

describe('BulkCorrectAttendanceDto (출퇴근 기록 일괄 보정, WHALEERP-792)', () => {
  it('한 번에 100줄까지다 — S-IVLJRO 일괄 등록 줄 한도와 같다', () =>
    expect(BULK_CORRECTION_MAX).toBe(100));

  it('1~100줄 · 사유가 있으면 받는다 — 사유는 앞뒤 공백을 지운다', () => {
    const items = Array.from({ length: 100 }, (_, i) => item(i + 1));
    expect(check({ items, reason: '  09-18 맞추기  ' })).toMatchObject({
      dto: { reason: '09-18 맞추기' },
      failed: [],
    });
  });

  it('101줄은 400 「한 번에 100건까지 보정할 수 있습니다.」', () => {
    const items = Array.from({ length: 101 }, (_, i) => item(i + 1));
    const result = check({ items, reason: '맞추기' });
    expect(result.failed).toEqual(['items']);
    expect(result.messages).toContain('한 번에 100건까지 보정할 수 있습니다.');
  });

  it('0줄 · items 없음은 400', () => {
    expect(check({ items: [], reason: '맞추기' }).failed).toEqual(['items']);
    expect(check({ reason: '맞추기' }).failed).toEqual(['items']);
  });

  it('같은 recordId 가 두 번 오면 400', () =>
    expect(
      check({ items: [item(1), item(2), item(1)], reason: '맞추기' }).failed,
    ).toEqual(['items']));

  it('줄이 객체가 아니어도 500 이 아니라 400 이다', () =>
    expect(check({ items: [null, 3], reason: '맞추기' }).failed).toEqual([
      'items',
    ]));

  it('사유가 비었거나(공백만) 500자를 넘으면 400 — 비면 「보정 사유를 입력해 주세요.」', () => {
    const blank = check({ items: [item(1)], reason: '   ' });
    expect(blank.failed).toEqual(['reason']);
    expect(blank.messages).toContain('보정 사유를 입력해 주세요.');
    expect(check({ items: [item(1)], reason: 'a'.repeat(501) }).failed).toEqual(
      ['reason'],
    );
    expect(check({ items: [item(1)] }).failed).toEqual(['reason']);
  });

  it('줄의 형식 — recordId 1~2147483647 정수, 시각 HH:mm, checkOutNextDay 불리언, expected ISO', () => {
    for (const bad of [
      { recordId: 0 },
      { recordId: 2_147_483_648 },
      { recordId: 1.5 },
      { checkInTime: '9:00' },
      { checkOutTime: '24:00' },
      { checkOutNextDay: 'yes' },
      { expectedCheckInAt: '어제' },
      { expectedCheckOutAt: '2026-13-01' },
    ]) {
      const result = check({ items: [item(1, bad)], reason: '맞추기' });
      expect([bad, result.failed]).toEqual([bad, ['items']]);
    }
    expect(
      check({ items: [item(1, { checkInTime: '9:00' })], reason: '맞추기' })
        .messages,
    ).toContain('시각은 HH:mm 형식입니다.');
  });

  it('줄의 출근 · 퇴근 · checkOutNextDay · expected 는 생략할 수 있고, checkOutNextDay null 은 생략으로 본다(단건과 같다)', () => {
    const result = check({
      items: [
        { recordId: 1 },
        {
          recordId: 2,
          checkInTime: '09:00',
          checkOutTime: '18:00',
          checkOutNextDay: null,
          expectedCheckInAt: '2026-12-03T00:00:00.000Z',
          expectedCheckOutAt: '2026-12-03T09:00:00.000Z',
        },
      ],
      reason: '맞추기',
    });
    expect(result.failed).toEqual([]);
    expect(result.dto.items[1].checkOutNextDay).toBeUndefined();
  });
});
