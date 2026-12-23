import { ApiProperty } from '@nestjs/swagger';
import type { StoreAmenityValue, Weekday } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { NO_NUL } from '../../common/no-nul';
import { IsDateOnly } from '../../common/is-date-only';
import { IsUpdatedAt } from '../../common/updated-at';
import { parseDateOnly } from '../../staff-members/kst-date';
import {
  emptyToNull,
  INT4_MAX,
  trimText,
} from '../../platform-admins/platform-admin-format';
import {
  digitsOnly,
  FLOOR_TYPES,
  type FloorType,
  STORE_STATUSES,
  STORE_TYPES,
  type StoreStatus,
  type StoreType,
} from '../store-format';
import {
  STORE_AMENITIES,
  STORE_SUB_IMAGE_MAX,
  TEN_MINUTE_TIME,
  WEEKDAYS,
} from '../store-operation-info';

const NUL_MESSAGE = '쓸 수 없는 문자가 있습니다.';

/**
 * DB CHECK(stores_sns_url_format)와 같은 모양. 제어 문자까지 막는 것은 DB 의 [:space:] 가 로캘에 따라 JS 의 \s 보다 넓어
 * 검증을 지난 값이 500 이 될 수 있어서다.
 */
// eslint-disable-next-line no-control-regex -- 제어 문자를 막는 것이 목적이다
const SNS_URL = /^https?:\/\/[^\s\u0000-\u001f\u007f-\u009f\u180e]+$/i;

/** 층별 정보 한 줄. 모든 칸이 선택이다. */
export class StoreFloorInputDto {
  /** 지상 · 지하 */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(FLOOR_TYPES)
  floorTypeCode?: FloorType | null;

  /** 층수 */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(999)
  floorNumber?: number | null;

  /** 매장평수 — 소수 1자리 */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(9_999_999.9)
  floorAreaPyeong?: number | null;

  /** 전용면적(㎡) — 소수 2자리 */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999.99)
  floorAreaSqm?: number | null;

  /** 좌석수 — 0 이상 */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(INT4_MAX)
  seatCount?: number | null;
}

const TIME_MESSAGE = '시각은 10분 단위 HH:MM 입니다.';

/**
 * 요일 하나의 영업시간. 정기 휴무 요일도 시각을 받는다. 시작 · 끝은 함께 넣고, 끝은 시작보다 뒤(같은 날 안)여야 한다 — 익일 마감이면
 * 시작보다 이르다.
 * 24시간 영업은 isOpen24Hours 에 시각 없이, 자정을 넘기는 영업은 closesNextDay 에 끝 < 시작으로 보낸다. 일곱 요일을 함께
 * 보내야 하는 것, 시각의 앞뒤, 전날 익일 마감과의 겹침은 서비스가 본다.
 */
export class StoreBusinessHourInputDto {
  @ApiProperty({ enum: WEEKDAYS, enumName: 'Weekday' })
  @IsIn(WEEKDAYS)
  dayOfWeek: Weekday;

  /** 정기 휴무 */
  @IsBoolean()
  isRegularHoliday: boolean;

  /** 영업 시작 — 10분 단위 HH:MM. @example 09:00 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @Matches(TEN_MINUTE_TIME, { message: TIME_MESSAGE })
  openTime?: string | null;

  /** 영업 끝 — 10분 단위 HH:MM. @example 18:00 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @Matches(TEN_MINUTE_TIME, { message: TIME_MESSAGE })
  closeTime?: string | null;

  /** 24시간 영업 — 시각은 null 로 보낸다. 생략하면 false */
  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  isOpen24Hours?: boolean;

  /** 익일 마감 — 끝 시각이 다음 날(끝 < 시작, 예: 18:00 ~ 익일 02:00). 끝 = 시작(하루 내내)은 isOpen24Hours 로 보낸다. 생략하면 false */
  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  closesNextDay?: boolean;
}

/** 브레이크 타임 하나 — 시작 · 끝을 함께 받는다. */
export class StoreBreakTimeInputDto {
  /** 10분 단위 HH:MM. @example 15:00 */
  @Matches(TEN_MINUTE_TIME, { message: TIME_MESSAGE })
  startTime: string;

  /** 10분 단위 HH:MM, 시작과 다르다. 시작보다 이르면 자정을 넘는 브레이크 — 묶음의 영업 요일이 모두 익일 마감 · 24시간일 때만 받는다. @example 16:30 */
  @Matches(TEN_MINUTE_TIME, { message: TIME_MESSAGE })
  endTime: string;
}

/**
 * 브레이크 타임 — 평일(월~금) · 주말(토 · 일) 묶음마다 하나. 저장할 때 그 묶음 요일 행마다(휴무 요일 포함) 같은 값을 넣는다.
 * 묶음에서 영업시간이 있는 요일마다 그 영업시간 안이어야 한다. 빼거나 null 이면 그 묶음은 브레이크 타임이 없다.
 */
export class StoreBreakTimesInputDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsObject()
  @ValidateNested()
  @Type(() => StoreBreakTimeInputDto)
  weekday?: StoreBreakTimeInputDto | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsObject()
  @ValidateNested()
  @Type(() => StoreBreakTimeInputDto)
  weekend?: StoreBreakTimeInputDto | null;
}

/** 인증과 상관없이 직접 넣는 사업자정보. 빈 값은 지운다. */
export class StoreBusinessInputDto {
  /** 상호명 — 국세청이 돌려주지 않아 직접 넣는다. 50자. */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(50)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  tradeName?: string | null;

  /** 대표자 연락처 — 숫자 9~12자리(점포 연락처와 같다) */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @Matches(/^[0-9]{9,12}$/, {
    message: '대표자 연락처는 숫자 9~12자리입니다.',
  })
  ceoPhone?: string | null;

  /** 사업자 우편번호 — 숫자 5자리 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @Matches(/^[0-9]{5}$/, { message: '우편번호는 숫자 5자리입니다.' })
  zipCode?: string | null;

  /** 사업자 기본주소 — 주소 검색 결과 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(200)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  address?: string | null;

  /** 사업자 상세주소 — 100자 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  addressDetail?: string | null;

  /** 업태 — 50자 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(50)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  category?: string | null;

  /** 종목 — 50자 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(50)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  item?: string | null;
}

/** 사업자 진위확인에 넣는 세 값. 저장할 때 서버가 국세청에 다시 확인한다 — 화면의 결과를 믿지 않는다. */
export class BusinessIdentityInputDto {
  /** 사업자등록번호 — 하이픈은 빼고 숫자 10자리로 저장한다. @example 123-45-67890 */
  @IsString()
  @Transform(digitsOnly)
  @Matches(/^[0-9]{10}$/, { message: '사업자등록번호는 숫자 10자리입니다.' })
  bizRegistrationNumber: string;

  /** 대표자명 */
  @IsString()
  @Transform(trimText)
  @Length(1, 50)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  ceoName: string;

  /** 개업일자. @example 2020-03-02 */
  @IsDateOnly('개업일자는 YYYY-MM-DD 입니다.')
  openDate: string;
}

/**
 * 기본값이 있는 칸의 검사 조건. 빼고 보내면 기본값이고, null 은 검사해 400 이다 — @IsOptional 은 null 도
 * 건너뛰는데, null 은 기본값을 덮어쓴다.
 */
const notOmitted = (_: object, value: unknown) => value !== undefined;

/** 등록 · 수정이 같이 쓰는 칸. 수정은 화면 전체를 다시 보낸다(빠진 선택 칸은 지운다 — 인증한
 * 사업자등록번호 · 대표자명 · 개업일자만은 인증으로만 바뀐다). */
export class SaveStoreDto {
  /** 점포명 — 1~50자 */
  @IsString()
  @Transform(trimText)
  @Length(1, 50)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  name: string;

  /** 점포 연락처 — 숫자 9~12자리(12자리는 050X 평생번호, 예 050720331334) */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @Matches(/^[0-9]{9,12}$/, { message: '점포 연락처는 숫자 9~12자리입니다.' })
  phone?: string | null;

  /** 우편번호 — 숫자 5자리, 주소 검색 결과 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @Matches(/^[0-9]{5}$/, { message: '우편번호는 숫자 5자리입니다.' })
  zipCode?: string | null;

  /** 기본주소 — 주소 검색 결과 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(200)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  address?: string | null;

  /** 상세주소 — 100자 */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  addressDetail?: string | null;

  /** 위도 — −90~90, 소수 6자리 */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  /** 경도 — −180~180, 소수 6자리 */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  /** 위치 적용 여부 — 기본 사용. 3팀 출퇴근 위치 확인이 볼 자리다(아직 읽는 곳은 없다). */
  @ValidateIf(notOmitted)
  @IsBoolean()
  isLocationApplied: boolean = true;

  /** 층별 정보. 저장할 때마다 이 목록으로 바꾼다. 모든 칸이 빈 줄은 버린다. */
  @ValidateIf(notOmitted)
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => StoreFloorInputDto)
  floors: StoreFloorInputDto[] = [];

  /** 직접 넣는 사업자정보 */
  @ValidateIf(notOmitted)
  @IsObject()
  @ValidateNested()
  @Type(() => StoreBusinessInputDto)
  business: StoreBusinessInputDto = new StoreBusinessInputDto();

  /** 점포 소개 — 500자, 줄바꿈은 그대로 둔다(앞뒤 공백만 뺀다). 운영 조건이 아니다. */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500, { message: '점포 소개는 500자까지입니다.' })
  @Matches(NO_NUL, { message: NUL_MESSAGE })
  introduction?: string | null;

  /** SNS URL — http:// 또는 https:// 로 시작, 2048자. 빼거나 비우면 지운다. 운영 조건이 아니다. @example https://www.instagram.com/mori_coffee */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @MaxLength(2048, { message: 'SNS URL은 2048자까지입니다.' })
  @Matches(SNS_URL, {
    message: 'SNS URL은 http:// 또는 https://로 시작하는 주소로 입력해 주세요.',
  })
  snsUrl?: string | null;

  /**
   * 영업시간 — 비우거나(빈 목록, 기본) 월~일 일곱 요일을 함께 보낸다. 보낸 목록이 저장된 영업시간 전체가 된다(빼면 비운다).
   * 저장된 것과 같으면 다시 쓰지 않고 이력도 남지 않는다. 운영 조건이 아니다.
   */
  @ValidateIf(notOmitted)
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => StoreBusinessHourInputDto)
  businessHours: StoreBusinessHourInputDto[] = [];

  /** 브레이크 타임 — 평일 · 주말. 영업시간 행에 함께 저장한다. */
  @ValidateIf(notOmitted)
  @IsObject()
  @ValidateNested()
  @Type(() => StoreBreakTimesInputDto)
  breakTimes: StoreBreakTimesInputDto = new StoreBreakTimesInputDto();

  /** 편의시설 — 고른 것 전체(바꿔치기). 한글은 GET /enums/StoreAmenity. 서로 맞지 않는 값도 막지 않는다. */
  @ApiProperty({
    enum: STORE_AMENITIES,
    enumName: 'StoreAmenity',
    isArray: true,
  })
  @ValidateIf(notOmitted)
  @IsArray()
  @ArrayMaxSize(STORE_AMENITIES.length)
  @ArrayUnique({ message: '편의시설이 겹칩니다.' })
  @IsIn(STORE_AMENITIES, { each: true })
  amenities: StoreAmenityValue[] = [];

  /**
   * 사업자 인증. 인증한 화면에서만 보낸다 — 서버가 다시 확인하고 맞으면 사업자등록번호 · 대표자명 · 개업일자를
   * 저장한다. 이미 번호가 있는 점포는 재인증이라 번호 · 개업일자가 저장된 값과 같아야 한다.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => BusinessIdentityInputDto)
  businessVerification?: BusinessIdentityInputDto;
}

export class CreateStoreDto extends SaveStoreDto {
  /** 점포 유형 — 등록 뒤 바꾸지 않는다 */
  @IsIn(STORE_TYPES)
  storeTypeCode: StoreType;

  /**
   * 소속 BP — 보내지 않는다. 이 칸은 대상 BP(플랫폼 계정은 X-Bp-Code-Id 헤더의 BP, 그 밖의 계정은 소속 BP)와 같을
   * 때만 받는다(다르면 400). front 가 아직 보내서 남겨 둔 칸이다 — front 가 보내지 않게 되면 뺀다. 빼면 전역
   * 파이프가 이 키를 400 으로 막으므로 front 가 그만 보냈는지 먼저 확인한다.
   * @deprecated
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  bpCodeId?: number;
}

export class UpdateStoreDto extends SaveStoreDto {
  /** 점포 상태. 미운영 → 운영 · 폐점, 운영 → 폐점만. 그대로 두려면 지금 값을 보낸다. */
  @IsIn(STORE_STATUSES)
  storeStatus: StoreStatus;

  /** 상세에서 받은 updatedAt 그대로 — 그 사이 누가 고쳤으면 409. */
  @IsUpdatedAt()
  updatedAt: string;
}

const NOTICE_CONTENT_MAX = 200;
const NOTICE_DATE_MESSAGE = '공지 시작일과 종료일을 입력해 주세요.';

/** 줄바꿈을 LF 로 맞춘다 — 폼 전송이 CRLF 로 바꾸면 화면에서 200자인 글이 넘친다. */
const noticeText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : value;

/** 공지 내용의 잘못 — 화면이 message 배열을 이어 보이므로 문구가 하나만 나오게 한 검사로 본다. */
function noticeContentError(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return '공지 내용을 입력해 주세요.';
  if (value.length > NOTICE_CONTENT_MAX)
    return `공지 내용은 ${NOTICE_CONTENT_MAX}자까지입니다.`;
  return NO_NUL.test(value) ? null : NUL_MESSAGE;
}

/** 점포 공지 저장 — 점포마다 1건, 세 칸 모두 필수. 종료일이 시작일보다 앞서는지는 서비스가 본다. */
export class SaveStoreNoticeDto {
  /** 내용 — 200자. 줄바꿈은 남기되 CRLF · CR 은 LF 로 맞추고, 앞뒤 공백을 뺀다 */
  @ApiProperty({ minLength: 1, maxLength: NOTICE_CONTENT_MAX })
  @Transform(noticeText)
  @ValidateBy({
    name: 'noticeContent',
    validator: {
      validate: (value) => noticeContentError(value) === null,
      defaultMessage: (args) => noticeContentError(args?.value) ?? '',
    },
  })
  content: string;

  /** 시작일. @example 2026-12-16 */
  @IsDateOnly(NOTICE_DATE_MESSAGE)
  startDate: string;

  /** 종료일 — 시작일과 같은 날 가능. @example 2026-12-31 */
  // 시작일이 틀렸으면 어차피 400 이다 — 같은 문구가 두 번 나가지 않게 건너뛴다.
  @ValidateIf((o: SaveStoreNoticeDto) => parseDateOnly(o.startDate) !== null)
  @IsDateOnly(NOTICE_DATE_MESSAGE)
  endDate: string;
}

/** 서브 이미지 순서 바꾸기 — 지금 서브 이미지 전체를 새 순서로. 목록이 지금과 다르면(그 사이 올리거나 지움) 409. */
export class ReorderStoreSubImagesDto {
  /** 서브 이미지 fileId 를 보일 순서대로. @example [83, 81, 82] */
  @IsArray()
  @ArrayMaxSize(STORE_SUB_IMAGE_MAX)
  @ArrayUnique({ message: '같은 이미지가 두 번 있습니다.' })
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(INT4_MAX, { each: true })
  fileIds: number[];
}

/** 저장 전 인증 확인. 수정 화면이면 그 점포를 빼고 번호 중복을 본다. */
export class VerifyStoreBusinessDto extends BusinessIdentityInputDto {
  /** 수정 중인 점포. 등록 화면이면 보내지 않는다. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  storeId?: number;
}
