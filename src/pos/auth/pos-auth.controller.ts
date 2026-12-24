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
import { CurrentStore, Public, UserTypes } from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import { REFRESH_IP_LIMIT } from '../../auth/throttle';
import { PosExceptionFilter } from '../pos-error';
import {
  PosErrorResponseDto,
  PosValidationErrorResponseDto,
} from './dto/pos-error.response.dto';
import { PosErpLoginDto } from './dto/pos-login.dto';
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
    return this.auth.logout(store.sid);
  }
}
