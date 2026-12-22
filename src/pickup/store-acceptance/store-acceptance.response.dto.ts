import { ApiProperty } from '@nestjs/swagger';
import { $Enums, type PickupAutoOffReason } from '@prisma/client';

/** 점포의 주문받기 상태 — 매장 프로그램은 신호마다 받은 값을 그대로 따른다 (S-SYACPT). */
export class StoreAcceptanceDto {
  isAcceptingOrders: boolean;
  /** 자동으로 꺼진 이유. 사람이 껐거나 켜져 있으면 null */
  @ApiProperty({
    enum: $Enums.PickupAutoOffReason,
    enumName: 'PickupAutoOffReason',
    nullable: true,
  })
  autoOffReason: PickupAutoOffReason | null;
  /** 응답을 만든 서버 시각 */
  serverTime: string;
}
