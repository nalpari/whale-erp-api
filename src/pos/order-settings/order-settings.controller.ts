import { Body, Controller, Get, Patch, UseFilters } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentStore, UserTypes } from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import {
  PosErrorResponseDto,
  PosValidationErrorResponseDto,
} from '../auth/dto/pos-error.response.dto';
import { PosExceptionFilter } from '../pos-error';
import { OrderSettingsResponseDto } from './dto/order-settings.response.dto';
import { PatchOrderSettingsDto } from './dto/patch-order-settings.dto';
import { OrderSettingsService } from './order-settings.service';

/** 매장 프로그램의 주문 설정. 점포는 토큰의 점포다. */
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
@Controller('pickup/pos/order-settings')
@UseFilters(PosExceptionFilter)
export class OrderSettingsController {
  constructor(private readonly settings: OrderSettingsService) {}

  /** 지금 값. 저장한 적이 없으면 기본값이고 `updatedAt` 이 null 이다. */
  @Get()
  get(@CurrentStore() store: StoreUser): Promise<OrderSettingsResponseDto> {
    return this.settings.get(store.storeId);
  }

  /** 보낸 칸만 저장하고 저장 뒤의 전체 값을 돌려준다. */
  @ApiBadRequestResponse({
    description: '빈 본문 · 입력 검사 실패 — `code` 가 없다',
    type: PosValidationErrorResponseDto,
  })
  @Patch()
  patch(
    @CurrentStore() store: StoreUser,
    @Body() dto: PatchOrderSettingsDto,
  ): Promise<OrderSettingsResponseDto> {
    return this.settings.patch(store.storeId, dto);
  }
}
