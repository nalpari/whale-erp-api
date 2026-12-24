// 매장 프로그램의 주문 상태 변경 요청 (S-SYCHNG · ORD-04 · ORD-05). 서비스는 범위를 다시 보지 않으므로 여기서 400 으로 막는다.
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { $Enums } from '@prisma/client';

const MAX_ID = 2_147_483_647;
const REASON = '사유는 1~50자이고 줄을 바꿀 수 없습니다.';
/**
 * 사유는 고객 화면에 한 줄로 보인다 — 제어 문자(줄바꿈 · 탭 · NUL 등)와 줄 구분 문자를 받지 않는다. 길이도 여기서 함께 본다:
 * DB CHECK 는 char_length(코드 포인트)로 세는데, MaxLength 는 「❤️」처럼 이체 선택자가 붙은 글자를 한 글자로 세어 51자 이상이 지나간다.
 */
const ONE_LINE = /^[^\p{Cc}\u2028\u2029]{1,50}$/u;
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** 점포 거부 · 점포 취소 — 사유는 고객에게 그대로 보인다 */
export class StoreOrderReasonRequestDto {
  @Transform(trim)
  @IsString()
  @Matches(ONE_LINE, { message: REASON })
  reason: string;
}

export class StoreOrderRemakeItemRequestDto {
  /** 주문의 메뉴 줄 ID */
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  orderItemId: number;

  /** 다시 만들 수량 — 그 줄의 수량을 넘을 수 없다(서비스가 본다) */
  @IsInt()
  @Min(1)
  @Max(20)
  quantity: number;
}

/** 재제조 등록 (ORD-05) */
export class StoreOrderRemakeRequestDto extends StoreOrderReasonRequestDto {
  /** 매장 과실 · 고객 실수 */
  @IsEnum($Enums.PickupRemakeFaultType)
  faultType: $Enums.PickupRemakeFaultType;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique(
    (i: unknown) =>
      typeof i === 'object' && i !== null
        ? (i as { orderItemId?: unknown }).orderItemId
        : i,
    { message: '같은 메뉴 줄을 두 번 보낼 수 없습니다.' },
  )
  // 줄이 배열이면 ValidateNested 가 안으로 들어가 통과시킨다 — 객체만 받는다
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => StoreOrderRemakeItemRequestDto)
  items: StoreOrderRemakeItemRequestDto[];
}
