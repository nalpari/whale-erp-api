import { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { CurrentStore, CurrentUser } from './auth.decorators';

type Factory = (data: unknown, ctx: ExecutionContext) => unknown;

/** 파라미터 데코레이터가 요청에서 값을 꺼내는 함수. */
function factoryOf(decorator: () => ParameterDecorator): Factory {
  class Target {
    handle(@decorator() value: unknown) {
      return value;
    }
  }
  const args = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    Target,
    'handle',
  ) as Record<string, { factory: Factory }>;
  return Object.values(args)[0].factory;
}

const context = (user: unknown) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('CurrentUser · CurrentStore', () => {
  it.each([
    ['CurrentUser', 'store', CurrentUser],
    ['CurrentStore', 'admin', CurrentStore],
    ['CurrentStore', 'account', CurrentStore],
  ])('@%s() 는 %s 사용자면 던진다', (_, type, decorator) => {
    expect(() => factoryOf(decorator)(undefined, context({ type }))).toThrow();
  });
});
