import { ApiProperty } from '@nestjs/swagger';
import { EmploymentType, PayMethod, PayMonth, Weekday } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { NO_NUL } from '../../common/no-nul';
import { ContractDetailWorkDayDto } from './contract.response.dto';
import { ContractWorkDayDto, HalfHours } from './create-contract.dto';

// integer 컬럼의 상한. 넘는 값을 DB 에 보내면 400 이 아니라 500 이 된다.
const MAX_INT = 2_147_483_647;

/**
 * 근로계약서 작성 템플릿 저장 · 덮어쓰기 본문(WHALEERP-816). 칸 이름 · 형식은 근로계약 저장(CreateContractDto)과 같고 모두 비울 수
 * 있다 — 임시저장과 같은 형식 · 범위만 본다. 최저임금 · 주휴일(15시간) · 수습 조건은 이 값으로 근로계약을 저장할 때 본다.
 * 당사자 정보 · 계약 기간 · 월 기본시간 · 계약 방식은 담지 않는다.
 */
export class SaveContractTemplateDto {
  /** 템플릿 이름 — 앞뒤 공백을 지운 1~50자(NFC). 탭 BP 안에서 겹치지 않는다 */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.normalize('NFC').trim() : value,
  )
  @IsString()
  @MinLength(1, { message: '템플릿 이름을 입력해 주세요.' })
  @MaxLength(50, { message: '템플릿 이름은 50자까지입니다.' })
  @Matches(NO_NUL, { message: '쓸 수 없는 문자가 있습니다.' })
  name: string;

  /** 근무지 — 관리 범위 안 점포. 비우거나 null 이면 근무지 없이 불러온다 */
  @ApiProperty({ type: Number, nullable: true, required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  storeId?: number | null;

  /** 근무 장소 — 계약서 근무 장소 조항 */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(NO_NUL, { message: '쓸 수 없는 문자가 있습니다.' })
  workLocation?: string | null;

  @ApiProperty({
    enum: EmploymentType,
    enumName: 'EmploymentType',
    required: false,
  })
  @IsOptional()
  @IsEnum(EmploymentType)
  employmentType?: EmploymentType | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(NO_NUL, { message: '쓸 수 없는 문자가 있습니다.' })
  jobTitle?: string | null;

  /** 근무 요일 — 근무하는 요일만, 같은 요일은 한 번 */
  @ApiProperty({ type: [ContractWorkDayDto], required: false })
  @IsOptional()
  // 원소가 배열이면 ValidateNested 가 그 안으로 들어가 통과시킨다 — 객체만 받는다
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ContractWorkDayDto)
  @ArrayMaxSize(7)
  workDays?: ContractWorkDayDto[] | null;

  @ApiProperty({ enum: Weekday, enumName: 'Weekday', required: false })
  @IsOptional()
  @IsEnum(Weekday)
  weeklyHoliday?: Weekday | null;

  /** 시급 — 원 */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  wageAmount?: number | null;

  /** 식대 — 원 */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  mealAllowanceAmount?: number | null;

  /** 자가운전보조금 — 원 */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  carAllowanceAmount?: number | null;

  /** 육아수당 — 원 */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  childcareAllowanceAmount?: number | null;

  /** 월 고정 연장근로 — 시간, 30분 단위 */
  @IsOptional()
  @IsNumber()
  @HalfHours()
  monthlyOvertimeHours?: number | null;

  /** 기본시간 중 야간근로 — 시간, 30분 단위 */
  @IsOptional()
  @IsNumber()
  @HalfHours()
  baseNightHours?: number | null;

  @ApiProperty({ enum: PayMonth, enumName: 'PayMonth', required: false })
  @IsOptional()
  @IsEnum(PayMonth)
  payMonth?: PayMonth | null;

  /** 1~31. 31 은 말일 */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  payDay?: number | null;

  /** 급여 지급 방식 — 계좌 · 현금 */
  @ApiProperty({ enum: PayMethod, enumName: 'PayMethod', required: false })
  @IsOptional()
  @IsEnum(PayMethod)
  payMethod?: PayMethod | null;

  /** 수습 기간 — 개월, 1~3. 비우면 수습 없음. 감액률과 함께 넣는다 */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3)
  probationMonths?: number | null;

  /** 수습 중 임금 감액률 — %, 0~10. 수습 기간과 함께 넣는다 */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  probationWageReductionRate?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Matches(NO_NUL, { message: '쓸 수 없는 문자가 있습니다.' })
  annualLeaveTerms?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Matches(NO_NUL, { message: '쓸 수 없는 문자가 있습니다.' })
  severancePayTerms?: string | null;

  @IsOptional()
  @IsBoolean()
  isHealthPensionInsured?: boolean | null;

  @IsOptional()
  @IsBoolean()
  isEmploymentInjuryInsured?: boolean | null;
}

/** 템플릿 목록 한 줄 — 불러오기 팝업 */
export class ContractTemplateSummaryDto {
  contractTemplateId: number;
  name: string;
  @ApiProperty({ nullable: true, type: Number })
  storeId: number | null;
  /** 근무지 점포명 — 근무지가 없으면 null */
  @ApiProperty({ nullable: true, type: String })
  storeName: string | null;
  @ApiProperty({
    enum: EmploymentType,
    enumName: 'EmploymentType',
    nullable: true,
  })
  employmentType: EmploymentType | null;
  /** 시급 — 원 */
  @ApiProperty({ nullable: true, type: Number })
  wageAmount: number | null;
  /** 최종수정 일시(ISO 8601) */
  modifiedAt: string;
  /** 최종수정 관리자 — 이름, 이름이 없으면 로그인 아이디 */
  @ApiProperty({ nullable: true, type: String })
  modifiedBy: string | null;
}

/** 근무지 하나의 템플릿 묶음 */
export class ContractTemplateGroupDto {
  /** 근무지 점포 — 근무지 없는 템플릿 묶음이면 null */
  @ApiProperty({ nullable: true, type: Number })
  storeId: number | null;

  @ApiProperty({ nullable: true, type: String })
  storeName: string | null;

  /** 이름순 */
  @ApiProperty({ type: [ContractTemplateSummaryDto] })
  items: ContractTemplateSummaryDto[];
}

export class ContractTemplateListResponseDto {
  /** 근무지별 묶음 — 근무지 없는 묶음이 맨 앞, 그다음 점포 이름순. 근무지가 없거나 근무지가 내 관리 범위 안인 템플릿만 */
  @ApiProperty({ type: [ContractTemplateGroupDto] })
  groups: ContractTemplateGroupDto[];
}

/** 템플릿 하나 — 불러오기가 폼에 채우는 값 */
export class ContractTemplateDetailDto extends ContractTemplateSummaryDto {
  @ApiProperty({ nullable: true, type: String })
  workLocation: string | null;
  @ApiProperty({ nullable: true, type: String })
  jobTitle: string | null;
  @ApiProperty({ type: [ContractDetailWorkDayDto] })
  workDays: ContractDetailWorkDayDto[];
  @ApiProperty({ enum: Weekday, enumName: 'Weekday', nullable: true })
  weeklyHoliday: Weekday | null;
  @ApiProperty({ nullable: true, type: Number })
  mealAllowanceAmount: number | null;
  @ApiProperty({ nullable: true, type: Number })
  carAllowanceAmount: number | null;
  @ApiProperty({ nullable: true, type: Number })
  childcareAllowanceAmount: number | null;
  @ApiProperty({ nullable: true, type: Number })
  monthlyOvertimeHours: number | null;
  @ApiProperty({ nullable: true, type: Number })
  baseNightHours: number | null;
  @ApiProperty({ enum: PayMonth, enumName: 'PayMonth', nullable: true })
  payMonth: PayMonth | null;
  @ApiProperty({ nullable: true, type: Number })
  payDay: number | null;
  /** 급여 지급 방식 — 계좌 · 현금 */
  @ApiProperty({ enum: PayMethod, enumName: 'PayMethod', nullable: true })
  payMethod: PayMethod | null;
  @ApiProperty({ nullable: true, type: Number })
  probationMonths: number | null;
  @ApiProperty({ nullable: true, type: Number })
  probationWageReductionRate: number | null;
  @ApiProperty({ nullable: true, type: String })
  annualLeaveTerms: string | null;
  @ApiProperty({ nullable: true, type: String })
  severancePayTerms: string | null;
  @ApiProperty({ nullable: true, type: Boolean })
  isHealthPensionInsured: boolean | null;
  @ApiProperty({ nullable: true, type: Boolean })
  isEmploymentInjuryInsured: boolean | null;
}

/** 409 — 탭 BP 안에 같은 이름의 템플릿이 있다(CONTRACT_TEMPLATE_NAME_TAKEN) */
export class ContractTemplateNameTakenResponseDto {
  statusCode: number;
  error: string;
  /** `CONTRACT_TEMPLATE_NAME_TAKEN` */
  @ApiProperty({ enum: ['CONTRACT_TEMPLATE_NAME_TAKEN'] })
  code: 'CONTRACT_TEMPLATE_NAME_TAKEN';
  message: string;
  /**
   * 겹친 템플릿 — 내가 볼 수 있으면 그 ID(화면이 덮어쓸지 묻고 PUT 한다), 볼 수 없거나 동시 저장에서 고유 인덱스에 밀렸으면
   * null(다른 이름을 입력하게 한다)
   */
  @ApiProperty({ nullable: true, type: Number })
  contractTemplateId: number | null;
}
