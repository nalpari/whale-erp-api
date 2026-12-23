import {
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../../auth/auth.decorators';
import { parseRouteId } from '../../common/route-id';
import { PickupStoreCardsQueryDto } from './dto/pickup-store-cards.query.dto';
import {
  PickupMenuDetailResponseDto,
  PickupStoreInfoResponseDto,
  PickupStoreMenusResponseDto,
  PickupStoreCardListResponseDto,
  PickupStoreListResponseDto,
  PickupStoreResponseDto,
} from './dto/pickup-store.response.dto';
import {
  MENU_NOT_FOUND,
  STORE_NOT_FOUND,
  StoresService,
} from './stores.service';

/** 한도를 넘었을 때의 문구만 바꾼다. */
@Injectable()
export class StoreCardsThrottlerGuard extends ThrottlerGuard {
  protected getErrorMessage(): Promise<string> {
    return Promise.resolve('요청이 많아 잠시 뒤에 다시 불러올 수 있습니다.');
  }
}

/** 픽업오더 고객 앱의 홈 · 점포 화면 — 로그인 없이 연다. 앱에 보이지 않는 점포 · 메뉴는 404, 목록 · 카드에서는 뺀다 (SMN-11 · 01). */
@Public()
@Controller('pickup/stores')
export class StoresController {
  constructor(private readonly stores: StoresService) {}

  @ApiOperation({ summary: '홈 점포 목록 (픽업 API 1)' })
  @Get()
  list(): Promise<PickupStoreListResponseDto> {
    return this.stores.list();
  }

  // :storeId 보다 먼저 둔다 — 아니면 「cards」가 점포 번호로 잡혀 404 다
  // 요청 하나가 점포 20곳의 메뉴를 읽어 DB 연결을 오래 잡는다 — 같은 IP 는 분당 120건까지(확정 아님).
  // 통신사 망은 여러 고객이 IP 하나를 함께 써서 주소 검색(30건)보다 넉넉히 잡는다. 계정 축은 로그인용이라 뺀다
  @ApiOperation({ summary: '홈 점포 카드 (픽업 API 2)' })
  @ApiTooManyRequestsResponse({ description: '같은 IP 의 분당 한도(120건)' })
  @UseGuards(StoreCardsThrottlerGuard)
  @Throttle({ ip: { limit: 120, ttl: 60_000 } })
  @SkipThrottle({ account: true })
  @Get('cards')
  cards(
    @Query() { ids }: PickupStoreCardsQueryDto,
  ): Promise<PickupStoreCardListResponseDto> {
    return this.stores.cards(ids);
  }

  @ApiOperation({ summary: '점포 메인 머리 (픽업 API 4)' })
  @Get(':storeId')
  store(@Param('storeId') storeId: string): Promise<PickupStoreResponseDto> {
    return this.stores.store(idOf(storeId, STORE_NOT_FOUND));
  }

  @ApiOperation({ summary: '점포 메인 메뉴 목록 (픽업 API 5)' })
  @Get(':storeId/menus')
  menus(
    @Param('storeId') storeId: string,
  ): Promise<PickupStoreMenusResponseDto> {
    return this.stores.menus(idOf(storeId, STORE_NOT_FOUND));
  }

  @ApiOperation({ summary: '매장정보 (픽업 API 6)' })
  @Get(':storeId/info')
  info(@Param('storeId') storeId: string): Promise<PickupStoreInfoResponseDto> {
    return this.stores.info(idOf(storeId, STORE_NOT_FOUND));
  }

  @ApiOperation({ summary: '메뉴 상세 (픽업 API 7)' })
  @Get(':storeId/menus/:productId')
  menu(
    @Param('storeId') storeId: string,
    @Param('productId') productId: string,
  ): Promise<PickupMenuDetailResponseDto> {
    return this.stores.menu(
      idOf(storeId, STORE_NOT_FOUND),
      idOf(productId, MENU_NOT_FOUND),
    );
  }
}

/** integer 범위(1..2147483647) 밖이면 DB 에 묻기 전에 404 다. */
function idOf(raw: string, message: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(message);
  return id;
}
