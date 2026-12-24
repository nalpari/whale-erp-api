import { ApiProperty } from '@nestjs/swagger';
import { PosAccountKind } from '@prisma/client';

export class PosSessionStoreDto {
  storeId: number;
  storeCode: string;
  storeName: string;
}

export class PosSessionAccountDto {
  adminAccountId: number;
  name: string | null;
  /** 권한 유형 — 공통코드 `ROLE_TYPE`. */
  roleTypeCode: string;
}

export class PosSubscriptionDto {
  /** 구독 종료일(YYYY-MM-DD). 지금은 늘 null(무기한). */
  endDate: string | null;
  lastUsableAt: string | null;
  renewalNoticeDays: number | null;
}

export class PosSessionResponseDto {
  @ApiProperty({ enum: PosAccountKind, enumName: 'PosAccountKind' })
  accountKind: PosAccountKind;
  store: PosSessionStoreDto;
  /** 웨일ERP 계정만. 점포번호 계정이면 null. */
  account: PosSessionAccountDto | null;
  /** Authorization: Bearer &lt;accessToken&gt;. 15분 뒤 만료된다. */
  accessToken: string;
  /** 한국 시각 +09:00. */
  accessTokenExpiresAt: string;
  /** 재발급 응답에서는 null — 쓰던 것을 계속 쓴다. */
  refreshToken: string | null;
  /** 마지막 사용부터 웨일ERP 계정 1시간, 점포번호 계정 30일. */
  refreshTokenExpiresAt: string;
  subscription: PosSubscriptionDto;
}
