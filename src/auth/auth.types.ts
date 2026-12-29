/**
 * 인증 주체의 종류. 로그인 테이블과 1:1 로 대응한다 — `admin` 은 1팀 admin_accounts(관리자 웹),
 * `account` 는 3팀 accounts(직원 근무 앱), `customer` 는 픽업오더 고객 앱(customers), `store` 는 매장 프로그램(pos_sessions, 점포번호 또는 웨일ERP 계정),
 * `toss` 는 토스 POS 플러그인(pos_sessions 의 `toss_merchant_id` 있는 접속 — 메뉴 · 매출 보고 · 로그아웃만, 2026-12-29).
 * 견본의 staff / customer 를 지우며 새 로그인 자리로 바꿨다 (2026-10-07).
 */
export type UserType = 'admin' | 'account' | 'customer' | 'store' | 'toss';

/**
 * 가드가 검증을 마치고 요청에 실어 주는 값. 종류에 따라 갈린다 — 둘 다 접속 상태(`sid`)가 반드시 있고,
 * account 는 3팀 auth_sessions, admin 은 1팀 admin_sessions 를 가리킨다. 표시 식별자는 account 가 이메일,
 * admin 이 로그인ID 다(관리자 이메일은 비어 있을 수 있다).
 */
export type AuthUser = AccountUser | AdminUser;

/**
 * 가드가 요청에 싣는 값. 매장 프로그램은 `AuthUser` 에 넣지 않는다 — store 토큰은 `@UserTypes('store')` 경로만 열고
 * 그 경로는 `@CurrentStore()` 로 읽으므로, `@CurrentUser()` 를 쓰는 기존 경로의 타입은 그대로다.
 */
export type RequestUser = AuthUser | CustomerUser | PosUser;

/** 매장 프로그램 · 토스 POS 플러그인 — 둘 다 pos_sessions 접속이고 `@CurrentStore()` 로 읽는다. */
export type PosUser = StoreUser | TossUser;

export interface StoreUser {
  type: 'store';
  /** 로그인한 점포. 모든 POS 경로는 이 값만 쓴다. */
  storeId: number;
  sid: number;
  /** STORE: 점포번호 계정, ERP: 웨일ERP 계정 */
  accountKind: 'STORE' | 'ERP';
  /** 웨일ERP 계정이면 그 관리자, 점포번호 계정이면 null */
  adminAccountId: number | null;
}

/** 토스 POS 플러그인. 늘 웨일ERP 계정으로 로그인하고, `@UserTypes` 에 `toss` 가 있는 경로만 연다. */
export interface TossUser {
  type: 'toss';
  /** 가맹점이 연결된 점포 */
  storeId: number;
  sid: number;
  adminAccountId: number;
  /** 이 접속의 토스 가맹점 */
  tossMerchantId: string;
}

export interface AccountUser {
  type: 'account';
  id: number;
  email: string;
  /** 이 요청의 토큰을 낸 접속 상태. 로그아웃이 이 접속만 종료한다. */
  sid: number;
}

export interface AdminUser {
  type: 'admin';
  id: number;
  loginId: string;
  /** 이 요청의 토큰을 낸 관리자 세션(admin_sessions). 로그아웃이 이 세션만 종료한다. */
  sid: number;
}

export interface CustomerUser {
  type: 'customer';
  id: number;
  /** 이 요청의 토큰을 낸 고객 접속(customer_sessions). 로그아웃이 이 접속만 종료한다. */
  sid: number;
}

export interface JwtPayload {
  sub: number;
  type: UserType;
  /** account 의 로그인 이메일. */
  email?: string;
  /** admin 의 로그인ID. */
  loginId?: string;
  /**
   * 액세스인지 리프레시인지. 이 필드가 없으면 리프레시 토큰을
   * Authorization 헤더에 실어 API 를 호출하는 것을 막을 수 없다.
   */
  typ: 'access' | 'refresh';
  /** 이 토큰을 낸 접속 상태의 id — account 는 auth_sessions, admin 은 admin_sessions, store · toss 는 pos_sessions. */
  sid?: number;
  /** store 토큰의 계정 종류. store · toss 는 sub 가 점포 id 다. */
  kind?: 'STORE' | 'ERP';
  /** store 토큰의 웨일ERP 계정. */
  adminAccountId?: number;
}
