import { ConflictException } from '@nestjs/common';

export const OPTION_NAME_MAX = 30;
/** 추가 가격 — 화면 입력이 9자리까지다. DB CHECK 와 같다. */
export const EXTRA_PRICE_MAX = 999_999_999;
export const FAVORITE_MAX = 10;

/** 다음 옵션 코드 — BP 마다 따로 세고, 지운 옵션의 코드도 다시 쓰지 않는다. */
export function nextOptionProductCode(last: string | null): string {
  const next = (last ? Number(last.slice(2)) : 0) + 1;
  if (next > 999_999)
    throw new ConflictException('옵션 코드를 더 만들 수 없습니다.');
  return `OP${String(next).padStart(6, '0')}`;
}
