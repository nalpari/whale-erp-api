import { applyDecorators } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { IsSendableEmail } from '../../../mail/is-sendable-email';
import {
  CUSTOMER_PASSWORD,
  CUSTOMER_PASSWORD_MESSAGE,
  CUSTOMER_PHONE,
} from '../customer-rules';

const trimmed = (change: (value: string) => string = (v) => v) =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? change(value.trim()) : value,
  );

const Email = () =>
  applyDecorators(
    trimmed((v) => v.toLowerCase()),
    IsEmail(),
    // 메일을 보낼 수 없는 주소로 가입하면 비밀번호를 찾을 수 없다. 길이도 여기서 본다.
    IsSendableEmail(),
  );

const Phone = () =>
  Matches(CUSTOMER_PHONE, {
    message: '휴대폰번호는 하이픈 없이 숫자로 입력합니다.',
  });

const Name = () =>
  applyDecorators(trimmed(), IsString(), IsNotEmpty(), MaxLength(50));

export const NewPassword = () =>
  Matches(CUSTOMER_PASSWORD, { message: CUSTOMER_PASSWORD_MESSAGE });

export class CustomerEmailDto {
  /** 대소문자를 구분하지 않는다. 소문자로 저장하고 찾는다. */
  @Email()
  email: string;
}

class DeviceDto extends CustomerEmailDto {
  /** 기기를 구분하는 값. 같은 기기로 다시 로그인하면 그 기기의 이전 접속만 종료된다. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  deviceIdentifier?: string;
}

export class CustomerLoginDto extends DeviceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;

  /** 자동로그인. 켜면 마지막 사용 뒤 30일, 끄면 7일 유지한다(MBR-20). */
  @IsBoolean()
  rememberMe: boolean;
}

/** 가입 화면에 보인 약관 버전(`GET /pickup/terms/{type}` 의 `version`) */
export class CustomerTermsVersionsDto {
  /** 서비스 이용약관(PICKUP_SERVICE) */
  @IsString()
  @MaxLength(50)
  service: string;

  /** 개인정보 수집 · 이용(PICKUP_PRIVACY) */
  @IsString()
  @MaxLength(50)
  privacy: string;

  /** 개인정보 제3자 제공(PICKUP_THIRD_PARTY) */
  @IsString()
  @MaxLength(50)
  thirdParty: string;

  /** 마케팅 정보 수신(PICKUP_MARKETING). 푸시나 문자에 동의했으면 필요하다 */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  marketing?: string;
}

export class CustomerSignupDto extends DeviceDto {
  /** 영문 · 숫자 · 특수문자를 모두 포함한 8~20자 */
  @NewPassword()
  password: string;

  @Name()
  name: string;

  /** 숫자만 @example "01012345678" */
  @Phone()
  phone: string;

  @IsObject()
  @ValidateNested()
  @Type(() => CustomerTermsVersionsDto)
  termsVersions: CustomerTermsVersionsDto;

  /** 만 14세 이상 확인. true 만 받는다(MBR-15) */
  @Equals(true)
  isAge14OrOlder: boolean;

  @IsBoolean()
  marketingPushAgreed: boolean;

  @IsBoolean()
  marketingSmsAgreed: boolean;
}

export class CustomerEmailFindDto {
  @Name()
  name: string;

  /** 숫자만 @example "01012345678" */
  @Phone()
  phone: string;
}

export class CustomerResetCodeVerifyDto extends CustomerEmailDto {
  /** 메일로 받은 숫자 6자리 */
  @Matches(/^\d{6}$/)
  code: string;
}

export class CustomerPasswordResetDto extends DeviceDto {
  /** 메일로 받은 숫자 6자리 */
  @Matches(/^\d{6}$/)
  code: string;

  /** 영문 · 숫자 · 특수문자를 모두 포함한 8~20자 */
  @NewPassword()
  password: string;
}
