// 고객 앱의 결제 요청 · 결과 (F-PAYMNT · S-PYAPPR).
import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { $Enums } from '@prisma/client';
import { PaidOrderDto } from '../../orders/dto/order.response.dto';

/** [결제하기] — 결제창을 열 결제수단 */
export class PaymentStartRequestDto {
  /** 신용 · 체크카드를 선택하면 결제창에서 간편결제를 감춘다. 카드사 · 할부는 결제창에서 선택한다 */
  @IsEnum($Enums.PickupPaymentMethod)
  method: $Enums.PickupPaymentMethod;
}

export class PaymentWindowDto {
  /**
   * 이니시스 결제창(INIpay PRO)에 그대로 넘길 칸. 앱의 웹뷰가 이 칸들을 POST · UTF-8 form 으로 이니시스 결제 JS
   * (https://paypro.inicis.com/std/payment/js/INIPayPro_v2.js)에 넘긴다. 고객이 결제창을 마치면 이니시스가 P_NEXT_URL 로 돌아온다.
   */
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { P_MID: 'INIpayTest', P_OID: 'PK0f…', P_AMT: '8400' },
  })
  fields: Record<string, string>;
}

/** 결제 결과 — PAID · FAILED 는 끝났고, CONFIRMING 이면 잠시 뒤 다시 묻는다 */
export class PaymentOutcomeDto {
  @ApiProperty({ enum: ['PAID', 'FAILED', 'CONFIRMING'] })
  status: 'PAID' | 'FAILED' | 'CONFIRMING';
  /** PAID 일 때만 — 픽업번호 · 도착 예정 시각 */
  order?: PaidOrderDto;
  /** FAILED 일 때만 — 이니시스 결과코드나 우리 코드(AMOUNT_MISMATCH · SOLD_OUT · CUSTOMER_INACTIVE 등) */
  code?: string;
  /** FAILED 일 때만 — 결제 실패 화면에 보일 문장 */
  message?: string;
}
