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
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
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
import { AttachmentsInterceptor } from '../storage/upload-check';
import {
  CreateProductDto,
  ListProductsQueryDto,
  ScreenUpdatedAtQueryDto,
  UpdateProductDto,
  UpdateProductStoresDto,
} from './dto/product.dto';
import {
  CreateProductResponseDto,
  ProductChoicesResponseDto,
  ProductDetailResponseDto,
  ProductImageResponseDto,
  ProductPageResponseDto,
  UpdateProductResponseDto,
} from './dto/product.response.dto';
import {
  PRODUCT_IMAGE_MAX_BYTES,
  ProductImagesService,
  type ProductImageUpload,
} from './product-images.service';
import { PRODUCT_NOT_FOUND } from './product-parts';
import { ProductsService } from './products.service';

/**
 * 단위 상품. 관리자 웹 기초정보관리 「상품 정보 관리」(`/products`)의 첫 탭 — 경로마다 메뉴 권한(조회 · 등록 · 수정 · 삭제)을 가드가
 * 판정한다. 다루는 BP 는 가드가 X-Bp-Code-Id 로 정한다 — BP 계정은 소속 BP, 플랫폼 계정은 헤더로 고객 BP 를 보내야 한다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description:
    '직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · 메뉴 권한 없음 · BP 계정이 다른 BP 의 X-Bp-Code-Id 를 보냄',
})
@ApiBadRequestResponse({
  description:
    '입력 형식 · 고를 수 없는 카테고리 · 뱃지 · 옵션 · 점포 · 연결 상품 · 플랫폼 계정이 BP 를 고르지 않음(X-Bp-Code-Id 누락)',
})
@ApiNotFoundResponse({
  description:
    '없는 상품 · 다른 BP 의 것 · 플랫폼 계정이 보낸 X-Bp-Code-Id 의 BP 가 없음',
})
@ApiServiceUnavailableResponse({
  description: '저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
})
@UserTypes('admin')
@Controller('products')
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly images: ProductImagesService,
  ) {}

  /** 목록. 최근 등록이 위, 한 쪽 50 · 100건. 세트에 넣을 상품을 찾을 때는 `productType=SINGLE` 로 부른다. */
  @Get()
  @MenuPermission('read')
  list(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: ListProductsQueryDto,
  ): Promise<ProductPageResponseDto> {
    return this.products.list(user.id, bp, query);
  }

  /** 등록 · 수정 화면의 선택지 — 카테고리 · 뱃지 · 옵션 상품 · 점포. */
  @Get('choices')
  @MenuPermission('read')
  choices(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<ProductChoicesResponseDto> {
    return this.products.choices(user.id, bp);
  }

  @Get(':id')
  @MenuPermission('read')
  detail(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<ProductDetailResponseDto> {
    return this.products.detail(user.id, bp, productIdOf(rawId));
  }

  /** 등록. 비활성으로 만들고 상품 코드는 서버가 매긴다(PD+6자리, BP 마다). 이미지는 등록한 뒤 이미지 경로로 올린다. */
  @Post()
  @MenuPermission('create')
  @ApiConflictResponse({
    description: '미사용 카테고리 · 비활성 뱃지나 옵션 상품을 새로 고름',
  })
  create(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() body: CreateProductDto,
  ): Promise<CreateProductResponseDto> {
    return this.products.create(user.id, bp, body);
  }

  /** 수정. 화면 전체를 보낸다 — 빠진 옵션 묶음 · 옵션 · 연결 상품 줄은 지운다. 상태는 상태 경로로 바꾼다. */
  @Put(':id')
  @MenuPermission('update')
  @ApiConflictResponse({
    description:
      '그 사이 다른 관리자가 고침 · 세트에 들어 있는 상품을 세트 상품으로 바꿈 · 미사용 카테고리 · 비활성 뱃지나 옵션 상품을 새로 고름',
  })
  update(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateProductDto,
  ): Promise<UpdateProductResponseDto> {
    return this.products.update(user.id, bp, productIdOf(rawId), body);
  }

  /** 활성 · 비활성. 처음 활성으로 바꾸면 그 뒤로는 지울 수 없다. */
  @Patch(':id/active')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '보낸 updatedAt 뒤에 다른 관리자가 고침',
  })
  changeActive(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: ChangeActiveDto,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<UpdateProductResponseDto> {
    return this.products.changeActive(
      user.id,
      bp,
      productIdOf(rawId),
      body.isActive,
      updatedAt,
    );
  }

  /** 상세의 [대상 점포 설정]. */
  @Put(':id/stores')
  @MenuPermission('update')
  @ApiConflictResponse({ description: '그 사이 다른 관리자가 고침' })
  updateStores(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() body: UpdateProductStoresDto,
  ): Promise<UpdateProductResponseDto> {
    return this.products.updateStores(user.id, bp, productIdOf(rawId), body);
  }

  /** 삭제. 한 번도 활성화하지 않았고 세트에 들어 있지 않은 상품만 — 가격 · 배정 · 이미지까지 실제로 지운다. */
  @Delete(':id')
  @MenuPermission('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({
    description: '활성화한 적이 있음 · 세트 상품에 들어 있음',
  })
  remove(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<void> {
    return this.products.remove(user.id, bp, productIdOf(rawId));
  }

  /** 목록 이미지 올리기 · 바꾸기 — multipart 의 `file` 한 개, JPG · PNG 5MB 이하. 상품의 새 updatedAt 을 함께 준다. */
  @Put(':id/image')
  @MenuPermission('update')
  @UseInterceptors(AttachmentsInterceptor('file', 1, PRODUCT_IMAGE_MAX_BYTES))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiServiceUnavailableResponse({
    description:
      '첨부파일 저장소가 설정되지 않았거나 올리기에 실패함 · 저장이 몰려 시간을 넘김 — 잠시 뒤 다시',
  })
  @ApiConflictResponse({
    description: '보낸 updatedAt 뒤에 다른 관리자가 고침',
  })
  putImage(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @UploadedFiles() files: ProductImageUpload[] | undefined,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<ProductImageResponseDto> {
    return this.images.put(
      user.id,
      bp,
      productIdOf(rawId),
      files?.[0],
      updatedAt,
    );
  }

  /** 목록 이미지 빼기. 이미지가 없으면 그대로다. */
  @Delete(':id/image')
  @MenuPermission('update')
  @ApiConflictResponse({
    description: '보낸 updatedAt 뒤에 다른 관리자가 고침',
  })
  removeImage(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Query() { updatedAt }: ScreenUpdatedAtQueryDto,
  ): Promise<UpdateProductResponseDto> {
    return this.images.remove(user.id, bp, productIdOf(rawId), updatedAt);
  }
}

export function productIdOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(PRODUCT_NOT_FOUND);
  return id;
}
