import { ApiProperty } from '@nestjs/swagger';
import { ProductListRole } from '@prisma/client';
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
  isStandard: boolean;
  /** YYYY-MM-DD — 기본 줄은 null */
  startDate: string | null;
  endDate: string | null;
  generalPriceListId: number | null;
  generalPriceListName: string | null;
  promotionPriceListId: number | null;
  promotionPriceListName: string | null;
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
  base: ScheduleRowDto;
  /** 시작일순 */
  periods: ScheduleRowDto[];
  /** 표준 맨 위, 다음은 매핑된 활성 리스트 이름순 */
  choices: ApplyChoiceDto[];
}

export class SaveStoreApplyResponseDto {
  updatedAt: string;
}
