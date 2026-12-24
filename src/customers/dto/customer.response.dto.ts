import { ApiProperty } from '@nestjs/swagger';
import { CustomerStatus, CustomerWithdrawalReason } from '@prisma/client';

/** 상세에 보이는 약관과 순서 — 서비스 이용약관 · 개인정보 수집 및 이용 · 제3자 제공. */
export const CUSTOMER_TERMS_TYPES = [
  'PICKUP_SERVICE',
  'PICKUP_PRIVACY',
  'PICKUP_THIRD_PARTY',
] as const;
export type CustomerTermsType = (typeof CUSTOMER_TERMS_TYPES)[number];

export class CustomerSummaryResponseDto {
  customerId: number;
  /** 회원코드. @example C00000001 */
  customerCode: string;
  /** 회원 상태. 이용중 · 탈퇴. */
  @ApiProperty({ enum: CustomerStatus, enumName: 'CustomerStatus' })
  status: CustomerStatus;
  /** 가린 이름. 탈퇴 회원은 null — 화면은 「탈퇴로 삭제됨」. @example 홍*동 */
  maskedName: string | null;
  /** 가린 이메일. 탈퇴 회원은 null. @example kj***@naver.com */
  maskedEmail: string | null;
  /** 가린 휴대폰번호. 탈퇴 회원은 null. @example 010-****-4567 */
  maskedPhone: string | null;
  /** 가입 일시 */
  joinedAt: Date;
}

export class CustomerListResponseDto {
  items: CustomerSummaryResponseDto[];
  /** 조건에 맞는 전체 건수 */
  total: number;
  /** 조건 없이 센 전체 회원 수 — 0 이면 빈 목록 문구가 「가입한 회원이 없습니다.」 */
  totalCount: number;
}

export class CustomerTermAgreementResponseDto {
  @ApiProperty({ enum: CUSTOMER_TERMS_TYPES, enumName: 'CustomerTermsType' })
  termsType: CustomerTermsType;
  /** 동의한 약관 버전. @example v1.0 */
  version: string;
  /** 동의 일시 */
  agreedAt: Date;
}

export class CustomerConsentStateResponseDto {
  /** 켬 · 끔 */
  agreed: boolean;
  /** 마지막으로 바꾼 일시. 없으면 null. */
  changedAt: Date | null;
}

export class CustomerConsentStatesResponseDto {
  /** 마케팅 Push */
  marketingPush: CustomerConsentStateResponseDto;
  /** 마케팅 문자(SMS) */
  marketingSms: CustomerConsentStateResponseDto;
  /** 위치기반서비스 이용동의 */
  location: CustomerConsentStateResponseDto;
}

export class CustomerDetailResponseDto {
  customerId: number;
  /** 회원코드. @example C00000001 */
  customerCode: string;
  @ApiProperty({ enum: CustomerStatus, enumName: 'CustomerStatus' })
  status: CustomerStatus;
  /** 이름. 탈퇴 회원은 null. */
  name: string | null;
  /** 이메일. 탈퇴 회원은 null. */
  email: string | null;
  /** 휴대폰번호(하이픈 넣음). 탈퇴 회원은 null. @example 010-1234-5678 */
  phone: string | null;
  /** 가입 일시 */
  joinedAt: Date;
  /** 최근 접속 일시. 없으면 null. */
  lastLoginAt: Date | null;
  /** 약관 동의 — 종류마다 최근 동의 하나, 서비스 이용약관 · 개인정보 수집 및 이용 · 제3자 제공 순. 만 14세 이상 확인은 가입의 필수 조건이라 가입 일시가 곧 확인 일시다. */
  terms: CustomerTermAgreementResponseDto[];
  /** 수신 동의. 탈퇴 회원은 null. */
  @ApiProperty({ type: CustomerConsentStatesResponseDto, nullable: true })
  consents: CustomerConsentStatesResponseDto | null;
  /** 탈퇴 일시. 이용중이면 null. */
  withdrawnAt: Date | null;
  /** 탈퇴할 때 선택한 사유. 이용중이면 빈 배열. 직접입력 글은 저장하지 않는다. */
  @ApiProperty({
    enum: CustomerWithdrawalReason,
    enumName: 'CustomerWithdrawalReason',
    isArray: true,
  })
  withdrawalReasons: CustomerWithdrawalReason[];
}
