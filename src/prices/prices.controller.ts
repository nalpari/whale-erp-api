import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import {
  MenuPermission,
  TargetBp,
  type TargetBpContext,
} from '../auth/menu-permission.guard';
import { parseRouteId } from '../common/route-id';
import { ScreenUpdatedAtQueryDto } from '../products/dto/product.dto';
import { PRODUCT_LIST_NOT_FOUND } from '../products/product-lists.service';
import {
  CreatePriceListDto,
  ListPriceHistoriesQueryDto,
  ListPriceListsQueryDto,
  SavePriceItemsDto,
  SavePricePeriodDto,
} from './dto/price.dto';
import {
  CreatePriceListResponseDto,
  PriceChoicesResponseDto,
  PriceHistoryPageResponseDto,
  PriceListDetailResponseDto,
  PriceListPageResponseDto,
  PriceTableResponseDto,
  SavePriceListResponseDto,
} from './dto/price.response.dto';
import { PriceHistoriesService } from './price-histories.service';
import { PRICE_LIST_NOT_FOUND, PricesService } from './prices.service';
import { ListInUseConflictResponseDto } from '../products/dto/list-in-use.response.dto';

/**
 * 일반 · 프로모션 가격 리스트와 가격 변경 이력. 관리자 웹 기초정보관리 「가격 정보 관리」(`/prices`)의 세 탭이 쓴다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    '직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · 메뉴 권한 없음 · BP 계정이 다른 BP 의 X-Bp-Code-Id 를 보냄',
})
@ApiBadRequestResponse({
  description:
    '입력 형식 · 유형에 맞지 않는 값(일반에 기간 · 기준가격 · 부가서비스별 가격, 표준 상품 리스트에 일반) · 플랫폼 계정이 BP 를 고르지 않음(X-Bp-Code-Id 누락)',
})
@ApiNotFoundResponse({
  description:
    '없거나 지운 가격 리스트 · 상품 리스트 · 다른 BP 의 것 · 플랫폼 계정이 보낸 X-Bp-Code-Id 의 BP 가 없음',
})
@ApiServiceUnavailableResponse({
  description: '저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
})
@UserTypes('admin')
@Controller('prices')
export class PricesController {
  constructor(
    private readonly prices: PricesService,
    private readonly priceHistories: PriceHistoriesService,
  ) {}

  /** 목록 — 탭(유형)마다 부른다. 최근 등록이 위, 한 쪽 50 · 100건. */
  @Get()
  @MenuPermission('read')
  list(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: ListPriceListsQueryDto,
  ): Promise<PriceListPageResponseDto> {
    return this.prices.list(user.id, bp, query);
  }

  /** 선택칸 — 등록 · 목록 필터의 상품 리스트와 이력 필터의 가격 리스트. */
  @Get('choices')
  @MenuPermission('read')
  choices(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<PriceChoicesResponseDto> {
    return this.prices.choices(user.id, bp);
  }

  /** 등록 화면의 가격 표 — 고른 상품 리스트의 상품과 기준가격으로 고를 일반 가격 리스트. */
  @Get('choices/:productListId')
  @MenuPermission('read')
  table(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('productListId') rawId: string,
  ): Promise<PriceTableResponseDto> {
    return this.prices.table(user.id, bp, idOf(rawId, PRODUCT_LIST_NOT_FOUND));
  }

  /** 가격 변경 이력 — 바꾼 칸 하나가 한 줄. 최근 것이 위, 한 쪽 50 · 100건. */
  @Get('histories')
  @MenuPermission('read')
  histories(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: ListPriceHistoriesQueryDto,
  ): Promise<PriceHistoryPageResponseDto> {
    return this.priceHistories.list(user.id, bp, query);
  }

  @Get(':id')
  @MenuPermission('read')
  detail(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<PriceListDetailResponseDto> {
    return this.prices.detail(user.id, bp, idOf(rawId));
  }

  /** 등록 — 이름 · 유형 · 상품 리스트 · (프로모션) 기간 · 기준가격 · 가격을 한 번에. */
  @Post()
  @MenuPermission('create')
  @ApiConflictResponse({
    description:
      '상품 리스트에 담겨 있지 않은 상품 · 쓸 수 없는 기준 가격 리스트',
  })
  create(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: CreatePriceListDto,
  ): Promise<CreatePriceListResponseDto> {
    return this.prices.create(user.id, bp, body);
  }

  /** 가격 저장 — 바꾼 상품과 (프로모션) 기준가격. 고른 점포에 바로 적용되고 바뀐 칸마다 이력이 남는다. */
  @Put(':id/items')
  @MenuPermission('update')
  @ApiConflictResponse({
    description:
      '그 사이 다른 관리자가 고침 · 기간이 끝난 프로모션 · 상품 리스트에 담겨 있지 않은 상품 · 쓸 수 없는 기준 가격 리스트',
  })
  saveItems(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: SavePriceItemsDto,
  ): Promise<SavePriceListResponseDto> {
    return this.prices.saveItems(user.id, bp, idOf(rawId), body);
  }

  /** 프로모션 기간 저장. 종료일을 지난 날로 저장하면 곧바로 종료되어 다시 고칠 수 없다. */
  @Put(':id/period')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '그 사이 다른 관리자가 고침 · 기간이 끝난 프로모션',
  })
  savePeriod(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: SavePricePeriodDto,
  ): Promise<SavePriceListResponseDto> {
    return this.prices.savePeriod(user.id, bp, idOf(rawId), body);
  }

  /** 삭제 — 고른 점포의 선택이 풀려 다음 순위 가격이 적용된다. 변경 이력은 남는다. */
  @Delete(':id')
  @MenuPermission('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({
    type: ListInUseConflictResponseDto,
    description:
      '기본 줄이나 끝나지 않은 기간 줄로 선택한 점포가 있음(`code: LIST_IN_USE_BY_STORES` 와 `stores`) · 보낸 updatedAt 뒤에 다른 관리자가 고침(code 없음)',
  })
  remove(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<void> {
    return this.prices.remove(user.id, bp, idOf(rawId), updatedAt);
  }
}

function idOf(raw: string, notFound = PRICE_LIST_NOT_FOUND): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(notFound);
  return id;
}
