import { IsBoolean, IsUUID } from 'class-validator';

export class RunDto {
  /** 실행 ID — 프로그램을 켤 때(자동 로그인 재개 포함)와 로그인할 때마다 새로 만들고 저장하지 않는 UUID. */
  @IsUUID(undefined, { message: '실행 ID 형식이 올바르지 않습니다.' })
  runUid: string;
}

export class SetAcceptingOrdersDto extends RunDto {
  @IsBoolean({ message: '주문받기 값은 true 또는 false 로 보내 주세요.' })
  isAcceptingOrders: boolean;
}
