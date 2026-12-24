import { readPosJwtSecret } from './pos-jwt.service';

describe('readPosJwtSecret', () => {
  const main = 'a'.repeat(32);

  it('JWT_SECRET 과 다른 32바이트 이상 값을 받는다', () => {
    expect(readPosJwtSecret('b'.repeat(32), main)).toBe('b'.repeat(32));
  });

  it('JWT_SECRET 과 같으면 거부한다', () => {
    expect(() => readPosJwtSecret(main, main)).toThrow('JWT_SECRET 과 달라야');
  });

  it.each([`${main}\n`, ` ${main} `])(
    '앞뒤 공백 · 줄바꿈만 다른 값도 같은 키라 거부한다',
    (value) => {
      expect(() => readPosJwtSecret(value, main)).toThrow('달라야');
      expect(() => readPosJwtSecret(main, value)).toThrow('달라야');
    },
  );

  it('비었거나 짧으면 거부한다', () => {
    expect(() => readPosJwtSecret(undefined, main)).toThrow('POS_JWT_SECRET');
    expect(() => readPosJwtSecret('short', main)).toThrow('POS_JWT_SECRET');
  });
});
