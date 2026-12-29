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

export class PosTossMerchantDto {
  /** 토스 가맹점 ID */
  tossMerchantId: string;
  /** 첫 매출이 기록됐으면 true — 점포를 변경할 수 없으니 화면이 점포 변경을 표시하지 않는다. */
  hasSales: boolean;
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
  /** 마지막 사용부터 웨일ERP 계정 1시간, 점포번호 계정 · 토스 POS 플러그인 30일. */
  refreshTokenExpiresAt: string;
  /** 토스 POS 플러그인 접속만. 그 밖에는 null. */
  tossMerchant: PosTossMerchantDto | null;
  subscription: PosSubscriptionDto;
}
