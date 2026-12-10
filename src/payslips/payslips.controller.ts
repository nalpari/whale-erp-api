import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiBadGatewayResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { ACCOUNT_UNAVAILABLE_MESSAGE } from '../auth/access-messages';
import { CurrentUser } from '../auth/auth.decorators';
// 데코레이터가 붙은 시그니처에서만 쓰는 타입이라 import type 이어야 한다.
import type { AuthUser } from '../auth/auth.types';
import {
  MenuPermission,
  TargetBp,
  type TargetBpContext,
} from '../auth/menu-permission.guard';
import { parseRouteId } from '../common/route-id';
import {
  BP_FORBIDDEN_DESCRIPTION,
  BP_MISSING_DESCRIPTION,
  BP_NOT_FOUND_DESCRIPTION,
} from '../contracts/contracts-swagger';
import { CreatePayslipDto, PayslipMonthDto } from './dto/payslip-draft.dto';
import {
  PayslipBulkCreateResponseDto,
  PayslipCandidatesResponseDto,
  PayslipCreatedDto,
} from './dto/payslip-draft.response.dto';
import { PayslipStatusChangeDto, SavePayslipDto } from './dto/payslip-edit.dto';
import {
  PayslipAdditionalItemsResponseDto,
  PayslipBonusTypesResponseDto,
  PayslipPreviousResponseDto,
} from './dto/payslip-edit.response.dto';
import {
  PayslipListQueryDto,
  PayslipSummaryQueryDto,
} from './dto/payslip-list.query.dto';
import { SendPayslipsDto } from './dto/payslip-send.dto';
import { PayslipSendResultDto } from './dto/payslip-send.response.dto';
import {
  PayslipDetailResponseDto,
  PayslipListResponseDto,
  PayslipSummaryResponseDto,
} from './dto/payslip.response.dto';
import { PayslipDraftService } from './payslip-draft.service';
import { PayslipEditService } from './payslip-edit.service';
import { PayslipListService } from './payslip-list.service';
import { PayslipSendService } from './payslip-send.service';
import { PAYSLIP_NOT_FOUND_MESSAGE } from './payslip-menu';
import { TaxFreeLimitsResponseDto } from '../contracts/dto/tax-free-limits.response.dto';
import { taxFreeLimitsResponse } from '../contracts/tax-free-limit';

const NOT_FOUND_DESCRIPTION = `없는 명세서 · 관리 범위 밖 · 가려지는 명세서 · ID 형식 오류 · ${BP_NOT_FOUND_DESCRIPTION}`;
const SEND_CONFLICT =
  'PAYSLIP_STATUS_CONFLICT — 보낼 수 있는 상태가 아님 · PAYSLIP_STALE — 그사이 누가 고쳤거나 보내는 중';
const SEND_UNAVAILABLE =
  'MAIL_NOT_CONFIGURED · APP_URL_NOT_CONFIGURED — 메일 설정 · 직원 앱 주소 없음';

/**
 * 급여명세서 관리 목록 · 상세 (WHALEERP-330), 점포 · 월 요약 (WHALEERP-621), 초안 작성 (WHALEERP-226), 임시저장 · 지난 명세서 불러오기 (WHALEERP-228),
 * 확정 · 확정 취소 (WHALEERP-230), 발송 · 재발송 (WHALEERP-231). 관리자 웹만 쓴다. 권한은 메서드마다 경로 /payslips 의
 * 메뉴(MN000009)로 판정한다 — 목록 · 상세 · 요약은 조회, 작성 대상 · 초안 · 일괄 작성은 등록, 그 밖(임시저장 · 확정 · 확정 취소 ·
 * 발송 · 재발송 · 불러오기 · 추가 공제 항목 · 상여 종류)은 수정 권한. 직원 앱 토큰 · 권한 없는 관리자는 403. 다루는 명세서의 BP 는 가드가
 * X-Bp-Code-Id 로 정한다(`@TargetBp()`, WHALEERP-637) — BP · 가맹 계정은 소속 BP, 플랫폼 계정은 헤더로 고른 고객 BP 의 점포
 * 전부다(헤더가 없으면 서비스가 400, 근로계약과 같다). 추가 공제 항목(additional-items)은 BP 와 무관한 공통 목록이라 BP 를 받지 않는다 —
 * 클래스의 400(BP 누락) 설명이 붙지만 그 경로는 내지 않는다. 자기 400 을 적은 경로는 BP 설명을 함께 다시 적는다(메서드의 설명이 클래스의 것을 덮는다).
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description: `급여명세서 관리의 해당 권한(조회 · 등록 · 수정) 없음 · 직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · ${BP_FORBIDDEN_DESCRIPTION}`,
})
@ApiBadRequestResponse({ description: BP_MISSING_DESCRIPTION })
@Controller('payslips')
export class PayslipsController {
  constructor(
    private readonly payslips: PayslipListService,
    private readonly drafts: PayslipDraftService,
    private readonly edits: PayslipEditService,
    private readonly sends: PayslipSendService,
  ) {}

  @Get()
  @MenuPermission('read')
  @ApiBadRequestResponse({
    description: `쿼리 형식 오류(month 누락 포함) · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({ description: BP_NOT_FOUND_DESCRIPTION })
  async findAll(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: PayslipListQueryDto,
  ): Promise<PayslipListResponseDto> {
    const result = await this.payslips.list(user.id, query, bp);
    if (!result) throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
    return result;
  }

  /**
   * 점포 하나 · 급여 월 하나의 요약(로그인 후 홈 점포 하나 화면 직원 급여 카드, WHALEERP-621). `:id` 보다 먼저 선언해야
   * 한다.
   */
  @Get('summary')
  @MenuPermission('read')
  @ApiBadRequestResponse({
    description: `쿼리 형식 오류(month · storeId 누락 포함) · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({ description: BP_NOT_FOUND_DESCRIPTION })
  async summary(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: PayslipSummaryQueryDto,
  ): Promise<PayslipSummaryResponseDto> {
    const result = await this.payslips.summary(user.id, query, bp);
    if (!result) throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
    return result;
  }

  /**
   * 작성 대상 — 그 달(1일 ~ 말일) 관리 범위 직원의 유효 계약 · 이미 있는 명세서 · 출퇴근 기록 유무. `:id` 보다 먼저
   * 선언해야 한다.
   */
  @Get('candidates')
  @MenuPermission('create')
  @ApiBadRequestResponse({
    description: `쿼리 형식 오류(month 누락 포함) · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({ description: BP_NOT_FOUND_DESCRIPTION })
  async candidates(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Query() query: PayslipMonthDto,
  ): Promise<PayslipCandidatesResponseDto> {
    const result = await this.drafts.candidates(user.id, query.month, bp);
    if (!result) throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
    return result;
  }

  /** 직원 한 명의 초안. */
  @Post()
  @MenuPermission('create')
  @ApiBadRequestResponse({
    description: `본문 형식 오류 · 합계 초과 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({
    description: `없는 직원 · 관리 범위 밖 · 가려지는 직원(본사 제공 동의 없음) · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description:
      'PAYSLIP_EXISTS — 이 직원의 이 달 명세서가 이미 있음(본문 payslipId)',
  })
  @ApiUnprocessableEntityResponse({
    description: 'NO_VALID_CONTRACT — 급여 기간에 유효한 근로계약 없음',
  })
  async create(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() dto: CreatePayslipDto,
  ): Promise<PayslipCreatedDto> {
    const result = await this.drafts.create(
      user.id,
      dto.staffMemberId,
      dto.month,
      bp,
    );
    if (!result) throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
    return result;
  }

  /** 관리 범위 작성 대상 모두의 초안. 이미 있음 · 계약 없음은 건너뛰고 skipped 에 담는다. */
  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @MenuPermission('create')
  @ApiBadRequestResponse({
    description: `본문 형식 오류 · 합계 초과 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({ description: BP_NOT_FOUND_DESCRIPTION })
  async bulkCreate(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() dto: PayslipMonthDto,
  ): Promise<PayslipBulkCreateResponseDto> {
    const result = await this.drafts.bulkCreate(user.id, dto.month, bp);
    if (!result) throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
    return result;
  }

  /**
   * 그 달 확정 명세서 일괄 발송(목록 「확정 N건 발송」). 일부가 실패해도 보낸 것은 그대로이고 실패 대상을 이유와 함께 돌려준다.
   */
  @Post('send')
  @HttpCode(HttpStatus.OK)
  @MenuPermission('update')
  @ApiBadRequestResponse({
    description: `본문 형식 오류 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({ description: BP_NOT_FOUND_DESCRIPTION })
  async sendMany(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Body() dto: SendPayslipsDto,
  ): Promise<PayslipSendResultDto> {
    const result = await this.sends.sendMany(user.id, dto, bp);
    if (!result) throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
    return result;
  }

  /** 「항목 추가」로 붙일 수 있는 추가 공제(사용 중인 급여 항목). `:id` 보다 먼저 선언해야 한다. */
  @Get('additional-items')
  @MenuPermission('update')
  additionalItems(): Promise<PayslipAdditionalItemsResponseDto> {
    return this.edits.additionalItems();
  }

  /**
   * 지금 식대 · 자가운전보조금 월 비과세 상한(공통코드 TAX_FREE_LIMIT) — 작성 · 검토 화면이 두 칸의 입력 상한으로 쓴다
   * (WHALEERP-817). 저장도 같은 값으로 다시 본다. `:id` 보다 먼저 선언해야 한다.
   */
  @Get('tax-free-limits')
  @MenuPermission('update')
  @ApiOkResponse({ type: TaxFreeLimitsResponseDto })
  async taxFreeLimits(): Promise<TaxFreeLimitsResponseDto> {
    return taxFreeLimitsResponse(await this.edits.taxFreeLimits());
  }

  /** 없는 명세서 · 관리 범위 밖 · 가려지는 명세서(본사 제공 동의 없는 가맹 점포 직원)는 모두 같은 404 다. */
  @Get(':id')
  @MenuPermission('read')
  @ApiNotFoundResponse({
    description: NOT_FOUND_DESCRIPTION,
  })
  async findOne(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<PayslipDetailResponseDto> {
    const id = parseRouteId(rawId);
    const item = id && (await this.payslips.findOne(user.id, id, bp));
    if (!item) throw new NotFoundException(PAYSLIP_NOT_FOUND_MESSAGE);
    return item;
  }

  /** 같은 직원의 지난 명세서 값(공제 · 관리자가 넣는 지급). 화면이 칸을 채울 뿐 저장하지 않는다. */
  @Get(':id/previous-values')
  @MenuPermission('update')
  @ApiNotFoundResponse({ description: NOT_FOUND_DESCRIPTION })
  async previousValues(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<PayslipPreviousResponseDto> {
    return this.edits.previousValues(user.id, routeId(rawId), bp);
  }

  /**
   * 「상여 추가」로 붙일 수 있는 상여 종류(WHALEERP-796) — 명세서 점포 BP(탭 BP 가 아니다)의 사용 중인 BP 공통코드 BONUS_TYPE, 표시
   * 순서. 붙일 때 쓸 상여 급여 항목 id 를 함께 준다. 명세서 상태와 관계없이 준다. 사용 중인 종류가 없으면 빈 목록.
   */
  @Get(':id/bonus-types')
  @MenuPermission('update')
  @ApiNotFoundResponse({ description: NOT_FOUND_DESCRIPTION })
  async bonusTypes(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
  ): Promise<PayslipBonusTypesResponseDto> {
    return this.edits.bonusTypes(user.id, routeId(rawId), bp);
  }

  /** 임시저장 — 금액 · 가산 · 3.3% · 추가 공제 · 상여 줄 붙이기 · 떼기. 상태는 그대로이고 상세를 돌려준다. */
  @Put(':id')
  @MenuPermission('update')
  @ApiBadRequestResponse({
    description: `본문 형식 오류 · 정직원 3.3% · 같은 항목 두 번 · 붙일 수 없는 항목 · 상여가 아닌 항목에 상여 종류 · 붙일 수 없는 상여 종류 · 합계 초과 · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiNotFoundResponse({ description: NOT_FOUND_DESCRIPTION })
  @ApiConflictResponse({
    description:
      'PAYSLIP_STATUS_CONFLICT — 작성 중 · 검토 중이 아님 · PAYSLIP_STALE — 그사이 누가 고침',
  })
  async save(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() dto: SavePayslipDto,
  ): Promise<PayslipDetailResponseDto> {
    return found(await this.edits.save(user.id, routeId(rawId), dto, bp));
  }

  /** 출퇴근으로 다시 계산 — 기본급 · 주휴수당 · 연장근로수당을 지금 출퇴근 기록으로 다시 계산하고 고친 값은 버린다(WHALEERP-227). 식대 · 자가운전보조금 · 육아수당은 미입력인 칸만 참조 계약 금액으로 채운다(WHALEERP-815). */
  @Post(':id/recalculate')
  @HttpCode(HttpStatus.OK)
  @MenuPermission('update')
  @ApiNotFoundResponse({ description: NOT_FOUND_DESCRIPTION })
  @ApiConflictResponse({
    description:
      'PAYSLIP_STATUS_CONFLICT — 작성 중 · 검토 중이 아님 · PAYSLIP_STALE — 그사이 누가 고침',
  })
  async recalculate(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() dto: PayslipStatusChangeDto,
  ): Promise<PayslipDetailResponseDto> {
    return found(
      await this.edits.recalculate(user.id, routeId(rawId), dto, bp),
    );
  }

  /** 확정 — 급여 기간이 끝나야 하고(그 전에 퇴직 · 계약 종료면 그 다음 날부터), 보이는 공제와 종류 있는 상여 줄 금액(옛 「상여」 줄 제외)이 모두 있어야 한다. 검토 사유는 확인한 것으로 남는다. */
  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @MenuPermission('update')
  @ApiNotFoundResponse({ description: NOT_FOUND_DESCRIPTION })
  @ApiConflictResponse({
    description:
      'PAYSLIP_STATUS_CONFLICT — 작성 중 · 검토 중이 아님 · PAYSLIP_STALE — 그사이 누가 고침',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PERIOD_NOT_ENDED — 확정할 수 있는 날(퇴직일 · 마지막 계약 종료일 · 급여 기간 마지막 날 가운데 가장 빠른 날의 다음 날, 그 계약의 보낸 갱신(작성 중 제외)이 기간 안에 시작하면 계약 종료일은 보지 않는다) 전 · DEDUCTION_MISSING — 금액 미입력: 비어 있는 공제 · 종류 있는 상여 줄(본문 items) · WORK_HOURS_MISSING — 금액이 있는데 근무시간이 빈 야간 · 휴일근로수당(본문 items)',
  })
  async confirm(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() dto: PayslipStatusChangeDto,
  ): Promise<PayslipDetailResponseDto> {
    return found(await this.edits.confirm(user.id, routeId(rawId), dto, bp));
  }

  /** 확정 취소 — 확정 · 발송 완료에서 검토 중으로. */
  @Post(':id/cancel-confirmation')
  @HttpCode(HttpStatus.OK)
  @MenuPermission('update')
  @ApiNotFoundResponse({ description: NOT_FOUND_DESCRIPTION })
  @ApiConflictResponse({
    description:
      'PAYSLIP_STATUS_CONFLICT — 확정 · 발송 완료가 아님 · PAYSLIP_STALE — 그사이 누가 고침',
  })
  async cancelConfirmation(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() dto: PayslipStatusChangeDto,
  ): Promise<PayslipDetailResponseDto> {
    return found(
      await this.edits.cancelConfirmation(user.id, routeId(rawId), dto, bp),
    );
  }
  /** 발송 — 확정만. 직원 앱 계정 이메일로 보내고(앱 푸시는 아직 없음) 발송 완료로 바꾼다. */
  @Post(':id/send')
  @HttpCode(HttpStatus.OK)
  @MenuPermission('update')
  @ApiNotFoundResponse({ description: NOT_FOUND_DESCRIPTION })
  @ApiConflictResponse({ description: SEND_CONFLICT })
  @ApiUnprocessableEntityResponse({
    description: 'NO_EMAIL — 직원 앱 계정 없음(가입 전 · 탈퇴)',
  })
  @ApiServiceUnavailableResponse({ description: SEND_UNAVAILABLE })
  @ApiBadGatewayResponse({
    description: 'SEND_FAILED — 메일 발송 실패(확정 그대로, 발송 이력에 실패)',
  })
  async send(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() dto: PayslipStatusChangeDto,
  ): Promise<PayslipDetailResponseDto> {
    return found(await this.sends.send(user.id, routeId(rawId), dto, bp));
  }

  /** 재발송 — 발송 완료만(관리자 확인을 거친 뒤 부른다). 재발송 템플릿으로 보낸다. */
  @Post(':id/resend')
  @HttpCode(HttpStatus.OK)
  @MenuPermission('update')
  @ApiNotFoundResponse({ description: NOT_FOUND_DESCRIPTION })
  @ApiConflictResponse({ description: SEND_CONFLICT })
  @ApiUnprocessableEntityResponse({
    description: 'NO_EMAIL — 직원 앱 계정 없음(가입 전 · 탈퇴)',
  })
  @ApiServiceUnavailableResponse({ description: SEND_UNAVAILABLE })
  @ApiBadGatewayResponse({ description: 'SEND_FAILED — 메일 발송 실패' })
  async resend(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
    @Param('id') rawId: string,
    @Body() dto: PayslipStatusChangeDto,
  ): Promise<PayslipDetailResponseDto> {
    return found(await this.sends.resend(user.id, routeId(rawId), dto, bp));
  }
}

/** 경로의 id. 형식이 틀리면 서비스를 부르지 않고 404(상세와 같다). */
function routeId(rawId: string): number {
  const id = parseRouteId(rawId);
  if (!id) throw new NotFoundException(PAYSLIP_NOT_FOUND_MESSAGE);
  return id;
}

/** 고친 뒤 다시 읽은 상세. 그사이 지워졌거나 범위 밖이 됐으면 404. */
function found(
  item: PayslipDetailResponseDto | null,
): PayslipDetailResponseDto {
  if (!item) throw new NotFoundException(PAYSLIP_NOT_FOUND_MESSAGE);
  return item;
}
