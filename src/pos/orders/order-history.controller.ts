import { Controller, Get, Param, Query, UseFilters } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentStore, UserTypes } from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import { parseRouteId } from '../../common/route-id';
import {
  PosErrorResponseDto,
  PosValidationErrorResponseDto,
} from '../auth/dto/pos-error.response.dto';
import { PosExceptionFilter } from '../pos-error';
import { PosOrderDetailDto } from './dto/order-detail.response.dto';
import { PosOrderListQueryDto } from './dto/order-list.query.dto';
import { PosOrderListResponseDto } from './dto/order-list.response.dto';
import { orderNotFound, OrderHistoryService } from './order-history.service';

/** 매장 프로그램의 주문내역. 점포는 토큰의 점포이고, 고객 이름 · 전화번호 전체는 주지 않는다. */
@ApiBearerAuth()
@UserTypes('store')
@ApiUnauthorizedResponse({
  description: '접근 토큰이 없거나 끝난 접속 — `code` 가 없다',
  type: PosErrorResponseDto,
})
@ApiForbiddenResponse({
  description: '매장 프로그램 토큰이 아니다 — `code` 가 없다',
  type: PosErrorResponseDto,
})
@Controller('pickup/pos/orders')
@UseFilters(PosExceptionFilter)
export class OrderHistoryController {
  constructor(private readonly history: OrderHistoryService) {}

  @ApiOperation({
    summary: '주문내역 목록',
    description:
      '이 점포의 결제된 주문. 결제 최신순. counts 는 기간 · 검색 기준이고 total · summary 는 선택한 탭도 따른다.',
  })
  @ApiBadRequestResponse({
    description: '입력 검사 실패 · 조회 기간 밖 — `code` 가 없다',
    type: PosValidationErrorResponseDto,
  })
  @Get()
  list(
    @CurrentStore() store: StoreUser,
    @Query() query: PosOrderListQueryDto,
  ): Promise<PosOrderListResponseDto> {
    return this.history.list(store.storeId, query);
  }

  @ApiOperation({
    summary: '주문내역 상세',
    description: '시각은 모두 한국 시각(+09:00)이다.',
  })
  @ApiParam({ name: 'orderId', schema: { type: 'integer', minimum: 1 } })
  @ApiNotFoundResponse({
    description:
      'ORDER_NOT_FOUND — 없는 주문, 다른 점포, 결제되지 않았거나 한 달보다 오래된 주문, 잘못된 번호',
    type: PosErrorResponseDto,
  })
  @Get(':orderId')
  detail(
    @CurrentStore() store: StoreUser,
    @Param('orderId') rawOrderId: string,
  ): Promise<PosOrderDetailDto> {
    const orderId = parseRouteId(rawOrderId);
    if (orderId === null) throw orderNotFound();
    return this.history.detail(store.storeId, orderId);
  }
}
