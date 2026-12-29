import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  AllowTossSession,
  CurrentStore,
  Public,
  UserTypes,
} from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import { REFRESH_IP_LIMIT } from '../../auth/throttle';
import { PosExceptionFilter } from '../pos-error';
import {
  PosErrorResponseDto,
  PosValidationErrorResponseDto,
} from './dto/pos-error.response.dto';
import { PosErpLoginDto, PosTossLoginDto } from './dto/pos-login.dto';
import { PosRefreshDto } from './dto/pos-refresh.dto';
import { PosSessionResponseDto } from './dto/pos-session.response.dto';
import { PosAuthService } from './pos-auth.service';

/** 매장 프로그램(POS) 로그인. */
@Controller('pickup/pos/auth')
@UseFilters(PosExceptionFilter)
export class PosAuthController {
  constructor(private readonly auth: PosAuthService) {}

  /** 웨일ERP 아이디 · 비밀번호 · 점포코드로 로그인한다. 관리하는 점포여야 한다. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @ApiUnauthorizedResponse({
    description: '`INVALID_CREDENTIALS` — 아이디 · 비밀번호 불일치',
    type: PosErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      '`ACCOUNT_UNAVAILABLE` · `PASSWORD_CHANGE_REQUIRED` · `STORE_NOT_MANAGED`',
    type: PosErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      '`LOGIN_BUSY` — 다른 처리와 겹쳐 로그인하지 못했다. 다시 시도한다',
    type: PosErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      '`LOGIN_LOCKED` 와 `lockExpiresAt` — 계정 잠금. `code` 가 없으면 요청 제한',
    type: PosErrorResponseDto,
  })
  @ApiBadRequestResponse({
    description: '입력 검사 실패 — `code` 가 없다',
    type: PosValidationErrorResponseDto,
  })
  @Post('erp-login')
  @HttpCode(HttpStatus.OK)
  erpLogin(
    @Body() dto: PosErpLoginDto,
    @Ip() ip: string,
  ): Promise<PosSessionResponseDto> {
    return this.auth.erpLogin(dto, ip ?? null);
  }

  /**
   * 토스 POS 플러그인 로그인 — 웨일ERP 아이디 · 비밀번호와 토스 가맹점 값으로 로그인하고, 그 가맹점을 점포와 연결한다.
   * 이미 연결된 가맹점은 그 점포로 로그인한다. 다른 점포코드를 보내면 첫 매출 전에만, 같은 BP 이고 연결 때와 같은
   * 사업자등록번호인 점포로 옮긴다. 응답은 erp-login 과 같다.
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @ApiUnauthorizedResponse({
    description: '`INVALID_CREDENTIALS` — 아이디 · 비밀번호 불일치',
    type: PosErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      '`ACCOUNT_UNAVAILABLE` · `PASSWORD_CHANGE_REQUIRED` · `STORE_NOT_MANAGED` · `BUSINESS_NUMBER_MISMATCH` — 토스 사업자등록번호와 같은 관리 점포가 없다(점포 변경은 연결 때의 번호와 같아야 한다)',
    type: PosErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      '`STORE_SELECTION_REQUIRED` 와 `stores`(storeCode · storeName) — 같은 번호 점포가 여럿, 점포코드를 넣어 다시 보낸다 · `TOSS_MERCHANT_LINKED` — 다른 점포에 연결된 가맹점(점포코드 없이 로그인했거나 다른 BP 의 점포로 변경) · `TOSS_MERCHANT_HAS_SALES` — 매출이 있어 점포를 변경할 수 없다 · `LOGIN_BUSY`',
    type: PosErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      '`LOGIN_LOCKED` 와 `lockExpiresAt` — 계정 잠금. `code` 가 없으면 요청 제한',
    type: PosErrorResponseDto,
  })
  @ApiBadRequestResponse({
    description: '입력 검사 실패 — `code` 가 없다',
    type: PosValidationErrorResponseDto,
  })
  @Post('toss-login')
  @HttpCode(HttpStatus.OK)
  tossLogin(
    @Body() dto: PosTossLoginDto,
    @Ip() ip: string,
  ): Promise<PosSessionResponseDto> {
    return this.auth.tossLogin(dto, ip ?? null);
  }

  /** 재발급 토큰으로 접근 토큰을 새로 받는다. 자동 로그인 재개도 이것이다. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ ip: REFRESH_IP_LIMIT })
  @ApiUnauthorizedResponse({
    description: '`SESSION_EXPIRED` — 끝났거나 만료된 접속',
    type: PosErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: '요청 제한',
    type: PosErrorResponseDto,
  })
  @ApiBadRequestResponse({
    description: '입력 검사 실패 — `code` 가 없다',
    type: PosValidationErrorResponseDto,
  })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: PosRefreshDto): Promise<PosSessionResponseDto> {
    return this.auth.refresh(dto.refreshToken);
  }

  /** 이 접속을 끝낸다. 접근 토큰이 바로 401 이 된다. */
  @ApiBearerAuth()
  @UserTypes('store')
  @AllowTossSession()
  @ApiUnauthorizedResponse({
    description: '접근 토큰이 없거나 끝난 접속 — `code` 가 없다',
    type: PosErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: '매장 프로그램 토큰이 아니다 — `code` 가 없다',
    type: PosErrorResponseDto,
  })
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@CurrentStore() store: StoreUser): Promise<void> {
    return this.auth.logout(store);
  }
}
