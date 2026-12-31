/** 카테고리 리스트가 붙은 상품 리스트 */
import { InUseStoreDto } from '../../products/dto/list-in-use.response.dto';
export class CategoryProductListRefDto {
  productListId: number;
  name: string;
}

/** 카테고리 리스트 선택칸의 한 줄 */
export class CategoryListItemDto {
  categoryListId: number;
  /** 리스트 코드 CT+6자리 */
  categoryListCode: string;
  name: string;
  isActive: boolean;
  productList: CategoryProductListRefDto;
  /** 분류 수 — 1단계와 2단계를 모두 센다 */
  categoryCount: number;
  /** 미배정 상품 수 — 상품 리스트에 담겼지만 쓰는 분류에 하나도 배정되지 않은 상품 */
  unassignedCount: number;
}

export class CategoryListsResponseDto {
  /** 최근 등록이 위 — 쪽을 나누지 않는다. 표준 카테고리는 나오지 않는다 */
  items: CategoryListItemDto[];
  total: number;
}

/** 카테고리 리스트를 붙일 수 있는 상품 리스트 */
export class CategoryListChoiceDto {
  productListId: number;
  name: string;
  isActive: boolean;
  /** 담은 상품 — 복사할 때 배정에서 빠질 상품 수를 화면이 센다 */
  productIds: number[];
}

export class CategoryListChoicesResponseDto {
  /** 카테고리 리스트가 아직 없는 상품 리스트 — 이름순 */
  productLists: CategoryListChoiceDto[];
}

/** 2단계 분류 */
export class CategoryChildDto {
  categoryId: number;
  /** 분류 코드 — 표준 카테고리 SC+4자리, 카테고리 리스트 CL+4자리 */
  categoryCode: string;
  name: string;
  isActive: boolean;
  /** 이 분류에 직접 배정한 상품 — 노출 순서대로 */
  productIds: number[];
}

/** 1단계 분류. 2단계가 있으면 productIds 는 늘 비어 있다 */
export class CategoryNodeDto extends CategoryChildDto {
  /** 2단계 분류 — 노출 순서대로 */
  children: CategoryChildDto[];
}

/** 배정할 수 있는 상품 — 표준 카테고리는 모든 단위 상품, 카테고리 리스트는 그 상품 리스트에 담은 상품 */
export class CategoryPoolProductDto {
  productId: number;
  productCode: string;
  name: string;
  isActive: boolean;
  /** 미배정 — 배정이 없거나, 배정된 분류가 모두 미사용(상위 1단계가 미사용이어도) */
  isUnassigned: boolean;
}

/** 카테고리 화면 한 벌 — 분류 트리와 배정할 수 있는 상품 */
export class CategoryTreeResponseDto {
  categoryListId: number;
  categoryListCode: string;
  name: string;
  isActive: boolean;
  /** 붙은 상품 리스트 — 표준 카테고리는 null */
  productList: CategoryProductListRefDto | null;
  /** 1단계 분류 — 노출 순서대로 */
  categories: CategoryNodeDto[];
  /** 상품 등록순 — [등록순으로]는 이 순서로 productIds 를 보낸다 */
  products: CategoryPoolProductDto[];
  /** 쓰는 점포 — 연결된 상품 리스트를 점포 상품 관리에서 선택한 끝나지 않은 기본 · 기간 줄이 있는, 폐점 · 삭제하지 않은 점포. 이름순. 있으면 사용에서 미사용으로 바꾸는 저장 · 삭제가 409 `LIST_IN_USE_BY_STORES` 다. 표준 카테고리는 늘 빈 목록 */
  inUseStores: InUseStoreDto[];
  /** 이 트리의 모든 저장에 그대로 돌려보낸다 — 분류 하나만 바꿔도 이 값이 바뀐다 */
  updatedAt: Date;
  updatedByName: string | null;
}

export class SaveCategoryResponseDto {
  /** 이 트리의 새 updatedAt — 다음 저장에 쓴다 */
  updatedAt: Date;
}

export class CreateCategoryResponseDto extends SaveCategoryResponseDto {
  categoryId: number;
}

export class CreateCategoryListResponseDto extends SaveCategoryResponseDto {
  categoryListId: number;
}
