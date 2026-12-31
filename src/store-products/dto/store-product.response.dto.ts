import { ApiProperty, PickType } from '@nestjs/swagger';
import { ProductListRole, ProductListScheduleChangeType } from '@prisma/client';
import {
  HIDDEN_REASONS,
  type HiddenReason,
} from '../../base-info/store-visibility';
import {
  PROMOTION_STATUSES,
  type PromotionStatus,
} from '../../products/product-rules';

export class StoreProductStoreDto {
  storeId: number;
  storeCode: string;
  name: string;
  /** 공통코드 STORE_TYPE(DIRECT · FRANCHISE) */
  storeTypeCode: string;
  /** 공통코드 STORE_STATUS(NOT_OPERATING · OPERATING · CLOSED) */
  storeStatusCode: string;
}

export class ScheduleRowDto {
  /** 노출 줄 ID — 옛 데이터라 기본 줄이 없어 표준 상품 리스트로 보일 때는 null */
  productListScheduleId: number | null;
  @ApiProperty({ enum: ProductListRole, enumName: 'ProductListRole' })
  listRole: ProductListRole;
  productListId: number;
  productListName: string;
  /** 상품 리스트가 삭제됐는가 — 끝난 기간 줄에서만 true 다. 화면은 이름 뒤에 「(삭제)」 */
  isProductListDeleted: boolean;
  isStandard: boolean;
  /** YYYY-MM-DD — 기간 줄은 늘 있다. 기본 줄은 비면 처음부터(익일부터 복사로 생긴 기본은 익일) */
  startDate: string | null;
  /** YYYY-MM-DD — 기본 줄은 비면 계속(익일부터 복사로 끝난 기본은 오늘) */
  endDate: string | null;
  generalPriceListId: number | null;
  generalPriceListName: string | null;
  /** 일반 가격 리스트가 삭제됐는가 — 없으면 false */
  isGeneralPriceListDeleted: boolean;
  promotionPriceListId: number | null;
  promotionPriceListName: string | null;
  /** 프로모션 가격 리스트가 삭제됐는가 — 없으면 false */
  isPromotionPriceListDeleted: boolean;
}

/** 지난 기본 — 이 기간에는 이 상품 리스트 · 가격 리스트가 기본이었다(PL-3). 다음 이력이나 지금 기본은 종료일 다음 날부터다 */
export class BaseHistoryDto {
  productListId: number;
  productListName: string;
  /** 상품 리스트가 삭제됐는가 — 화면은 이름 뒤에 「(삭제)」 */
  isProductListDeleted: boolean;
  /** YYYY-MM-DD — 비면 처음부터 */
  startDate: string | null;
  /** YYYY-MM-DD */
  endDate: string;
  generalPriceListName: string | null;
  isGeneralPriceListDeleted: boolean;
  promotionPriceListName: string | null;
  isPromotionPriceListDeleted: boolean;
}

export class ApplyGeneralPriceListDto {
  priceListId: number;
  name: string;
}

export class ApplyPromotionPriceListDto {
  priceListId: number;
  name: string;
  /** YYYY-MM-DD */
  startDate: string;
  endDate: string;
  @ApiProperty({ enum: PROMOTION_STATUSES, enumName: 'PromotionStatus' })
  status: PromotionStatus;
}

export class ApplyChoiceDto {
  productListId: number;
  name: string;
  isStandard: boolean;
  /** 표준 상품 리스트는 늘 빈 배열 */
  generalPriceLists: ApplyGeneralPriceListDto[];
  /** 끝나지 않은 것만 */
  promotionPriceLists: ApplyPromotionPriceListDto[];
}

export class StoreApplyResponseDto {
  store: StoreProductStoreDto;
  /** 점포 적용을 바꿀 수 있는가 — BP 역할(BM · BA · PM · PA)이고 폐점이 아님 */
  canEditApply: boolean;
  isClosed: boolean;
  /** 점포 적용 버전 — 저장할 때 그대로 보낸다. 한 번도 저장하지 않았으면 null */
  updatedAt: string | null;
  /** 오늘 파는 기본 — 익일부터 복사한 날에는 종료일이 오늘이다 */
  base: ScheduleRowDto;
  /**
   * 예정된 기본(시작일 > 오늘) — 익일부터 복사로 생긴다, 시작일순. 기본을 바꿔 저장하면 모두 없어진다(화면이 먼저 알린다)
   */
  plannedBases: ScheduleRowDto[];
  /** 시작일순 */
  periods: ScheduleRowDto[];
  /** 종료일순 — 기본을 바꾸기 전에 쓴 기본들(이력과 끝난 기본 줄) */
  baseHistories: BaseHistoryDto[];
  /** 표준 맨 위, 다음은 매핑된 활성 리스트 이름순 */
  choices: ApplyChoiceDto[];
}

export class SaveStoreApplyResponseDto {
  updatedAt: string;
}

export class StoreProductServiceDto {
  /** GET /enums/SalesService 값 */
  serviceCode: string;
  /** false 면 그 채널 판매 중지 */
  isOnSale: boolean;
}

export class StoreProductPromotionDto {
  /** 0 은 무료 */
  amount: number;
  @ApiProperty({ enum: PROMOTION_STATUSES, enumName: 'PromotionStatus' })
  status: PromotionStatus;
  /** YYYY-MM-DD */
  startDate: string;
  endDate: string;
}

export class StoreProductOptionRowDto {
  productOptionId: number;
  optionSetName: string;
  /** 옵션 상품 이름 */
  name: string;
  maxQuantity: number | null;
  defaultQuantity: number | null;
  /** 옵션 상품이 비활성이면 false — 화면에 표시만 한다 */
  isOptionProductActive: boolean;
  isSoldOut: boolean;
  services: StoreProductServiceDto[];
}

export class StoreProductRowDto {
  productId: number;
  productCode: string;
  name: string;
  /** 「1단계 › 2단계」 */
  categoryPaths: string[];
  /** 가격 기준일의 일반 가격 리스트 줄 기본 가격, 비거나 그 날 이 리스트가 걸려 있지 않으면 표준가격 */
  priceAmount: number;
  @ApiProperty({ enum: ['GENERAL', 'STANDARD'] })
  priceSource: 'GENERAL' | 'STANDARD';
  /** 가격 기준일이 프로모션 기간 안이고 그 프로모션에 이 상품 가격이 있을 때만. status 는 오늘 기준 */
  promotion: StoreProductPromotionDto | null;
  @ApiProperty({ enum: ['VISIBLE', 'PARTIAL', 'HIDDEN'] })
  visibility: 'VISIBLE' | 'PARTIAL' | 'HIDDEN';
  @ApiProperty({
    enum: HIDDEN_REASONS,
    enumName: 'StoreProductHiddenReason',
    isArray: true,
  })
  hiddenReasons: HiddenReason[];
  /** 설정이 없으면 false */
  isSoldOut: boolean;
  /** serviceCodes 순서, 설정이 없으면 판매 */
  services: StoreProductServiceDto[];
  options: StoreProductOptionRowDto[];
}

/** 가격 기준일에 걸린 점포 적용 줄 */
export class StoreProductPriceScheduleDto {
  @ApiProperty({ enum: ProductListRole, enumName: 'ProductListRole' })
  listRole: ProductListRole;
  /** YYYY-MM-DD — 기간 줄은 늘 있다. 기본 줄은 비면 처음부터(익일부터 복사로 생긴 기본은 익일) */
  startDate: string | null;
  /** YYYY-MM-DD — 기본 줄은 비면 계속(익일부터 복사로 끝난 기본은 오늘) */
  endDate: string | null;
  /** null 이면 표준가격 */
  generalPriceListName: string | null;
  /** 그 뒤 삭제된 가격 리스트인가 — 지난 기준일에만 true 일 수 있다 */
  isGeneralPriceListDeleted: boolean;
  /** 줄에 선택한 프로모션 — 기준일이 프로모션 기간 밖이어도 이름은 나간다 */
  promotionPriceListName: string | null;
  isPromotionPriceListDeleted: boolean;
}

export class StoreProductRowsResponseDto {
  productListId: number;
  isStandard: boolean;
  /** 삭제된 상품 리스트 — 끝난 줄(지난 기간 · 익일부터 복사로 끝난 기본)에만 있다. 지운 뒤에도 그 날의 상품 · 가격 · 분류를 조회만 한다(저장 400) */
  isProductListDeleted: boolean;
  /** 실제로 쓴 가격 기준일 YYYY-MM-DD */
  priceDate: string;
  /** 그 날 이 상품 리스트가 걸려 있지 않으면 null — 가격은 표준가격, 프로모션 없음 */
  priceSchedule: StoreProductPriceScheduleDto | null;
  /** 판매 채널 — GET /enums/SalesService 값 전부 */
  serviceCodes: string[];
  /** 상품 코드순 */
  items: StoreProductRowDto[];
}

/** 일정 줄에 선택한 프로모션 — 일정과 기간이 겹치지 않아도 나간다 */
export class ScheduleProductPromotionDto {
  name: string;
  /** YYYY-MM-DD */
  startDate: string;
  endDate: string;
  /** 그 뒤 삭제된 가격 리스트인가 — 끝난 줄에서만 true 일 수 있다 */
  isDeleted: boolean;
}

export class ScheduleProductServicePriceDto {
  /** GET /enums/SalesService 값 */
  serviceCode: string;
  /** 0 은 무료 */
  priceAmount: number;
}

/** 노출 여부(visibility)는 일정 기간이 아니라 지금 기준이다 */
export class ScheduleProductRowDto extends PickType(StoreProductRowDto, [
  'productId',
  'productCode',
  'name',
  'categoryPaths',
  'visibility',
] as const) {
  /** 일정 줄의 일반 가격 리스트 기본 가격, 비면 표준가격 — 가격 리스트의 현재 금액 */
  priceAmount: number;
  @ApiProperty({ enum: ['GENERAL', 'STANDARD'] })
  priceSource: 'GENERAL' | 'STANDARD';
  /** 프로모션 가격 리스트의 기본 가격, 0 은 무료. null 이어도 채널별 가격(promotionServicePrices)은 있을 수 있다 */
  promotionAmount: number | null;
  /** 프로모션의 채널별 가격이 있는 것만, serviceCodes 순서 */
  promotionServicePrices: ScheduleProductServicePriceDto[];
}

/** 상품 리스트 일정의 줄 하나에 적용되는 상품 */
export class StoreScheduleProductsResponseDto {
  /** 옛 데이터라 기본 줄이 없어 표준 상품 리스트로 보일 때는 null */
  productListScheduleId: number | null;
  @ApiProperty({ enum: ProductListRole, enumName: 'ProductListRole' })
  listRole: ProductListRole;
  /** YYYY-MM-DD — 기간 줄은 늘 있다. 기본 줄은 비면 처음부터 */
  startDate: string | null;
  /** YYYY-MM-DD — 기본 줄은 비면 계속 */
  endDate: string | null;
  productListId: number;
  productListName: string;
  isStandard: boolean;
  /** 삭제된 상품 리스트 — 끝난 줄(지난 기간 · 익일부터 복사로 끝난 기본)에만 있다. 지운 뒤에도 그 날의 상품 · 가격 · 분류를 조회만 한다(저장 400) */
  isProductListDeleted: boolean;
  /** null 이면 표준가격 */
  generalPriceListName: string | null;
  isGeneralPriceListDeleted: boolean;
  promotion: ScheduleProductPromotionDto | null;
  /** 판매 채널 — GET /enums/SalesService 값 전부 */
  serviceCodes: string[];
  /** 지금 그 상품 리스트에 있는 상품, 상품 코드순 — 끝난 일정도 같다. 당시 판매한 상품의 기록이 아니다 */
  items: ScheduleProductRowDto[];
}

export class StoreCategoryDto {
  categoryId: number;
  /** 1단계는 null */
  parentCategoryId: number | null;
  @ApiProperty({ enum: [1, 2] })
  depth: 1 | 2;
  name: string;
  /** 배정 상품 수 — 2단계가 있는 1단계는 null */
  productCount: number | null;
  /** 본사(카테고리 관리)의 분류 사용 여부 — false 면 이 점포에서 켤 수 없다 */
  isHqActive: boolean;
  /** 이 점포의 사용 여부 — 설정이 없으면 true */
  isUsed: boolean;
}

export class StoreCategoriesResponseDto {
  productListId: number;
  isStandard: boolean;
  /** 삭제된 상품 리스트 — 끝난 줄(지난 기간 · 익일부터 복사로 끝난 기본)에만 있다. 지운 뒤에도 그 날의 상품 · 가격 · 분류를 조회만 한다(저장 400) */
  isProductListDeleted: boolean;
  /** 카테고리 리스트가 없으면 '' */
  categoryListName: string;
  /** 삭제된 카테고리 리스트 — 이 점포가 그 상품 리스트를 더는 팔지 않을 때(일정이 모두 끝남 · 폐점), 연결됐던 마지막 리스트를 상품 리스트의 삭제 여부와 상관없이 보여 준다(조회만). 분류 · 사용 설정은 삭제한 때 그대로다 */
  isCategoryListDeleted: boolean;
  /** 상품 리스트 단위 「카테고리 사용」 — 표준 상품 리스트는 null, 매핑 행이 없으면 true */
  isCategoryUsed: boolean | null;
  /** 노출 순서 — 1단계 다음 그 아래 2단계 */
  items: StoreCategoryDto[];
}

export class StoreProductStoresResponseDto {
  /** 관리 범위 안 · 본사 제외 · 폐점 포함, 직영 먼저 · 이름순 */
  items: StoreProductStoreDto[];
}

export class CopySkippedDto {
  productListName: string;
  @ApiProperty({ enum: ProductListRole, enumName: 'ProductListRole' })
  listRole: ProductListRole;
  /** YYYY-MM-DD — 기본 줄은 비면 처음부터 */
  startDate: string | null;
  /** YYYY-MM-DD — 기본 줄은 비면 계속 */
  endDate: string | null;
}

export class CopyStoreResultDto {
  storeId: number;
  storeName: string;
  /** ALL 모두 옮김, PARTIAL 대상에 매핑되지 않은 리스트가 있어 일부를 뺌 */
  @ApiProperty({ enum: ['ALL', 'PARTIAL'] })
  result: 'ALL' | 'PARTIAL';
  /** 옮기지 못한 줄 — 매핑되지 않은 기본 줄은 표준 상품 리스트로 바뀐다 */
  skipped: CopySkippedDto[];
}

export class CopyStoreApplyResponseDto {
  /** 보낸 대상 순서 */
  results: CopyStoreResultDto[];
}

/** 일정 변경 이력 한 줄 — 점포 적용 줄 하나의 등록 · 수정 · 삭제(PL-3 · PL-5). 등록 · 수정은 바뀐 뒤 값, 삭제는 삭제된 줄의 값 */
export class ScheduleHistoryDto {
  productListScheduleHistoryId: number;
  /** 변경 일시(ISO) — 이 값으로 저장된 때(삭제면 삭제된 때). 언제 파는지는 시작일 · 종료일이 정한다 */
  changedAt: string;
  @ApiProperty({
    enum: ProductListScheduleChangeType,
    enumName: 'ProductListScheduleChangeType',
  })
  changeType: ProductListScheduleChangeType;
  /** 변경자 이름 — 코드가 만든 표준 기본 줄의 등록 · 탈퇴로 이름이 지워진 관리자는 null */
  changedByName: string | null;
  @ApiProperty({ enum: ProductListRole, enumName: 'ProductListRole' })
  listRole: ProductListRole;
  productListId: number;
  productListName: string;
  /** 상품 리스트가 삭제됐는가 — 화면은 이름 뒤에 「(삭제)」 */
  isProductListDeleted: boolean;
  /** YYYY-MM-DD. 기본 줄은 비면 처음부터 */
  startDate: string | null;
  /** YYYY-MM-DD. 기본 줄은 비면 계속 */
  endDate: string | null;
  generalPriceListName: string | null;
  isGeneralPriceListDeleted: boolean;
  promotionPriceListName: string | null;
  isPromotionPriceListDeleted: boolean;
}

/** 이력 팝업 「상품 리스트」 선택칸 — 그 점포 이력에 나오는 상품 리스트 */
export class ScheduleHistoryListDto {
  productListId: number;
  productListName: string;
  isProductListDeleted: boolean;
}

export class StoreScheduleHistoriesResponseDto {
  /** 변경 일시 최근순, 같으면 이력 ID 큰 순 */
  items: ScheduleHistoryDto[];
  total: number;
  /** productListId 와 관계없이 그 점포 이력 전체의 상품 리스트, 이름순 */
  productLists: ScheduleHistoryListDto[];
}
