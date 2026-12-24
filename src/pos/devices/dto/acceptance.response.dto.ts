export class AcceptanceResponseDto {
  /** 규칙을 처리한 뒤 저장된 값. 화면의 영업중 여부가 아니다. */
  isAcceptingOrders: boolean;
  /** 서버 시각(한국 시각 +09:00) — 시계 보정. */
  serverTime: string;
}
