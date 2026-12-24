import { generateKeyPairSync } from 'node:crypto';
import { readFcmConfig } from './fcm.config';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const json = {
  type: 'service_account',
  project_id: 'p',
  client_email: 'a@p.invalid',
  private_key: pem,
};
const read = (value?: string) =>
  readFcmConfig((key) =>
    key === 'FIREBASE_SERVICE_ACCOUNT' ? value : undefined,
  );
const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64');

describe('readFcmConfig', () => {
  it('비면 null 이다', () => {
    expect(read()).toBeNull();
    expect(read(' ')).toBeNull();
  });

  it('base64 로 넣은 서비스 계정 JSON 을 읽는다', () => {
    expect(read(` ${encode(json)}\n`)).toMatchObject({
      projectId: 'p',
      clientEmail: 'a@p.invalid',
    });
  });

  it('읽을 수 없으면 기동을 멈추고, 오류에 값을 싣지 않는다', () => {
    for (const value of [
      JSON.stringify(json),
      encode({ ...json, type: 'authorized_user' }),
      encode({ ...json, project_id: undefined }),
      encode({ ...json, private_key: 'SECRET' }),
    ]) {
      let message = '';
      try {
        read(value);
      } catch (error) {
        const { cause } = error as Error;
        expect(cause).toBeUndefined();
        message = (error as Error).message;
      }
      expect(message).toContain('FIREBASE_SERVICE_ACCOUNT');
      expect(message).not.toContain('SECRET');
      expect(message).not.toContain(value);
    }
  });
});
