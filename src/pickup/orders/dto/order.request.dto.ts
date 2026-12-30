// 고객 앱이 보내는 결제 전 확인 · 주문 요청 (S-PYCHCK). 범위를 넘는 값은 서비스까지 오지 않게 400 으로 막는다 —
// 서비스는 줄 수량 · 요청사항을 다시 보지 않아 DB 제약에 걸려 500 이 된다. 겹친 옵션 · 옵션 수량은 서비스도 OPTION_INVALID 로 본다.
// 줄 수 · 픽업시간 · 금액은 고객에게 알릴 것이라 400 이 아니라 확인 결과(issues)로 준다.
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { MAX_LINE_QUANTITY } from '../order-rules';

const MAX_ID = 2_147_483_647;
/** 한 줄에 고를 수 있는 옵션 수 — 장바구니 요청과 같다 */
const MAX_OPTIONS = 50;
/** 받는 줄 수 — 20줄을 넘으면 CART_FULL 로 알리므로 그보다 넉넉하게, 터무니없는 요청만 막는다 */
const MAX_REQUEST_LINES = 100;
/**
 * 요청사항 1~80자 — DB CHECK 처럼 코드 포인트로 센다. NUL 은 PostgreSQL text 가 받지 않는다.
 * 앞뒤 공백을 떼고, 남는 것이 없으면 요청사항이 없는 것(null)이다.
 */
// eslint-disable-next-line no-control-regex -- NUL 을 막는 것이 목적이다
const REQUEST_NOTE = /^[^\u0000]{1,80}$/u;
const QUANTITY = `수량은 1~${MAX_LINE_QUANTITY} 입니다.`;
const SAME_OPTION = '같은 옵션을 두 번 보낼 수 없습니다.';
const optionIdOf = (o: unknown) =>
  typeof o === 'object' && o !== null
    ? (o as { productOptionId?: unknown }).productOptionId
    : o;

export class OrderOptionInputDto {
  @ApiProperty({ type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  productOptionId: number;

  /** 옵션 수량 — 수량을 정하지 않는 옵션은 1. 옵션마다의 최대 수량은 서비스가 메뉴 값으로 본다 */
  @ApiProperty({ type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  quantity: number;
}

export class OrderLineInputDto {
  @ApiProperty({ type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  productId: number;

  /** 1~20 */
  @ApiProperty({ type: 'integer' })
  @IsInt()
  @Min(1, { message: QUANTITY })
  @Max(MAX_LINE_QUANTITY, { message: QUANTITY })
  quantity: number;

  @ApiProperty({
    maxItems: MAX_OPTIONS,
    type: () => [OrderOptionInputDto],
    description: '같은 productOptionId 는 한 번만',
  })
  @IsArray()
  @ArrayMaxSize(MAX_OPTIONS)
  @ArrayUnique(optionIdOf, { message: SAME_OPTION })
  // 줄이 배열이면 ValidateNested 가 안으로 들어가 통과시킨다 — 객체만 받는다
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => OrderOptionInputDto)
  options: OrderOptionInputDto[];

  /**
   * 앱이 보인 줄 금액(원) — 지금 가격과 다르면 PRICE_CHANGED. 비교에만 쓰므로 정수 칸 상한이 아니라 안전한 정수까지 받는다 —
   * 결제 상한을 넘는 줄도 400 이 아니라 ABOVE_MAXIMUM_AMOUNT 로 알린다
   */
  @ApiProperty({ type: 'integer', format: 'int64' })
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  shownLineAmount: number;
}

/** 결제 전 확인 · [동의하고 결제] (S-PYCHCK) */
export class OrderRequestDto {
  @ApiProperty({ type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  storeId: number;

  /** 선택한 예상 픽업시간(분) — 0(지금) · 5 · 10 · 15 · 20 · 30 중 점포의 지금 도착 최소 시간 이상이 아니면 PICKUP_MINUTES_UNAVAILABLE */
  @ApiProperty({ type: 'integer' })
  @IsInt()
  @Min(0)
  @Max(MAX_ID)
  pickupMinutes: number;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description:
      '요청사항 — 앞뒤 공백을 뗀 뒤 1~80자(코드 포인트). 떼고 비면 없는 것(null). 길이는 공백을 뗀 뒤에 센다',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsOptional()
  @IsString()
  @Matches(REQUEST_NOTE, { message: '요청사항은 1~80자입니다.' })
  requestNote?: string | null;

  @ApiProperty({
    minItems: 1,
    maxItems: MAX_REQUEST_LINES,
    type: () => [OrderLineInputDto],
    description: '20줄을 넘으면 CART_FULL',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_REQUEST_LINES)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => OrderLineInputDto)
  lines: OrderLineInputDto[];
}
