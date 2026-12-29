import {
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
} from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../../auth/auth.decorators';
import type { AuthUser } from '../../auth/auth.types';
import { PosTossMerchantsService } from './toss-merchants.service';

/** 토스 가맹점 연결 운영 — 플랫폼 관리자(PM · PA) 전용. 화면은 없다. */
@ApiBearerAuth()
@UserTypes('admin')
@Controller('pickup/pos/toss-merchants')
export class PosTossMerchantsController {
  constructor(private readonly merchants: PosTossMerchantsService) {}

  /**
   * 토스 가맹점 ↔ 점포 연결을 해제한다. 남의 가맹점 ID 로 먼저 연결해 실제 주인의 로그인을 막는 경우에 쓴다. 그 가맹점의
   * 살아 있는 접속은 `TOSS_MERCHANT_UNLINKED` 로 끝나고 첫 매출 기록도 함께 삭제된다. 다음 플러그인 로그인이 다시 연결한다.
   */
  @ApiNoContentResponse({ description: '해제했다' })
  @ApiForbiddenResponse({
    description: '플랫폼 관리자가 아니거나 사용할 수 없는 관리자 계정',
  })
  @ApiNotFoundResponse({ description: '연결이 없다' })
  @Delete(':tossMerchantId')
  @HttpCode(HttpStatus.NO_CONTENT)
  unlink(
    @CurrentUser() user: AuthUser,
    @Param('tossMerchantId') tossMerchantId: string,
  ): Promise<void> {
    return this.merchants.unlink(user.id, tossMerchantId);
  }
}
