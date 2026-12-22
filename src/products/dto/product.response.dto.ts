import { ApiProperty } from '@nestjs/swagger';
import {
  PriceListType,
  ProductImageFileType,
  ProductTaxType,
  ProductType,
} from '@prisma/client';
import { PROMOTION_STATUSES, type PromotionStatus } from '../product-rules';

/** 상품이 배정된 분류 하나 */
export class ProductCategoryDto {
  categoryId: number;
  /** 1단계 분류명 — 1단계에 바로 배정했으면 그 이름 */
  parentName: string;
  /** 2단계 분류명 — 1단계에 바로 배정했으면 null */
  childName: string | null;
  /** 쓰는 분류인가 — 그 분류나 상위 분류가 미사용이면 false. 쓰는 분류가 하나도 없으면 미배정이다 */
  isUsed: boolean;
}

/** 탭에 붙는 건수 — 검색 조건과 상관없이 BP 전체에서 센다 */
export class ProductTabCountsDto {
  /** 단위 상품 */
  products: number;
  /** 상품 리스트(표준 상품 리스트는 세지 않는다) */
  productLists: number;
}

export class ProductItemDto {
  productId: number;
  /** 상품 코드 @example PD000001 */
  productCode: string;
  @ApiProperty({ enum: ProductType, enumName: 'ProductType' })
  productType: ProductType;
  name: string;
  /** 표준가격(원) */
  standardPriceAmount: number;
  isActive: boolean;
  /** 표준 카테고리의 배정 — 쓰는 분류가 앞 */
  categories: ProductCategoryDto[];
  /** 미배정 — 배정이 없거나 모두 미사용 분류다 */
  isUnassigned: boolean;
  /** 담긴 상품 리스트 수(표준 상품 리스트는 세지 않는다) */
  productListCount: number;
  /** 옵션 묶음 수(세트 공통 · 연결 상품별 포함) — 세트에 넣을 때 「옵션 묶음 N개」 */
  optionSetCount: number;
  /** 목록 이미지의 줄인 사본 주소(5분) — 이미지가 없거나 저장소가 없으면 null */
  thumbnailUrl: string | null;
  /** productListId 로 고른 상품 리스트에 담겨 있는가 — productListId 를 보낼 때만 있다 */
  isInProductList?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export class ProductPageResponseDto {
  items: ProductItemDto[];
  /** 조건에 맞는 전체 건수 */
  total: number;
  counts: ProductTabCountsDto;
}

export class ProductCategoryChoiceChildDto {
  categoryId: number;
  name: string;
  /** false 면 새로 고를 수 없다 */
  isActive: boolean;
}

export class ProductCategoryChoiceDto extends ProductCategoryChoiceChildDto {
  /** 2단계 — 하나라도 있으면 1단계에는 바로 배정할 수 없다 */
  children: ProductCategoryChoiceChildDto[];
}

export class ProductBadgeChoiceDto {
  productBadgeId: number;
  name: string;
  /** @example #00875f */
  color: string;
}

export class ProductOptionChoiceDto {
  optionProductId: number;
  optionProductCode: string;
  name: string;
  /** 기본 추가 가격(원) */
  extraPriceAmount: number;
  /** 즐겨찾기 순서 1~10 — 즐겨찾기가 아니면 null */
  favoriteOrder: number | null;
}

/** 고를 수 있는 점포 — 본사 · 폐점 점포는 없다 */
export class ProductStoreChoiceDto {
  storeId: number;
  /** @example ST000001 */
  storeCode: string;
  name: string;
  /** 공통코드 STORE_TYPE */
  storeTypeCode: string;
}

/** 등록 · 수정 화면과 점포 고르기의 선택지. 이 메뉴의 조회 권한만으로 받는다 */
export class ProductChoicesResponseDto {
  /** 표준 카테고리의 분류 — 노출 순서 */
  categories: ProductCategoryChoiceDto[];
  /** 활성 뱃지 — 등록한 순서 */
  badges: ProductBadgeChoiceDto[];
  /** 활성 옵션 상품 — 이름 순서 */
  optionProducts: ProductOptionChoiceDto[];
  stores: ProductStoreChoiceDto[];
}

export class ProductImageDto {
  productImageFileId: number;
  fileName: string;
  @ApiProperty({ enum: ProductImageFileType, enumName: 'ProductImageFileType' })
  fileType: ProductImageFileType;
  sizeBytes: number;
  /** 원본 주소(5분) — 저장소가 없으면 null */
  url: string | null;
}

export class ProductBadgeDto extends ProductBadgeChoiceDto {
  /** false 면 뺄 수만 있다 */
  isActive: boolean;
}

export class ProductOptionDto {
  productOptionId: number;
  optionProductId: number;
  optionProductCode: string;
  name: string;
  /** 이 상품의 추가 가격(원) */
  extraPriceAmount: number;
  /** 옵션 상품의 기본 추가 가격(원) — 「기본 N원」 */
  baseExtraPriceAmount: number;
  /** 이 상품에서 추가 가격을 따로 바꿨는가 — false 면 옵션 상품의 가격을 바꿀 때 함께 바뀐다 */
  isPriceOverridden: boolean;
  /** null 이면 수량 선택 없음 */
  maxQuantity: number | null;
  defaultQuantity: number | null;
  isDefault: boolean;
  /** 이 상품에서 쓰는가 */
  isActive: boolean;
  /** 옵션 상품 자체가 활성인가 — false 면 주문 화면에 보이지 않는다 */
  isOptionProductActive: boolean;
}

export class ProductOptionSetDto {
  productOptionSetId: number;
  name: string;
  isRequired: boolean;
  isMultiple: boolean;
  isActive: boolean;
  /** 노출 순서 */
  options: ProductOptionDto[];
}

export class ProductComponentDto {
  productComponentId: number;
  componentProductId: number;
  productCode: string;
  name: string;
  isActive: boolean;
  optionSets: ProductOptionSetDto[];
}

export class ProductStoreDto extends ProductStoreChoiceDto {
  /** 공통코드 STORE_STATUS — CLOSED 면 조회만 */
  storeStatusCode: string;
}

/** 상품이 담긴 상품 리스트 — 표준 상품 리스트는 없다 */
export class ProductInListDto {
  productListId: number;
  name: string;
  isActive: boolean;
}

/** 상품이 담긴 상품 리스트의 카테고리 리스트와 그 안의 배정 */
export class ProductInCategoryListDto {
  categoryListId: number;
  name: string;
  productListId: number;
  /** 비어 있으면 그 리스트에서 미배정 */
  categories: ProductCategoryDto[];
}

/** 상품이 담긴 상품 리스트(표준 포함)에 붙은 가격 리스트와 이 상품의 가격 */
export class ProductInPriceListDto {
  priceListId: number;
  /** 이 가격 리스트가 붙은 상품 리스트 — 표준 상품 리스트이면 productLists 에 없다 */
  productListId: number;
  name: string;
  @ApiProperty({ enum: PriceListType, enumName: 'PriceListType' })
  priceListType: PriceListType;
  /** 프로모션 기간 YYYY-MM-DD — 일반은 null */
  startDate: string | null;
  endDate: string | null;
  /** 프로모션 상태 — SCHEDULED 대기 · ONGOING 진행 중 · ENDED 종료. 일반은 null */
  @ApiProperty({
    enum: PROMOTION_STATUSES,
    enumName: 'PromotionStatus',
    nullable: true,
  })
  promotionStatus: PromotionStatus | null;
  /** 이 상품의 기본 가격(원) — 빈 칸이면 null */
  basePriceAmount: number | null;
}

export class ProductDetailResponseDto {
  productId: number;
  productCode: string;
  @ApiProperty({ enum: ProductType, enumName: 'ProductType' })
  productType: ProductType;
  name: string;
  nameEn: string | null;
  nameJa: string | null;
  nameZhHans: string | null;
  nameZhHant: string | null;
  /** 상품소개 — 없으면 null */
  description: string | null;
  @ApiProperty({ enum: ProductTaxType, enumName: 'ProductTaxType' })
  taxType: ProductTaxType;
  standardPriceAmount: number;
  isActive: boolean;
  image: ProductImageDto | null;
  /** 표준 카테고리의 배정 */
  categories: ProductCategoryDto[];
  isUnassigned: boolean;
  badges: ProductBadgeDto[];
  /** 세트 구성 — 연결한 순서. 같은 상품이 여럿이면 「아메리카노 1 · 2」는 화면이 붙인다 */
  components: ProductComponentDto[];
  /** 단일 상품의 옵션 묶음, 세트 상품이면 「세트 공통」 */
  optionSets: ProductOptionSetDto[];
  isAllStores: boolean;
  /** 고른 점포 — 전체면 빈 목록 */
  stores: ProductStoreDto[];
  productLists: ProductInListDto[];
  categoryLists: ProductInCategoryListDto[];
  priceLists: ProductInPriceListDto[];
  /** 처음 활성으로 바꾼 일시 — 있으면 지울 수 없다 */
  firstActivatedAt: Date | null;
  /** 이 상품을 넣은 세트 상품 수 — 있으면 지울 수도 세트로 바꿀 수도 없다 */
  setProductCount: number;
  /** 지울 수 있는가 — 한 번도 활성화하지 않았고 세트에 들어 있지 않다 */
  isDeletable: boolean;
  createdAt: Date;
  createdByName: string | null;
  updatedAt: Date;
  updatedByName: string | null;
}

/** 새 묶음 · 연결 줄을 보냈으면 다시 저장하기 전에 상세를 다시 받는다 — ID 없이 또 보내면 지웠다 새로 만든다 */
export class CreateProductResponseDto {
  productId: number;
  productCode: string;
  updatedAt: Date;
}

/**
 * 저장한 뒤의 값. 화면이 가진 updatedAt 을 보낸 저장이면 이 값을 다음 저장에 이어 쓴다. 보내지 않았으면 이어 쓰지 말고 상세를
 * 다시 받는다 — 그사이 다른 관리자가 고친 것을 모르고 덮게 된다. 새 묶음 · 연결 줄을 보낸 저장 뒤에도 다시 받아야 그 ID 를 안다.
 */
export class UpdateProductResponseDto {
  updatedAt: Date;
}

export class ProductImageResponseDto extends UpdateProductResponseDto {
  image: ProductImageDto;
}
