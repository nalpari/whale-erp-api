import { Injectable, NestMiddleware, NotFoundException } from '@nestjs/common';
import { isProduction } from '../config/profile';

/**
 * 운영에서 /pickup API 를 여는지. 운영(APP_ENV=prod 또는 NODE_ENV=production)은 PICKUP_API_ENABLED=true(대소문자 무시)일
 * 때만 열고, 비었거나 그 밖의 값이면 닫는다 — 고객 인증이 붙기 전의 API 가 운영에 잘못 열리는 쪽보다 닫히는 쪽이 낫다.
 * 요청마다 읽는다(값 하나 읽기라 비용이 없고, 시험이 환경을 바꿔 볼 수 있다).
 */
export function isPickupApiOpen(): boolean {
  return (
    !isProduction() || process.env.PICKUP_API_ENABLED?.toLowerCase() === 'true'
  );
}

/** 운영에서 값을 넣었는데 true 가 아니면 기동 때 남길 경고 — 닫힌 404 는 없는 경로와 같아 응답만으로는 설정 실수를 가를 수 없다. */
export function pickupApiSwitchWarning(): string | null {
  const raw = process.env.PICKUP_API_ENABLED;
  return isProduction() && raw && !isPickupApiOpen()
    ? `PICKUP_API_ENABLED="${raw}" 는 true 가 아니라 /pickup API 를 닫았다`
    : null;
}

/**
 * /pickup 아래 모든 경로가 지나는 스위치. PickupModule 이 경로로 건다 — 컨트롤러가 어느 모듈에 생겨도 빠지지 않는다.
 * 닫혀 있으면 없는 경로와 같은 404 를 준다(인증 가드보다 먼저 돌아 401 로 경로가 있다는 것을 알리지 않는다).
 */
@Injectable()
export class PickupApiSwitchMiddleware implements NestMiddleware {
  use(
    req: { method?: string; originalUrl?: string },
    _res: unknown,
    next: () => void,
  ): void {
    if (!isPickupApiOpen())
      throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`);
    next();
  }
}
