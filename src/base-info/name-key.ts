import { Prisma } from '@prisma/client';

/**
 * 같은 이름인지 가르는 값 — 공백과 대소문자를 뺀다(PL-44). 옵션 상품명 · 뱃지 명칭의 부분 고유 인덱스와 **같은 식**이어야
 * 앱의 중복 확인과 DB 의 판정이 어긋나지 않는다(20261216095746_team1_option_products_badges). 그래서 JS 가 아니라 SQL 로 만든다.
 */
export function nameKey(value: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`lower(regexp_replace(${value}, '\\s+', '', 'g'))`;
}
