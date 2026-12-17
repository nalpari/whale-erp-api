import { applyDecorators } from '@nestjs/common';
import { ApiProperty, OmitType } from '@nestjs/swagger';
import { PriceListType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsName, ListBaseInfoQueryDto } from '../../base-info/base-info.dto';
import { IsDateOnly } from '../../common/is-date-only';
import { toList } from '../../common/query-list';
import { IsUpdatedAt } from '../../common/updated-at';
import { IsId } from '../../products/dto/product.dto';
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

/** 한 번에 받는 상품 수 — 다섯 부가서비스를 모두 채워도 본문 제한 500KB 안이다. 저장은 바뀐 상품만 보낸다. */
export const PRICE_ITEM_MAX = 1_000;
const AMOUNT_MESSAGE = '가격은 0 이상 999,999,999 이하의 정수입니다.';
const DATE_MESSAGE = '날짜는 YYYY-MM-DD 로 보내 주세요.';

const IsAmount = () =>
  applyDecorators(
    IsInt({ message: AMOUNT_MESSAGE }),
    Min(0, { message: AMOUNT_MESSAGE }),
    Max(999_999_999, { message: AMOUNT_MESSAGE }),
  );

class ListPricesBaseQueryDto extends OmitType(ListBaseInfoQueryDto, [
  'isActive',
] as const) {}

/** 가격 리스트 목록 검색. keyword 는 리스트명에서 찾는다. */
export class ListPriceListsQueryDto extends ListPricesBaseQueryDto {
  /** 탭 — GENERAL 일반 · PROMOTION 프로모션 */
  @IsEnum(PriceListType)
  @ApiProperty({ enum: PriceListType, enumName: 'PriceListType' })
  priceListType: PriceListType;

  /** 상품 리스트 — 표준 상품 리스트도 된다 */
  @IsOptional()
  @Type(() => Number)
  @IsId()
  productListId?: number;

  /** 프로모션 상태(여럿) — 빼면 전체. 일반 탭에서는 보지 않는다 */
  @IsOptional()
  @Transform(toList)
  @IsIn(PROMOTION_STATUSES, { each: true })
  @ApiProperty({
    enum: PROMOTION_STATUSES,
    enumName: 'PromotionStatus',
    isArray: true,
    required: false,
  })
  promotionStatuses?: PromotionStatus[];
}

/** 가격 변경 이력 검색. keyword 는 상품명 · 상품 코드에서 찾는다. */
export class ListPriceHistoriesQueryDto extends ListPricesBaseQueryDto {
  /** 변경일 시작(한국 날짜, 그날 포함) */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  from?: string;

  /** 변경일 끝(한국 날짜, 그날 포함) */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  to?: string;

  /** 가격 종류(여럿) — 빼면 전체 */
  @IsOptional()
  @Transform(toList)
  @IsIn(PRICE_KINDS, { each: true })
  @ApiProperty({
    enum: PRICE_KINDS,
    enumName: 'PriceKind',
    isArray: true,
    required: false,
  })
  priceKinds?: PriceKind[];

  /** 가격 리스트 — 지운 리스트도 된다 */
  @IsOptional()
  @Type(() => Number)
  @IsId()
  priceListId?: number;
}

export class SaveServicePriceDto {
  @IsIn(SALES_SERVICES)
  @ApiProperty({ enum: SALES_SERVICES, enumName: 'SalesService' })
  serviceCode: SalesService;

  /** 0 이상, 0 은 무료 — 빈 칸은 보내지 않는다 */
  @IsAmount()
  priceAmount: number;
}

/** 상품 한 줄의 가격 */
export class SavePriceItemDto {
  @IsId()
  productId: number;

  /** 적용 가격 — 0 은 무료, null 은 빈 칸(다음 순위 가격으로 판다). 빼면 400 */
  @ValidateIf((_: object, value: unknown) => value !== null)
  @IsAmount()
  @ApiProperty({ type: Number, nullable: true, minimum: 0, maximum: 999999999 })
  basePriceAmount: number | null;

  /** 부가서비스별 가격 — 프로모션만. 값이 있는 칸을 모두 보낸다: 빠진 칸은 비운다. 칸 자체를 빼면 저장된 값 그대로다 */
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(SALES_SERVICES.length)
  @ArrayUnique((s: SaveServicePriceDto) => s?.serviceCode)
  @ValidateNested({ each: true })
  @Type(() => SaveServicePriceDto)
  servicePrices?: SaveServicePriceDto[];
}

const IsPriceItems = () =>
  applyDecorators(
    IsArray(),
    ArrayMaxSize(PRICE_ITEM_MAX, {
      message: '상품은 한 번에 1,000개까지 저장할 수 있습니다.',
    }),
    ArrayUnique((i: SavePriceItemDto) => i?.productId, {
      message: '상품은 한 번만 넣을 수 있습니다.',
    }),
    ValidateNested({ each: true }),
    Type(() => SavePriceItemDto),
  );

export class CreatePriceListDto {
  /** 가격 리스트 이름 1~30자 — 겹쳐도 된다 */
  @IsName(
    30,
    '가격 리스트 이름을 입력해 주세요.',
    '가격 리스트 이름은 30자까지입니다.',
  )
  name: string;

  /** 등록한 뒤 바꿀 수 없다 */
  @IsEnum(PriceListType)
  @ApiProperty({ enum: PriceListType, enumName: 'PriceListType' })
  priceListType: PriceListType;

  /** 상품 리스트 — 등록한 뒤 바꿀 수 없다. 표준 상품 리스트는 프로모션만 */
  @IsId()
  productListId: number;

  /** 시작일 YYYY-MM-DD — 프로모션은 필수, 일반은 보내지 않는다 */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  startDate?: string | null;

  /** 종료일 YYYY-MM-DD — 시작일과 같은 날도 된다 */
  @IsOptional()
  @IsDateOnly(DATE_MESSAGE)
  endDate?: string | null;

  /** 기준가격 — 프로모션만. 같은 상품 리스트의 일반 가격 리스트 ID, 비우면 표준가격 */
  @IsOptional()
  @IsId()
  referencePriceListId?: number | null;

  /** 가격을 적은 상품만 — 최대 1,000개. 나머지는 등록한 뒤 가격 저장으로 넣는다 */
  @IsPriceItems()
  items: SavePriceItemDto[];
}

/** 가격 저장 — 바뀐 상품만 보낸다 */
export class SavePriceItemsDto {
  /** 상세에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;

  /** 기준가격 — 프로모션만. null 은 표준가격, 빼면 그대로 */
  @IsOptional()
  @IsId()
  referencePriceListId?: number | null;

  /** 바꾼 상품만, 최대 1,000개 — 보내지 않은 상품은 그대로다 */
  @IsPriceItems()
  items: SavePriceItemDto[];
}

export class SavePricePeriodDto {
  @IsDateOnly('시작일과 종료일을 모두 입력해 주세요.')
  startDate: string;

  /** 시작일과 같은 날도 된다 */
  @IsDateOnly('시작일과 종료일을 모두 입력해 주세요.')
  endDate: string;

  /** 상세에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}
