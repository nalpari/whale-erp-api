import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateOptionProductDto,
  OptionProductNameQueryDto,
} from '../option-products/dto/option-product.dto';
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

  it('글자가 아니거나 NUL 이 들면 거절한다', () => {
    expect(badge(5)).not.toEqual([]);
    expect(badge('a\u0000b')).toEqual(['쓸 수 없는 문자가 있습니다.']);
  });
});
