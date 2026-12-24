import { Type } from 'class-transformer';
import {
  Allow,
  IsIn,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const MINUTES = [5, 10, 15, 20, 25, 30];
const MINUTES_MESSAGE = '5분부터 30분까지 5분 단위로 정해 주세요.';
const BOUNDS_MESSAGE = '1부터 9999 사이로 정해 주세요.';

const isNumber = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 9999;

/** DB CHECK 와 같은 조건. 어긋나면 화면 문구, 맞으면 null. */
function rangeError(value: unknown): string | null {
  // 객체가 아닌 값은 ValidateNested 가 같은 문구로 알린다 — 여기서도 알리면 두 번 나간다.
  if (!(value instanceof Object)) return null;
  const { start, end } = value as Partial<PickupNumberRangeDto>;
  if (!isNumber(start) || !isNumber(end)) return BOUNDS_MESSAGE;
  if (start >= end) return '시작 번호는 끝 번호보다 작아야 합니다.';
  return end - start >= 99 ? null : '100개 이상으로 정해 주세요.';
}

export class PickupNumberRangeDto {
  /** 1~9999. */
  @Allow()
  start: number;

  /** 1~9999. 시작보다 크고, 번호가 100개 이상이어야 한다. */
  @Allow()
  end: number;
}

/** 보낸 칸만 저장한다. 명시적 null 은 받지 않는다. */
export class PatchOrderSettingsDto {
  /** 미접수 자동 취소 시간(분) — 5~30, 5분 단위. */
  @ValidateIf((_, v) => v !== undefined)
  @IsIn(MINUTES, { message: MINUTES_MESSAGE })
  autoCancelMinutes?: number;

  /** 도착 최소 시간(분) — 5~30, 5분 단위. */
  @ValidateIf((_, v) => v !== undefined)
  @IsIn(MINUTES, { message: MINUTES_MESSAGE })
  minPickupMinutes?: number;

  /** 픽업번호 번호대 — 오늘(한국 날짜) 픽업번호가 나가기 전이면 바로, 나간 뒤면 내일 0시부터 쓴다. */
  @ValidateIf((_, v) => v !== undefined)
  // 검사를 안쪽 칸이 아니라 여기에 두는 까닭: 안쪽에 두면 문구 앞에 `pickupNumberRange.` 가 붙는다.
  @ValidateBy({
    name: 'pickupNumberRange',
    validator: {
      validate: (value) => rangeError(value) === null,
      defaultMessage: (args) => rangeError(args!.value)!,
    },
  })
  @ValidateNested({ message: BOUNDS_MESSAGE })
  @Type(() => PickupNumberRangeDto)
  pickupNumberRange?: PickupNumberRangeDto;
}
