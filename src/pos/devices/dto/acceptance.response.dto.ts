import { ApiProperty } from '@nestjs/swagger';
import { PickupAutoOffReason } from '@prisma/client';

export class AcceptanceResponseDto {
  /** 규칙을 처리한 뒤 저장된 값. 화면의 영업중 여부가 아니다. */
  isAcceptingOrders: boolean;
  /**
   * 주문받기가 자동으로 꺼진 이유(저장값). `UNACCEPTED_STREAK` 는 미접수 자동 취소가 2건 이어진 것. 사람이 끈 것이거나 사람이
   * 켜기 · 끄기를 누른 뒤면 null 이다.
   */
  @ApiProperty({
    enum: PickupAutoOffReason,
    enumName: 'PickupAutoOffReason',
    nullable: true,
  })
  autoOffReason: PickupAutoOffReason | null;
  /** 서버 시각(한국 시각 +09:00) — 시계 보정. */
  serverTime: string;
}
