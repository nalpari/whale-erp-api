import {
  Body,
  Controller,
  Delete,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
} from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { MenuPermission } from '../auth/menu-permission.guard';
import { parseRouteId } from '../common/route-id';
import {
  ListManagedTermsVersionsQueryDto,
  ListTermsAgreementsQueryDto,
} from './dto/list-terms-versions-query.dto';
import {
  CreateTermsVersionDto,
  UpdateTermsVersionDto,
} from './dto/save-terms-version.dto';
import {
  CreateTermsVersionResponseDto,
  ManagedTermsVersionDetailResponseDto,
  ManagedTermsVersionListResponseDto,
  TermsAgreementListResponseDto,
  TermsTypeListResponseDto,
} from './dto/terms-version-management.response.dto';
import { TermsAgreementHistoryService } from './terms-agreement-history.service';
import {
  TERMS_VERSION_NOT_FOUND,
  TermsVersionManagementService,
} from './terms-version-management.service';

/**
 * 이용약관 관리(`/terms-versions`, 플랫폼 시스템관리 · 목업 docs/mockup/system/terms.html). 메뉴는 마이그레이션
 * `20261203144259_team1_terms_version_management` 이 넣는다. @MenuPermission 으로 메뉴 권한을, platformOnly 로 호출자가
 * 플랫폼 BP 의 사용 중 PM · PA 인지 본다. 로그인 전 화면이 읽는 공개 약관은 `GET /public-terms-versions` 다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({
  description: '메뉴 권한 없음 · 플랫폼 계정이 아님(공용 문구)',
})
@UserTypes('admin')
@Controller('terms-versions')
export class TermsVersionManagementController {
  constructor(
    private readonly versions: TermsVersionManagementService,
    private readonly history: TermsAgreementHistoryService,
  ) {}

  /** 왼쪽 약관 유형 — 공통코드 `TERMS_TYPE` 순서, 유형마다 적용 중 · 시행 예정 버전 · 버전 수 · 다음 번호. */
  @Get('types')
  @MenuPermission('read', { platformOnly: true })
  async types(): Promise<TermsTypeListResponseDto> {
    return this.versions.types();
  }

  /** 한 유형의 버전 목록 — 버전 번호가 높은 것부터, 페이지 없이. */
  @Get()
  @MenuPermission('read', { platformOnly: true })
  @ApiBadRequestResponse({ description: '없는 약관 유형' })
  async list(
    @Query() query: ListManagedTermsVersionsQueryDto,
  ): Promise<ManagedTermsVersionListResponseDto> {
    return this.versions.list(query.termsTypeCode);
  }

  /** 버전 상세(본문 포함). */
  @Get(':id')
  @MenuPermission('read', { platformOnly: true })
  @ApiNotFoundResponse({ description: TERMS_VERSION_NOT_FOUND })
  async detail(
    @Param('id') rawId: string,
  ): Promise<ManagedTermsVersionDetailResponseDto> {
    return this.versions.detail(idOf(rawId));
  }

  /** 그 버전의 동의 이력 — 늦게 동의한 것부터. */
  @Get(':id/agreements')
  @MenuPermission('read', { platformOnly: true })
  @ApiNotFoundResponse({ description: TERMS_VERSION_NOT_FOUND })
  async agreements(
    @Param('id') rawId: string,
    @Query() query: ListTermsAgreementsQueryDto,
  ): Promise<TermsAgreementListResponseDto> {
    return this.history.list(idOf(rawId), query);
  }

  /** 새 버전 등록 — 꺼진 채로 들어가고 시행일에 전환 배치(매시)가 켠다. */
  @Post()
  @MenuPermission('create', { platformOnly: true })
  @ApiBadRequestResponse({
    description:
      '입력 형식 · 없는 약관 유형 · 버전이 그 유형의 (지운 것 포함) 가장 높은 번호보다 높지 않음 · 시행일이 내일 이후가 아니거나 다른 버전 시행일보다 앞섬 · 위치정보 약관에 재동의를 끔',
  })
  @ApiConflictResponse({ description: '이미 있는 버전(지운 버전 포함)' })
  async create(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateTermsVersionDto,
  ): Promise<CreateTermsVersionResponseDto> {
    return this.versions.create(user.id, body);
  }

  /** 시행 예정 버전 수정 — 제목 · 시행일 · 본문 · 재동의 여부를 통째로 바꾼다. */
  @Put(':id')
  @MenuPermission('update', { platformOnly: true })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({
    description: '입력 형식 · 시행일 · 위치정보 약관에 재동의를 끔',
  })
  @ApiNotFoundResponse({ description: TERMS_VERSION_NOT_FOUND })
  @ApiConflictResponse({ description: '시행 예정 버전이 아님' })
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: UpdateTermsVersionDto,
  ): Promise<void> {
    await this.versions.update(user.id, idOf(rawId), body);
  }

  /** 시행 예정 버전 삭제 — 삭제 표시만 하고, 그 번호는 다시 쓰지 않는다. */
  @Delete(':id')
  @MenuPermission('delete', { platformOnly: true })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: TERMS_VERSION_NOT_FOUND })
  @ApiConflictResponse({ description: '시행 예정 버전이 아님' })
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
  ): Promise<void> {
    await this.versions.remove(user.id, idOf(rawId));
  }
}

function idOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null) throw new NotFoundException(TERMS_VERSION_NOT_FOUND);
  return id;
}
