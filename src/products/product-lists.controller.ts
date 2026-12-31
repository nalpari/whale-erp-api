import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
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
import { ChangeActiveDto } from '../base-info/base-info.dto';
import { parseRouteId } from '../common/route-id';
import {
  AddProductListProductsDto,
  CopyProductListDto,
  CreateProductListDto,
  ListProductListProductsQueryDto,
  ListProductListsQueryDto,
  UpdateProductListDto,
  UpdateProductListStoresDto,
} from './dto/product-list.dto';
import {
  AddProductListProductsResponseDto,
  CreateProductListResponseDto,
  ProductListDetailResponseDto,
  ProductListPageResponseDto,
  ProductListProductPageResponseDto,
} from './dto/product-list.response.dto';
import { ScreenUpdatedAtQueryDto } from './dto/product.dto';
import { UpdateProductResponseDto } from './dto/product.response.dto';
import {
  PRODUCT_LIST_NOT_FOUND,
  ProductListsService,
} from './product-lists.service';
import { productIdOf } from './products.controller';
import { ListInUseConflictResponseDto } from './dto/list-in-use.response.dto';

/**
 * 상품 리스트. 관리자 웹 기초정보관리 「상품 정보 관리」(`/products`)의 둘째 탭이라 경로를 그 아래에 둔다 — 메뉴 권한은 경로의 첫
 * 마디로 판정하므로 단위 상품과 같은 권한이다. 쓰기는 모두 리스트의 새 updatedAt 을 준다(삭제만 204).
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    '직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · 메뉴 권한 없음 · BP 계정이 다른 BP 의 X-Bp-Code-Id 를 보냄',
})
@ApiBadRequestResponse({
  description:
    '입력 형식 · 고를 수 없는 점포 · 플랫폼 계정이 BP 를 고르지 않음(X-Bp-Code-Id 누락)',
})
@ApiNotFoundResponse({
  description:
    '없거나 지운 상품 리스트 · 표준 상품 리스트 · 없는 상품 · 다른 BP 의 것 · 플랫폼 계정이 보낸 X-Bp-Code-Id 의 BP 가 없음',
})
@ApiServiceUnavailableResponse({
  description: '저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
})
@UserTypes('admin')
@Controller('products/lists')
export class ProductListsController {
  constructor(private readonly lists: ProductListsService) {}

  /** 목록. 최근 등록이 위, 한 쪽 50 · 100건. 표준 상품 리스트는 나오지 않는다. */
  @Get()
  @MenuPermission('read')
  list(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: ListProductListsQueryDto,
  ): Promise<ProductListPageResponseDto> {
    return this.lists.list(user.id, bp, query);
  }

  @Get(':id')
  @MenuPermission('read')
  detail(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<ProductListDetailResponseDto> {
    return this.lists.detail(user.id, bp, listIdOf(rawId));
  }

  /** 담은 상품 쪽 조회 — 줄은 상세의 products 와 같다. 최근에 넣은 것이 위, 한 쪽 10 · 50 · 100건 */
  @Get(':id/products')
  @MenuPermission('read')
  products(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Query() query: ListProductListProductsQueryDto,
  ): Promise<ProductListProductPageResponseDto> {
    return this.lists.products(user.id, bp, listIdOf(rawId), query);
  }

  /** 등록 — 이름만 받아 비활성으로 만든다. 상품과 점포는 상세에서 넣는다. */
  @Post()
  @MenuPermission('create')
  create(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: CreateProductListDto,
  ): Promise<CreateProductListResponseDto> {
    return this.lists.create(user.id, bp, body);
  }

  /**
   * 복사 — 포함한 상품을 같은 순서로 새 상품 리스트(비활성)에 넣는다. `includeStores` 가 true 면 적용 점포도 함께 복사하고, 폐점 ·
   * 삭제한 점포는 제외한다. 카테고리 리스트 · 가격 리스트 · 점포의 판매 일정은 복사하지 않는다. 원본은 변경되지 않는다.
   */
  @Post(':id/copies')
  @MenuPermission('create')
  @ApiBadRequestResponse({
    description:
      '입력 형식 · 플랫폼 계정이 BP 를 선택하지 않음(X-Bp-Code-Id 누락)',
  })
  @ApiNotFoundResponse({
    description:
      '없거나 삭제한 상품 리스트 · 표준 상품 리스트 · 다른 BP 의 것 · 플랫폼 계정이 보낸 X-Bp-Code-Id 의 BP 가 없음',
  })
  copy(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: CopyProductListDto,
  ): Promise<CreateProductListResponseDto> {
    return this.lists.copy(user.id, bp, listIdOf(rawId), body);
  }

  /** 이름 수정. */
  @Put(':id')
  @MenuPermission('update')
  @ApiConflictResponse({ description: '그 사이 다른 관리자가 고침' })
  update(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateProductListDto,
  ): Promise<UpdateProductResponseDto> {
    return this.lists.update(user.id, bp, listIdOf(rawId), body);
  }

  @Patch(':id/active')
  @MenuPermission('update')
  @ApiConflictResponse({
    type: ListInUseConflictResponseDto,
    description:
      '비활성으로 바꾸는데 점포 상품 관리에서 쓰는 점포가 있음 — 폐점 · 삭제하지 않은 점포의 끝나지 않은 기본 · 기간 줄이 이 리스트(`code: LIST_IN_USE_BY_STORES` 와 `stores`). 적용 점포로 넣기만 했거나 끝난 줄뿐이면 막지 않는다 · 보낸 updatedAt 뒤에 다른 관리자가 고침(code 없음)',
  })
  changeActive(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: ChangeActiveDto,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<UpdateProductResponseDto> {
    return this.lists.changeActive(
      user.id,
      bp,
      listIdOf(rawId),
      body.isActive,
      updatedAt,
    );
  }

  /** 상품 일괄 담기 — 이미 담긴 상품은 건너뛴다. 없거나 다른 BP 의 상품이 섞이면 하나도 담지 않는다(404). */
  @Post(':id/products')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '보낸 updatedAt 뒤에 다른 관리자가 고침',
  })
  addProducts(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: AddProductListProductsDto,
  ): Promise<AddProductListProductsResponseDto> {
    return this.lists.addProducts(user.id, bp, listIdOf(rawId), body);
  }

  /** 상품 담기. 이미 담겨 있으면 그대로다. */
  @Put(':id/products/:productId')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '보낸 updatedAt 뒤에 다른 관리자가 고침',
  })
  addProduct(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Param('productId') rawProductId: string,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<UpdateProductResponseDto> {
    return this.lists.addProduct(
      user.id,
      bp,
      listIdOf(rawId),
      productIdOf(rawProductId),
      updatedAt,
    );
  }

  /** 상품 빼기 — 이 리스트의 가격과 카테고리 배정이 함께 빠진다. 담겨 있지 않으면 그대로다. */
  @Delete(':id/products/:productId')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '보낸 updatedAt 뒤에 다른 관리자가 고침',
  })
  removeProduct(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Param('productId') rawProductId: string,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<UpdateProductResponseDto> {
    return this.lists.removeProduct(
      user.id,
      bp,
      listIdOf(rawId),
      productIdOf(rawProductId),
      updatedAt,
    );
  }

  /** 적용 점포 — 전체를 보낸다. 이 리스트로 판매하는 점포(기본 줄 · 끝나지 않은 기간 줄)는 뺄 수 없다. 뺀 점포의 이 리스트 기간 노출은 지우고, 지운 점포의 기본 노출은 표준으로 되돌린다. */
  @Put(':id/stores')
  @MenuPermission('update')
  @ApiConflictResponse({
    type: ListInUseConflictResponseDto,
    description:
      '빼려는 점포가 이 리스트로 판매하고 있음 — 기본 줄이나 끝나지 않은 기간 줄이 이 리스트다(`code: LIST_IN_USE_BY_STORES` 와 그 점포들의 `stores`) · 보낸 updatedAt 뒤에 다른 관리자가 고침(code 없음)',
  })
  updateStores(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateProductListStoresDto,
  ): Promise<UpdateProductResponseDto> {
    return this.lists.updateStores(user.id, bp, listIdOf(rawId), body);
  }

  /** 삭제. 붙은 카테고리 리스트와 가격 리스트도 함께 삭제한다(모두 지움 표시 — 포함한 상품 · 가격 · 분류는 점포 상품 관리의 지난 일자에 보인다). 상품은 유지된다. */
  @Delete(':id')
  @MenuPermission('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({
    type: ListInUseConflictResponseDto,
    description:
      '점포 상품 관리에서 쓰는 점포가 있음 — 폐점 · 삭제하지 않은 점포의 끝나지 않은 기본 · 기간 줄이 이 리스트(`code: LIST_IN_USE_BY_STORES` 와 `stores`). 적용 점포로 넣기만 했거나 끝난 줄뿐이면 막지 않는다',
  })
  remove(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<void> {
    return this.lists.remove(user.id, bp, listIdOf(rawId));
  }
}

function listIdOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
  return id;
}
