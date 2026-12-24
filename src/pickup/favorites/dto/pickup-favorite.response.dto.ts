import { PickupStoreSummaryDto } from '../../stores/dto/pickup-store.response.dto';

export class PickupFavoriteDto extends PickupStoreSummaryDto {
  /** 찜한 시각 — 최근 찜한 순 정렬에 쓴다 (FAV-10) */
  favoritedAt: Date;
}

export class PickupFavoriteListResponseDto {
  items: PickupFavoriteDto[];
  total: number;
}
