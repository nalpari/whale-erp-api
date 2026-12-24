// 회원 목록의 가림(S-CUSTLS). 상세는 가리지 않는다 — 대신 열 때마다 customer_view_logs 에 기록한다.

/** 이름 → 첫 글자와 끝 글자만 남긴다. 홍길동 → 홍*동, 두 글자는 끝을 가린다(홍*). */
export function maskName(name: string): string {
  const chars = Array.from(name);
  if (chars.length <= 1) return '*';
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

/** 이메일 → 아이디 앞 두 글자 + *** + @도메인. kjhong@naver.com → kj***@naver.com */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 0) return '***';
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}

/** 휴대폰번호(숫자만) → 가운데를 가린다. 01012344567 → 010-****-4567, 10자리는 011-***-4567 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 9) return '*'.repeat(digits.length);
  return `${digits.slice(0, 3)}-${'*'.repeat(digits.length - 7)}-${digits.slice(-4)}`;
}

/** 휴대폰번호(숫자만) → 하이픈을 넣는다. 01012345678 → 010-1234-5678, 10자리는 3-3-4. 그 밖은 그대로. */
export function formatPhone(phone: string): string {
  const m = /^(\d{3})(\d{3,4})(\d{4})$/.exec(phone);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : phone;
}
