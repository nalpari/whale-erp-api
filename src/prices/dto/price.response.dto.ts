import { ApiProperty } from '@nestjs/swagger';
import { PriceListType } from '@prisma/client';
import {
  PROMOTION_STATUSES,
  type PromotionStatus,
} from '../../products/product-rules';
import {
  PRICE_KINDS,
  SALES_SERVICES,
  type PriceKind,
  type SalesService,
} from '../price-rules';
import { InUseStoreDto } from '../../products/dto/list-in-use.response.dto';

export class PriceProductListRefDto {
  productListId: number;
  name: string;
  /** 표준 상품 리스트 — 상세 화면이 없어 링크를 달지 않는다 */
  isStandard: boolean;
}

export class PriceListHeadDto {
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
  productList: PriceProductListRefDto;
  updatedAt: Date;
  updatedByName: string | null;
}

export class PriceListItemDto extends PriceListHeadDto {
  /** 상품 리스트에 담은 상품 수 */
  productCount: number;
  /** 이 리스트를 건 점포 수 — 기본 줄과 기간 줄(지난 기간 포함)을 점포당 한 번, 폐점한 점포도 센다. 지운 점포는 뺀다 */
  storeCount: number;
}

export class PriceTabCountsDto {
  general: number;
  promotion: number;
}

export class PriceListPageResponseDto {
  items: PriceListItemDto[];
  total: number;
  /** 탭 건수 — 검색 조건과 상관없이 */
  counts: PriceTabCountsDto;
}

export class PriceProductListChoiceDto extends PriceProductListRefDto {
  isActive: boolean;
  productCount: number;
}

export class PriceListChoiceDto {
  priceListId: number;
  name: string;
  @ApiProperty({ enum: PriceListType, enumName: 'PriceListType' })
  priceListType: PriceListType;
  isDeleted: boolean;
}

export class PriceChoicesResponseDto {
  /** 등록 화면 · 목록 필터의 상품 리스트 — 표준 상품 리스트가 맨 위, 나머지는 이름순 */
  productLists: PriceProductListChoiceDto[];
  /** 변경 이력 필터의 가격 리스트 — 지운 것도 나온다. 최근 등록이 위 */
  priceLists: PriceListChoiceDto[];
}

export class PriceProductDto {
  productId: number;
  productCode: string;
  name: string;
  isActive: boolean;
  standardPriceAmount: number;
}

export class GeneralPriceDto {
  productId: number;
  basePriceAmount: number;
}

/** 프로모션의 기준가격으로 고를 수 있는 일반 가격 리스트 */
export class GeneralPriceListDto {
  priceListId: number;
  name: string;
  /** 적용 가격을 적은 상품만 — 여기 없는 상품의 기준가격은 표준가격이다 */
  prices: GeneralPriceDto[];
}

/** 등록 화면의 가격 표 — 고른 상품 리스트의 상품과 일반 가격 리스트 */
export class PriceTableResponseDto {
  /** 먼저 등록한 상품이 위 */
  products: PriceProductDto[];
  generalPriceLists: GeneralPriceListDto[];
}

export class ServicePriceDto {
  @ApiProperty({ enum: SALES_SERVICES, enumName: 'SalesService' })
  serviceCode: SalesService;
  priceAmount: number;
}

/** 가격 표의 상품 한 줄 */
export class PriceItemDto extends PriceProductDto {
  /** 적용 가격 — 0 은 무료, null 은 빈 칸 */
  basePriceAmount: number | null;
  /** 값이 있는 부가서비스 칸만 — 일반은 늘 빈 배열 */
  servicePrices: ServicePriceDto[];
  /** 이 줄의 최종수정 — 가격을 적은 적이 없으면 null */
  updatedAt: Date | null;
  updatedByName: string | null;
}

export class PriceStoreDto {
  storeId: number;
  name: string;
  isClosed: boolean;
}

export class PriceListDetailResponseDto extends PriceListHeadDto {
  /** 기준가격으로 고른 일반 가격 리스트 — null 은 표준가격, 일반은 늘 null */
  referencePriceListId: number | null;
  /** 가격 · 기간을 고칠 수 있는가 — 기간이 끝난 프로모션이면 false. 삭제는 된다 */
  isEditable: boolean;
  /** 이 리스트를 건 점포 — 기본 줄과 기간 줄(지난 기간 포함)을 점포당 한 번, 폐점 포함 · 지운 점포 제외, 이름순 */
  stores: PriceStoreDto[];
  /** 쓰는 점포 — 기본 줄이나 적용 기간이 끝나지 않은 기간 줄로 이 리스트를 선택한, 폐점 · 삭제하지 않은 점포. 이름순. 있으면 삭제가 409 `LIST_IN_USE_BY_STORES` 다 */
  inUseStores: InUseStoreDto[];
  /** 상품 리스트에 담은 상품 전부 — 먼저 등록한 상품이 위 */
  items: PriceItemDto[];
  /** 기준가격 선택지 — 일반이면 늘 빈 배열 */
  generalPriceLists: GeneralPriceListDto[];
}

export class CreatePriceListResponseDto {
  priceListId: number;
  updatedAt: Date;
}

export class SavePriceListResponseDto {
  /** 새 updatedAt — 다음 저장에 이 값을 보낸다 */
  updatedAt: Date;
}

export class PriceHistoryProductDto {
  productId: number;
  productCode: string;
  name: string;
}

export class PriceHistoryListDto {
  priceListId: number;
  name: string;
  /** 지운 리스트 — 상세로 갈 수 없다 */
  isDeleted: boolean;
}

/** 바꾼 칸 하나 */
export class PriceHistoryDto {
  priceChangeHistoryId: number;
  changedAt: Date;
  product: PriceHistoryProductDto;
  /** STANDARD 표준가격 · GENERAL 일반 가격 리스트 · PROMOTION 프로모션 가격 리스트 */
  @ApiProperty({ enum: PRICE_KINDS, enumName: 'PriceKind' })
  priceKind: PriceKind;
  /** 표준가격 변경이면 null */
  priceList: PriceHistoryListDto | null;
  /** 부가서비스 칸 — null 은 적용 가격(STANDARD 면 표준가격, 그 밖에는 그 가격 리스트의 적용 가격) */
  @ApiProperty({
    enum: SALES_SERVICES,
    enumName: 'SalesService',
    nullable: true,
  })
  serviceCode: SalesService | null;
  /** 이전 가격 — null 은 빈 칸 */
  beforeAmount: number | null;
  /** 바꾼 가격 — null 은 빈 칸으로 바꾸었거나, 상품을 상품 리스트에서 빼 가격 줄이 지워진 것 */
  afterAmount: number | null;
  changedByName: string | null;
}

export class PriceHistoryPageResponseDto {
  items: PriceHistoryDto[];
  total: number;
}
