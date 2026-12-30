import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { ProductTaxType, ProductType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
  type ValidationArguments,
  ValidateNested,
} from 'class-validator';
import {
  IsName,
  ListBaseInfoQueryDto,
  toBoolean,
  toName,
} from '../../base-info/base-info.dto';
import { IsUpdatedAt } from '../../common/updated-at';
import {
  EXTRA_PRICE_MAX,
  OPTION_NAME_MAX,
} from '../../option-products/option-product-rules';
import { INT4_MAX } from '../../platform-admins/platform-admin-format';
import { PRODUCT_BADGE_MAX } from '../product-rules';

/** 한 번에 받는 줄 수 — 저장 트랜잭션이 끝없이 길어지지 않게 두는 안전선이다. */
export const COMPONENT_MAX = 30;
export const OPTION_SET_MAX = 30;
export const OPTION_MAX = 50;
export const STORE_ID_MAX = 5_000;
const CATEGORY_MAX = 50;
const TRANSLATED_NAME_MAX = 100;

const PRICE_MESSAGE = '표준가격은 0 이상 999,999,999 이하의 정수입니다.';
const EXTRA_PRICE_MESSAGE = '추가 가격은 0 이상 999,999,999 이하의 정수입니다.';
const QUANTITY_MESSAGE = '수량은 1 이상 99 이하의 정수입니다.';

/** 빼고 보내면 기본값, null 은 검사해 400(@IsOptional 은 null 도 건너뛴다). */
export const NotOmitted = () =>
  ValidateIf((_: object, value: unknown) => value !== undefined);
export const IsId = () => applyDecorators(IsInt(), Min(1), Max(INT4_MAX));
export const IsIdList = (max: number, message?: string) =>
  applyDecorators(
    IsArray(),
    ArrayMaxSize(max, message ? { message } : undefined),
    ArrayUnique(),
    IsInt({ each: true }),
    Min(1, { each: true }),
    Max(INT4_MAX, { each: true }),
  );
const IsPrice = (message: string) =>
  applyDecorators(
    IsInt({ message }),
    Min(0, { message }),
    Max(EXTRA_PRICE_MAX, { message }),
  );
const IsQuantity = () =>
  applyDecorators(
    IsOptional(),
    IsInt({ message: QUANTITY_MESSAGE }),
    Min(1, { message: QUANTITY_MESSAGE }),
    Max(99, { message: QUANTITY_MESSAGE }),
  );
/** 다국어 이름 — 비우거나 빼면 null 로 저장한다. */
const IsOptionalText = (
  max: number,
  notTextMessage: string,
  tooLongMessage: string,
) =>
  applyDecorators(
    IsName(max, notTextMessage, tooLongMessage),
    Transform(({ value }: { value: unknown }) => {
      const name = toName({ value });
      return name === '' ? null : name;
    }),
    IsOptional(),
    ApiProperty({ required: false, nullable: true, maxLength: max }),
  );
const IsTranslatedName = () =>
  IsOptionalText(
    TRANSLATED_NAME_MAX,
    '다국어 이름은 글자로 보내 주세요.',
    '다국어 이름은 100자까지입니다.',
  );

/** 단위 상품 목록 검색. keyword 는 상품명 · 상품 코드에서 찾는다. */
export class ListProductsQueryDto extends ListBaseInfoQueryDto {
  /** 상품 유형 — 세트에 넣을 상품을 찾을 때는 SINGLE */
  @IsOptional()
  @IsEnum(ProductType)
  @ApiProperty({ enum: ProductType, enumName: 'ProductType', required: false })
  productType?: ProductType;

  /** 표준 카테고리의 분류 ID — 그 분류나 그 아래 분류에 배정된 상품. 미사용 분류의 배정은 세지 않는다 */
  @IsOptional()
  @Type(() => Number)
  @IsId()
  categoryId?: number;

  /** true 면 미배정만 — 표준 카테고리에 배정이 없거나 배정된 분류가 모두 미사용인 상품 */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  unassignedOnly?: boolean;

  /** 상품 리스트 ID — 주면 각 줄에 그 리스트에 담겨 있는지(isInProductList)를 싣는다. 없거나 지웠거나 다른 BP · 표준 상품 리스트면 404 */
  @IsOptional()
  @Type(() => Number)
  @IsId()
  productListId?: number;

  /** true 면 productListId 의 리스트에 이미 담긴 상품을 빼고 total 도 뺀 수로 센다 — productListId 없이는 400 */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  @ValidateBy(
    {
      name: 'withProductListId',
      validator: {
        validate: (value: unknown, { object }: ValidationArguments) =>
          value !== true ||
          (object as ListProductsQueryDto).productListId !== undefined,
      },
    },
    {
      message: 'excludeInProductList 는 productListId 와 함께 보내 주세요.',
    },
  )
  excludeInProductList?: boolean;
}

/** 옵션 묶음 안의 옵션 한 줄. 화면의 빈 줄은 보내지 않는다. */
export class SaveProductOptionDto {
  /** 옵션 상품 ID — 새 옵션이면 빼고 newOptionName 을 보낸다. 한 묶음에 같은 옵션은 한 번만 */
  @NotOmitted()
  @IsId()
  optionProductId?: number;

  /** 새 옵션 이름 1~30자 — 저장할 때 옵션 상품으로 등록한다. 공백 · 대소문자를 뺀 이름이 이미 있으면 그 옵션을 쓴다 */
  @NotOmitted()
  @IsName(
    OPTION_NAME_MAX,
    '옵션 이름을 입력해 주세요.',
    '옵션 이름은 30자까지입니다.',
  )
  newOptionName?: string;

  /** 이 상품의 추가 가격(원). 기본 가격을 따르는 줄(isPriceOverridden false)은 뺀다 — 저장하는 때의 기본 추가 가격을 쓴다(새 옵션이면 0). 따로 바꾼 줄은 꼭 보낸다: 빼면 기본 가격으로 돌아간다 */
  @NotOmitted()
  @IsPrice(EXTRA_PRICE_MESSAGE)
  extraPriceAmount?: number;

  /** 최대 수량 1~99 — 비우면 수량 선택 없음 */
  @IsQuantity()
  maxQuantity?: number | null;

  /** 기본 수량 — 최대 수량까지. 넣으면 이 옵션이 기본 선택이 된다 */
  @IsQuantity()
  defaultQuantity?: number | null;

  /** 기본 선택 — 묶음마다 하나. 빼면 false */
  @NotOmitted()
  @IsBoolean()
  @ApiProperty({ required: false })
  isDefault: boolean = false;

  /** 사용 여부 — 빼면 사용 */
  @NotOmitted()
  @IsBoolean()
  @ApiProperty({ required: false })
  isActive: boolean = true;
}

/** 옵션 묶음(옵션 SET). 보낸 차례가 노출 순서다. */
export class SaveProductOptionSetDto {
  /** 고치는 묶음이면 상세에서 받은 ID, 새 묶음이면 뺀다. 빠진 묶음은 지운다 */
  @NotOmitted()
  @IsId()
  productOptionSetId?: number;

  /** 묶음 이름 1~30자 */
  @IsName(
    30,
    '옵션 묶음 이름을 입력해 주세요.',
    '옵션 묶음 이름은 30자까지입니다.',
  )
  name: string;

  /** 필수 선택 */
  @IsBoolean()
  isRequired: boolean;

  /** 다중 선택 */
  @IsBoolean()
  isMultiple: boolean;

  /** 사용 여부 — 빼면 사용 */
  @NotOmitted()
  @IsBoolean()
  @ApiProperty({ required: false })
  isActive: boolean = true;

  /** 옵션 — 보낸 차례가 노출 순서 */
  @IsArray()
  @ArrayMaxSize(OPTION_MAX)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SaveProductOptionDto)
  options: SaveProductOptionDto[];
}

/** 세트에 넣은 단일 상품 한 줄. 같은 상품이 두 개면 두 줄이다(수량 칸 없음). */
export class SaveProductComponentDto {
  /** 있던 줄이면 상세에서 받은 ID, 새로 넣은 줄이면 뺀다. 빠진 줄은 그 옵션 묶음과 함께 지운다 */
  @NotOmitted()
  @IsId()
  productComponentId?: number;

  /** 연결한 단일 상품 — 있던 줄의 상품은 바꿀 수 없다(빼고 새로 넣는다) */
  @IsId()
  componentProductId: number;

  /** 이 줄의 옵션 묶음 — [옵션 가져오기]로 복사한 것도 새 묶음으로 보낸다(묶음 ID 없이) */
  @IsArray()
  @ArrayMaxSize(OPTION_SET_MAX)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SaveProductOptionSetDto)
  optionSets: SaveProductOptionSetDto[];
}

/** 대상 점포 — 상세의 [대상 점포 설정]과 등록 · 수정이 같이 쓰는 칸 */
export class TargetStoresDto {
  /** true 면 표준 상품 리스트를 쓰는 모든 점포(storeIds 는 무시하고 고른 점포를 비운다), false 면 고른 점포만 */
  @IsBoolean()
  isAllStores: boolean;

  /** 고른 점포 전부 — isAllStores 가 false 면 하나 이상(고른 점포가 모두 폐점했으면 비어도 된다). 폐점한 점포의 매핑은 보내지 않아도 남는다 */
  @IsIdList(STORE_ID_MAX)
  storeIds: number[];
}

export class SaveProductDto extends TargetStoresDto {
  @IsEnum(ProductType)
  @ApiProperty({ enum: ProductType, enumName: 'ProductType' })
  productType: ProductType;

  /** 상품명 1~50자 */
  @IsName(50, '상품명을 입력해 주세요.', '상품명은 50자까지입니다.')
  name: string;

  /** 영어 이름 */
  @IsTranslatedName()
  nameEn?: string | null;

  /** 일본어 이름 */
  @IsTranslatedName()
  nameJa?: string | null;

  /** 중국어 간체 이름 */
  @IsTranslatedName()
  nameZhHans?: string | null;

  /** 중국어 번체 이름 */
  @IsTranslatedName()
  nameZhHant?: string | null;

  /** 상품소개 — 선택, 50자까지. 빈 값은 null 로 저장한다 */
  @IsOptionalText(
    50,
    '상품소개는 글자로 보내 주세요.',
    '상품소개는 50자까지입니다.',
  )
  description?: string | null;

  @IsEnum(ProductTaxType)
  @ApiProperty({ enum: ProductTaxType, enumName: 'ProductTaxType' })
  taxType: ProductTaxType;

  /** 표준가격(원) — 0 은 무료 */
  @IsPrice(PRICE_MESSAGE)
  standardPriceAmount: number;

  /** 표준 카테고리의 분류 — 선택. 2단계가 있는 1단계와 미사용 분류는 새로 고를 수 없다 */
  @IsIdList(CATEGORY_MAX)
  categoryIds: number[];

  /** 상품 뱃지 — 3개까지(이미 단 비활성 뱃지 포함). 비활성 뱃지는 새로 고를 수 없다 */
  @IsIdList(PRODUCT_BADGE_MAX, '상품 뱃지는 3개까지 고를 수 있습니다.')
  badgeIds: number[];

  /** 세트 구성 — 세트 상품이면 1줄 이상, 단일 상품이면 빈 목록. 보낸 차례가 순서다 */
  @IsArray()
  @ArrayMaxSize(COMPONENT_MAX)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SaveProductComponentDto)
  components: SaveProductComponentDto[];

  /** 옵션 묶음 — 단일 상품의 옵션, 세트 상품이면 「세트 공통」 */
  @IsArray()
  @ArrayMaxSize(OPTION_SET_MAX)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SaveProductOptionSetDto)
  optionSets: SaveProductOptionSetDto[];
}

/** 등록 — 새 상품은 늘 비활성이다(PL-13). 이미지는 등록한 뒤 이미지 경로로 올린다. */
export class CreateProductDto extends SaveProductDto {}

/** 수정 — 화면 전체를 보낸다. 빠진 묶음 · 줄은 지운다. */
export class UpdateProductDto extends SaveProductDto {
  /** 상세에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

export class UpdateProductStoresDto extends TargetStoresDto {
  /** 상세에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

/** 몸통에 updatedAt 이 없는 쓰기(상태 · 이미지 · 담기 · 빼기 · 분류와 카테고리 리스트 삭제)가 받는 쿼리 */
export class ScreenUpdatedAtQueryDto {
  /** 화면이 가진 updatedAt 그대로 — 보냈는데 그 사이 다른 관리자가 고쳤으면 409. 빼면 검사하지 않는다 — 목록 줄의 스위치처럼 화면에 updatedAt 이 없는 곳만 뺀다 */
  @IsOptional()
  @IsUpdatedAt()
  @ApiProperty({ required: false })
  updatedAt?: string;
}
