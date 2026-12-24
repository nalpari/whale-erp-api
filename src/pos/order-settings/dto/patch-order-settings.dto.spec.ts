import { ArgumentMetadata, ValidationPipe } from '@nestjs/common';
import { PatchOrderSettingsDto } from './patch-order-settings.dto';

const MINUTES = '5분부터 30분까지 5분 단위로 정해 주세요.';
const BOUNDS = '1부터 9999 사이로 정해 주세요.';
const ORDER = '시작 번호는 끝 번호보다 작아야 합니다.';
const COUNT = '100개 이상으로 정해 주세요.';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const meta: ArgumentMetadata = {
  type: 'body',
  metatype: PatchOrderSettingsDto,
};

/** 검사 실패 문구. 통과하면 빈 목록. */
async function messagesOf(body: unknown): Promise<string[]> {
  try {
    await pipe.transform(body, meta);
    return [];
  } catch (error) {
    const { message } = (
      error as { getResponse(): { message: string[] } }
    ).getResponse();
    return message;
  }
}

describe('PatchOrderSettingsDto', () => {
  it.each(['autoCancelMinutes', 'minPickupMinutes'])(
    '%s — 5~30, 5분 단위만 받는다',
    async (field) => {
      for (const ok of [5, 10, 15, 20, 25, 30])
        expect(await messagesOf({ [field]: ok })).toEqual([]);
      for (const bad of [0, 4, 7, 35, 5.5, '10', null, true])
        expect(await messagesOf({ [field]: bad })).toEqual([MINUTES]);
    },
  );

  const range = (start: unknown, end: unknown) =>
    messagesOf({ pickupNumberRange: { start, end } });

  it('번호대 — 1~9999, 100개 이상', async () => {
    expect(await range(1, 100)).toEqual([]);
    expect(await range(9900, 9999)).toEqual([]);
    for (const [start, end] of [
      [0, 200],
      [1, 10000],
      [1.5, 200],
      ['1', 200],
    ])
      expect(await range(start, end)).toEqual([BOUNDS]);
    expect(await range(200, 200)).toEqual([ORDER]);
    expect(await range(300, 200)).toEqual([ORDER]);
    expect(await range(1, 99)).toEqual([COUNT]);
  });

  it('번호대 — 한쪽만 보내거나 객체가 아니면 거절한다', async () => {
    for (const value of [
      { start: 100 },
      { end: 999 },
      {},
      null,
      5,
      'x',
      [],
      [{ start: 1, end: 200 }],
    ])
      expect(await messagesOf({ pickupNumberRange: value })).not.toEqual([]);
  });

  it.each([null, 5, 'x', false])(
    '번호대가 %p 이면 문구는 한 번만 나간다',
    async (value) => {
      expect(await messagesOf({ pickupNumberRange: value })).toEqual([BOUNDS]);
    },
  );

  it('번호대 안의 모르는 칸은 거절한다', async () => {
    const value = { start: 100, end: 299, startsOn: '2026-12-25' };
    expect(await messagesOf({ pickupNumberRange: value })).not.toEqual([]);
  });

  it('모르는 칸은 거절한다', async () => {
    expect(await messagesOf({ isAcceptingOrders: true })).not.toEqual([]);
  });
});
