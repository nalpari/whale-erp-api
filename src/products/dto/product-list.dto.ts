import { IsName, ListBaseInfoQueryDto } from '../../base-info/base-info.dto';
import { IsUpdatedAt } from '../../common/updated-at';
import { IsIdList, STORE_ID_MAX } from './product.dto';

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
