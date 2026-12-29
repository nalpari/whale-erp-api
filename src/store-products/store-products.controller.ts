import {
  Body,
  Controller,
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
import {
  CopyStoreApplyDto,
  SaveStoreApplyDto,
  SaveStoreCategoriesDto,
  SaveStoreProductSettingsDto,
  StoreCategoriesQueryDto,
  StoreProductRowsQueryDto,
  StoreScheduleHistoriesQueryDto,
  StoreScheduleProductsQueryDto,
} from './dto/store-product.dto';
import {
  CopyStoreApplyResponseDto,
  SaveStoreApplyResponseDto,
  StoreApplyResponseDto,
  StoreCategoriesResponseDto,
  StoreProductRowsResponseDto,
  StoreProductStoresResponseDto,
  StoreScheduleHistoriesResponseDto,
  StoreScheduleProductsResponseDto,
} from './dto/store-product.response.dto';
import {
  STORE_NOT_FOUND,
  StoreProductsService,
} from './store-products.service';

/**
 * 점포별 상품 리스트 · 가격 리스트 적용과 점포의 상품 설정. 관리자 웹 기초정보관리 「점포 상품 관리」(`/store-products`)가 쓴다.
 * `:storeId` 보다 구체적인 경로(`stores` 등)는 그 위에 선언한다 — Nest 는 선언 순서로 맞춘다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    '직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · 메뉴 권한 없음 · BP 계정이 다른 BP 의 X-Bp-Code-Id 를 보냄 · 점포 적용을 가맹 역할이 바꿈',
})
@ApiBadRequestResponse({
  description:
    '입력 형식 · 선택할 수 없는 리스트 · 기간 줄끼리 겹침 · 플랫폼 계정이 BP 를 선택하지 않음(X-Bp-Code-Id 누락)',
})
@ApiNotFoundResponse({
  description: '없거나 지운 점포 · 관리 범위 밖 · 본사 점포 · 다른 BP 의 점포',
})
@ApiServiceUnavailableResponse({
  description: '저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
})
@UserTypes('admin')
@Controller('store-products')
export class StoreProductsController {
  constructor(private readonly storeProducts: StoreProductsService) {}

  /** 점포 찾기 — 관리 범위 안 점포, 본사 제외 · 폐점 포함, 직영 먼저 · 이름순. `:storeId` 보다 먼저 선언한다 */
  @Get('stores')
  @MenuPermission('read')
  stores(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<StoreProductStoresResponseDto> {
    return this.storeProducts.stores(user.id, bp);
  }

  /** 점포 적용 — 기본 상품 리스트 하나와 기간 상품 리스트(시작일순), 선택할 수 있는 리스트. */
  @Get(':storeId')
  @MenuPermission('read')
  apply(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
  ): Promise<StoreApplyResponseDto> {
    return this.storeProducts.apply(user.id, bp, storeIdOf(rawId));
  }

  /** 일정 변경 이력 — 일정 줄의 등록 · 수정 · 삭제마다 한 줄(바뀐 뒤 값), 변경 일시 최근순. 가맹 역할 · 폐점 점포도 조회할 수 있다 */
  @Get(':storeId/schedule-histories')
  @MenuPermission('read')
  scheduleHistories(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Query() query: StoreScheduleHistoriesQueryDto,
  ): Promise<StoreScheduleHistoriesResponseDto> {
    return this.storeProducts.scheduleHistories(
      user.id,
      bp,
      storeIdOf(rawId),
      query,
    );
  }

  /** 점포 적용 저장 — 기본 · 기간 줄을 통째로 바꾼다. BP 역할만, 폐점 점포는 409. */
  @Put(':storeId')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '폐점 점포 · 보낸 updatedAt 뒤에 다른 관리자가 저장함',
  })
  saveApply(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Body() body: SaveStoreApplyDto,
  ): Promise<SaveStoreApplyResponseDto> {
    return this.storeProducts.saveApply(user.id, bp, storeIdOf(rawId), body);
  }

  /** 점포 상품 줄 — 그 점포 점포 적용에 있는 상품 리스트의 상품(가격 · 노출 · 품절 · 판매 채널 · 옵션 줄). 가격은 priceDate 에 걸린 줄로. 적용에 없는 리스트는 400 */
  @Get(':storeId/products')
  @MenuPermission('read')
  products(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Query() { productListId, priceDate }: StoreProductRowsQueryDto,
  ): Promise<StoreProductRowsResponseDto> {
    return this.storeProducts.products(
      user.id,
      bp,
      storeIdOf(rawId),
      productListId,
      priceDate,
    );
  }

  /** 일정 줄 하나에 적용되는 상품과 가격(「상품 보기」) — 프로모션은 기간과 관계없이 가격 리스트의 현재 금액. 다른 점포의 줄 · 없는 줄 404, 상품 리스트가 삭제된 줄 400 */
  @Get(':storeId/schedule-products')
  @MenuPermission('read')
  @ApiBadRequestResponse({
    description:
      '입력 형식 · 상품 리스트가 삭제된 일정 줄 · 플랫폼 계정이 BP 를 선택하지 않음(X-Bp-Code-Id 누락)',
  })
  @ApiNotFoundResponse({
    description:
      '없거나 삭제된 점포 · 관리 범위 밖 · 본사 점포 · 다른 BP 의 점포 · 없는 일정 줄 · 다른 점포의 일정 줄',
  })
  scheduleProducts(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Query() { productListScheduleId }: StoreScheduleProductsQueryDto,
  ): Promise<StoreScheduleProductsResponseDto> {
    return this.storeProducts.scheduleProducts(
      user.id,
      bp,
      storeIdOf(rawId),
      productListScheduleId,
    );
  }

  /** 품절 · 판매 채널 저장 — 가맹 역할도 된다. 다른 BP 의 상품 · 그 상품의 옵션이 아님 400, 폐점 점포 409 */
  @Put(':storeId/settings')
  @MenuPermission('update')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: '저장함' })
  @ApiConflictResponse({ description: '폐점 점포' })
  saveSettings(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Body() body: SaveStoreProductSettingsDto,
  ): Promise<void> {
    return this.storeProducts.saveSettings(user.id, bp, storeIdOf(rawId), body);
  }

  /** 카테고리 분류 — 그 상품 리스트의 카테고리 리스트(표준이면 표준 카테고리) 분류와 이 점포의 사용 여부. 적용되지 않은 리스트는 400 */
  @Get(':storeId/categories')
  @MenuPermission('read')
  categories(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Query() { productListId }: StoreCategoriesQueryDto,
  ): Promise<StoreCategoriesResponseDto> {
    return this.storeProducts.categories(
      user.id,
      bp,
      storeIdOf(rawId),
      productListId,
    );
  }

  /** 카테고리 분류 사용 저장 — 가맹 역할도 된다. 분류 · 리스트 검사 400, 폐점 · 매핑 없음 409 */
  @Put(':storeId/categories')
  @MenuPermission('update')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: '저장함' })
  @ApiConflictResponse({
    description: '폐점 점포 · 리스트 매핑이 없어 카테고리 사용을 바꿀 수 없음',
  })
  saveCategories(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Body() body: SaveStoreCategoriesDto,
  ): Promise<void> {
    return this.storeProducts.saveCategories(
      user.id,
      bp,
      storeIdOf(rawId),
      body,
    );
  }

  /** 점포 적용을 다른 점포에 복사 — BP 역할만. 복사할 수 없는 대상 400, 원본 폐점 · 원본 updatedAt 다름 409 */
  @Post(':storeId/copy')
  @MenuPermission('update')
  @HttpCode(HttpStatus.OK)
  @ApiConflictResponse({
    description:
      '원본 점포 폐점 · 보낸 updatedAt 뒤에 다른 관리자가 원본을 저장함',
  })
  copy(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Body() body: CopyStoreApplyDto,
  ): Promise<CopyStoreApplyResponseDto> {
    return this.storeProducts.copy(user.id, bp, storeIdOf(rawId), body);
  }
}

function storeIdOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(STORE_NOT_FOUND);
  return id;
}
