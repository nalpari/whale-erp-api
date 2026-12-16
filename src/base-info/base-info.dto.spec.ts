import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateOptionProductDto,
  OptionProductNameQueryDto,
  ReorderFavoritesDto,
  UpdateOptionProductDto,
} from '../option-products/dto/option-product.dto';
import { ListBaseInfoQueryDto } from './base-info.dto';
import { CreateProductBadgeDto } from '../product-badges/dto/product-badge.dto';

const messagesOf = (cls: new () => object, body: object) =>
  validateSync(plainToInstance(cls, body)).flatMap((e) =>
    Object.values(e.constraints ?? {}),
  );
const badge = (name: unknown) =>
  messagesOf(CreateProductBadgeDto, {
    badgeClass: 'MARKETING',
    color: '#00875f',
    name,
  });

describe('기초정보 이름 칸', () => {
  it('DB char_length 처럼 코드 포인트로 센다 — 이형 선택자(U+FE0F)도 한 글자', () => {
    expect(badge('가나다라마바사아❤️')).toEqual([]); // 10
    expect(badge('가나다라마바사아자❤️')).toEqual(['명칭은 10자까지입니다.']); // 11
    expect(badge('🧊'.repeat(10))).toEqual([]);
  });

  it('앞뒤 공백을 뗀 뒤 빈 값과 긴 값의 안내가 다르다', () => {
    for (const cls of [CreateOptionProductDto, OptionProductNameQueryDto]) {
      expect(messagesOf(cls, { name: '   ' })).toEqual([
        '옵션 상품명을 입력해 주세요.',
      ]);
      expect(messagesOf(cls, {})).toContain('옵션 상품명을 입력해 주세요.');
      expect(messagesOf(cls, { name: '가'.repeat(31) })).toEqual([
        '옵션 상품명은 30자까지입니다.',
      ]);
      expect(messagesOf(cls, { name: ` ${'가'.repeat(30)} ` })).toEqual([]);
    }
  });

  it('자모가 나뉘어 온 한글(맥)은 NFC 로 모아 세고 저장한다', () => {
    const name = '샷'.repeat(10);
    expect(badge(name.normalize('NFD'))).toEqual([]);
    expect(
      plainToInstance(CreateProductBadgeDto, { name: name.normalize('NFD') })
        .name,
    ).toBe(name);
  });

  it('글자가 아니거나 NUL 이 들면 거절한다 — 안내는 한 문장만', () => {
    for (const value of [undefined, null, 5, ['a']])
      expect(badge(value)).toEqual(['명칭을 입력해 주세요.']);
    expect(badge('a\u0000b')).toEqual(['쓸 수 없는 문자가 있습니다.']);
  });
});

describe('옵션 상품 입력', () => {
  const update = (over: object) =>
    messagesOf(UpdateOptionProductDto, {
      name: '샷 추가',
      extraPriceAmount: 500,
      isActive: true,
      updatedAt: '2026-12-16T01:00:00.123Z',
      ...over,
    });

  it('수정도 추가 가격의 범위를 본다 — DB CHECK 에 걸리면 500 이 된다', () => {
    expect(update({})).toEqual([]);
    for (const extraPriceAmount of [-1, 1_000_000_000, 1.5, null, undefined])
      expect(update({ extraPriceAmount })).not.toEqual([]);
  });

  it('즐겨찾기 순서에 같은 ID 를 두 번 보내면 거절한다', () => {
    const order = (optionProductIds: number[]) =>
      messagesOf(ReorderFavoritesDto, { optionProductIds });
    expect(order([2, 1, 3])).toEqual([]);
    expect(order([1, 1, 2])).not.toEqual([]);
  });

  it("목록의 isActive 는 'true' · 'false' 만", () => {
    const query = (isActive: string) =>
      plainToInstance(ListBaseInfoQueryDto, { isActive });
    expect([query('true').isActive, query('false').isActive]).toEqual([
      true,
      false,
    ]);
    expect(messagesOf(ListBaseInfoQueryDto, { isActive: 'yes' })).not.toEqual(
      [],
    );
  });
});
