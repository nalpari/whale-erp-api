import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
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
  SaveStoreApplyDto,
  SaveStoreCategoriesDto,
  SaveStoreProductSettingsDto,
  StoreProductRowsQueryDto,
} from './dto/store-product.dto';
import {
  SaveStoreApplyResponseDto,
  StoreApplyResponseDto,
  StoreCategoriesResponseDto,
  StoreProductRowsResponseDto,
} from './dto/store-product.response.dto';
import {
  STORE_NOT_FOUND,
  StoreProductsService,
} from './store-products.service';

/**
 * 점포별 상품 리스트 · 가격 리스트 적용과 점포의 상품 설정. 관리자 웹 기초정보관리 「점포 상품 관리」(`/store-products`)가 쓴다.
 * `:storeId` 보다 구체적인 경로(`stores` 등)는 그 위에 둔다 — Nest 는 선언 순서로 맞춘다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    '직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · 메뉴 권한 없음 · BP 계정이 다른 BP 의 X-Bp-Code-Id 를 보냄 · 점포 적용을 가맹 역할이 바꿈',
})
@ApiBadRequestResponse({
  description:
    '입력 형식 · 고를 수 없는 리스트 · 기간 줄끼리 겹침 · 플랫폼 계정이 BP 를 고르지 않음(X-Bp-Code-Id 누락)',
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

  /** 점포 적용 — 기본 상품 리스트 하나와 기간 상품 리스트(시작일순), 고를 수 있는 리스트. */
  @Get(':storeId')
  @MenuPermission('read')
  apply(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
  ): Promise<StoreApplyResponseDto> {
    return this.storeProducts.apply(user.id, bp, storeIdOf(rawId));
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

  /** 점포 상품 줄 — 그 점포 점포 적용에 있는 상품 리스트의 상품(가격 · 노출 · 품절 · 판매 채널 · 옵션 줄). 아니면 400 */
  @Get(':storeId/products')
  @MenuPermission('read')
  products(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('storeId') rawId: string,
    @Query() { productListId }: StoreProductRowsQueryDto,
  ): Promise<StoreProductRowsResponseDto> {
    return this.storeProducts.products(
      user.id,
      bp,
      storeIdOf(rawId),
      productListId,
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
    @Query() { productListId }: StoreProductRowsQueryDto,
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
}

function storeIdOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(STORE_NOT_FOUND);
  return id;
}
