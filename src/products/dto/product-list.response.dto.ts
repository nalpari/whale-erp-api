import { ApiProperty } from '@nestjs/swagger';
import { PriceListType } from '@prisma/client';
import { PROMOTION_STATUSES, type PromotionStatus } from '../product-rules';
import {
  ProductCategoryDto,
  ProductStoreDto,
  ProductTabCountsDto,
} from './product.response.dto';
import { InUseStoreDto } from './list-in-use.response.dto';

export class CategoryListRefDto {
  categoryListId: number;
  name: string;
}

export class ProductListItemDto {
  productListId: number;
  name: string;
  isActive: boolean;
  /** 담은 상품 수 */
  productCount: number;
  /** 붙은 카테고리 리스트 — 없으면 null */
  categoryList: CategoryListRefDto | null;
  /** 붙은 일반 가격 리스트 수 */
  generalPriceListCount: number;
  /** 붙은 프로모션 가격 리스트 수 */
  promotionPriceListCount: number;
  /** 적용 점포 수 — 폐점한 점포도 센다 */
  storeCount: number;
  updatedAt: Date;
  updatedByName: string | null;
}

export class ProductListPageResponseDto {
  items: ProductListItemDto[];
  /** 조건에 맞는 전체 건수 — 표준 상품 리스트는 나오지 않는다 */
  total: number;
  counts: ProductTabCountsDto;
}

/** 담은 상품 한 줄 */
export class ProductInProductListDto {
  productId: number;
  productCode: string;
  name: string;
  standardPriceAmount: number;
  isActive: boolean;
  /** 이 리스트의 카테고리 리스트에서 배정된 분류 */
  categories: ProductCategoryDto[];
  /** 카테고리 리스트가 있는데 쓰는 분류에 배정되지 않았다 — 카테고리 리스트가 없으면 늘 false */
  isUnassigned: boolean;
}

export class PriceListOfProductListDto {
  priceListId: number;
  name: string;
  @ApiProperty({ enum: PriceListType, enumName: 'PriceListType' })
  priceListType: PriceListType;
  /** 프로모션 기간 YYYY-MM-DD — 일반은 null */
  startDate: string | null;
  endDate: string | null;
  /** SCHEDULED 대기 · ONGOING 진행 중 · ENDED 종료. 일반은 null */
  @ApiProperty({
    enum: PROMOTION_STATUSES,
    enumName: 'PromotionStatus',
    nullable: true,
  })
  promotionStatus: PromotionStatus | null;
  /** 이 가격 리스트를 고른 점포 이름 */
  storeNames: string[];
}

export class ProductListDetailResponseDto {
  productListId: number;
  name: string;
  isActive: boolean;
  /**
   * 담은 상품 전부 — 최근에 넣은 것이 위.
   * @deprecated 담은 상품 쪽 조회(GET /products/lists/{id}/products)와 productCount · unassignedCount 로 옮긴 뒤 뺀다
   */
  products: ProductInProductListDto[];
  /** 담은 상품 수 */
  productCount: number;
  /** 담은 상품 중 미배정 수 — 카테고리 리스트가 없으면 0 */
  unassignedCount: number;
  categoryList: CategoryListRefDto | null;
  priceLists: PriceListOfProductListDto[];
  /** 적용 점포 — 폐점한 점포는 조회만 */
  stores: ProductStoreDto[];
  /** 쓰는 점포 — 점포 상품 관리에서 이 리스트를 선택한 끝나지 않은 기본 · 기간 줄(오늘 바뀌기 전 값 포함)이 있는, 폐점 · 삭제하지 않은 점포. 이름순. 적용 점포로 넣기만 했거나 끝난 줄뿐인 점포는 들지 않는다. 있으면 활성에서 비활성으로 바꾸기 · 삭제가 409 `LIST_IN_USE_BY_STORES` 다 */
  inUseStores: InUseStoreDto[];
  /** 지울 수 있는가 — 쓰는 점포(inUseStores)가 없으면 true. 적용 점포로 넣기만 했거나 끝난 줄 · 폐점 점포뿐이면 true */
  isDeletable: boolean;
  createdAt: Date;
  updatedAt: Date;
  updatedByName: string | null;
}

export class CreateProductListResponseDto {
  productListId: number;
  updatedAt: Date;
}

export class ProductListProductPageResponseDto {
  /** 담은 상품 — 최근에 넣은 것이 위. 줄 모양은 상세의 products 와 같다 */
  items: ProductInProductListDto[];
  /** 조건에 맞는 전체 건수 */
  total: number;
}

export class AddProductListProductsResponseDto {
  /** 새로 담은 상품 수 */
  addedCount: number;
  /** 이미 담겨 있어 건너뛴 상품 수(같은 ID 는 한 번만 센다) */
  skippedCount: number;
  /** 리스트의 새 updatedAt — 새로 담은 것이 없으면 그대로다 */
  updatedAt: Date;
}
