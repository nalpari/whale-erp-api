export class OptionProductItemDto {
  optionProductId: number;
  /** 옵션 코드 @example OP000001 */
  optionProductCode: string;
  name: string;
  /** 추가 가격(원) */
  extraPriceAmount: number;
  isActive: boolean;
  isFavorite: boolean;
  /** 쓰는 단위 상품 수 — 단위 상품 API 가 아직 없어 지금은 늘 0 */
  productCount: number;
  updatedAt: Date;
}

/** 숫자 카드 — 검색 조건과 상관없이 BP 전체에서 센 값 */
export class OptionProductCountsDto {
  all: number;
  active: number;
  inactive: number;
  /** 어느 상품에도 안 쓰는 옵션 — 단위 상품 API 가 아직 없어 지금은 all 과 같다 */
  unused: number;
}

export class OptionProductListResponseDto {
  items: OptionProductItemDto[];
  /** 조건에 맞는 전체 건수 */
  total: number;
  counts: OptionProductCountsDto;
}

/** 이 옵션을 쓰는 옵션 SET 한 줄 */
export class OptionProductUsageDto {
  productId: number;
  productName: string;
  /** 옵션 SET 이름 */
  optionSetName: string;
}

export class OptionProductDetailResponseDto extends OptionProductItemDto {
  createdAt: Date;
  /** 즐겨찾기 순서 1~10 — 즐겨찾기가 아니면 null */
  favoriteOrder: number | null;
  /** 쓰는 단위 상품 — 단위 상품 API 가 아직 없어 지금은 늘 빈 목록 */
  usages: OptionProductUsageDto[];
  /** 지울 수 있는가 — 쓰는 단위 상품이 있으면 false. 지금은 늘 true */
  isDeletable: boolean;
}

/** 이름이 겹치는 옵션 상품 — 「열기 ›」로 그 옵션의 수정 팝업을 연다 */
export class OptionProductDuplicateDto {
  optionProductId: number;
  optionProductCode: string;
  name: string;
  isActive: boolean;
}

export class OptionProductNameAvailabilityResponseDto {
  available: boolean;
  /** 겹치는 옵션 상품 — 없으면 null */
  duplicate: OptionProductDuplicateDto | null;
}

/** 저장하지 못한 409. `code` · `duplicate` 는 이름이 겹쳤을 때만 있다 — 즐겨찾기가 찼거나 그 사이 고쳐졌으면 `message` 뿐이다 */
export class OptionProductConflictResponseDto {
  statusCode: number;
  error: string;
  /** @example 이미 있는 옵션 상품명입니다(OP000001). */
  message: string;
  /** 이름이 겹쳤을 때만 @example OPTION_PRODUCT_NAME_DUPLICATED */
  code?: string;
  /** 겹친 옵션 상품 — 이름이 겹쳤을 때만 */
  duplicate?: OptionProductDuplicateDto;
}

export class CreateOptionProductResponseDto {
  optionProductId: number;
  optionProductCode: string;
  /** 즐겨찾기에 넣었으면 그 순서, 아니면 null */
  favoriteOrder: number | null;
}

/** 수정 · 상태 변경 뒤의 값 */
export class UpdateOptionProductResponseDto {
  updatedAt: Date;
}

export class FavoriteOptionProductDto {
  optionProductId: number;
  optionProductCode: string;
  name: string;
  extraPriceAmount: number;
}

/** 즐겨찾기 — 순서대로, 10개까지 */
export class FavoriteOptionProductListResponseDto {
  items: FavoriteOptionProductDto[];
  total: number;
}
