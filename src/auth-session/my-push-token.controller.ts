import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Put,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../auth/auth.decorators';
// 데코레이터가 붙은 시그니처에서만 쓰는 타입이라 import type 이어야 한다.
import type { AuthUser } from '../auth/auth.types';
import { AuthSessionService } from './auth-session.service';
import { RegisterPushTokenDto } from './dto/push-token.dto';

/** 직원 앱 푸시 토큰(WHALEERP-321). 삭제 경로는 없다 — 접속이 끝나면 서버가 함께 삭제한다. */
@ApiBearerAuth()
@ApiForbiddenResponse({ description: '관리자 토큰' })
@UserTypes('account')
@Controller('me/push-token')
export class MyPushTokenController {
  constructor(private readonly sessions: AuthSessionService) {}

  /**
   * 이 로그인(접속)에 앱 푸시 토큰을 등록한다. 로그인할 때마다, 그리고 토큰이 바뀔 때 부른다. 여러 번 불러도 된다.
   * 어느 접속인지는 로그인 토큰에서 읽는다. 로그아웃 · 탈퇴 · 비밀번호 재설정으로 접속이 끝나면 토큰도 삭제된다.
   */
  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: '등록됨' })
  @ApiBadRequestResponse({ description: '토큰 · 플랫폼 형식 오류' })
  @ApiConflictResponse({
    description: '같은 기기에 나중에 로그인한 접속이 있음 — 다시 부르지 않는다',
  })
  @ApiUnauthorizedResponse({ description: '만료되었거나 종료된 접속' })
  register(
    @CurrentUser() user: AuthUser,
    @Body() dto: RegisterPushTokenDto,
  ): Promise<void> {
    // @UserTypes('account') 가 막지만 타입은 그것을 모른다.
    if (user.type !== 'account') throw new UnauthorizedException();
    return this.sessions.setPushToken(
      user.sid,
      user.id,
      dto.token,
      dto.platform,
    );
  }
}
