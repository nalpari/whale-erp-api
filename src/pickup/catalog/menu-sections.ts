/** 노출 중인 분류 하나. productIds 는 그 분류의 배정 상품 순서(CategoryProduct.displayOrder)다. */
export type MenuCategory = {
  categoryId: number;
  /** 1단계면 null */
  parentCategoryId: number | null;
  name: string;
  displayOrder: number;
  productIds: number[];
};
export type MenuGroup<T> = { categoryId: number; name: string; menus: T[] };
/** 1단계 분류 하나 — 바로 배정한 메뉴가 맨 위, 그 아래 2단계 분류 묶음 (SMN-02). */
export type MenuSection<T> = MenuGroup<T> & { groups: MenuGroup<T>[] };

const byOrder = (a: MenuCategory, b: MenuCategory) =>
  a.displayOrder - b.displayOrder || a.categoryId - b.categoryId;

/**
 * 점포 메인의 한 목록 — 1단계 분류를 노출 순서로 잇는다. menuOf 가 undefined 를 주는 메뉴(노출 조건에 빠짐)는 빼고,
 * 메뉴가 하나도 남지 않은 분류는 두지 않는다. 부모가 목록에 없는 2단계 분류는 1단계가 미사용 · 비활성이라 빠진다 (SMN-13).
 */
export function buildMenuSections<T>(
  categories: MenuCategory[],
  menuOf: (productId: number) => T | undefined,
): MenuSection<T>[] {
  const menus = (c: MenuCategory) =>
    c.productIds.flatMap((id) => {
      const menu = menuOf(id);
      return menu === undefined ? [] : [menu];
    });
  const sorted = [...categories].sort(byOrder);
  return sorted
    .filter((c) => c.parentCategoryId === null)
    .map((top) => ({
      categoryId: top.categoryId,
      name: top.name,
      menus: menus(top),
      groups: sorted
        .filter((c) => c.parentCategoryId === top.categoryId)
        .map((c) => ({
          categoryId: c.categoryId,
          name: c.name,
          menus: menus(c),
        }))
        .filter((g) => g.menus.length > 0),
    }))
    .filter((s) => s.menus.length > 0 || s.groups.length > 0);
}

/**
 * 점포 메인에 보이는 순서대로 한 줄로 — 1단계 분류마다 바로 배정한 메뉴 → 2단계 묶음, 그 뒤 분류 없는 메뉴.
 * 여러 분류에 배정한 메뉴는 처음 나온 자리 하나만 남긴다. 홈 카드의 메뉴 이름(F-STRLST)이 앞 3개를 쓴다.
 */
export function menusInOrder<T extends { productId: number }>({
  sections,
  uncategorized,
}: {
  sections: MenuSection<T>[];
  uncategorized: T[];
}): T[] {
  const all = [
    ...sections.flatMap((s) => [
      ...s.menus,
      ...s.groups.flatMap((g) => g.menus),
    ]),
    ...uncategorized,
  ];
  // Map 은 처음 넣은 자리를 지킨다 — 같은 번호의 메뉴는 같은 값이다
  return [...new Map(all.map((m) => [m.productId, m])).values()];
}
