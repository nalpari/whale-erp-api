import { ApiProperty } from '@nestjs/swagger';
import { CUSTOMER_ERROR_CODES } from '../customer-rules';
import type { CustomerErrorCode } from '../customer-rules';

export class CustomerResponseDto {
  customerId: number;
  /** @example "C00000001" */
  customerCode: string;
  email: string;
  name: string;
  /** 숫자만. 앱이 가려서 보인다 */
  phone: string;
}

export class CustomerAccessTokenResponseDto {
  /** 15분 */
  accessToken: string;
  /** 이때까지 갱신하지 않으면 다시 로그인해야 한다 */
  refreshTokenExpiresAt: Date;
}

export class CustomerLoginResponseDto extends CustomerAccessTokenResponseDto {
  /** 바뀌지 않는다. 갱신할 때마다 같은 것을 쓴다 */
  refreshToken: string;
  customer: CustomerResponseDto;
}

export class CustomerEmailAvailabilityResponseDto {
  available: boolean;
}

export class CustomerEmailFindResponseDto {
  /** @example "kj***@naver.com" */
  maskedEmail: string;
}

export class CustomerConsentsResponseDto {
  marketingPush: boolean;
  marketingSms: boolean;
  location: boolean;
}

export class CustomerConsentUpdateResponseDto {
  changedAt: Date;
}

export class PickupTermsResponseDto {
  title: string;
  version: string;
  /** Markdown */
  content: string;
}

export class CustomerErrorResponseDto {
  statusCode: number;
  /** 앱이 문구를 가르는 값 */
  @ApiProperty({ enum: CUSTOMER_ERROR_CODES })
  code: CustomerErrorCode;
  message: string;
}
