import { ApiProperty } from '@nestjs/swagger';
import { ProductBadgeClass } from '@prisma/client';

export class ProductBadgeItemDto {
  productBadgeId: number;
  @ApiProperty({ enum: ProductBadgeClass, enumName: 'ProductBadgeClass' })
  badgeClass: ProductBadgeClass;
  name: string;
  /** 색상 — `#rrggbb` 소문자 @example #00875f */
  color: string;
  isActive: boolean;
  updatedAt: Date;
}

export class ProductBadgeListResponseDto {
  items: ProductBadgeItemDto[];
  /** 조건에 맞는 전체 건수 */
  total: number;
}

export class ProductBadgeDetailResponseDto extends ProductBadgeItemDto {
  createdAt: Date;
  /** 지울 수 있는가 — 뱃지를 단 상품이 있으면 false. 단위 상품 API 가 아직 없어 지금은 늘 true */
  isDeletable: boolean;
}

export class CreateProductBadgeResponseDto {
  productBadgeId: number;
}

/** 수정 · 상태 변경 뒤의 값 */
export class UpdateProductBadgeResponseDto {
  updatedAt: Date;
}
