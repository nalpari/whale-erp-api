import {
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOperation,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UserTypes } from '../../auth/auth.decorators';
import { parseRouteId } from '../../common/route-id';
import {
  CurrentCustomer,
  type CustomerPrincipal,
} from '../customers/current-customer.decorator';
import { PickupSearchQueryDto } from '../stores/dto/pickup-store-search.query.dto';
import { STORE_NOT_FOUND } from '../stores/stores.service';
import { PickupFavoriteListResponseDto } from './dto/pickup-favorite.response.dto';
import { FavoritesService } from './favorites.service';

/** 내 즐겨찾기 (F-FAVSTR) — 로그인한 고객만 */
@ApiBearerAuth()
@UserTypes('customer')
@ApiUnauthorizedResponse({ description: '로그인하지 않았거나 접속이 끝났다' })
@Controller('pickup/me/favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @ApiOperation({ summary: '내 찜 목록 (픽업 API 8)' })
  @Get()
  list(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Query() { q }: PickupSearchQueryDto,
  ): Promise<PickupFavoriteListResponseDto> {
    return this.favorites.list(customerId, q);
  }

  @ApiOperation({ summary: '찜 넣기 (픽업 API 9)' })
  @ApiConflictResponse({ description: '보이는 찜이 이미 100개' })
  @Put(':storeId')
  @HttpCode(204)
  add(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Param('storeId') storeId: string,
  ): Promise<void> {
    return this.favorites.add(customerId, idOf(storeId));
  }

  @ApiOperation({ summary: '찜 빼기 (픽업 API 10)' })
  @Delete(':storeId')
  @HttpCode(204)
  remove(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Param('storeId') storeId: string,
  ): Promise<void> {
    return this.favorites.remove(customerId, idOf(storeId));
  }
}

function idOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(STORE_NOT_FOUND);
  return id;
}
