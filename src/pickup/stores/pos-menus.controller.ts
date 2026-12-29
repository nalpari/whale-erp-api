import { Controller, Get, HttpStatus, Param, UseFilters } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  AllowTossSession,
  CurrentStore,
  UserTypes,
} from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import { parseRouteId } from '../../common/route-id';
import { PosErrorResponseDto } from '../../pos/auth/dto/pos-error.response.dto';
import { posError, PosExceptionFilter } from '../../pos/pos-error';
import { PickupStoreMenusResponseDto } from './dto/pickup-store.response.dto';
import { PosMenuDetailResponseDto } from './dto/pos-menu.response.dto';
import { MENU_NOT_FOUND, StoresService } from './stores.service';

/**
 * 토스 POS 플러그인(「웨일ERP 메뉴」 탭)의 메뉴 — 점포는 토큰의 점포다. 그 점포에 오늘 적용된 상품 리스트를 POS 판매 채널의
 * 가격 · 판매 여부 · 품절로 준다. 모양은 픽업 메뉴 목록 · 상세(픽업 API 5 · 7)와 같다.
 */
@ApiBearerAuth()
@UserTypes('store')
@AllowTossSession()
@ApiUnauthorizedResponse({
  description: '접근 토큰이 없거나 끝난 접속 — `code` 가 없다',
  type: PosErrorResponseDto,
})
@ApiForbiddenResponse({
  description: '매장 프로그램 토큰이 아니다 — `code` 가 없다',
  type: PosErrorResponseDto,
})
@Controller('pickup/pos/menus')
@UseFilters(PosExceptionFilter)
export class PosMenusController {
  constructor(private readonly stores: StoresService) {}

  @ApiOperation({ summary: '토스 POS 메뉴 목록' })
  @ApiNotFoundResponse({
    description: '`STORE_NOT_FOUND` — 점포가 폐점 · 삭제됐다',
    type: PosErrorResponseDto,
  })
  @Get()
  list(@CurrentStore() store: StoreUser): Promise<PickupStoreMenusResponseDto> {
    return this.stores.posMenus(store.storeId);
  }

  @ApiOperation({ summary: '토스 POS 메뉴 상세' })
  @ApiNotFoundResponse({
    description:
      '`MENU_NOT_FOUND` — 이 점포 POS 메뉴가 아니다 · `STORE_NOT_FOUND`',
    type: PosErrorResponseDto,
  })
  @Get(':productId')
  detail(
    @CurrentStore() store: StoreUser,
    @Param('productId') productId: string,
  ): Promise<PosMenuDetailResponseDto> {
    const id = parseRouteId(productId);
    if (id === null)
      throw posError(HttpStatus.NOT_FOUND, 'MENU_NOT_FOUND', MENU_NOT_FOUND);
    return this.stores.posMenu(store.storeId, id);
  }
}
