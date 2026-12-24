import { ApiProperty } from '@nestjs/swagger';
import { POS_ERROR_CODES, type PosErrorCode } from '../../pos-error';

/** POS 오류 본문. `code` 로 갈라 본다. 요청 제한의 429 본문은 `statusCode` · `message` 뿐이다. */
export class PosErrorResponseDto {
  statusCode: number;
  message: string;
  error?: string;
  @ApiProperty({
    enum: POS_ERROR_CODES,
    enumName: 'PosErrorCode',
    required: false,
  })
  code?: PosErrorCode;
  /** `LOGIN_LOCKED` 에만 있다. 한국 시각 +09:00. */
  lockExpiresAt?: string;
}

/** 입력 검사(400) 본문. `code` 가 없고 `message` 는 목록이다. */
export class PosValidationErrorResponseDto {
  statusCode: number;
  message: string[];
  error: string;
}
