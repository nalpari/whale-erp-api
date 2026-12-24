import { ApiProperty } from '@nestjs/swagger';

export class PickupNumberRangeResponseDto {
  start: number;
  end: number;
}

export class NextPickupNumberRangeDto extends PickupNumberRangeResponseDto {
  /** 이 번호대를 쓰기 시작하는 날(YYYY-MM-DD, 한국 날짜). */
  startsOn: string;
}

export class OrderSettingsResponseDto {
  autoCancelMinutes: number;
  minPickupMinutes: number;
  /** 오늘 쓰는 번호대. */
  pickupNumberRange: PickupNumberRangeResponseDto;
  /** 내일 0시부터 쓸 번호대. 바뀐 것이 없거나 바로 적용했으면 null. */
  @ApiProperty({ type: () => NextPickupNumberRangeDto, nullable: true })
  nextPickupNumberRange: NextPickupNumberRangeDto | null;
  /** 한국 시각 +09:00. 설정 행이 없으면 null — 연결 신호 · 종료 · 로그아웃이 행을 먼저 만든 점포는 저장한 적이 없어도 null 이 아니다. */
  @ApiProperty({ type: String, nullable: true })
  updatedAt: string | null;
}
