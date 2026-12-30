import { BadRequestException } from '@nestjs/common';

export const CATEGORY_NOT_IN_SOURCE =
  '복사할 리스트에 없는 분류가 있습니다. 화면을 새로 고친 뒤 다시 선택해 주세요.';

/**
 * 복사 창에서 체크한 분류만 남긴다(2026-12-30 사용자 요청). 선택을 보내지 않으면 전부다.
 * 2단계를 체크하면 상위 1단계도 함께 복사한다 — 상위 없는 2단계는 만들 수 없다. 1단계만 체크하면 하위는 따라가지 않는다.
 * 원본 트리에 없는 ID 가 섞이면 400 — 다른 리스트의 분류를 끌어오지 않게. 순서는 원본 rows 의 순서를 그대로 쓴다.
 */
export function pickCopiedCategories<
  T extends { categoryId: number; parentCategoryId: number | null },
>(rows: T[], categoryIds: number[] | undefined): T[] {
  if (!categoryIds) return rows;
  const byId = new Map(rows.map((r) => [r.categoryId, r]));
  const picked = new Set<number>();
  for (const id of categoryIds) {
    const row = byId.get(id);
    if (!row) throw new BadRequestException(CATEGORY_NOT_IN_SOURCE);
    picked.add(id);
    if (row.parentCategoryId !== null) picked.add(row.parentCategoryId);
  }
  return rows.filter((r) => picked.has(r.categoryId));
}
