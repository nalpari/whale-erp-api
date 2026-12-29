import { OmitType } from '@nestjs/swagger';
import { PickupMenuDetailResponseDto } from './pickup-store.response.dto';

/** 토스 POS 플러그인의 메뉴 상세 — 픽업 메뉴 상세에서 영업 여부만 뺐다. 가격 · 품절 · 옵션은 POS 판매 채널 값이다. */
export class PosMenuDetailResponseDto extends OmitType(
  PickupMenuDetailResponseDto,
  ['isOpen'] as const,
) {}
