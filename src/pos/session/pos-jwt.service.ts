import { JwtService } from '@nestjs/jwt';
import { readJwtSecret } from '../../auth/jwt-secret';

/**
 * POS_JWT_SECRET. JWT_SECRET 과 같은 규칙이고 값이 같으면 기동을 멈춘다 — 가드는 `JWT_SECRET` 으로 먼저 확인하므로
 * 키가 같으면 정상 store 토큰까지 「store 는 POS 키로만」에 걸려 모두 401 이 된다.
 */
export function readPosJwtSecret(
  value: string | undefined,
  jwtSecret: string | undefined,
): string {
  const secret = readJwtSecret(value, 'POS_JWT_SECRET');
  // 서명은 양쪽 다 trim 한 값으로 한다.
  if (secret === jwtSecret?.trim())
    throw new Error('POS_JWT_SECRET 은 JWT_SECRET 과 달라야 합니다.');
  return secret;
}

/** store 토큰만 서명 · 확인한다(`POS_JWT_SECRET`). 관리자 · 직원 키(`JWT_SECRET`)와 따로다. */
export class PosJwtService extends JwtService {}
