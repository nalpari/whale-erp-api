import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseFilters,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  AllowTossSession,
  CurrentStore,
  UserTypes,
} from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import { PosErrorResponseDto } from '../auth/dto/pos-error.response.dto';
import { PosExceptionFilter } from '../pos-error';
import { PosTossSalesService } from './toss-sales.service';

/** 토스 POS 플러그인의 매출 보고. 점포 · 가맹점은 토큰의 접속에서 정한다. */
@ApiBearerAuth()
@UserTypes('store')
@AllowTossSession()
@ApiUnauthorizedResponse({
  description: '접근 토큰이 없거나 끝난 접속 — `code` 가 없다',
  type: PosErrorResponseDto,
})
@Controller('pickup/pos/toss-sales')
@UseFilters(PosExceptionFilter)
export class PosTossSalesController {
  constructor(private readonly sales: PosTossSalesService) {}

  /**
   * 웨일ERP 상품이 포함된 주문이 결제됐다고 알린다. 가맹점의 첫 매출 시각을 한 번 기록하고, 그 뒤로는 이 가맹점을 다른
   * 점포로 옮길 수 없다. 여러 번 보내도 된다.
   */
  @ApiNoContentResponse({ description: '기록했다(이미 기록됐으면 그대로)' })
  @ApiForbiddenResponse({
    description:
      '`TOSS_SESSION_REQUIRED` — 토스 POS 플러그인 접속이 아니다. 매장 프로그램 토큰이 아니면 `code` 가 없다',
    type: PosErrorResponseDto,
  })
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  record(@CurrentStore() store: StoreUser): Promise<void> {
    return this.sales.record({ sessionId: store.sid, storeId: store.storeId });
  }
}
