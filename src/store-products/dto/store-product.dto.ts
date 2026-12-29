import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsDateOnly } from '../../common/is-date-only';
import { IsUpdatedAt } from '../../common/updated-at';
import { SALES_SERVICES, type SalesService } from '../../prices/price-rules';
import { IsId } from '../../products/dto/product.dto';

// 빼면 그대로 — null 은 값이 아니라 400(@IsOptional 은 null 도 건너뛴다)
const notOmitted = (_: object, value: unknown) => value !== undefined;
const DATE_MESSAGE = '날짜는 YYYY-MM-DD 로 보내 주세요.';
/** 한 점포의 진행 중 · 예정 기간 상품 리스트 — 끝난 줄은 세지 않는다(서비스가 센다) */
export const PERIOD_MAX = 200;
/** 기간 줄 요청 상한 — 끝난 줄까지 보내는 화면이 있어 요청 크기만 막는다 */
const PERIOD_SEND_MAX = 5_000;
/** 판매 설정 한 번에 보내는 줄 — 상품 줄과 옵션 줄을 합쳐 */
export const SETTINGS_MAX = 1_000;
/** 분류 사용 저장 한 번에 보내는 분류 — 한 카테고리 리스트의 분류 전부를 넉넉히 */
export const CATEGORY_SETTINGS_MAX = 1_000;
/**
 * 한 번에 복사할 대상 점포 — 판매 복사면 원본 설정 × 대상 행을 한 트랜잭션(15초)에 넣는다.
 * shortcut: 대상 50 은 재 보지 않은 값, 실데이터에서 15초 안쪽인지 재면 올린다
 */
export const COPY_TARGET_MAX = 50;

/** 점포 적용 한 줄. 기본 줄은 날짜를 보내지 않는다 — 보내도 쓰지 않는다 */
export class ScheduleInputDto {
  /**
   * 기간 줄의 줄 번호 — 조회(GET :storeId)의 productListScheduleId 그대로. 고친 줄은 보내고 새 줄은 비운다. 보내면 그 줄의 변경으로
   * 이력에 기록되고, 비우면 값으로 짝을 짓는다(같은 리스트의 기간이 둘 이상이면 엇갈릴 수 있다). 기본 줄은 쓰지 않는다
   */
  @IsOptional()
  @IsId()
  @ApiProperty({ type: Number, nullable: true, required: false })
  productListScheduleId?: number | null;

  @IsId()
  productListId: number;

  /** 기간 줄의 시작일 YYYY-MM-DD(한국 날짜) */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  startDate?: string;

  /** 기간 줄의 종료일 YYYY-MM-DD — 시작일과 같거나 뒤 */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  endDate?: string;

  /** 일반 가격 리스트 — 비우면 표준가격. 표준 상품 리스트에는 선택할 수 없다 */
  @IsOptional()
  @IsId()
  @ApiProperty({ type: Number, nullable: true, required: false })
  generalPriceListId?: number | null;

  /** 프로모션 가격 리스트 — 비우면 일반 가격 */
  @IsOptional()
  @IsId()
  @ApiProperty({ type: Number, nullable: true, required: false })
  promotionPriceListId?: number | null;
}

/** 점포 적용 저장 — 기본 하나와 기간 줄 전부를 통째로 바꾼다. 끝난 기간 줄은 빼도 된다(저장된 값 그대로) */
export class SaveStoreApplyDto {
  @ValidateNested()
  @Type(() => ScheduleInputDto)
  base: ScheduleInputDto;

  @IsArray()
  @ArrayMaxSize(PERIOD_SEND_MAX)
  @ValidateNested({ each: true })
  @Type(() => ScheduleInputDto)
  periods: ScheduleInputDto[];

  /** 조회 응답의 updatedAt 그대로(처음 저장이면 null) — 그 사이 다른 관리자가 저장했으면 409 */
  @ValidateIf((_, value) => value !== null)
  @IsUpdatedAt()
  @ApiProperty({ type: String, nullable: true })
  updatedAt: string | null;
}

/** 카테고리 분류 조회 — 그 점포 점포 적용(스케줄 줄)에 있는 상품 리스트 */
export class StoreCategoriesQueryDto {
  @Type(() => Number)
  @IsId()
  productListId: number;
}

/** 점포 상품 줄 조회 — 그 점포 점포 적용(스케줄 줄)에 있는 상품 리스트와 가격 기준일 */
export class StoreProductRowsQueryDto extends StoreCategoriesQueryDto {
  /** 가격 기준일 YYYY-MM-DD(한국 날짜) — 빼면 오늘 기본으로 파는 리스트는 오늘, 아니면 이 리스트의 첫 줄(기간 · 예정된 기본)의 시작일 */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  priceDate?: string;
}

/** 상품 리스트 일정의 줄 하나에 적용되는 상품 조회 */
export class StoreScheduleProductsQueryDto {
  /** 점포 적용 조회(GET :storeId)의 productListScheduleId — 빼면 오늘의 기본 줄 */
  @IsOptional()
  @Type(() => Number)
  @IsId()
  productListScheduleId?: number;
}

/** 판매 채널 하나의 판매 여부 */
export class StoreProductServiceInputDto {
  @IsIn(SALES_SERVICES)
  @ApiProperty({ enum: SALES_SERVICES, enumName: 'SalesService' })
  serviceCode: SalesService;

  /** false 면 그 채널 판매 중지 */
  @IsBoolean()
  isOnSale: boolean;
}

/** 상품 줄(productOptionId 없음) 또는 그 상품의 옵션 줄 하나의 설정 — 보낸 칸만 바꾼다 */
export class StoreProductSettingInputDto {
  @IsId()
  productId: number;

  /** 옵션 줄이면 그 상품의 옵션 ID(옵션 상품 ID 아님), 상품 줄이면 비운다 */
  @IsOptional()
  @IsId()
  @ApiProperty({ type: Number, nullable: true, required: false })
  productOptionId?: number | null;

  /** 품절 — 빼면 그대로(처음이면 false) */
  @ValidateIf(notOmitted)
  @IsBoolean()
  isSoldOut?: boolean;

  /** 바꿀 채널만 — 보내지 않은 채널은 그대로(처음이면 판매) */
  @ValidateIf(notOmitted)
  @IsArray()
  @ArrayMaxSize(SALES_SERVICES.length)
  @ArrayUnique((s: StoreProductServiceInputDto) => s.serviceCode, {
    message: '같은 판매 채널을 두 번 보냈습니다.',
  })
  @ValidateNested({ each: true })
  @Type(() => StoreProductServiceInputDto)
  services?: StoreProductServiceInputDto[];
}

/** 품절 · 판매 채널 저장 — 상품 리스트 하나의 줄들. 같은 상품도 리스트마다 따로 정한다 */
export class SaveStoreProductSettingsDto {
  /** 표준 상품 리스트이거나 이 점포에 매핑된, 삭제되지 않은 리스트 */
  @IsId()
  productListId: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SETTINGS_MAX)
  @ValidateNested({ each: true })
  @Type(() => StoreProductSettingInputDto)
  items: StoreProductSettingInputDto[];
}

/** 분류 하나의 이 점포 사용 여부 */
export class StoreCategoryInputDto {
  @IsId()
  categoryId: number;

  /** false 면 이 점포에서 그 분류를 쓰지 않는다 — 본사 미사용 분류는 true 로 둘 수 없다 */
  @IsBoolean()
  isUsed: boolean;
}

/** 카테고리 분류 사용 저장 — isCategoryUsed · categories 중 하나는 보낸다 */
export class SaveStoreCategoriesDto {
  @IsId()
  productListId: number;

  /** 상품 리스트 단위 「카테고리 사용」 — 표준 상품 리스트에는 없다(400) */
  @ValidateIf(notOmitted)
  @IsBoolean()
  isCategoryUsed?: boolean;

  /** 바꿀 분류만 — 보내지 않은 분류는 그대로(처음이면 사용) */
  @ValidateIf(notOmitted)
  @IsArray()
  @ArrayMaxSize(CATEGORY_SETTINGS_MAX)
  @ArrayUnique((c: StoreCategoryInputDto) => c.categoryId, {
    message: '같은 분류를 두 번 보냈습니다.',
  })
  @ValidateNested({ each: true })
  @Type(() => StoreCategoryInputDto)
  categories?: StoreCategoryInputDto[];
}

/** 점포 적용을 다른 점포에 복사 — 점포 적용은 늘(적용 시작일부터), 카테고리 분류 사용 · 판매 상태 · 품절은 선택할 때만 */
export class CopyStoreApplyDto {
  /** 대상 점포 — 관리 범위 안 · 같은 BP · 본사 · 폐점 · 원본이 아닌 점포. 아니면(중복 포함) 400 */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COPY_TARGET_MAX)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(2147483647, { each: true })
  targetStoreIds: number[];

  /** 카테고리 분류 사용 여부(리스트 단위 「카테고리 사용」과 분류별 사용)도 덮는다 */
  @IsBoolean()
  includeCategory: boolean;

  /** 상품 판매 상태 · 품절도 덮는다 */
  @IsBoolean()
  includeSales: boolean;

  /**
   * 상품 리스트 일정 적용 시작 — TODAY 오늘부터(대상의 진행 중 기간은 어제로 끝낸다), TOMORROW 익일부터(오늘로 끝낸다).
   * 대상의 지난 기간은 늘 유지하고, 시작일 전에 끝나는 원본 기간은 옮기지 않는다(2026-12-23)
   */
  @IsIn(['TODAY', 'TOMORROW'])
  @ApiProperty({ enum: ['TODAY', 'TOMORROW'] })
  applyFrom: 'TODAY' | 'TOMORROW';

  /** 원본 점포 조회 응답의 updatedAt 그대로(처음이면 null) — 다르면 409 */
  @ValidateIf((_, value) => value !== null)
  @IsUpdatedAt()
  @ApiProperty({ type: String, nullable: true })
  updatedAt: string | null;
}

/** 일정 변경 이력 조회 — 바뀐 시각 최근순, 목록 규칙(page · pageSize) */
export class StoreScheduleHistoriesQueryDto {
  /** 주면 그 상품 리스트의 줄만, 빼면 전체 */
  @IsOptional()
  @Type(() => Number)
  @IsId()
  productListId?: number;

  /** 1부터 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize: number = 20;
}
