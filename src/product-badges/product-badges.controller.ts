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
  CreateProductBadgeDto,
  ListProductBadgesQueryDto,
  UpdateProductBadgeDto,
} from './dto/product-badge.dto';
import {
  CreateProductBadgeResponseDto,
  ProductBadgeConflictResponseDto,
  ProductBadgeDetailResponseDto,
  ProductBadgeListResponseDto,
  UpdateProductBadgeResponseDto,
} from './dto/product-badge.response.dto';
import { ProductBadgesService } from './product-badges.service';

/**
 * 상품 뱃지. 관리자 웹 기초정보관리 「상품 뱃지 관리」(`/product-badges`) — 경로마다 메뉴 권한(조회 · 등록 · 수정 · 삭제)을
 * 가드가 판정한다. 다루는 BP 는 가드가 X-Bp-Code-Id 로 정한다 — BP 계정은 소속 BP, 플랫폼 계정은 헤더로 고객 BP 를 보내야 한다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    '직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · 메뉴 권한 없음 · BP 계정이 다른 BP 의 X-Bp-Code-Id 를 보냄',
})
@ApiBadRequestResponse({
  description: '입력 형식 · 플랫폼 계정이 BP 를 고르지 않음(X-Bp-Code-Id 누락)',
})
@ApiNotFoundResponse({
  description:
    '없거나 지운 상품 뱃지 · 다른 BP 의 것 · 플랫폼 계정이 보낸 X-Bp-Code-Id 의 BP 가 없음',
})
@ApiServiceUnavailableResponse({
  description: '저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
})
@UserTypes('admin')
@Controller('product-badges')
export class ProductBadgesController {
  constructor(private readonly badges: ProductBadgesService) {}

  /** 목록. 최근 등록이 위, 한 쪽 50 · 100건. */
  @Get()
  @MenuPermission('read')
  list(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: ListProductBadgesQueryDto,
  ): Promise<ProductBadgeListResponseDto> {
    return this.badges.list(user.id, bp, query);
  }

  /** 상세 — 수정 팝업 */
  @Get(':id')
  @MenuPermission('read')
  detail(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<ProductBadgeDetailResponseDto> {
    return this.badges.detail(user.id, bp, idOf(rawId));
  }

  /** 등록 */
  @Post()
  @MenuPermission('create')
  @ApiConflictResponse({
    type: ProductBadgeConflictResponseDto,
    description: '명칭이 겹침(`code: PRODUCT_BADGE_NAME_DUPLICATE`)',
  })
  create(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: CreateProductBadgeDto,
  ): Promise<CreateProductBadgeResponseDto> {
    return this.badges.create(user.id, bp, body);
  }

  /** 수정 */
  @Put(':id')
  @MenuPermission('update')
  @ApiConflictResponse({
    type: ProductBadgeConflictResponseDto,
    description:
      '명칭이 겹침(`code: PRODUCT_BADGE_NAME_DUPLICATE`) · 그 사이 다른 관리자가 고침(code 없음)',
  })
  update(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateProductBadgeDto,
  ): Promise<UpdateProductBadgeResponseDto> {
    return this.badges.update(user.id, bp, idOf(rawId), body);
  }

  /** 목록 줄 스위치로 활성 · 비활성 */
  @Patch(':id/active')
  @MenuPermission('update')
  changeActive(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: ChangeActiveDto,
  ): Promise<UpdateProductBadgeResponseDto> {
    return this.badges.changeActive(user.id, bp, idOf(rawId), body.isActive);
  }

  /** 삭제(지움 표시) */
  @Delete(':id')
  @MenuPermission('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: '뱃지를 단 상품이 있음' })
  remove(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<void> {
    return this.badges.remove(user.id, bp, idOf(rawId));
  }
}

function idOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException('상품 뱃지를 찾을 수 없습니다');
  return id;
}
