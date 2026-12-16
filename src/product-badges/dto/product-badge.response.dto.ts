export class ProductBadgeItemDto {
  productBadgeId: number;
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

/** 저장하지 못한 409. `code` 는 명칭이 겹쳤을 때만 있다 — 그 사이 다른 관리자가 고쳤으면 `message` 뿐이다 */
export class ProductBadgeConflictResponseDto {
  statusCode: number;
  error: string;
  /** @example 이미 있는 명칭입니다(NEW). */
  message: string;
  /** 명칭이 겹쳤을 때만 @example PRODUCT_BADGE_NAME_DUPLICATE */
  code?: string;
}

export class CreateProductBadgeResponseDto {
  productBadgeId: number;
}

/** 수정 · 상태 변경 뒤의 값 */
export class UpdateProductBadgeResponseDto {
  updatedAt: Date;
}
