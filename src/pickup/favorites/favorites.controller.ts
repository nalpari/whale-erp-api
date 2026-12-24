import {
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiHeader,
  ApiOperation,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Public } from '../../auth/auth.decorators';
import { parseRouteId } from '../../common/route-id';
import {
  DEV_CUSTOMER_HEADER,
  DevCustomerGuard,
  PickupCustomer,
} from '../customer/dev-customer.guard';
import { PickupSearchQueryDto } from '../stores/dto/pickup-store-search.query.dto';
import { STORE_NOT_FOUND } from '../stores/stores.service';
import { PickupFavoriteListResponseDto } from './dto/pickup-favorite.response.dto';
import { FavoritesService } from './favorites.service';

/** 내 즐겨찾기 (F-FAVSTR) — 회원만. 고객 인증이 생기기 전에는 임시 고객 가드로 받는다. */
@Public()
@UseGuards(DevCustomerGuard)
@ApiHeader({
  name: DEV_CUSTOMER_HEADER,
  required: true,
  description: '임시 고객 번호 — APP_ENV local · dev · test 에서만 받는다',
})
@ApiUnauthorizedResponse({ description: '고객 번호를 받을 수 없다' })
@Controller('pickup/me/favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @ApiOperation({ summary: '내 찜 목록 (픽업 API 8)' })
  @Get()
  list(
    @PickupCustomer() customerId: number,
    @Query() { q }: PickupSearchQueryDto,
  ): Promise<PickupFavoriteListResponseDto> {
    return this.favorites.list(customerId, q);
  }

  @ApiOperation({ summary: '찜 넣기 (픽업 API 9)' })
  @ApiConflictResponse({ description: '보이는 찜이 이미 100개' })
  @Put(':storeId')
  @HttpCode(204)
  add(
    @PickupCustomer() customerId: number,
    @Param('storeId') storeId: string,
  ): Promise<void> {
    return this.favorites.add(customerId, idOf(storeId));
  }

  @ApiOperation({ summary: '찜 빼기 (픽업 API 10)' })
  @Delete(':storeId')
  @HttpCode(204)
  remove(
    @PickupCustomer() customerId: number,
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
