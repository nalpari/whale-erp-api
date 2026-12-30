import {
  ArrayMinSize,
  IsBoolean,
  IsOptional,
  ValidateIf,
} from 'class-validator';
import { IsName } from '../../base-info/base-info.dto';
import { IsUpdatedAt } from '../../common/updated-at';
import { IsId, IsIdList, NotOmitted } from '../../products/dto/product.dto';

/** 한 번에 받는 ID 수 — 저장이 끝없이 길어지지 않게 두는 안전선이다. 분류 코드는 4자리라 9,999개를 넘지 않는다. */
const PRODUCT_ID_MAX = 5_000;
const CATEGORY_ID_MAX = 9_999;

const IsListName = () =>
  IsName(30, '리스트명을 입력해 주세요.', '리스트명은 30자까지입니다.');
const IsCategoryName = () =>
  IsName(30, '분류명을 입력해 주세요.', '분류명은 30자까지입니다.');

/** 카테고리 리스트 등록 · 복사 */
export class CreateCategoryListDto {
  /** 리스트명 1~30자 — BP 안에서 겹치면 409 */
  @IsListName()
  name: string;

  /** 붙일 상품 리스트 — 카테고리 리스트가 아직 없는 것만. 등록한 뒤 바꿀 수 없다 */
  @IsId()
  productListId: number;
}

/** 카테고리 리스트 복사 — 표준 카테고리에서도, 카테고리 리스트에서도 */
export class CopyCategoryListDto extends CreateCategoryListDto {
  /**
   * 복사할 분류 — 복사 창 트리에서 체크한 분류. 보내지 않으면 전부 복사한다. 2단계를 넣으면 상위 1단계도 함께
   * 복사하고, 1단계만 넣으면 하위 2단계는 복사하지 않는다. 빈 배열 · null · 원본에 없는 분류는 400
   */
  @NotOmitted()
  @ArrayMinSize(1, { message: '복사할 분류를 선택해 주세요.' })
  @IsIdList(CATEGORY_ID_MAX)
  categoryIds?: number[];
}

export class UpdateCategoryListDto {
  /** 리스트명 1~30자 — BP 안에서 겹치면 409 */
  @IsListName()
  name: string;

  /** true 사용 · false 미사용 */
  @IsBoolean()
  isActive: boolean;

  /** 트리에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

/** 분류 추가 — 사용 상태로 형제 맨 아래에 붙는다 */
export class CreateCategoryDto {
  /** 표준 카테고리나 카테고리 리스트의 ID */
  @IsId()
  categoryListId: number;

  /** 상위 1단계 분류 — 비우면 1단계로 만든다. 상품을 직접 배정한 1단계에는 만들 수 없다(409) */
  @IsOptional()
  @IsId()
  parentCategoryId?: number | null;

  /** 분류명 1~30자 */
  @IsCategoryName()
  name: string;

  /** 트리에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

export class UpdateCategoryDto {
  /** 분류명 1~30자 */
  @IsCategoryName()
  name: string;

  /** true 사용 · false 미사용 */
  @IsBoolean()
  isActive: boolean;

  /** 트리에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

/** 형제 분류의 순서 */
export class ReorderCategoriesDto {
  /** 표준 카테고리나 카테고리 리스트의 ID */
  @IsId()
  categoryListId: number;

  /** 2단계를 옮겼으면 그 상위 1단계 분류, 1단계를 옮겼으면 null */
  @ValidateIf((_: object, value: unknown) => value !== null)
  @IsId()
  parentCategoryId: number | null;

  /** 형제 분류 전부를 새 순서로 */
  @ArrayMinSize(1)
  @IsIdList(CATEGORY_ID_MAX)
  categoryIds: number[];

  /** 트리에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

/** 분류의 배정 상품 전부 — 배정 · 빼기 · 모두 빼기 · 순서 · 등록순이 모두 이것 하나다 */
export class UpdateCategoryProductsDto {
  /** 남길 상품 전부를 노출 순서로 — 빠진 상품은 배정이 풀린다 */
  @IsIdList(
    PRODUCT_ID_MAX,
    '한 분류에 배정할 수 있는 상품은 5,000개까지입니다.',
  )
  productIds: number[];

  /** 트리에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}
