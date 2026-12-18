import { readInicisConfig } from './inicis.config';

describe('readInicisConfig', () => {
  const env: Record<string, string> = {
    INICIS_MID: 'INIpayTest',
    INICIS_HASH_KEY: 'hash',
    INICIS_API_KEY: ' api ',
    INICIS_CLIENT_IP: '10.0.0.1',
  };
  const read = (values: Record<string, string>) =>
    readInicisConfig((key) => values[key]);

  it('모두 있으면 읽고, 스테이징은 true 일 때만 켠다', () => {
    const config = {
      mid: 'INIpayTest',
      hashKey: 'hash',
      apiKey: 'api',
      clientIp: '10.0.0.1',
    };
    expect(read(env)).toEqual({
      ...config,
      staging: false,
      canInquireByOid: false,
    });
    expect(
      read({
        ...env,
        INICIS_STAGING: 'true',
        INICIS_ORDER_ID_INQUIRY: 'true',
      }),
    ).toMatchObject({ staging: true, canInquireByOid: true });
    expect(() => read({ ...env, INICIS_STAGING: 'TRUE' })).toThrow(
      'INICIS_STAGING',
    );
  });
  it('모두 비면 null 이다', () => {
    expect(read({ INICIS_MID: ' ' })).toBeNull();
  });
  it('일부만 있으면 기동을 멈춘다', () => {
    expect(() => read({ ...env, INICIS_API_KEY: '' })).toThrow(
      'INICIS_API_KEY',
    );
  });
});
