const STEPS = [0, 95, 135, 175, 215, 255];
const hex = (n: number) => n.toString(16).padStart(2, '0');

/** 기본 16색 */
const BASE = [
  '#000000',
  '#800000',
  '#008000',
  '#808000',
  '#000080',
  '#800080',
  '#008080',
  '#c0c0c0',
  '#808080',
  '#ff0000',
  '#00ff00',
  '#ffff00',
  '#0000ff',
  '#ff00ff',
  '#00ffff',
  '#ffffff',
];

/**
 * 뱃지 색판 — xterm 256색(기본 16 · 6단계 색 큐브 216 · 회색 24). 화면의 색판과 같은 값이고(데모 product-badges.mjs PALETTE),
 * 뱃지 색은 이 중 하나다. 같은 값이 겹쳐 있어 종류는 256보다 적다.
 */
export const BADGE_COLORS: readonly string[] = [
  ...BASE,
  ...STEPS.flatMap((r) =>
    STEPS.flatMap((g) => STEPS.map((b) => `#${hex(r)}${hex(g)}${hex(b)}`)),
  ),
  ...Array.from({ length: 24 }, (_, i) => `#${hex(8 + i * 10).repeat(3)}`),
];
