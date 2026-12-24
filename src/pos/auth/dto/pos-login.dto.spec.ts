import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PosErpLoginDto } from './pos-login.dto';

const VALID = {
  loginId: 'bpmaster1',
  password: 'pw',
  storeCode: 'ST000123',
  deviceUid: '0f8fad5b-d9cb-469f-a165-70867728950e',
};

describe('PosErpLoginDto', () => {
  const failed = async (over: object) =>
    (
      await validate(plainToInstance(PosErpLoginDto, { ...VALID, ...over }))
    ).map((e) => e.property);

  it.each([
    ['UUID 가 아닌 deviceUid', { deviceUid: 'pc-1' }, ['deviceUid']],
    ['64자 deviceName', { deviceName: 'a'.repeat(64) }, []],
    ['65자 deviceName', { deviceName: 'a'.repeat(65) }, ['deviceName']],
    [
      'U+FE0F 를 더해 65자가 된 deviceName',
      { deviceName: 'a'.repeat(64) + String.fromCharCode(0xfe0f) },
      ['deviceName'],
    ],
    ['null deviceName', { deviceName: null }, []],
  ])('%s', async (_, over, expected) => {
    await expect(failed(over)).resolves.toEqual(expected);
  });

  it.each(['loginId', 'storeCode', 'deviceName'])(
    '%s 의 NUL 문자는 거절한다',
    async (key) => {
      const value = ['a', 'b'].join(String.fromCharCode(0));
      const errors = await validate(
        plainToInstance(PosErpLoginDto, { ...VALID, [key]: value }),
      );
      expect(errors.map((e) => e.property)).toEqual([key]);
    },
  );
});
