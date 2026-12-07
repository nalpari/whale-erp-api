import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateBy,
  ValidateNested,
} from 'class-validator';
import { IsDateOnly } from '../../common/is-date-only';
import {
  AttendanceHistoryEntryDto,
  AttendanceStoresQueryDto,
} from './attendance-records.dto';

export { AttendanceHistoryEntryDto };

const MAX_ID = 2_147_483_647;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const TIME_MESSAGE = '시각은 HH:mm 형식입니다.';
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const ZONED_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** 입력에 적힌 날짜 · 시각(분까지)이 달력에 있는가 — Date.parse 는 2월 30일을 3월 2일로 넘겨 읽기도 해서, 입력의 시간대로 되돌린 값과 견준다 */
const isZonedDateTime = (value: unknown): boolean => {
  if (typeof value !== 'string' || !ZONED_DATE_TIME.test(value)) return false;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return false;
  const zone = /(Z|([+-])(\d{2}):(\d{2}))$/.exec(value)!;
  const offsetMs =
    zone[1] === 'Z'
      ? 0
      : (zone[2] === '-' ? -1 : 1) *
        (Number(zone[3]) * 60 + Number(zone[4])) *
        60_000;
  return (
    new Date(ms + offsetMs).toISOString().slice(0, 16) === value.slice(0, 16)
  );
};

/**
 * 화면이 본 기록 시각(expectedCheckInAt · expectedCheckOutAt) — 날짜 · 시각 · 시간대가 모두 있는 ISO 만 받는다. @IsISO8601 은 주차 ·
 * 연중일(2026-W49-4 · 2026-338) · 시간대 없는 값도 통과시켜, 서버 시간대로 읽히거나 Date 로 못 읽혀 500 이 되었다(PR #341 리뷰)
 */
function IsZonedDateTime(): PropertyDecorator {
  return applyDecorators(
    // Swagger 플러그인은 여기 감춘 검증을 못 본다 — pattern 은 직접 적는다(설명은 칸의 주석)
    ApiProperty({ required: false, pattern: ZONED_DATE_TIME.source }),
    ValidateBy({
      name: 'isZonedDateTime',
      validator: {
        validate: isZonedDateTime,
        defaultMessage: () =>
          '기록 시각은 날짜 · 시각 · 시간대가 모두 있는 ISO 8601 형식입니다.',
      },
    }),
  );
}

/**
 * 기록 보정(WHALEERP-218) — 한 직원의 그날 출근 · 퇴근 짝을 고친다. 시각은 그 짝의 날(출근한 날, 한국)의 HH:mm 이고, 퇴근이 출근
 * 보다 이르면 다음 날이다(밤샘). 비어 있던 쪽에 시각을 주면 그 기록을 새로 만든다(퇴근 미등록 · 출근 미등록 보정).
 */
export class CorrectAttendanceDto {
  /** 출근 HH:mm. 출근이 있으면 필수 — 지우지는 않는다 */
  @IsOptional()
  @Matches(TIME, { message: TIME_MESSAGE })
  checkInTime?: string;

  /** 퇴근 HH:mm. 퇴근이 있으면 필수 */
  @IsOptional()
  @Matches(TIME, { message: TIME_MESSAGE })
  checkOutTime?: string;

  /**
   * 퇴근이 출근한 다음 날인가(출근이 있는 짝 — 출근 없는 퇴근을 채울 때 · 퇴근 시각이 없을 때는 무시). 주면 그대로 따른다 — false 인데 퇴근이 출근보다 이르거나 같으면 400. 퇴근은 출근한 다음
   * 날까지 받아 24시간 넘는 짝(09:00 → 다음 날 10:00)이 있어, 시각만으로는 날을 알 수 없다(PR #159 리뷰). 생략하면 예전처럼 짐작한다 —
   * 퇴근이 출근보다 이르거나 같으면 다음 날, 24시간 넘는 짝은 퇴근 시각을 그대로 두면 원래 퇴근 순간
   */
  // null 은 보내지 않은 것(짐작)으로 본다 — false(같은 날)로 읽히지 않게(PR #159 리뷰)
  @Transform(({ value }: { value: unknown }) => value ?? undefined)
  @IsOptional()
  @IsBoolean()
  checkOutNextDay?: boolean;

  /** 수정 사유 — 필수, 500자까지 */
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: '수정 사유를 입력해 주세요.' })
  @MaxLength(500)
  reason: string;

  /**
   * 화면이 본 출근 기록 시각 — 그사이 다른 관리자가 고쳤으면 409 ATTENDANCE_CHANGED. 출근이 없던 짝이면 생략.
   * 날짜 · 시각 · 시간대(Z 또는 ±HH:mm)가 모두 있는 ISO 8601 — 서버가 내려 준 recordedAt 그대로(예 2026-10-22T00:05:00.000Z ·
   * 2026-10-22T09:05:00+09:00). 주차 · 연중일 · 날짜만 · 시간대 없음 · 없는 날짜는 400.
   */
  @IsOptional()
  @IsZonedDateTime()
  expectedCheckInAt?: string;

  /**
   * 화면이 본 퇴근 기록 시각. 퇴근이 없던 짝이면 생략 — 그사이 퇴근이 생겼어도 409. 형식은 expectedCheckInAt 과 같다(시간대까지 있는
   * ISO 8601, 그 밖은 400)
   */
  @IsOptional()
  @IsZonedDateTime()
  expectedCheckOutAt?: string;
}

/** 일괄 보정 한 번에 받는 줄 수 — S-IVLJRO 근무스케줄 여러 명 일괄 등록 줄 한도와 같다(2026-12-04 사용자 결정, WHALEERP-792) */
export const BULK_CORRECTION_MAX = 100;

/**
 * 일괄 보정의 짝 하나 — 단건 보정 `CorrectAttendanceDto` 에서 reason 을 빼고 recordId 를 더한 것. 필드 뜻 · 검증 · 처리 모두 단건과
 * 같다. 「비운 쪽은 원래 값 유지」 · 퇴근 날은 관리자 웹이 채워 보낸다. 퇴근 시각을 새로 넣은 줄은 퇴근 ≤ 출근일 때만 다음 날, 퇴근을
 * 비운 줄은 원래 퇴근 날을 유지한다(서버는 짐작을 더하지 않는다)
 */
export class BulkCorrectAttendanceItemDto {
  /** 짝의 기준 기록 — 출근 기록 ID, 출근이 없으면 퇴근 기록 ID */
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  recordId: number;

  /** 출근 HH:mm. 짝에 출근이 있으면 필수(지우지 않는다) — 바꾸지 않을 때도 원래 시각을 보낸다 */
  @IsOptional()
  @Matches(TIME, { message: TIME_MESSAGE })
  checkInTime?: string;

  /** 퇴근 HH:mm. 짝에 퇴근이 있으면 필수 — 바꾸지 않을 때도 원래 시각을 보낸다. 없던 퇴근을 비워 두면 계속 없다 */
  @IsOptional()
  @Matches(TIME, { message: TIME_MESSAGE })
  checkOutTime?: string;

  /**
   * 퇴근이 출근한 다음 날인가(출근이 있는 짝에서만 쓰고, null 은 생략으로 본다). 일괄에서는 짝에 출근이 있고 checkOutTime 을 보내면
   * 필수 — 빠지면 그 줄만 400(단건처럼 서버가 날짜를 짐작하지 않는다). 출근이 없던 짝에서는 보내지 않아도 된다
   */
  @Transform(({ value }: { value: unknown }) => value ?? undefined)
  @IsOptional()
  @IsBoolean()
  checkOutNextDay?: boolean;

  /**
   * 화면이 본 출근 기록 시각. 출근이 없던 짝이면 생략. 다르면 그 줄만 409 ATTENDANCE_CHANGED.
   * 날짜 · 시각 · 시간대(Z 또는 ±HH:mm)가 모두 있는 ISO 8601 — 서버가 내려 준 recordedAt 그대로(예 2026-10-22T00:05:00.000Z ·
   * 2026-10-22T09:05:00+09:00). 주차 · 연중일 · 날짜만 · 시간대 없음 · 없는 날짜는 400.
   */
  @IsOptional()
  @IsZonedDateTime()
  expectedCheckInAt?: string;

  /** 화면이 본 퇴근 기록 시각. 퇴근이 없던 짝이면 생략. 형식은 expectedCheckInAt 과 같다(시간대까지 있는 ISO 8601, 그 밖은 400) */
  @IsOptional()
  @IsZonedDateTime()
  expectedCheckOutAt?: string;
}

/**
 * 출퇴근 기록 일괄 보정(WHALEERP-792) — 여러 짝을 공통 사유 하나로 한 번에 보정한다. 줄 하나는 단건 보정 한 건과 같고 줄마다 따로
 * 저장한다(되는 줄만 저장). 본문 형식이 틀리면 요청 전체가 400 이다
 */
export class BulkCorrectAttendanceDto {
  /** 보정할 짝. 1~100줄. 같은 recordId 가 두 번 오면 400 */
  @ApiProperty({
    type: () => [BulkCorrectAttendanceItemDto],
    minItems: 1,
    maxItems: BULK_CORRECTION_MAX,
    uniqueItems: true,
    description: '보정할 짝. 1~100줄. 같은 recordId 가 두 번 오면 400',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BULK_CORRECTION_MAX, {
    message: `한 번에 ${BULK_CORRECTION_MAX}건까지 보정할 수 있습니다.`,
  })
  // 객체가 아닌 줄(null · 숫자)에서 던지지 않게 — 그런 줄은 아래 IsObject 가 400 으로 막는다
  @ArrayUnique(
    (i: unknown) =>
      typeof i === 'object' && i !== null
        ? (i as { recordId?: unknown }).recordId
        : i,
    { message: '같은 기록을 두 번 보낼 수 없습니다.' },
  )
  // 줄이 객체가 아니면(중첩 배열 [[]] · null · 숫자) 400 — ValidateNested 는 배열 줄의 안쪽을 그대로 넘겨 서비스까지 갔다(PR #341 리뷰)
  @IsObject({ each: true, message: '보정할 짝은 객체여야 합니다.' })
  @ValidateNested({ each: true })
  @Type(() => BulkCorrectAttendanceItemDto)
  items: BulkCorrectAttendanceItemDto[];

  /** 보정 사유 — 모든 짝의 이력에 같은 글로 남는다. 앞뒤 공백 제거, 1~500자 */
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: '보정 사유를 입력해 주세요.' })
  @MaxLength(500)
  reason: string;
}

/**
 * 출퇴근 대신 등록(운영 정책 ATT-20 · 26) — 위치를 보는 점포에서 위치정보 동의를 거부 · 철회했거나 일시 중지한 직원. 그 밖의 직원은
 * 기록 없는 날만 출근 · 퇴근을 함께 넣어 보정으로 채운다(2026-10-26 재영, `proxy-staff` 의 `isProxy`)
 */
export class ProxyAttendanceDto {
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  staffMemberId: number;

  /** 날 YYYY-MM-DD(한국). 최근 3개월 안 · 오늘까지 */
  @IsDateOnly('날짜는 YYYY-MM-DD 형식의 있는 날짜입니다.')
  date: string;

  /** 출근 HH:mm — 필수 */
  @Matches(TIME, { message: TIME_MESSAGE })
  checkInTime: string;

  /** 퇴근 HH:mm. 없으면 출근만(열린 출근 — 대신 등록만, 보정으로 채우면 필수). 출근보다 이르거나 같으면 다음 날 */
  @IsOptional()
  @Matches(TIME, { message: TIME_MESSAGE })
  checkOutTime?: string;

  /** 사유 — 필수, 500자까지 */
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: '사유를 입력해 주세요.' })
  @MaxLength(500)
  reason: string;
}

export class ProxyStaffQueryDto extends AttendanceStoresQueryDto {
  /** 날 YYYY-MM-DD(한국) */
  @IsDateOnly('날짜는 YYYY-MM-DD 형식의 있는 날짜입니다.')
  date: string;
}

/** 대신 등록 · 기록 없는 날 보정을 할 수 있는 직원 한 사람 */
export class ProxyStaffItemDto {
  staffMemberId: number;
  name: string;
  storeId: number;
  storeName: string;
  /** 본사 점포(stores.is_hq) — 관리자 화면은 「[본사] 상호」로 보인다. 점포 행이 없으면 false */
  storeIsHq: boolean;
  /** 대신 등록(위치정보 동의 없음 · 일시 중지). false 면 위치정보에 동의한 직원 — 기록 없는 날만 출근 · 퇴근을 함께 넣어 보정한다 */
  isProxy: boolean;
  /** 그 날짜가 확정 · 발송된 급여명세서 기간 안이다 — 등록하기 전에 경고한다(218) */
  isPayslipConfirmed: boolean;
}

export class ProxyStaffResponseDto {
  items: ProxyStaffItemDto[];
}

/** 보정 · 대신 등록 · 이상 없음의 결과 */
export class AttendanceEditResultDto {
  /** 그 날짜가 확정 · 발송된 급여명세서 기간 안이다 — 급여에 영향이 갈 수 있다(218) */
  isPayslipConfirmed: boolean;
}

export class AttendanceHistoryResponseDto {
  items: AttendanceHistoryEntryDto[];
}

/** 일괄 보정 결과의 기록 하나 */
export class BulkAttendancePunchDto {
  attendanceRecordId: number;
  /** 기록 시각(ISO) */
  recordedAt: string;
  /** 기록 시각 HH:mm(한국) */
  time: string;
}

/** 짝의 지금 값 — 출근 없는 퇴근이면 checkIn null, 퇴근 미등록이면 checkOut null */
export class BulkAttendancePairDto {
  checkIn: BulkAttendancePunchDto | null;
  checkOut: BulkAttendancePunchDto | null;
}

/** 저장한 줄 */
export class BulkCorrectedAttendanceDto {
  /** 요청 items 의 순번(0부터) */
  index: number;
  /** 요청의 recordId 그대로 */
  recordId: number;
  /** 단건 보정 결과와 같은 계산 — 짝의 날(출근을 전날로 옮겼으면 두 날 모두)이 확정 · 발송된 급여명세서 기간 안 */
  isPayslipConfirmed: boolean;
  /** 저장 뒤 짝 */
  pair: BulkAttendancePairDto;
}

/** 바뀐 값이 없어 건너뛴 줄 — 실패가 아니다 */
export class BulkUnchangedAttendanceDto {
  /** 요청 items 의 순번(0부터) */
  index: number;
  recordId: number;
}

/** 저장하지 못한 줄 — 아무것도 남기지 않았다 */
export class BulkAttendanceCorrectionFailureDto {
  /** 요청 items 의 순번(0부터) */
  index: number;
  recordId: number;
  /** 단건 보정이었으면 받았을 HTTP 상태 — 400 · 404 · 409, 예상 못 한 저장 오류는 500 */
  statusCode: number;
  /** 단건 응답 본문의 code. 없는 거절(400 · 404)은 null */
  @ApiProperty({
    type: String,
    enum: [
      'ATTENDANCE_OVERLAP',
      'ATTENDANCE_CHANGED',
      'ATTENDANCE_SAVE_FAILED',
    ],
    nullable: true,
  })
  code:
    | 'ATTENDANCE_OVERLAP'
    | 'ATTENDANCE_CHANGED'
    | 'ATTENDANCE_SAVE_FAILED'
    | null;
  /** 단건과 같은 한국어 문장 */
  message: string;
  /**
   * 지금 짝(실패해서 바뀌지 않은 값) — 다시 저장할 때 보정 전 · expected 값으로 쓴다. ATTENDANCE_CHANGED 면 다른 관리자가 고친 최신
   * 값이다. 짝을 찾지 못했거나(404), 다시 읽기에 실패했거나, 연속 저장 실패로 시도하지 않은 줄이면 null
   */
  pair: BulkAttendancePairDto | null;
}

/** 일괄 보정 결과 — corrected · unchanged · failed 를 통틀어 요청 줄마다 한 번씩(index) */
export class BulkCorrectAttendanceResponseDto {
  /** 저장한 줄(요청 순서) */
  corrected: BulkCorrectedAttendanceDto[];
  /** 바뀐 값이 없어 건너뛴 줄(요청 순서) — 실패가 아니다. 이력 · 연필 · 확인 필요 해제 없음 */
  unchanged: BulkUnchangedAttendanceDto[];
  /** 저장하지 못한 줄(요청 순서) */
  failed: BulkAttendanceCorrectionFailureDto[];
  /** corrected 중 하나라도 isPayslipConfirmed — 단건 AttendanceEditResultDto.isPayslipConfirmed 와 같은 뜻 */
  isPayslipConfirmed: boolean;
}
