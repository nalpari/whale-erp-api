import {
  buildMenuSections,
  type MenuCategory,
  menusInOrder,
} from './menu-sections';

const cat = (
  categoryId: number,
  displayOrder: number,
  productIds: number[],
  parentCategoryId: number | null = null,
): MenuCategory => ({
  categoryId,
  parentCategoryId,
  name: `분류${categoryId}`,
  displayOrder,
  productIds,
});

describe('buildMenuSections — 점포 메인 메뉴 목록 순서 (SMN-02 · 13)', () => {
  const all = (id: number) => ({ id });

  it('1단계는 노출 순서, 그 안은 바로 배정한 메뉴 → 2단계 분류(노출 순서) 차례다', () => {
    const sections = buildMenuSections(
      [
        cat(20, 2, [7]),
        cat(10, 1, [3, 1]),
        cat(12, 2, [5], 10),
        cat(11, 1, [4, 2], 10),
      ],
      all,
    );
    expect(sections).toEqual([
      {
        categoryId: 10,
        name: '분류10',
        menus: [{ id: 3 }, { id: 1 }],
        groups: [
          { categoryId: 11, name: '분류11', menus: [{ id: 4 }, { id: 2 }] },
          { categoryId: 12, name: '분류12', menus: [{ id: 5 }] },
        ],
      },
      { categoryId: 20, name: '분류20', menus: [{ id: 7 }], groups: [] },
    ]);
  });

  it('노출 순서가 같으면 분류 번호 순서다', () => {
    const ids = buildMenuSections([cat(9, 1, [1]), cat(8, 1, [2])], all).map(
      (s) => s.categoryId,
    );
    expect(ids).toEqual([8, 9]);
  });

  it('여러 분류에 배정한 메뉴는 분류마다 보인다', () => {
    const sections = buildMenuSections([cat(1, 1, [5]), cat(2, 2, [5])], all);
    expect(sections.map((s) => s.menus)).toEqual([[{ id: 5 }], [{ id: 5 }]]);
  });

  it('안 보이는 메뉴를 빼고, 메뉴가 남지 않은 분류는 두지 않는다', () => {
    const visible = (id: number) => (id === 1 ? { id } : undefined);
    const sections = buildMenuSections(
      [cat(1, 1, [1, 2]), cat(2, 1, [2], 1), cat(3, 2, [2])],
      visible,
    );
    expect(sections).toEqual([
      { categoryId: 1, name: '분류1', menus: [{ id: 1 }], groups: [] },
    ]);
  });

  it('부모가 목록에 없는 2단계 분류(미사용 · 비활성 1단계 아래)는 보이지 않는다', () => {
    expect(buildMenuSections([cat(2, 1, [1], 99)], all)).toEqual([]);
  });

  it('2단계에만 메뉴가 있는 1단계도 보인다', () => {
    const [section] = buildMenuSections(
      [cat(1, 1, []), cat(2, 1, [4], 1)],
      all,
    );
    expect(section).toMatchObject({ categoryId: 1, menus: [] });
    expect(section.groups).toHaveLength(1);
  });
});

describe('menusInOrder — 점포 메인에 보이는 순서 (홈 카드 메뉴 이름)', () => {
  const m = (productId: number) => ({ productId });

  it('1단계마다 바로 배정한 메뉴 → 2단계 묶음, 그 뒤 분류 없는 메뉴 차례고 같은 메뉴는 처음 자리만 남는다', () => {
    expect(
      menusInOrder({
        sections: [
          {
            categoryId: 1,
            name: '커피',
            menus: [m(3), m(1)],
            groups: [{ categoryId: 2, name: '라떼', menus: [m(5), m(3)] }],
          },
          { categoryId: 4, name: '차', menus: [m(1), m(7)], groups: [] },
        ],
        uncategorized: [m(9)],
      }).map((x) => x.productId),
    ).toEqual([3, 1, 5, 7, 9]);
  });

  it('메뉴가 없으면 빈 목록이다', () => {
    expect(menusInOrder({ sections: [], uncategorized: [] })).toEqual([]);
  });
});
