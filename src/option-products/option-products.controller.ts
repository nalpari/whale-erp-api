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
  CreateOptionProductDto,
  ListOptionProductsQueryDto,
  OptionProductNameQueryDto,
  ReorderFavoritesDto,
  UpdateOptionProductDto,
} from './dto/option-product.dto';
import {
  CreateOptionProductResponseDto,
  FavoriteOptionProductListResponseDto,
  OptionProductDetailResponseDto,
  OptionProductListResponseDto,
  OptionProductNameAvailabilityResponseDto,
  OptionProductConflictResponseDto,
  UpdateOptionProductResponseDto,
} from './dto/option-product.response.dto';
import { OptionProductsService } from './option-products.service';

/**
 * 옵션 상품. 관리자 웹 기초정보관리 「옵션 상품 관리」(`/option-products`) — 경로마다 메뉴 권한(조회 · 등록 · 수정 · 삭제)을
 * 가드가 판정한다. 즐겨찾기를 넣고 빼고 순서를 바꾸는 것은 BP 공통 설정을 고치는 일이라 수정 권한이다. 다루는 BP 는 가드가
 * X-Bp-Code-Id 로 정한다 — BP 계정은 소속 BP, 플랫폼 계정은 헤더로 고객 BP 를 보내야 한다.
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
    '없거나 지운 옵션 상품 · 다른 BP 의 것 · 플랫폼 계정이 보낸 X-Bp-Code-Id 의 BP 가 없음',
})
@ApiServiceUnavailableResponse({
  description: '저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
})
@UserTypes('admin')
@Controller('option-products')
export class OptionProductsController {
  constructor(private readonly optionProducts: OptionProductsService) {}

  /** 목록. 옵션 코드 내림차순(최근 등록이 위), 한 쪽 50 · 100건. `counts` 는 검색 조건과 상관없이 BP 전체에서 센다. */
  @Get()
  @MenuPermission('read')
  list(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: ListOptionProductsQueryDto,
  ): Promise<OptionProductListResponseDto> {
    return this.optionProducts.list(user.id, bp, query);
  }

  /** 즐겨찾기 — 순서대로 10개까지. BP 공통이다. */
  @Get('favorites')
  @MenuPermission('read')
  favorites(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<FavoriteOptionProductListResponseDto> {
    return this.optionProducts.favorites(user.id, bp);
  }

  /** 즐겨찾기 순서 바꾸기 — 지금 즐겨찾기 전부의 ID 를 새 순서로 보낸다. */
  @Put('favorites')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '보낸 ID 가 지금 즐겨찾기와 다름(그사이 넣거나 뺌)',
  })
  reorderFavorites(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: ReorderFavoritesDto,
  ): Promise<FavoriteOptionProductListResponseDto> {
    return this.optionProducts.reorderFavorites(
      user.id,
      bp,
      body.optionProductIds,
    );
  }

  /** 이름 중복 확인 — 공백 · 대소문자를 빼고 같은 옵션이 있으면 그 옵션을 준다(비활성 포함). 고치는 중인 옵션을 빼지 않으므로, 수정 화면에서 쓰면 `duplicate.optionProductId` 가 자기 것인지 본다. */
  @Get('name-availability')
  @MenuPermission('read')
  nameAvailability(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: OptionProductNameQueryDto,
  ): Promise<OptionProductNameAvailabilityResponseDto> {
    return this.optionProducts.nameAvailability(user.id, bp, query.name);
  }

  /** 상세 — 수정 팝업 */
  @Get(':id')
  @MenuPermission('read')
  detail(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<OptionProductDetailResponseDto> {
    return this.optionProducts.detail(user.id, bp, idOf(rawId));
  }

  /** 등록. 옵션 코드는 서버가 매긴다(OP+6자리, BP 마다). */
  @Post()
  @MenuPermission('create')
  @ApiConflictResponse({
    type: OptionProductConflictResponseDto,
    description:
      '이름이 겹침(`code: OPTION_PRODUCT_NAME_DUPLICATED` 와 겹친 옵션 `duplicate`) · 즐겨찾기 10개가 참(code 없음)',
  })
  create(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: CreateOptionProductDto,
  ): Promise<CreateOptionProductResponseDto> {
    return this.optionProducts.create(user.id, bp, body);
  }

  /** 수정. 비활성으로 바꾸면 즐겨찾기에서도 빠진다. 추가 가격을 바꾸면 이 옵션을 쓰는 단위 상품 가운데 가격을 따로 바꾸지 않은 줄에도 반영한다. */
  @Put(':id')
  @MenuPermission('update')
  @ApiConflictResponse({
    type: OptionProductConflictResponseDto,
    description:
      '이름이 겹침(`code: OPTION_PRODUCT_NAME_DUPLICATED`) · 그 사이 다른 관리자가 고침(code 없음)',
  })
  update(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateOptionProductDto,
  ): Promise<UpdateOptionProductResponseDto> {
    return this.optionProducts.update(user.id, bp, idOf(rawId), body);
  }

  /** 목록 줄 스위치로 활성 · 비활성. 비활성이면 즐겨찾기에서도 빠진다. */
  @Patch(':id/active')
  @MenuPermission('update')
  changeActive(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: ChangeActiveDto,
  ): Promise<UpdateOptionProductResponseDto> {
    return this.optionProducts.changeActive(
      user.id,
      bp,
      idOf(rawId),
      body.isActive,
    );
  }

  /** 삭제(지움 표시). 즐겨찾기에서도 빠진다. */
  @Delete(':id')
  @MenuPermission('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: '쓰는 단위 상품이 있음' })
  remove(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<void> {
    return this.optionProducts.remove(user.id, bp, idOf(rawId));
  }

  /** 즐겨찾기에 넣기 — 맨 뒤. 이미 있으면 그대로다. */
  @Put(':id/favorite')
  @MenuPermission('update')
  @ApiConflictResponse({ description: '비활성 옵션 · 즐겨찾기 10개가 참' })
  addFavorite(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<FavoriteOptionProductListResponseDto> {
    return this.optionProducts.addFavorite(user.id, bp, idOf(rawId));
  }

  /** 즐겨찾기에서 빼기 — 뒤 번호를 당긴다. 즐겨찾기가 아니면 그대로다. */
  @Delete(':id/favorite')
  @MenuPermission('update')
  removeFavorite(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<FavoriteOptionProductListResponseDto> {
    return this.optionProducts.removeFavorite(user.id, bp, idOf(rawId));
  }
}

function idOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException('옵션 상품을 찾을 수 없습니다');
  return id;
}
