import { BadRequestException } from '@nestjs/common';
import type { SaveProductDto } from './dto/product.dto';

/** 상품 하나에 다는 뱃지 — 이미 단 비활성 뱃지도 센다(PL-48). */
export const PRODUCT_BADGE_MAX = 3;
/** 상품 하나의 옵션 묶음과 옵션 줄(연결 상품의 것도 합쳐) — 저장이 제한 시간 안에 끝나게 두는 안전선이다. */
const OPTION_SET_TOTAL_MAX = 200;
const OPTION_TOTAL_MAX = 1_000;

type Composition = Pick<
  SaveProductDto,
  'productType' | 'components' | 'optionSets'
>;

/** DB 를 읽지 않고 가릴 수 있는 상품 구성 검사(PL-12 · 46 · 47). 어긋나면 400. */
export function assertComposition(dto: Composition): void {
  if (dto.productType === 'SET' && dto.components.length === 0)
    throw new BadRequestException('세트에 넣을 상품을 1개 이상 골라 주세요.');
  if (dto.productType === 'SINGLE' && dto.components.length > 0)
    throw new BadRequestException(
      '세트에 넣은 상품을 모두 빼야 단일 상품으로 저장할 수 있습니다.',
    );
  if (hasRepeat(dto.components.map((c) => c.productComponentId)))
    throw new BadRequestException('같은 연결 상품 줄을 두 번 보냈습니다.');
  const sets = [
    ...dto.optionSets,
    ...dto.components.flatMap((c) => c.optionSets),
  ];
  if (sets.length > OPTION_SET_TOTAL_MAX)
    throw new BadRequestException(
      '상품 하나에는 옵션 묶음 200개까지 넣을 수 있습니다.',
    );
  if (sets.reduce((sum, s) => sum + s.options.length, 0) > OPTION_TOTAL_MAX)
    throw new BadRequestException(
      '상품 하나에는 옵션 1,000줄까지 넣을 수 있습니다.',
    );
  if (hasRepeat(sets.map((s) => s.productOptionSetId)))
    throw new BadRequestException('같은 옵션 묶음을 두 번 보냈습니다.');
  for (const { options } of sets) {
    for (const o of options) {
      if ((o.optionProductId === undefined) === (o.newOptionName === undefined))
        throw new BadRequestException(
          '옵션은 등록된 옵션 상품이나 새 옵션 이름 중 하나로 보내 주세요.',
        );
      if (o.defaultQuantity != null && o.defaultQuantity > (o.maxQuantity ?? 0))
        throw new BadRequestException(
          '기본 수량은 최대 수량까지만 넣을 수 있습니다.',
        );
    }
    if (options.filter(isDefaultOption).length > 1)
      throw new BadRequestException(
        '기본 선택은 옵션 묶음마다 하나만 정할 수 있습니다.',
      );
  }
}

/** 기본 수량을 넣으면 그 옵션이 기본 선택이 된다(PL-12). */
export function isDefaultOption(option: {
  isDefault: boolean;
  defaultQuantity?: number | null;
}): boolean {
  return option.isDefault || option.defaultQuantity != null;
}

/**
 * 이 상품에서 추가 가격을 따로 바꾼 줄인가 — 아닌 줄만 옵션 상품의 기본 추가 가격을 따라간다(PL-45). 있던 줄의 가격을
 * 그대로 보내면 표시도 그대로다: 따로 바꾼 값이 우연히 기본 가격과 같아졌다고 다시 따라가지 않게.
 */
export function isPriceOverridden(
  price: number,
  optionPrice: number,
  before: { extraPriceAmount: number; isPriceOverridden: boolean } | null,
): boolean {
  if (before?.extraPriceAmount === price) return before.isPriceOverridden;
  return price !== optionPrice;
}

export const PROMOTION_STATUS_LABELS = {
  SCHEDULED: '대기',
  ONGOING: '진행 중',
  ENDED: '종료',
} as const;
export type PromotionStatus = keyof typeof PROMOTION_STATUS_LABELS;
export const PROMOTION_STATUSES = Object.keys(
  PROMOTION_STATUS_LABELS,
) as PromotionStatus[];

/** 프로모션 상태는 저장하지 않고 기간으로 셈한다(PL-35). 기간이 없는 일반 가격 리스트는 null. today 는 한국 날짜 YYYY-MM-DD. */
export function promotionStatusOf(
  { startDate, endDate }: { startDate: Date | null; endDate: Date | null },
  today: string,
): PromotionStatus | null {
  if (!startDate || !endDate) return null;
  if (today < startDate.toISOString().slice(0, 10)) return 'SCHEDULED';
  return today > endDate.toISOString().slice(0, 10) ? 'ENDED' : 'ONGOING';
}

function hasRepeat(ids: (number | undefined)[]): boolean {
  const sent = ids.filter((id) => id !== undefined);
  return new Set(sent).size !== sent.length;
}
