// 고객 앱이 보내는 장바구니 요청 (F-CRTEDT · S-MDCART · S-CEQTYD · S-CEOPTC). 범위를 넘는 값은 서비스까지 오지 않게 400 으로 막는다 —
// 서비스는 범위를 다시 보지 않아, 넘친 수량 · 겹친 옵션은 DB 제약에 걸려 500 이 된다.
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { NO_NUL } from '../../../common/no-nul';
import { MAX_CART_LINES, MAX_LINE_QUANTITY } from '../../orders/order-rules';

const MAX_ID = 2_147_483_647;
/** 한 줄에 고를 수 있는 옵션 수 — 메뉴의 옵션 묶음보다 넉넉하게, 터무니없는 요청만 막는다 */
const MAX_OPTIONS = 50;
const MAX_NAME = 200;
const NUL_MESSAGE = '이름에 쓸 수 없는 글자가 있습니다.';

/** 옵션 번호로 겹침을 본다 — 객체가 아닌 줄은 아래 ValidateNested 가 400 으로 막는다 */
const optionIdOf = (o: unknown) =>
  typeof o === 'object' && o !== null
    ? (o as { productOptionId?: unknown }).productOptionId
    : o;
const SAME_OPTION = '같은 옵션을 두 번 보낼 수 없습니다.';
const QUANTITY = `수량은 1~${MAX_LINE_QUANTITY} 입니다.`;

export class CartOptionInputDto {
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  productOptionId: number;

  /** 옵션 수량 — 수량을 정하지 않는 옵션은 1. 옵션마다의 최대 수량은 서비스가 메뉴 값으로 본다 */
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  quantity: number;
}

/** 담기 (S-MDCART) */
export class AddCartItemDto {
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  storeId: number;

  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  productId: number;

  /** 1~20 */
  @IsInt()
  @Min(1, { message: QUANTITY })
  @Max(MAX_LINE_QUANTITY, { message: QUANTITY })
  quantity: number;

  @ApiProperty({
    maxItems: MAX_OPTIONS,
    type: () => [CartOptionInputDto],
    description: '같은 productOptionId 는 한 번만',
  })
  @IsArray()
  @ArrayMaxSize(MAX_OPTIONS)
  @ArrayUnique(optionIdOf, { message: SAME_OPTION })
  // 줄이 배열이면 ValidateNested 가 안으로 들어가 통과시킨다 — 객체만 받는다
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CartOptionInputDto)
  options: CartOptionInputDto[];

  /** 다른 점포 메뉴가 장바구니에 있을 때 앞의 메뉴를 모두 지운 뒤 넣는다 — 409 CART_OTHER_STORE 뒤 고객이 [담기]를 누르면 true 로 다시 보낸다 */
  @IsOptional()
  @IsBoolean()
  replaceOtherStore?: boolean;
}

/** 수량 바꾸기 (S-CEQTYD) */
export class ChangeCartQuantityDto {
  /** 1~20 */
  @IsInt()
  @Min(1, { message: QUANTITY })
  @Max(MAX_LINE_QUANTITY, { message: QUANTITY })
  quantity: number;
}

/** 옵션 바꾸기 (S-CEOPTC) — 그 줄의 옵션 전체를 보낸다 */
export class ChangeCartOptionsDto {
  @ApiProperty({
    maxItems: MAX_OPTIONS,
    type: () => [CartOptionInputDto],
    description: '같은 productOptionId 는 한 번만',
  })
  @IsArray()
  @ArrayMaxSize(MAX_OPTIONS)
  @ArrayUnique(optionIdOf, { message: SAME_OPTION })
  // 줄이 배열이면 ValidateNested 가 안으로 들어가 통과시킨다 — 객체만 받는다
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CartOptionInputDto)
  options: CartOptionInputDto[];
}

export class DeviceCartOptionDto extends CartOptionInputDto {
  /** 담을 때의 옵션명 — 지운 옵션을 알릴 때만 쓴다 */
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  optionName: string;
}

export class DeviceCartLineDto {
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  productId: number;

  /** 담을 때의 메뉴명 — 뺀 메뉴를 알릴 때만 쓴다 */
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  productName: string;

  /** 1~20 */
  @IsInt()
  @Min(1, { message: QUANTITY })
  @Max(MAX_LINE_QUANTITY, { message: QUANTITY })
  quantity: number;

  @ApiProperty({
    maxItems: MAX_OPTIONS,
    type: () => [DeviceCartOptionDto],
    description: '같은 productOptionId 는 한 번만',
  })
  @IsArray()
  @ArrayMaxSize(MAX_OPTIONS)
  @ArrayUnique(optionIdOf, { message: SAME_OPTION })
  // 줄이 배열이면 ValidateNested 가 안으로 들어가 통과시킨다 — 객체만 받는다
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DeviceCartOptionDto)
  options: DeviceCartOptionDto[];
}

/** 기기 장바구니 — 비회원 확인 · 로그인 때 옮기기. 줄은 최근 담은 것이 위 */
export class DeviceCartDto {
  /** 줄이 있으면 필수. 빈 장바구니는 null 이어도 된다 */
  // 빈 장바구니의 null 만 건너뛴다 — 다른 값은 줄이 없어도 검사한다
  @ValidateIf(
    (o: DeviceCartDto) =>
      o.storeId !== null || !Array.isArray(o.lines) || o.lines.length > 0,
  )
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  storeId: number | null;

  @ApiProperty({ maxItems: MAX_CART_LINES, type: () => [DeviceCartLineDto] })
  @IsArray()
  @ArrayMaxSize(MAX_CART_LINES, {
    message: `장바구니는 ${MAX_CART_LINES}줄까지입니다.`,
  })
  // 줄이 배열이면 ValidateNested 가 안으로 들어가 통과시킨다 — 객체만 받는다
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DeviceCartLineDto)
  lines: DeviceCartLineDto[];
}
