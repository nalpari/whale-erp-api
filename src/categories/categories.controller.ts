import {
  Body,
  Controller,
  Delete,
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
import { CATEGORY_NOT_FOUND, CategoriesService } from './categories.service';
import {
  CreateCategoryDto,
  ReorderCategoriesDto,
  UpdateCategoryDto,
  UpdateCategoryProductsDto,
} from './dto/category.dto';
import {
  CreateCategoryResponseDto,
  SaveCategoryResponseDto,
} from './dto/category.response.dto';

/**
 * 분류와 상품 배정 — 표준 카테고리와 카테고리 리스트가 같이 쓴다. updatedAt 은 분류가 아니라 트리의 것이다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    '직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · 메뉴 권한 없음 · BP 계정이 다른 BP 의 X-Bp-Code-Id 를 보냄',
})
@ApiBadRequestResponse({
  description:
    '입력 형식 · 상위 분류로 선택할 수 없는 분류 · 배정할 수 없는 상품 · 플랫폼 계정이 BP 를 선택하지 않음(X-Bp-Code-Id 누락)',
})
@ApiNotFoundResponse({
  description:
    '없는 분류 · 없는 카테고리 리스트 · 다른 BP 의 것 · 플랫폼 계정이 보낸 X-Bp-Code-Id 의 BP 가 없음',
})
@ApiServiceUnavailableResponse({
  description: '저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
})
@UserTypes('admin')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  /** 분류 추가 — 사용 상태로 형제 맨 아래에 붙는다. */
  @Post()
  @MenuPermission('create')
  @ApiConflictResponse({
    description:
      '상위 분류에 직접 배정한 상품이 있음 · 분류 코드를 다 씀 · 그 사이 다른 관리자가 고침',
  })
  create(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: CreateCategoryDto,
  ): Promise<CreateCategoryResponseDto> {
    return this.categories.create(user.id, bp, body);
  }

  /** 형제 분류의 순서. 1단계를 옮기면 하위 분류가 함께 간다. */
  @Put('order')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '형제 분류의 구성이 다름 · 그 사이 다른 관리자가 고침',
  })
  reorder(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: ReorderCategoriesDto,
  ): Promise<SaveCategoryResponseDto> {
    return this.categories.reorder(user.id, bp, body);
  }

  /** 분류명 · 상태 수정. */
  @Put(':id')
  @MenuPermission('update')
  @ApiConflictResponse({ description: '그 사이 다른 관리자가 고침' })
  update(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateCategoryDto,
  ): Promise<SaveCategoryResponseDto> {
    return this.categories.update(user.id, bp, categoryIdOf(rawId), body);
  }

  /** 배정 상품 — 남길 전부를 순서대로 보낸다. 배정 · 빼기 · 모두 빼기 · 순서 · 등록순이 모두 이 경로다. */
  @Put(':id/products')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '2단계가 있는 1단계에 배정 · 그 사이 다른 관리자가 고침',
  })
  updateProducts(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateCategoryProductsDto,
  ): Promise<SaveCategoryResponseDto> {
    return this.categories.updateProducts(
      user.id,
      bp,
      categoryIdOf(rawId),
      body,
    );
  }

  /** 삭제 — 하위 분류와 배정까지 실제로 지운다. 상품은 남는다. */
  @Delete(':id')
  @MenuPermission('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({
    description: '보낸 updatedAt 뒤에 다른 관리자가 고침',
  })
  remove(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<void> {
    return this.categories.remove(user.id, bp, categoryIdOf(rawId), updatedAt);
  }
}

function categoryIdOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(CATEGORY_NOT_FOUND);
  return id;
}
