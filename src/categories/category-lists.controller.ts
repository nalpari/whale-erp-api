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
import {
  CATEGORY_LIST_NOT_FOUND,
  CategoryListsService,
} from './category-lists.service';
import {
  CopyCategoryListDto,
  CreateCategoryListDto,
  UpdateCategoryListDto,
} from './dto/category.dto';
import {
  CategoryListChoicesResponseDto,
  CategoryListsResponseDto,
  CategoryTreeResponseDto,
  CreateCategoryListResponseDto,
  SaveCategoryResponseDto,
} from './dto/category.response.dto';
import { ListInUseConflictResponseDto } from '../products/dto/list-in-use.response.dto';

/**
 * 표준 카테고리 트리와 카테고리 리스트. 관리자 웹 기초정보관리 「카테고리 정보 관리」(`/categories`)의 두 탭이 쓴다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    '직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · 메뉴 권한 없음 · BP 계정이 다른 BP 의 X-Bp-Code-Id 를 보냄',
})
@ApiBadRequestResponse({
  description:
    '입력 형식 · 복사할 리스트에 없는 분류 · 플랫폼 계정이 BP 를 선택하지 않음(X-Bp-Code-Id 누락)',
})
@ApiNotFoundResponse({
  description:
    '없는 카테고리 리스트 · 표준 카테고리를 리스트로 다룸 · 없거나 지운 상품 리스트 · 표준 상품 리스트 · 다른 BP 의 것 · 플랫폼 계정이 보낸 X-Bp-Code-Id 의 BP 가 없음',
})
@ApiServiceUnavailableResponse({
  description: '저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
})
@UserTypes('admin')
@Controller('categories/lists')
export class CategoryListsController {
  constructor(private readonly lists: CategoryListsService) {}

  /** 카테고리 리스트 전부 — 탭의 건수와 리스트 선택칸. 최근 등록이 위, 쪽을 나누지 않는다. */
  @Get()
  @MenuPermission('read')
  list(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<CategoryListsResponseDto> {
    return this.lists.list(user.id, bp);
  }

  /** 등록 · 복사 창의 상품 리스트 후보 — 카테고리 리스트가 아직 없는 것만. */
  @Get('choices')
  @MenuPermission('read')
  choices(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<CategoryListChoicesResponseDto> {
    return this.lists.choices(user.id, bp);
  }

  /** 표준 카테고리 — 분류 트리와 모든 단위 상품. */
  @Get('standard')
  @MenuPermission('read')
  standard(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<CategoryTreeResponseDto> {
    return this.lists.standard(user.id, bp);
  }

  /** 카테고리 리스트 하나 — 분류 트리와 그 상품 리스트에 담은 상품. */
  @Get(':id')
  @MenuPermission('read')
  detail(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<CategoryTreeResponseDto> {
    return this.lists.detail(user.id, bp, listIdOf(rawId));
  }

  /** 등록 — 분류 없이 사용 상태로 만든다. */
  @Post()
  @MenuPermission('create')
  @ApiConflictResponse({
    description: '이미 있는 리스트명 · 이미 카테고리 리스트가 있는 상품 리스트',
  })
  create(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: CreateCategoryListDto,
  ): Promise<CreateCategoryListResponseDto> {
    return this.lists.create(user.id, bp, body);
  }

  /**
   * 표준 카테고리 복사 — 분류 구조 · 사용 여부 · 순서 · 배정을 새 카테고리 리스트(사용 상태)로. `categoryIds` 를 보내면
   * 체크한 분류만 복사한다. 새 상품 리스트에 포함하지 않은 상품의 배정은 제외된다.
   */
  // `:id/copies` 보다 먼저 선언해야 한다 — 뒤에 두면 standard 를 ID 로 읽는다
  @Post('standard/copies')
  @MenuPermission('create')
  @ApiConflictResponse({
    description:
      '이미 있는 리스트명 · 이미 카테고리 리스트가 있는 상품 리스트 · 분류 코드를 다 씀',
  })
  copyStandard(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: CopyCategoryListDto,
  ): Promise<CreateCategoryListResponseDto> {
    return this.lists.copyStandard(user.id, bp, body);
  }

  /**
   * 복사 — 분류 구조 · 사용 여부 · 순서 · 배정을 새 리스트(원본 리스트의 사용 여부 그대로)로. `categoryIds` 를 보내면
   * 체크한 분류만 복사한다. 새 상품 리스트에 포함하지 않은 상품의 배정은 제외된다.
   */
  @Post(':id/copies')
  @MenuPermission('create')
  @ApiConflictResponse({
    description:
      '이미 있는 리스트명 · 이미 카테고리 리스트가 있는 상품 리스트 · 분류 코드를 다 씀',
  })
  copy(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: CopyCategoryListDto,
  ): Promise<CreateCategoryListResponseDto> {
    return this.lists.copy(user.id, bp, listIdOf(rawId), body);
  }

  /** 리스트명 · 상태 수정. 상품 리스트는 바꿀 수 없다. */
  @Put(':id')
  @MenuPermission('update')
  @ApiConflictResponse({
    type: ListInUseConflictResponseDto,
    description:
      '미사용으로 바꾸는데 연결된 상품 리스트를 점포 상품 관리에서 쓰는 점포가 있음 — 끝나지 않은 기본 · 기간 줄(`code: LIST_IN_USE_BY_STORES` 와 `stores`) · 이미 있는 리스트명 · 그 사이 다른 관리자가 고침(code 없음)',
  })
  update(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateCategoryListDto,
  ): Promise<SaveCategoryResponseDto> {
    return this.lists.update(user.id, bp, listIdOf(rawId), body);
  }

  /** 삭제 — 지움 표시. 분류 · 배정은 유지돼 점포 상품 관리의 지난 일자에 보이고, 상품 리스트 연결이 풀려 새 카테고리 리스트를 만들 수 있다. 상품 리스트와 상품은 유지된다. */
  @Delete(':id')
  @MenuPermission('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({
    type: ListInUseConflictResponseDto,
    description:
      '연결된 상품 리스트를 점포 상품 관리에서 쓰는 점포가 있음 — 끝나지 않은 기본 · 기간 줄(`code: LIST_IN_USE_BY_STORES` 와 `stores`) · 보낸 updatedAt 뒤에 다른 관리자가 고침(code 없음)',
  })
  remove(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<void> {
    return this.lists.remove(user.id, bp, listIdOf(rawId), updatedAt);
  }
}

function listIdOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(CATEGORY_LIST_NOT_FOUND);
  return id;
}
