import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { NewPassword } from './customer-auth.dto';

export class CustomerPasswordVerificationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;
}

export class CustomerPasswordChangeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  currentPassword: string;

  /** 영문 · 숫자 · 특수문자를 모두 포함한 8~20자 */
  @NewPassword()
  newPassword: string;
}

export const CUSTOMER_CONSENTS = [
  'MARKETING_PUSH',
  'MARKETING_SMS',
  'LOCATION',
] as const;

export class CustomerConsentUpdateDto {
  /** 마케팅 푸시 · 마케팅 문자 · 위치기반서비스 */
  @IsIn(CUSTOMER_CONSENTS)
  consent: (typeof CUSTOMER_CONSENTS)[number];

  @IsBoolean()
  agreed: boolean;

  /** 동의할 때 필요한 약관 버전 — 마케팅은 PICKUP_MARKETING, 위치는 PICKUP_LOCATION. 다르면 409 TERMS_CHANGED */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  termsVersion?: string;
}

/** 직접입력(DIRECT_INPUT)은 받지 않는다 — comment 가 있으면 서버가 붙인다. */
export const CUSTOMER_WITHDRAWAL_CHOICES = [
  'STORE_SHORTAGE',
  'APP_INCONVENIENT',
  'OTHER_SERVICE',
  'REJOIN',
] as const;

export class CustomerWithdrawalDto {
  /** 선택한 탈퇴 이유. 비어 있어도 된다 */
  @IsIn(CUSTOMER_WITHDRAWAL_CHOICES, { each: true })
  @ArrayUnique()
  reasons: (typeof CUSTOMER_WITHDRAWAL_CHOICES)[number][];

  /** 직접 입력한 이유. 회원과 연결하지 않고 저장한다(MBR-37) */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  comment?: string;
}
