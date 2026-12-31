import { ApiProperty } from '@nestjs/swagger';
import { StoreAmenityValue, Weekday } from '@prisma/client';
import {
  STORE_AMENITIES,
  WEEKDAYS,
} from '../../../stores/store-operation-info';

/** 저장소 파일의 300초 주소. 서명에 실패하면 null 이고 앱은 기본 그림을 보인다. */
export class PickupImageDto {
  url: string | null;
}

/** 점포 공지 — 오늘이 게시 기간 안일 때만 온다. */
export class PickupStoreNoticeDto {
  content: string;
  /** @example 2026-12-16 */
  startDate: string;
  /** @example 2026-12-31 */
  endDate: string;
}

/** 점포 메인 머리 (SMN-06 · 07 · 12). */
export class PickupStoreResponseDto {
  storeId: number;
  /** 웨일ERP 점포명 */
  name: string;
  /** 점포 소개 — 줄바꿈 그대로 */
  introduction: string | null;
  notice: PickupStoreNoticeDto | null;
  /** 대표 이미지 다음 서브 이미지를 정한 순서로. 비면 기본 그림 */
  images: PickupImageDto[];
  /** 영업중 — 주문받기 ON 이고 연결 신호가 1분 안 (ORD-07). 아니면 준비중 */
  isOpen: boolean;
  /** 픽업완료 주문 수 */
  orderCount: number;
  favoriteCount: number;
  /** 내 찜 — 고객 인증이 붙기 전에는 늘 false */
  isFavorite: boolean;
}

/** 홈 목록의 점포 하나 (F-STRLST). 앱이 좌표로 거리 · 5km · 정렬을 한다. */
export class PickupStoreSummaryDto {
  storeId: number;
  /** 웨일ERP 점포명 */
  name: string;
  /** 위도 — 비면 거리를 셀 수 없다 */
  latitude: number | null;
  longitude: number | null;
  /** 영업중 — 주문받기 ON 이고 연결 신호가 1분 안 (ORD-07). 아니면 준비중 */
  isOpen: boolean;
  /** 찜 수 */
  favoriteCount: number;
  /** 픽업완료 주문 수(전체 기간) */
  orderCount: number;
}

/** 홈 목록 (API 1) — 목록 응답 규칙(okf/conventions/naming.md)대로 { items, total }. 쪽을 나누지 않아 total 은 items 수다. */
export class PickupStoreListResponseDto {
  items: PickupStoreSummaryDto[];
  total: number;
}

/** 검색 결과의 대표 메뉴 — 이름과 그 점포의 픽업오더 적용 가격 (F-STRSCH) */
export class PickupSearchMenuDto {
  name: string;
  priceAmount: number;
}

export class PickupMenuStoreDto extends PickupStoreSummaryDto {
  menu: PickupSearchMenuDto;
}

export class PickupMenuStoreListDto {
  items: PickupMenuStoreDto[];
  total: number;
}

/** [매장] 점포명이 맞는 점포 · [메뉴] 맞은 메뉴를 파는 점포. 사진 · 주소는 카드(API 2)로 받는다 */
export class PickupStoreSearchResponseDto {
  stores: PickupStoreListResponseDto;
  menuStores: PickupMenuStoreListDto;
}

/** 홈 · 즐겨찾기 카드의 나머지 값 (F-STRLST). */
export class PickupStoreCardDto {
  storeId: number;
  /** 도로명주소(상세주소 뺌) — 동 단위 주소는 앱이 끝 괄호에서 뽑는다 */
  address: string | null;
  /** 대표 이미지(없으면 서브 첫 장) 썸네일 주소 — 사진이 없거나 서명에 실패하면 null */
  imageUrl: string | null;
  /** 점포 메인에서 먼저 보이는 메뉴 이름(3개까지) */
  menuNames: string[];
}

/** 마케팅 표시 뱃지 (SMN-14). */
export class PickupBadgeDto {
  name: string;
  /** @example #00875f */
  color: string;
}

/** 메뉴 목록 한 줄. */
export class PickupMenuDto {
  productId: number;
  name: string;
  /** 상품소개 — 비면 줄을 두지 않는다 */
  description: string | null;
  /** 목록 이미지의 썸네일 주소 */
  imageUrl: string | null;
  /** 적용 가격(부가세 포함) — 프로모션 → 일반 → 표준가격 (SMN-04) */
  priceAmount: number;
  /** 프로모션 가격이 이 값보다 쌀 때만 취소선으로 보일 판매가. 아니면 null */
  listPriceAmount: number | null;
  /** 일시품절 — 흐리게, 누를 수 없음 (SMN-05) */
  isSoldOut: boolean;
  badges: PickupBadgeDto[];
}

export class PickupMenuGroupDto {
  categoryId: number;
  name: string;
  menus: PickupMenuDto[];
}

/** 1단계 분류(탭) 하나 — 바로 배정한 메뉴 다음 2단계 분류 묶음 (SMN-02). */
export class PickupMenuSectionDto extends PickupMenuGroupDto {
  groups: PickupMenuGroupDto[];
}

/** 점포 메인 메뉴 목록. 둘 다 비면 「준비된 메뉴가 없습니다.」 */
export class PickupStoreMenusResponseDto {
  sections: PickupMenuSectionDto[];
  /** 분류를 쓰지 않는 상품 리스트의 메뉴(상품 번호 순서). 보통은 빈 목록 */
  uncategorized: PickupMenuDto[];
}

/** 요일 하나의 영업시간 — 시각은 HH:MM. 문구(「월화수목 07:30~21:00」)는 앱이 만든다 (SIF-10). */
export class PickupBusinessHourDto {
  @ApiProperty({ enum: WEEKDAYS, enumName: 'Weekday' })
  dayOfWeek: Weekday;
  isRegularHoliday: boolean;
  openTime: string | null;
  closeTime: string | null;
  isOpen24Hours: boolean;
  /** 끝 시각이 다음 날 */
  closesNextDay: boolean;
}

export class PickupBreakTimeDto {
  /** @example 15:00 */
  startTime: string;
  /** @example 16:00 */
  endTime: string;
}

/** 브레이크 타임 — 평일(월~금) · 주말(토 · 일) 묶음, 없으면 null. */
export class PickupBreakTimesDto {
  weekday: PickupBreakTimeDto | null;
  weekend: PickupBreakTimeDto | null;
}

export class PickupAmenityDto {
  @ApiProperty({ enum: STORE_AMENITIES, enumName: 'StoreAmenityValue' })
  value: StoreAmenityValue;
  /** @example 무선 인터넷 */
  label: string;
}

/** 매장정보 (SIF). 비어 있는 값은 줄을 숨긴다 (SIF-05). */
export class PickupStoreInfoResponseDto {
  storeId: number;
  name: string;
  bizCeoName: string | null;
  /** 하이픈 없는 10자리 (SIF-14) */
  bizRegistrationNumber: string | null;
  /** 점포 주소 + 상세주소 */
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  /** 웨일ERP 표기 그대로 (SIF-04) */
  phone: string | null;
  /** 월~일. 넣지 않은 점포는 빈 목록 */
  businessHours: PickupBusinessHourDto[];
  breakTimes: PickupBreakTimesDto;
  introduction: string | null;
  notice: PickupStoreNoticeDto | null;
  /** enum 순서 */
  amenities: PickupAmenityDto[];
  snsUrl: string | null;
  /** 도착 최소 시간(분, ORD-17) — 장바구니가 선택할 수 있는 예상 픽업시간. 결제 전 확인의 minPickupMinutes 와 같은 기준이다 */
  minPickupMinutes: number;
}

export class PickupOptionDto {
  productOptionId: number;
  name: string;
  /** 「+가격」 — 0 원은 「+0원」 (MNU-05) */
  extraPriceAmount: number;
  /** 비면 수량을 선택하지 않는 옵션 */
  maxQuantity: number | null;
  /** 메뉴 가격에 든 기본 수량 (MNU-07) */
  defaultQuantity: number | null;
  /** 선택한 채로 시작 (MNU-04) */
  isDefault: boolean;
  isSoldOut: boolean;
}

export class PickupOptionSetDto {
  name: string;
  /** 「필수선택」 — 하나 이상 선택해야 장바구니에 넣는다 */
  isRequired: boolean;
  /** 체크박스, 아니면 라디오 */
  isMultiple: boolean;
  options: PickupOptionDto[];
}

/** 메뉴 상세 (MNU-01 ~ 07). 담기 전 확인과 같은 값이다. */
export class PickupMenuDetailResponseDto {
  productId: number;
  name: string;
  description: string | null;
  /** 목록 이미지 원본의 주소 */
  imageUrl: string | null;
  badges: PickupBadgeDto[];
  priceAmount: number;
  listPriceAmount: number | null;
  isSoldOut: boolean;
  /** 점포가 영업중인지 — 준비중이면 [장바구니 담기]를 막는다 (SMN-06) */
  isOpen: boolean;
  /** 활성인 SET 만 노출 순서로. 비면 옵션 영역을 두지 않는다 */
  optionSets: PickupOptionSetDto[];
}

/** 홈 카드 (API 2) — 받은 순서대로. total 은 items 수(보이지 않는 점포를 뺀 수)다. */
export class PickupStoreCardListResponseDto {
  items: PickupStoreCardDto[];
  total: number;
}
