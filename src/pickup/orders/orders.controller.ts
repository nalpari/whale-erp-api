import {
  Body,
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UserTypes } from '../../auth/auth.decorators';
import { parseRouteId } from '../../common/route-id';
import {
  CurrentCustomer,
  type CustomerPrincipal,
} from '../customers/current-customer.decorator';
import { OrderRequestDto } from './dto/order.request.dto';
import {
  CanceledOrderDto,
  CreatedOrderDto,
  OrderCheckDto,
  OrderCheckFailedResponseDto,
} from './dto/order.response.dto';
import { OrdersService, type OrderRequest } from './orders.service';

const BAD_REQUEST =
  '요청 검사 — 줄 1~100개 · 수량 1~20 · 옵션 50개 · 같은 옵션 두 번 · 요청사항 1~80자 · 정수가 아닌 값 · 모르는 칸. 본문은 ValidationPipe 꼴(message 목록, code 없음)';
const ORDER_ID = {
  name: 'orderId',
  schema: { type: 'integer', minimum: 1 },
} as const;

/**
 * 내 주문 (F-PAYMNT · S-PYCHCK · S-PYFAIL · S-ODCNCL) — 로그인한 회원만(고객 토큰). 다른 회원의 주문은 404 다.
 * 결제창을 여는 것 · 결제 결과는 결제 경로가 맡는다.
 */
@ApiBearerAuth()
@UserTypes('customer')
@ApiUnauthorizedResponse({
  description: '고객 토큰이 없거나 끝난 접속 · 탈퇴한 회원',
})
@Controller('pickup/me/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @ApiOperation({
    summary: '결제 전 확인',
    description:
      '[결제하기] — 점포 · 픽업시간 · 메뉴 · 가격을 지금 값으로 보고 걸린 것을 모두 준다. 아무것도 저장하지 않는다. isOrderable 이 true 면 취소 제한 안내를 띄운다.',
  })
  @ApiOkResponse({ type: OrderCheckDto })
  @ApiBadRequestResponse({ description: BAD_REQUEST })
  @Post('check')
  @HttpCode(200)
  check(@Body() body: OrderRequestDto): Promise<OrderCheckDto> {
    return this.orders.check(toRequest(body));
  }

  @ApiOperation({
    summary: '주문 만들기([동의하고 결제])',
    description:
      '다시 확인하고 결제 대기 주문을 만든다. 이 요청을 받은 시각이 취소 제한 안내 동의 시각이다. 그 회원의 앞 결제 대기 주문은 버린다(결제 실패).',
  })
  @ApiCreatedResponse({ type: CreatedOrderDto })
  @ApiBadRequestResponse({ description: BAD_REQUEST })
  @ApiConflictResponse({
    description:
      'ORDER_CHECK_FAILED — 결제 전 확인에 걸렸다. 본문의 check 가 결제 전 확인과 같은 모양이다',
    type: OrderCheckFailedResponseDto,
  })
  @Post()
  create(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Body() body: OrderRequestDto,
  ): Promise<CreatedOrderDto> {
    return this.orders.create(customerId, toRequest(body));
  }

  @ApiOperation({
    summary: '결제 대기 주문 버리기',
    description:
      '결제 실패 화면의 [주문 취소] — 결제 대기 주문을 결제 실패로 남긴다. 이미 버렸으면 그대로 204.',
  })
  @ApiParam(ORDER_ID)
  @ApiNoContentResponse({ description: '버림' })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND' })
  @ApiConflictResponse({ description: 'ORDER_ALREADY_PAID — 이미 결제됐다' })
  @Post(':orderId/abandon')
  @HttpCode(204)
  abandon(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Param('orderId') orderId: string,
  ): Promise<void> {
    return this.orders.abandon(customerId, idOf(orderId));
  }

  @ApiOperation({
    summary: '주문 취소',
    description:
      '접수대기 주문을 고객이 취소하고 환불을 요청한다. 이미 고객이 취소했으면 처음 결과를 준다.',
  })
  @ApiParam(ORDER_ID)
  @ApiOkResponse({ type: CanceledOrderDto })
  @ApiNotFoundResponse({
    description: 'ORDER_NOT_FOUND — 없거나 결제 전 주문',
  })
  @ApiConflictResponse({
    description:
      'STORE_ALREADY_ACCEPTED — 매장이 이미 접수했다 · ORDER_ALREADY_CANCELED — 점포가 취소했다(본문 status)',
  })
  @Post(':orderId/cancel')
  @HttpCode(200)
  cancel(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Param('orderId') orderId: string,
  ): Promise<CanceledOrderDto> {
    return this.orders.cancel(customerId, idOf(orderId));
  }
}

function toRequest(body: OrderRequestDto): OrderRequest {
  return {
    storeId: body.storeId,
    pickupMinutes: body.pickupMinutes,
    requestNote: body.requestNote ?? null,
    lines: body.lines.map((line) => ({
      productId: line.productId,
      quantity: line.quantity,
      options: line.options.map((o) => ({
        productOptionId: o.productOptionId,
        quantity: o.quantity,
      })),
      shownLineAmount: line.shownLineAmount,
    })),
  };
}

function idOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null)
    throw new NotFoundException({
      statusCode: 404,
      error: 'Not Found',
      code: 'ORDER_NOT_FOUND',
      message: '주문을 찾을 수 없습니다.',
    });
  return id;
}
