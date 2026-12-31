import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  IsName,
  ListBaseInfoQueryDto,
  toBoolean,
  toName,
} from '../../base-info/base-info.dto';
import { INT4_MAX } from '../../platform-admins/platform-admin-format';
import { NO_NUL } from '../../common/no-nul';
import { IsUpdatedAt } from '../../common/updated-at';
import { IsIdList, STORE_ID_MAX } from './product.dto';

/** 한 번에 담는 상품 수 */
export const BULK_PRODUCT_MAX = 500;
/** 담은 상품 쪽 조회의 한 쪽 건수 — 화면의 10줄 고정 영역 때문에 10 도 받는다 */
export const LIST_PRODUCT_PAGE_SIZES = [10, 50, 100] as const;

const IsListName = () =>
  IsName(50, '리스트명을 입력해 주세요.', '리스트명은 50자까지입니다.');

/** 상품 리스트 목록 검색. keyword 는 리스트명에서 찾는다. */
export class ListProductListsQueryDto extends ListBaseInfoQueryDto {}

/** 등록 — 이름만 받아 비활성으로 만든다. 상품 · 점포는 상세에서 넣는다. */
export class CreateProductListDto {
  /** 리스트명 1~50자 */
  @IsListName()
  name: string;
}

/** 복사 — 포함한 상품을 새 상품 리스트에 넣는다. 원본은 변경되지 않는다 */
export class CopyProductListDto {
  /** 새 리스트명 1~50자 */
  @IsListName()
  name: string;

  /** 적용 점포도 복사할지 — 복사 창의 체크박스. true 여도 폐점 · 삭제한 점포는 제외한다 */
  @IsBoolean()
  includeStores: boolean;
}

export class UpdateProductListDto {
  /** 리스트명 1~50자 */
  @IsListName()
  name: string;

  /** 상세에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

export class UpdateProductListStoresDto {
  /** 적용할 점포 전부 — 빠진 점포는 푼다. 폐점한 점포의 적용은 보내지 않아도 남는다 */
  @IsIdList(STORE_ID_MAX)
  storeIds: number[];

  /** 상세에서 받은 updatedAt 그대로 — 그 사이 다른 관리자가 고쳤으면 409 */
  @IsUpdatedAt()
  updatedAt: string;
}

/** 상품 일괄 담기 */
export class AddProductListProductsDto {
  /** 담을 상품 ID 1~500개 — 같은 ID 는 한 번만 센다. 이미 담긴 상품은 건너뛴다. 없거나 다른 BP 의 상품이 하나라도 있으면 아무것도 담지 않고 404 */
  @IsArray()
  @ArrayMinSize(1, { message: '담을 상품을 골라 주세요.' })
  @ArrayMaxSize(BULK_PRODUCT_MAX, {
    message: `상품은 한 번에 ${BULK_PRODUCT_MAX}개까지 담을 수 있습니다.`,
  })
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(INT4_MAX, { each: true })
  productIds: number[];

  /** 상세에서 받은 updatedAt 그대로 — 보냈는데 그 사이 다른 관리자가 고쳤으면 409. 빼면 검사하지 않는다 */
  @IsOptional()
  @IsUpdatedAt()
  updatedAt?: string;
}

/** 담은 상품 쪽 조회. 조건은 모두 AND, 최근에 넣은 것이 위 */
export class ListProductListProductsQueryDto {
  /** 상품명 · 상품 코드에서 찾는 글자 — 공백 · 대소문자를 무시하고 들어 있으면 나온다 */
  @IsOptional()
  @IsString()
  @Transform(toName)
  @MaxLength(50)
  @Matches(NO_NUL, { message: '쓸 수 없는 문자가 있습니다.' })
  keyword?: string;

  /** true 면 미배정만 — 이 리스트의 카테고리 리스트에서 쓰는 분류에 배정되지 않은 상품. 카테고리 리스트가 없으면 늘 빈 목록 */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  unassignedOnly?: boolean;

  /** 쪽 번호 — 1부터 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  page: number = 1;

  /** 한 쪽 건수 — 10 · 50 · 100, 기본 50 */
  @IsOptional()
  @Type(() => Number)
  @IsIn(LIST_PRODUCT_PAGE_SIZES)
  pageSize: (typeof LIST_PRODUCT_PAGE_SIZES)[number] = 50;
}
