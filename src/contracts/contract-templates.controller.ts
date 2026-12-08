import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import {
  MenuPermission,
  TargetBp,
  type TargetBpContext,
} from '../auth/menu-permission.guard';
import { ContractTemplateIdPipe } from './contract-template-id.pipe';
import { ContractTemplatesService } from './contract-templates.service';
import {
  BP_FORBIDDEN_DESCRIPTION,
  BP_MISSING_DESCRIPTION,
  BP_NOT_FOUND_DESCRIPTION,
} from './contracts-swagger';
import {
  ContractTemplateDetailDto,
  ContractTemplateListResponseDto,
  ContractTemplateNameTakenResponseDto,
  SaveContractTemplateDto,
} from './dto/contract-template.dto';

const NOT_FOUND = `없는 템플릿 · 다른 BP · 근무지가 관리 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`;
const NAME_TAKEN =
  'CONTRACT_TEMPLATE_NAME_TAKEN — 탭 BP 에 같은 이름의 템플릿이 있다. contractTemplateId 는 그 템플릿이 내가 볼 수 있는 것이면 그 ID(덮어쓰기 PUT 에 쓴다), 아니면 null(다른 이름을 써야 한다)';
const SAVE_BAD_REQUEST = `입력 형식 · 같은 요일 두 번 · 종업이 시업보다 앞 · 휴게가 근무 밖 · 수습 기간과 감액률 중 하나만 · ${BP_MISSING_DESCRIPTION}`;

/**
 * 근로계약서 작성 템플릿(WHALEERP-816) — 작성 화면이 근로 조건(근무지 · 근무 장소 · 고용 형태 · 직무 · 근무 요일과 시간 · 주휴일 · 시급 ·
 * 수당 · 월 고정 연장근로 · 야간근로 · 지급 · 수습 · 조항 문구 · 4대보험)을 이름 붙여 저장하고 불러온다. 탭 BP 단위이고, 근무지가 없거나
 * 근무지가 관리 범위 안(근무지 선택지와 같은 기준, 운영 중인지는 보지 않는다)인 템플릿만 다룬다. 근로계약 관리 메뉴의 작성 또는 수정 권한.
 * 경로가 `/contracts` 라 메뉴도 근로계약 관리다. `GET /contracts/:contractId` 보다 먼저 등록해야 한다(ContractsModule).
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description: `근로계약 관리 작성 · 수정 권한 없음 · 직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · ${BP_FORBIDDEN_DESCRIPTION}`,
})
@ApiBadRequestResponse({ description: BP_MISSING_DESCRIPTION })
@UserTypes('admin')
@Controller('contracts/templates')
export class ContractTemplatesController {
  constructor(private readonly templates: ContractTemplatesService) {}

  /** 템플릿 목록 — 이름순 */
  @Get()
  @MenuPermission(['create', 'update'])
  @ApiOkResponse({ type: ContractTemplateListResponseDto })
  @ApiNotFoundResponse({ description: BP_NOT_FOUND_DESCRIPTION })
  list(
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<ContractTemplateListResponseDto> {
    return this.templates.list(user.id, bp);
  }

  /** 템플릿 하나 — 불러오기가 폼에 채우는 값 */
  @Get(':contractTemplateId')
  @MenuPermission(['create', 'update'])
  @ApiOkResponse({ type: ContractTemplateDetailDto })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  get(
    @Param('contractTemplateId', ContractTemplateIdPipe)
    contractTemplateId: number,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<ContractTemplateDetailDto> {
    return this.templates.get(user.id, contractTemplateId, bp);
  }

  /** 템플릿 저장. 칸은 모두 비울 수 있다 — 형식 · 범위만 보고, 최저임금 · 주휴일 · 수습 조건은 근로계약을 저장할 때 본다 */
  @Post()
  @MenuPermission(['create', 'update'])
  @ApiCreatedResponse({ type: ContractTemplateDetailDto })
  @ApiBadRequestResponse({ description: SAVE_BAD_REQUEST })
  @ApiNotFoundResponse({
    description: `근무지 점포가 관리 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description: NAME_TAKEN,
    type: ContractTemplateNameTakenResponseDto,
  })
  create(
    @Body() body: SaveContractTemplateDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<ContractTemplateDetailDto> {
    return this.templates.create(body, user.id, bp);
  }

  /** 덮어쓰기 — 칸을 모두 본문 값으로 바꾼다(빠진 칸은 비운다). 이름도 바꿀 수 있다 */
  @Put(':contractTemplateId')
  @MenuPermission(['create', 'update'])
  @ApiOkResponse({ type: ContractTemplateDetailDto })
  @ApiBadRequestResponse({ description: SAVE_BAD_REQUEST })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND} · 근무지 점포가 관리 범위 밖`,
  })
  @ApiConflictResponse({
    description: NAME_TAKEN,
    type: ContractTemplateNameTakenResponseDto,
  })
  update(
    @Param('contractTemplateId', ContractTemplateIdPipe)
    contractTemplateId: number,
    @Body() body: SaveContractTemplateDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<ContractTemplateDetailDto> {
    return this.templates.update(contractTemplateId, body, user.id, bp);
  }

  /** 템플릿 삭제 */
  @Delete(':contractTemplateId')
  @MenuPermission(['create', 'update'])
  @HttpCode(204)
  @ApiNoContentResponse({ description: '지웠다' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  remove(
    @Param('contractTemplateId', ContractTemplateIdPipe)
    contractTemplateId: number,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<void> {
    return this.templates.remove(contractTemplateId, user.id, bp);
  }
}
