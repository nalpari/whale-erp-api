import {
  Body,
  Controller,
  Header,
  HttpCode,
  Logger,
  Post,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../../auth/auth.decorators';
import { type InicisAuthResult, PaymentsService } from './payments.service';

/** 결제창에 P_NEXT_URL 로 넘기는 경로 — API_PUBLIC_URL 뒤에 붙인다. */
export const INICIS_RETURN_PATH = '/pickup/payments/inicis/return';

const PAGE = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>결제 확인</title></head><body><p>결제 결과를 확인했습니다. 앱으로 돌아갑니다.</p></body></html>`;

/**
 * 이니시스 결제창이 인증을 마치고 고객 브라우저(앱의 웹뷰)로 보내는 인증 결과 (S-PYAPPR). 고객 토큰이 없으므로 로그인 없이 받고,
 * 받은 값은 믿지 않고 결제 기록과 맞춰 본 뒤 승인한다. 이니시스가 칸을 더할 수 있어 모르는 칸도 막지 않는다 — 그래서 DTO 를 두지
 * 않는다(ValidationPipe 는 Object 를 검사하지 않는다).
 *
 * 응답은 웹뷰에 보일 짧은 화면이다. 앱은 이 화면을 다 불러온 뒤 웹뷰를 닫고 결제 결과(GET /pickup/me/orders/:orderId/payment)를
 * 묻는다. 결과는 여기서 주지 않는다 — 새로고침 · 중복 전송은 처음 결과를 다시 맞추기만 한다. 모르는 주문번호 · 서버 오류여도 같은
 * 화면을 준다 — 웹뷰에 오류 본문을 보이지 않고, 결과는 앱이 결제 결과로 묻는다.
 */
@ApiExcludeController()
@Public()
@Controller()
export class InicisReturnController {
  private readonly logger = new Logger(InicisReturnController.name);

  constructor(private readonly payments: PaymentsService) {}

  @Post(INICIS_RETURN_PATH)
  @HttpCode(200)
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async receive(@Body() body: Record<string, unknown>): Promise<string> {
    const result = toAuthResult(body);
    try {
      await this.payments.handleAuthResult(result);
    } catch (error) {
      this.logger.error(
        `이니시스 인증 결과(주문번호 ${JSON.stringify(result.P_OID?.slice(0, 64) ?? null)})를 처리하지 못했다`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    return PAGE;
  }
}

/** 글자가 아닌 값(배열 · 객체)은 없는 것으로 본다 — 같은 칸을 두 번 보내면 express 는 배열로 준다. */
function toAuthResult(body: Record<string, unknown>): InicisAuthResult {
  const text = (key: keyof InicisAuthResult) => {
    const value = body?.[key];
    return typeof value === 'string' ? value : undefined;
  };
  return {
    P_STATUS: text('P_STATUS'),
    P_RMESG: text('P_RMESG'),
    P_OID: text('P_OID'),
    P_AMT: text('P_AMT'),
    P_AUTH_TID: text('P_AUTH_TID'),
    P_IDCNAME: text('P_IDCNAME'),
  };
}
