import { BadRequestException } from '@nestjs/common';
import { pickCopiedCategories } from './category-copy';

describe('복사할 분류 고르기', () => {
  // 음료(1) ─ 아이스(11) · 핫(12), 푸드(2) ─ 빵(21), 굿즈(3)
  const rows = [
    { categoryId: 1, parentCategoryId: null },
    { categoryId: 2, parentCategoryId: null },
    { categoryId: 3, parentCategoryId: null },
    { categoryId: 11, parentCategoryId: 1 },
    { categoryId: 12, parentCategoryId: 1 },
    { categoryId: 21, parentCategoryId: 2 },
  ];
  const idsOf = (picked: { categoryId: number }[]) =>
    picked.map((r) => r.categoryId);

  it('선택을 보내지 않으면 전부 복사한다 — 예전 복사와 같다', () => {
    expect(idsOf(pickCopiedCategories(rows, undefined))).toEqual([
      1, 2, 3, 11, 12, 21,
    ]);
  });

  it('체크한 분류만 복사하고 원래 순서를 지킨다', () => {
    expect(idsOf(pickCopiedCategories(rows, [12, 3, 1]))).toEqual([1, 3, 12]);
  });

  it('2단계만 체크해도 그 상위 1단계는 함께 복사한다 — 상위 없는 2단계는 만들 수 없다', () => {
    expect(idsOf(pickCopiedCategories(rows, [21]))).toEqual([2, 21]);
  });

  it('1단계만 체크하면 하위 2단계는 따라가지 않는다', () => {
    expect(idsOf(pickCopiedCategories(rows, [1]))).toEqual([1]);
  });

  it('같은 ID 를 두 번 보내도 한 번만 복사한다', () => {
    expect(idsOf(pickCopiedCategories(rows, [11, 11]))).toEqual([1, 11]);
  });

  it('원본 트리에 없는 분류가 섞이면 400 이다 — 다른 리스트의 분류를 끌어오지 않게', () => {
    expect(() => pickCopiedCategories(rows, [1, 99])).toThrow(
      BadRequestException,
    );
  });
});
