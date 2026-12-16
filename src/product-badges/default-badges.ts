import type { Prisma } from '@prisma/client';

/**
 * BP 가 생길 때 활성으로 넣는 기본 뱃지 다섯(2026-12-16 사용자 지정). 기존 BP 에 넣은 마이그레이션
 * 20261216095746_team1_option_products_badges 과 같은 값 · 순서다. 넣은 뒤에는 여느 뱃지처럼 고치고 끄고 지운다.
 */
export const DEFAULT_BADGES = [
  { badgeClass: 'MARKETING', name: 'NEW', color: '#00875f' },
  { badgeClass: 'MARKETING', name: 'BEST', color: '#d78700' },
  { badgeClass: 'MARKETING', name: 'EVENT', color: '#af5fd7' },
  { badgeClass: 'ATTRIBUTE', name: 'HOT', color: '#d70000' },
  { badgeClass: 'ATTRIBUTE', name: 'ICED', color: '#0087d7' },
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
