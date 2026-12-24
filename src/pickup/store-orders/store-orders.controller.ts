import {
  applyDecorators,
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseFilters,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import { CurrentStore, UserTypes } from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import { parseRouteId } from '../../common/route-id';
import {
  PosErrorResponseDto,
  PosValidationErrorResponseDto,
} from '../../pos/auth/dto/pos-error.response.dto';
import { PosExceptionFilter } from '../../pos/pos-error';
import {
  StoreOrderReasonRequestDto,
  StoreOrderRemakeRequestDto,
} from './dto/store-order.request.dto';
import {
  ActiveStoreOrderListDto,
  StoreOrderDto,
  StoreOrderErrorResponseDto,
} from './dto/store-order.response.dto';
import { StoreOrdersService, type StoreCommand } from './store-orders.service';

const IDEMPOTENCY_KEY = 'idempotency-key';
const REJECTED =
  '거절 — `code` 로 가르고 `order`(지금 주문)로 화면을 맞춘다: ORDER_ALREADY_PROCESSED · ORDER_ALREADY_CANCELED · CUSTOMER_ALREADY_CANCELED · PICKUP_UNDO_EXPIRED · CLAIM_DEADLINE_PASSED. 같은 키를 처리 중이면 IDEMPOTENCY_KEY_IN_USE(`order` 없음)';

/**
 * 매장 프로그램의 주문 처리 (S-SYEVNT · S-SYCHNG) — 처리할 주문 조회와 상태 변경. 점포는 토큰의 점포이고, 다른 점포의 주문은 404 다.
 * 주문내역 목록 · 상세(`/pickup/pos/orders`, `/pickup/pos/orders/{orderId}`)는 매장 프로그램 담당의 경로라 처리할 주문은 따로 둔다.
 */
@ApiBearerAuth()
@UserTypes('store')
@ApiUnauthorizedResponse({
  description: '접근 토큰이 없거나 끝난 접속',
  type: PosErrorResponseDto,
})
@ApiForbiddenResponse({
  description: '매장 프로그램 토큰이 아니다',
  type: PosErrorResponseDto,
})
@UseFilters(PosExceptionFilter)
@Controller('pickup/pos')
export class StoreOrdersController {
  constructor(private readonly orders: StoreOrdersService) {}

  @ApiOperation({
    summary: '처리할 주문',
    description:
      '접수대기 · 제조중 · 제조완료 전체(결제한 날짜와 상관없음)와 오늘(한국 시각) 결제한 픽업완료. 결제 오래된순. 다시 연결 · 다시 시작 · 30초 조회에 쓴다.',
  })
  @Get('active-orders')
  listActive(
    @CurrentStore() store: StoreUser,
  ): Promise<ActiveStoreOrderListDto> {
    return this.orders.listActive(store.storeId);
  }

  @ApiOperation({ summary: '접수 (접수대기 → 제조중)' })
  @OrderAction()
  @Post('orders/:orderId/accept')
  @HttpCode(200)
  accept(
    @CurrentStore() store: StoreUser,
    @Param('orderId') orderId: string,
    @Headers(IDEMPOTENCY_KEY) key: string | undefined,
  ): Promise<StoreOrderDto> {
    return this.act(store, orderId, key, { action: 'ACCEPT' });
  }

  @ApiOperation({ summary: '제조완료 (제조중 → 제조완료)' })
  @OrderAction()
  @Post('orders/:orderId/ready')
  @HttpCode(200)
  ready(
    @CurrentStore() store: StoreUser,
    @Param('orderId') orderId: string,
    @Headers(IDEMPOTENCY_KEY) key: string | undefined,
  ): Promise<StoreOrderDto> {
    return this.act(store, orderId, key, { action: 'READY' });
  }

  @ApiOperation({ summary: '픽업완료 (제조완료 → 픽업완료)' })
  @OrderAction()
  @Post('orders/:orderId/pickup')
  @HttpCode(200)
  pickup(
    @CurrentStore() store: StoreUser,
    @Param('orderId') orderId: string,
    @Headers(IDEMPOTENCY_KEY) key: string | undefined,
  ): Promise<StoreOrderDto> {
    return this.act(store, orderId, key, { action: 'PICKUP' });
  }

  @ApiOperation({
    summary: '완료 취소 (픽업완료 → 제조완료)',
    description:
      '픽업완료 뒤 10초 안에만 받는다(매장은 5초 동안 버튼을 보인다).',
  })
  @OrderAction()
  @Post('orders/:orderId/undo-pickup')
  @HttpCode(200)
  undoPickup(
    @CurrentStore() store: StoreUser,
    @Param('orderId') orderId: string,
    @Headers(IDEMPOTENCY_KEY) key: string | undefined,
  ): Promise<StoreOrderDto> {
    return this.act(store, orderId, key, { action: 'UNDO_PICKUP' });
  }

  @ApiOperation({
    summary: '점포 거부 (접수대기 → 매장취소)',
    description: '사유는 고객에게 그대로 보인다. 전액 환불로 이어진다.',
  })
  @OrderAction()
  @Post('orders/:orderId/reject')
  @HttpCode(200)
  reject(
    @CurrentStore() store: StoreUser,
    @Param('orderId') orderId: string,
    @Headers(IDEMPOTENCY_KEY) key: string | undefined,
    @Body() { reason }: StoreOrderReasonRequestDto,
  ): Promise<StoreOrderDto> {
    return this.act(store, orderId, key, { action: 'REJECT', reason });
  }

  @ApiOperation({
    summary: '점포 취소 (제조중 · 제조완료 · 픽업완료 뒤 30분 안 → 매장취소)',
    description:
      '사유는 고객에게 그대로 보인다. 전액 환불로 이어진다. 접수대기는 거부로 보낸다.',
  })
  @OrderAction()
  @Post('orders/:orderId/cancel')
  @HttpCode(200)
  cancel(
    @CurrentStore() store: StoreUser,
    @Param('orderId') orderId: string,
    @Headers(IDEMPOTENCY_KEY) key: string | undefined,
    @Body() { reason }: StoreOrderReasonRequestDto,
  ): Promise<StoreOrderDto> {
    return this.act(store, orderId, key, { action: 'CANCEL', reason });
  }

  @ApiOperation({
    summary: '재제조 등록 (제조완료 · 픽업완료 뒤 30분 안)',
    description:
      '주문 상태와 금액은 바뀌지 않고 재제조 기록이 더해진 주문을 준다. 같은 주문에 여러 번 할 수 있다.',
  })
  @OrderAction()
  @Post('orders/:orderId/remakes')
  remake(
    @CurrentStore() store: StoreUser,
    @Param('orderId') orderId: string,
    @Headers(IDEMPOTENCY_KEY) key: string | undefined,
    @Body() { reason, faultType, items }: StoreOrderRemakeRequestDto,
  ): Promise<StoreOrderDto> {
    return this.act(store, orderId, key, {
      action: 'REMAKE',
      reason,
      faultType,
      items,
    });
  }

  private act(
    store: StoreUser,
    rawOrderId: string,
    key: string | undefined,
    command: StoreCommand,
  ): Promise<StoreOrderDto> {
    const orderId = parseRouteId(rawOrderId);
    if (orderId === null)
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        code: 'ORDER_NOT_FOUND',
        message: '주문을 찾을 수 없습니다.',
      });
    if (!key || !isUUID(key))
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key 헤더에 UUID 를 넣어 주세요.',
      });
    return this.orders.act(store.storeId, orderId, key, command);
  }
}

/** 상태 변경 경로의 공통 문서 — 주문 번호 · 중복 방지 키와 거절 응답. */
function OrderAction() {
  return applyDecorators(
    ApiParam({ name: 'orderId', schema: { type: 'integer', minimum: 1 } }),
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      schema: { type: 'string', format: 'uuid' },
      description:
        '요청마다 새 UUID. 같은 키로 다시 보내면 처음 결과를 그대로 준다(ORD-11)',
    }),
    ApiExtraModels(PosValidationErrorResponseDto, StoreOrderErrorResponseDto),
    ApiBadRequestResponse({
      description:
        '입력 검사 실패(`code` 없음, `message` 목록) · IDEMPOTENCY_KEY_REQUIRED · INVALID_REMAKE_ITEMS',
      schema: {
        oneOf: [
          { $ref: getSchemaPath(PosValidationErrorResponseDto) },
          { $ref: getSchemaPath(StoreOrderErrorResponseDto) },
        ],
      },
    }),
    ApiNotFoundResponse({
      description: 'ORDER_NOT_FOUND — 없는 주문이거나 다른 점포의 주문',
      type: StoreOrderErrorResponseDto,
    }),
    ApiConflictResponse({
      description: REJECTED,
      type: StoreOrderErrorResponseDto,
    }),
    ApiUnprocessableEntityResponse({
      description: 'IDEMPOTENCY_KEY_MISMATCH — 같은 키로 다른 요청을 보냈다',
      type: StoreOrderErrorResponseDto,
    }),
  );
}
