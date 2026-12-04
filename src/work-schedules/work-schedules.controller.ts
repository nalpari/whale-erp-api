import {
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  PipeTransform,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/auth.decorators';
// 데코레이터가 붙은 시그니처에서만 쓰는 타입이라 import type 이어야 한다.
import type { AuthUser } from '../auth/auth.types';
import {
  MenuPermission,
  TargetBp,
  type TargetBpContext,
} from '../auth/menu-permission.guard';
import {
  BP_FORBIDDEN_DESCRIPTION,
  BP_MISSING_DESCRIPTION,
  BP_NOT_FOUND_DESCRIPTION,
} from '../contracts/contracts-swagger';
import { parseRouteId } from '../common/route-id';
import {
  BulkCreateWorkSchedulesDto,
  BulkCreateWorkSchedulesResponseDto,
  CopyLastWeekDto,
  CopyLastWeekQueryDto,
  CopyLastWeekResponseDto,
  CreateWorkScheduleDto,
  ListWorkScheduleHistoriesQueryDto,
  ListWorkSchedulesQueryDto,
  RangeCreateWorkSchedulesDto,
  RangeCreateWorkSchedulesResponseDto,
  RangeDeleteWorkSchedulesResponseDto,
  RangeUpdateWorkSchedulesDto,
  RangeUpdateWorkSchedulesResponseDto,
  UpdateWorkScheduleDto,
  WorkScheduleDefaultsDto,
  WorkScheduleDefaultsQueryDto,
  WorkScheduleDeleteResponseDto,
  WorkScheduleDto,
  WorkScheduleHistoryListResponseDto,
  WorkScheduleListResponseDto,
  WorkScheduleRangeCountDto,
  WorkScheduleRangeQueryDto,
  WorkScheduleStaffQueryDto,
  WorkScheduleStaffResponseDto,
} from './dto/work-schedule.dto';
import { WorkSchedulesService } from './work-schedules.service';

/** 경로의 workScheduleId. integer 범위 밖이면 DB 에 묻기 전에 404 다(CLAUDE.md 「id 는 integer」). */
@Injectable()
export class WorkScheduleIdPipe implements PipeTransform<string, number> {
  transform(raw: string): number {
    const id = parseRouteId(raw);
    if (id === null)
      throw new NotFoundException('근무스케줄을 찾을 수 없습니다.');
    return id;
  }
}

const NOT_SCHEDULABLE =
  '입력 오류 · 24시간짜리 · 휴게가 근무시간 이상 · WORK_SCHEDULE_NO_CONTRACT(근무일에 서명 완료 계약 없음) · WORK_SCHEDULE_AFTER_RETIREMENT(퇴직일 뒤) · WORK_SCHEDULE_NOT_JOINED(가입 전) · WORK_SCHEDULE_HIDDEN(본사에게 가려지는 가맹 직원) · WORK_SCHEDULE_STORE_CLOSED(폐점 점포) · WORK_SCHEDULE_STORE_NOT_OPERATING(미운영 점포) — 등록만, 수정은 받는다';

/**
 * 관리자 웹 「근무스케줄 관리」(#198). 메뉴는 `/work-schedules`. 업무 범위(관리하는 점포) 밖은 없는 것과 같다(404).
 * 권한은 가드가 먼저 보고(403), 범위는 그 뒤 서비스가 본다(404). 다루는 근무스케줄의 BP 는 가드가 X-Bp-Code-Id 로 정한다
 * (`@TargetBp()`) — BP · 가맹 계정은 소속 BP, 플랫폼 계정은 헤더로 고른 고객 BP 의 점포 전부다(헤더가 없으면 서비스가 400,
 * 급여명세서와 같다). 모든 경로가 자기 400 · 404 를 적어 BP 설명을 함께 다시 적는다 — 메서드의 설명이 클래스의 것을 덮는다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description: `근무스케줄 관리 권한 없음 · 직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · ${BP_FORBIDDEN_DESCRIPTION}`,
})
@ApiBadRequestResponse({ description: BP_MISSING_DESCRIPTION })
@ApiNotFoundResponse({ description: BP_NOT_FOUND_DESCRIPTION })
@Controller('work-schedules')
export class WorkSchedulesController {
  constructor(private readonly schedules: WorkSchedulesService) {}

  /**
   * 주간 · 월간 보기 — 기간(42일 이하) 안 받을 수 있는 직원 행, 근무스케줄, 날마다 인원(30분 칸). 본사 계정에게 동의 없는
   * 가맹 직원은 행만 두고 누구인지 비운다(ATT-30)
   */
  @Get()
  @MenuPermission('read')
  @ApiOkResponse({ type: WorkScheduleListResponseDto })
  @ApiBadRequestResponse({
    description: `쿼리 형식 오류 · 기간이 42일 넘음 · 끝이 시작보다 앞 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `근무지 점포가 없거나 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  list(
    @Query() query: ListWorkSchedulesQueryDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<WorkScheduleListResponseDto> {
    return this.schedules.list(
      user.id,
      query.storeId,
      query.from,
      query.to,
      bp,
    );
  }

  /**
   * 변경 이력(#608) — 등록 · 수정 · 삭제의 변경 전후 값 · 일시 · 주체, 새것부터. 기간은 변경 일시의 한국 날짜. 본사 계정에게
   * 동의 없는 가맹 직원의 이력은 빠진다(ATT-30)
   */
  @Get('histories')
  @MenuPermission('read')
  @ApiOkResponse({ type: WorkScheduleHistoryListResponseDto })
  @ApiBadRequestResponse({
    description: `쿼리 형식 오류(날짜 · 페이지 · 페이지당 건수 20 · 50 · 100) · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `근무지 점포가 없거나 업무 범위 밖 · 직원 필터가 그 점포 직원이 아니거나 본사에게 가려진 직원 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  histories(
    @Query() query: ListWorkScheduleHistoriesQueryDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<WorkScheduleHistoryListResponseDto> {
    return this.schedules.histories(user.id, query, bp);
  }

  /** 등록의 직원 선택지 — 가입을 마쳤고 그 근무일에 서명 완료 계약이 있고 퇴직일 전인 직원, 이름순(STAFF-29 · CTR-24) */
  @Get('assignable-staff')
  @MenuPermission('create')
  @ApiOkResponse({ type: WorkScheduleStaffResponseDto })
  @ApiBadRequestResponse({
    description: `쿼리 형식 오류 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `근무지 점포가 없거나 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  assignableStaff(
    @Query() query: WorkScheduleStaffQueryDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<WorkScheduleStaffResponseDto> {
    return this.schedules.assignableStaff(
      user.id,
      query.storeId,
      query.workDate,
      bp,
      query.toDate,
    );
  }

  /** 기본값 — 근무일 요일의 계약 근무시간(STAFF-14). 「계약 값으로 되돌리기」도 이것을 부른다 */
  @Get('defaults')
  @MenuPermission(['create', 'update'])
  @ApiOkResponse({ type: WorkScheduleDefaultsDto })
  @ApiBadRequestResponse({
    description: `${NOT_SCHEDULABLE} · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `직원이 없거나 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  defaults(
    @Query() query: WorkScheduleDefaultsQueryDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<WorkScheduleDefaultsDto> {
    return this.schedules.defaults(
      user.id,
      query.staffMemberId,
      query.workDate,
      bp,
    );
  }

  /** 등록. 종료가 시작보다 이르면 다음 날(자정 넘김). 겹치지 않으면 같은 날 여러 건 */
  @Post()
  @MenuPermission('create')
  @ApiCreatedResponse({ type: WorkScheduleDto })
  @ApiBadRequestResponse({
    description: `${NOT_SCHEDULABLE} · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `직원이 없거나 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description: 'WORK_SCHEDULE_OVERLAP(같은 직원 근무스케줄과 겹침)',
  })
  create(
    @Body() body: CreateWorkScheduleDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<WorkScheduleDto> {
    return this.schedules.create(user.id, body, bp);
  }

  /**
   * 여러 직원 일괄 등록(#199) — 근무일 하나, 직원별 줄. 줄마다 따로 저장해 규칙에 걸린 줄만 `failed` 로 돌려주고 나머지는
   * 저장한다. 알림은 바뀐 직원마다 한 번
   */
  @Post('bulk')
  @MenuPermission('create')
  @ApiCreatedResponse({ type: BulkCreateWorkSchedulesResponseDto })
  @ApiBadRequestResponse({
    description: `요청 형식 오류(근무일 · 줄 수 1~100 · 줄의 시각 형식) — 이때는 아무 줄도 저장하지 않는다 · ${BP_MISSING_DESCRIPTION}`,
  })
  bulkCreate(
    @Body() body: BulkCreateWorkSchedulesDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<BulkCreateWorkSchedulesResponseDto> {
    return this.schedules.bulkCreate(user.id, body, bp);
  }

  /**
   * 기간 등록(WHALEERP-730) — 시작일 ~ 종료일(최대 92일) 가운데 고른 요일마다 직원별 줄로 한 건씩. 넣을 수 없는 날은 건너뛰어
   * `failed` 로 돌려주고 나머지는 저장한다. 알림은 직원마다 한 번(기간 · 건수)
   */
  @Post('range')
  @MenuPermission('create')
  @ApiCreatedResponse({ type: RangeCreateWorkSchedulesResponseDto })
  @ApiBadRequestResponse({
    description: `요청 형식 오류(날짜 · 요일 · 줄 수 1~100 · 줄의 시각 형식) · 종료일이 시작일보다 앞섬 · 기간 92일 초과 · 고른 요일의 날이 없음 · 날 수 × 줄 수 500건 초과 — 이때는 아무것도 저장하지 않는다 · ${BP_MISSING_DESCRIPTION}`,
  })
  rangeCreate(
    @Body() body: RangeCreateWorkSchedulesDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<RangeCreateWorkSchedulesResponseDto> {
    return this.schedules.rangeCreate(user.id, body, bp);
  }

  /** 지난 주 복사 미리보기(#204) — 쓰지 않는다. 넣을 주가 비어 있지 않으면 409 */
  @Get('copy-last-week')
  @MenuPermission('create')
  @ApiOkResponse({ type: CopyLastWeekResponseDto })
  @ApiBadRequestResponse({
    description: `쿼리 형식 오류 · weekStart 가 월요일이 아님 · WORK_SCHEDULE_STORE_CLOSED(폐점 점포) · WORK_SCHEDULE_STORE_NOT_OPERATING(미운영 점포) · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `근무지 점포가 없거나 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description:
      'WORK_SCHEDULE_WEEK_NOT_EMPTY(그 주에 근무스케줄이 있음) · WORK_SCHEDULE_COPY_HIDDEN_STAFF(본사 계정인데 원본 주에 본사에게 가려진 직원이 있음 — 가맹 점포 관리자가 복사)',
  })
  copyPreview(
    @Query() query: CopyLastWeekQueryDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<CopyLastWeekResponseDto> {
    return this.schedules.copyLastWeek(
      user.id,
      query.storeId,
      query.weekStart,
      false,
      bp,
    );
  }

  /**
   * 지난 주 복사(#200, STAFF-13) — 빈 주에서만, 원본은 직전 주. 받을 수 없는 날은 빼고 바로 반영한다. 알림은 생긴 직원마다
   * 한 번
   */
  @Post('copy-last-week')
  @MenuPermission('create')
  @ApiCreatedResponse({ type: CopyLastWeekResponseDto })
  @ApiBadRequestResponse({
    description: `요청 형식 오류 · weekStart 가 월요일이 아님 · WORK_SCHEDULE_STORE_CLOSED(폐점 점포) · WORK_SCHEDULE_STORE_NOT_OPERATING(미운영 점포) · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `근무지 점포가 없거나 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description:
      'WORK_SCHEDULE_WEEK_NOT_EMPTY(그 주에 근무스케줄이 있음) · WORK_SCHEDULE_COPY_HIDDEN_STAFF(본사 계정인데 원본 주에 본사에게 가려진 직원이 있음 — 가맹 점포 관리자가 복사)',
  })
  copyLastWeek(
    @Body() body: CopyLastWeekDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<CopyLastWeekResponseDto> {
    return this.schedules.copyLastWeek(
      user.id,
      body.storeId,
      body.weekStart,
      true,
      bp,
    );
  }

  /** 수정. 근무일 · 시각 · 휴게. 직원은 못 바꾼다. 지난 날짜도 경고 없이 */
  @Patch(':workScheduleId')
  @MenuPermission('update')
  @ApiOkResponse({ type: WorkScheduleDto })
  @ApiBadRequestResponse({
    description: `${NOT_SCHEDULABLE} · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `없는 근무스케줄 · 지움 · 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description: 'WORK_SCHEDULE_OVERLAP(같은 직원 근무스케줄과 겹침)',
  })
  update(
    @Param('workScheduleId', WorkScheduleIdPipe) workScheduleId: number,
    @Body() body: UpdateWorkScheduleDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<WorkScheduleDto> {
    return this.schedules.update(user.id, workScheduleId, body, bp);
  }

  /** 삭제. 시점 제한 없이 */
  @Delete(':workScheduleId')
  @MenuPermission('delete')
  @ApiOkResponse({ type: WorkScheduleDeleteResponseDto })
  @ApiNotFoundResponse({
    description: `없는 근무스케줄 · 지움 · 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  remove(
    @Param('workScheduleId', WorkScheduleIdPipe) workScheduleId: number,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<WorkScheduleDeleteResponseDto> {
    return this.schedules.remove(user.id, workScheduleId, bp);
  }

  /** 기간 수정 · 삭제의 대상 건수(WHALEERP-791) — 기준 근무스케줄의 직원에서 기간 · 요일에 드는 것. 500건을 넘어도 센다 */
  @Get(':workScheduleId/range')
  @MenuPermission(['update', 'delete'])
  @ApiOkResponse({ type: WorkScheduleRangeCountDto })
  @ApiBadRequestResponse({
    description: `입력 오류 · 종료일이 시작일보다 앞섬 · 기간 92일 초과 · 요일 없음 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `없는 근무스케줄 · 지움 · 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  rangeCount(
    @Param('workScheduleId', WorkScheduleIdPipe) workScheduleId: number,
    @Query() query: WorkScheduleRangeQueryDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<WorkScheduleRangeCountDto> {
    return this.schedules.rangeCount(user.id, workScheduleId, query, bp);
  }

  /**
   * 기간 수정(WHALEERP-791) — 대상마다 근무일은 그대로 두고 시각 · 휴게를 바꾼다. 쪼갠 근무 날 · 바꿀 수 없는 날은 건너뛰어
   * `skipped` 로 돌려주고 나머지는 저장한다. 알림은 한 번(기간 · 건수)
   */
  @Patch(':workScheduleId/range')
  @MenuPermission('update')
  @ApiOkResponse({ type: RangeUpdateWorkSchedulesResponseDto })
  @ApiBadRequestResponse({
    description: `입력 오류 · 24시간짜리 · 휴게가 근무시간 이상 · 종료일이 시작일보다 앞섬 · 기간 92일 초과 · 요일 없음 · WORK_SCHEDULE_RANGE_TOO_MANY(대상 500건 초과) — 이때는 아무것도 저장하지 않는다 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `없는 근무스케줄 · 지움 · 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  rangeUpdate(
    @Param('workScheduleId', WorkScheduleIdPipe) workScheduleId: number,
    @Body() body: RangeUpdateWorkSchedulesDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<RangeUpdateWorkSchedulesResponseDto> {
    return this.schedules.rangeUpdate(user.id, workScheduleId, body, bp);
  }

  /** 기간 삭제(WHALEERP-791) — 대상을 모두 지운다(쪼갠 근무 날도). 알림은 한 번(기간 · 건수) */
  @Delete(':workScheduleId/range')
  @MenuPermission('delete')
  @ApiOkResponse({ type: RangeDeleteWorkSchedulesResponseDto })
  @ApiBadRequestResponse({
    description: `입력 오류 · 종료일이 시작일보다 앞섬 · 기간 92일 초과 · 요일 없음 · WORK_SCHEDULE_RANGE_TOO_MANY(대상 500건 초과) — 이때는 아무것도 지우지 않는다 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `없는 근무스케줄 · 지움 · 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  rangeRemove(
    @Param('workScheduleId', WorkScheduleIdPipe) workScheduleId: number,
    @Query() query: WorkScheduleRangeQueryDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<RangeDeleteWorkSchedulesResponseDto> {
    return this.schedules.rangeRemove(user.id, workScheduleId, query, bp);
  }
}
