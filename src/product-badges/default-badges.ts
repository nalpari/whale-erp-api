import type { Prisma } from '@prisma/client';

/**
 * BP 가 생길 때 활성으로 넣는 기본 뱃지 다섯(2026-12-16 사용자 지정). 이 순서로 넣는다. 넣은 뒤에는 여느 뱃지처럼
 * 고치고 끄고 지운다. 처음 정한 EVENT 는 같은 날 「추천」으로 바꿨고, 기존 BP 의 것은 마이그레이션이 바꿨다.
 */
export const DEFAULT_BADGES = [
  { name: 'NEW', color: '#00875f' },
  { name: 'BEST', color: '#d78700' },
  { name: '추천', color: '#af5fd7' },
  { name: 'ICED', color: '#0087d7' },
  { name: 'HOT', color: '#d70000' },
] as const;

/** 새 BP 의 기본 뱃지 — 회원가입 · 플랫폼 BP 등록이 BP 를 만드는 트랜잭션에서 부른다. 시스템이 넣는 값이라 등록자는 없다. */
export async function createDefaultBadges(
  tx: Pick<Prisma.TransactionClient, 'productBadge'>,
  bpCodeId: number,
): Promise<void> {
  await tx.productBadge.createMany({
    data: DEFAULT_BADGES.map((badge) => ({ bpCodeId, ...badge })),
  });
}
