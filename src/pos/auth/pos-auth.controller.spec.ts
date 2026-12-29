import { ThrottlerGuard } from '@nestjs/throttler';
import { REFRESH_IP_LIMIT } from '../../auth/throttle';
import { PosAuthController } from './pos-auth.controller';

describe('PosAuthController', () => {
  it.each(['erpLogin', 'tossLogin', 'refresh'] as const)(
    '%s 는 요청 한도를 건다',
    (route) => {
      expect(
        Reflect.getMetadata(
          '__guards__',
          Object.getOwnPropertyDescriptor(PosAuthController.prototype, route)!
            .value as object,
        ),
      ).toContain(ThrottlerGuard);
    },
  );

  it('재발급의 IP 한도는 갱신용 값이다', () => {
    const handler = Object.getOwnPropertyDescriptor(
      PosAuthController.prototype,
      'refresh',
    )!.value as object;
    expect(Reflect.getMetadata('THROTTLER:LIMITip', handler)).toBe(
      REFRESH_IP_LIMIT.limit,
    );
  });
});
