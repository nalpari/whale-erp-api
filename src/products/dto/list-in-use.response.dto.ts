/** 리스트를 쓰는 점포 — 폐점 · 삭제한 점포는 들지 않는다 */
export class InUseStoreDto {
  storeId: number;
  /** @example ST000001 */
  storeCode: string;
  name: string;
  /** 공통코드 STORE_TYPE @example DIRECT */
  storeTypeCode: string;
  /** 공통코드 STORE_STATUS — 폐점은 오지 않는다 @example OPERATING */
  storeStatusCode: string;
}

/** 쓰는 점포가 있어 막은 409(`code: LIST_IN_USE_BY_STORES`) — 상품 리스트 적용 점포 저장은 빼려는 점포 중 판매하는 점포가 있을 때. `code` · `stores` 가 없는 다른 409(동시 수정 · 이름 중복)는 Nest 기본 모양이다 */
export class ListInUseConflictResponseDto {
  statusCode: number;
  error: string;
  /** @example 점포 2곳이 쓰는 상품 리스트라 삭제할 수 없습니다. 적용 점포를 먼저 빼 주세요. 판매 중인 점포는 점포의 상품 리스트 선택부터 바꿔 주세요. */
  message: string;
  /** 쓰는 점포가 있을 때만 @example LIST_IN_USE_BY_STORES */
  code?: string;
  /** 막은 까닭이 된 점포 — 이름순. 상품 리스트 적용 점포 저장에서는 빼려는 점포 중 판매하는 점포만 */
  stores?: InUseStoreDto[];
}
