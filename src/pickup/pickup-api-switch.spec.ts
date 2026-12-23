import { NotFoundException } from '@nestjs/common';
import {
  PickupApiSwitchMiddleware,
  isPickupApiOpen,
  pickupApiSwitchWarning,
} from './pickup-api-switch';

describe('픽업 API 운영 스위치', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const env = (values: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(values))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  };

  it.each(['local', 'dev', 'test', undefined])(
    '운영이 아니면(APP_ENV=%s) 스위치와 상관없이 열린다',
    (appEnv) => {
      env({
        APP_ENV: appEnv,
        NODE_ENV: undefined,
        PICKUP_API_ENABLED: undefined,
      });
      expect(isPickupApiOpen()).toBe(true);
    },
  );

  it.each([
    ['APP_ENV=prod', { APP_ENV: 'prod', NODE_ENV: undefined }],
    ['NODE_ENV=production', { APP_ENV: 'dev', NODE_ENV: 'production' }],
  ])('운영(%s)은 PICKUP_API_ENABLED=true 일 때만 열린다', (_, profile) => {
    env({ ...profile, PICKUP_API_ENABLED: undefined });
    expect(isPickupApiOpen()).toBe(false);
    env({ PICKUP_API_ENABLED: 'true' });
    expect(isPickupApiOpen()).toBe(true);
    env({ PICKUP_API_ENABLED: 'TRUE' });
    expect(isPickupApiOpen()).toBe(true);
  });

  it.each(['', ' ', 'false', '1', 'yes', 'on', 'true '])(
    '운영에서 값이 「%s」면 닫힌다',
    (value) => {
      env({ APP_ENV: 'prod', PICKUP_API_ENABLED: value });
      expect(isPickupApiOpen()).toBe(false);
    },
  );

  it('닫혀 있으면 404 로 끊고, 열려 있으면 다음으로 넘긴다', () => {
    const middleware = new PickupApiSwitchMiddleware();
    const next = jest.fn();
    env({ APP_ENV: 'prod', PICKUP_API_ENABLED: undefined });
    expect(() => middleware.use({}, {}, next)).toThrow(NotFoundException);
    expect(next).not.toHaveBeenCalled();
    env({ PICKUP_API_ENABLED: 'true' });
    middleware.use({}, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('운영에서 값이 있는데 true 가 아니면 기동 경고 문구를 준다', () => {
    env({ APP_ENV: 'prod', PICKUP_API_ENABLED: 'yes' });
    expect(pickupApiSwitchWarning()).toContain('yes');
    for (const value of [undefined, '', 'true', 'TRUE']) {
      env({ PICKUP_API_ENABLED: value });
      expect(pickupApiSwitchWarning()).toBeNull();
    }
    env({ APP_ENV: 'dev', PICKUP_API_ENABLED: 'yes' });
    expect(pickupApiSwitchWarning()).toBeNull();
  });
});
