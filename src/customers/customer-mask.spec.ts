import { formatPhone, maskEmail, maskName, maskPhone } from './customer-mask';

describe('회원 가림', () => {
  it.each([
    ['홍길동', '홍*동'],
    ['남궁민수', '남**수'],
    ['홍길', '홍*'],
    ['홍', '*'],
  ])('이름 %s → %s', (name, masked) => {
    expect(maskName(name)).toBe(masked);
  });

  it.each([
    ['kjhong@naver.com', 'kj***@naver.com'],
    ['a@b.com', 'a***@b.com'],
  ])('이메일 %s → %s', (email, masked) => {
    expect(maskEmail(email)).toBe(masked);
  });

  it.each([
    ['01012344567', '010-****-4567'],
    ['0111234567', '011-***-4567'],
  ])('휴대폰 %s → %s', (phone, masked) => {
    expect(maskPhone(phone)).toBe(masked);
  });

  it('상세 휴대폰은 하이픈만 넣는다', () => {
    expect(formatPhone('01012345678')).toBe('010-1234-5678');
    expect(formatPhone('0111234567')).toBe('011-123-4567');
  });
});
