import { PickupScheduler } from '../src/pickup/pickup.scheduler';

// e2e 공통 환경. AppModule 이 근로계약 발송 때문에 AlimtalkModule 을 import 해(2026-10-16) BIZPPURIO_* 가 비면 앱이
// 뜨지 않는다. 테스트는 실제로 보내지 않으므로(바깥 발송은 fake-alimtalk.ts 로 갈아 끼운다) 비어 있을 때만 형식만 맞는
// 값을 넣는다 — 이미 있는 값(로컬 .env · CI)은 그대로 둔다. 대체 문자 발신번호가 없으면 가입 초대 발송이 503 이라 함께 넣는다.
const DUMMY = {
  BIZPPURIO_BASE_URL: 'https://bizppurio.invalid',
  BIZPPURIO_ACCOUNT: 'e2e',
  BIZPPURIO_PASSWORD: 'e2e',
  BIZPPURIO_SENDER_KEY: 'e2e',
  BIZPPURIO_SMS_FROM: '0212345678',
};
for (const [key, value] of Object.entries(DUMMY)) process.env[key] ||= value;

// 매장 프로그램 토큰 키 — AuthModule 이 뜰 때 길이를 검사한다. 있는 값은 그대로 둔다.
process.env.POS_JWT_SECRET ||= 'e2e-pos-jwt-secret-0123456789abcdef';

// 직원 앱 주소 — 근로계약 발송이 초대 링크를 만들 때 없으면 503 이다. 계약을 쓰는 스위트마다 따로 넣지 않게 여기서 비어 있을 때만
// 채운다(WHALEERP-616). 주소를 시험하는 스위트(비밀번호 재설정 링크 · 직원 가입)는 자기 값을 직접 넣는다.
process.env.STAFF_APP_URL ||= 'https://staff.e2e.test';

// 실제 이니시스를 부르지 않는다 — 모두 비면 앱의 결제 · 환불 크론이 쉰다. 있는 값(로컬 .env)도 지운다. 픽업 결제 · 환불 스위트는
// 가짜 응답을 주는 클라이언트를 직접 만든다.
for (const key of [
  'INICIS_MID',
  'INICIS_HASH_KEY',
  'INICIS_API_KEY',
  'INICIS_CLIENT_IP',
])
  process.env[key] = '';

// 실제 앱 푸시를 보내지 않는다 — 비면 앱의 발송 크론이 쉰다. 앱 푸시 발송 스위트는 가짜 응답을 주는 클라이언트를 직접 만든다.
process.env.FIREBASE_SERVICE_ACCOUNT = '';

// 자동 취소 크론을 끈다. AppModule 을 띄우는 스위트가 모두 같은 DB 를 쓰므로, 어느 앱의 크론이든 다른 스위트가 만든 주문을 취소할 수
// 있다. @Cron 은 메서드에 붙어 있어 메서드를 갈아 끼우면 등록되지 않는다. 자동 취소 스위트는 서비스를 직접 부른다.
PickupScheduler.prototype.cancelExpired = () => Promise.resolve();
