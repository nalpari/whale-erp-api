import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  UseFilters,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentStore, UserTypes } from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import {
  PosErrorResponseDto,
  PosValidationErrorResponseDto,
} from '../auth/dto/pos-error.response.dto';
import { PosExceptionFilter } from '../pos-error';
import { AcceptanceService } from './acceptance.service';
import { AcceptanceResponseDto } from './dto/acceptance.response.dto';
import { RunDto, SetAcceptingOrdersDto } from './dto/run.dto';

const RunEndedResponse = ApiConflictResponse({
  description:
    '`RUN_ENDED` — 이미 끝난 실행. 보낸 runUid 가 지금 실행 ID 와 같을 때만 새로 만들고, 이미 바뀌었으면 지금 ID 로 다시 보낸다. 곧바로 또 409 면 자동 재전송을 멈춘다',
  type: PosErrorResponseDto,
});
const SignalUnauthorizedResponse = ApiUnauthorizedResponse({
  description:
    '접근 토큰이 없거나 끝난 접속 — `code` 가 없다. 잠금을 기다리는 사이 접속이 끝나면 `SESSION_EXPIRED` 다',
  type: PosErrorResponseDto,
});

/** 매장 프로그램의 연결 신호 · 주문받기 · 종료 알림. 점포는 토큰의 점포, PC 는 접속의 PC 다. */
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
@ApiBadRequestResponse({
  description: '입력 검사 실패 — `code` 가 없다',
  type: PosValidationErrorResponseDto,
})
@Controller('pickup/pos')
@UseFilters(PosExceptionFilter)
export class AcceptanceController {
  constructor(private readonly acceptance: AcceptanceService) {}

  /** 연결 신호(15~20초마다). 저장된 주문받기 값을 돌려준다. */
  @RunEndedResponse
  @SignalUnauthorizedResponse
  @Post('heartbeats')
  @HttpCode(HttpStatus.OK)
  heartbeat(
    @CurrentStore() store: StoreUser,
    @Body() { runUid }: RunDto,
  ): Promise<AcceptanceResponseDto> {
    return this.acceptance.heartbeat(store, runUid);
  }

  /** 주문받기 켜기 · 끄기. 연결 신호로도 친다. */
  @RunEndedResponse
  @SignalUnauthorizedResponse
  @Put('accepting-orders')
  setAccepting(
    @CurrentStore() store: StoreUser,
    @Body() { runUid, isAcceptingOrders }: SetAcceptingOrdersDto,
  ): Promise<AcceptanceResponseDto> {
    return this.acceptance.setAccepting(store, runUid, isAcceptingOrders);
  }

  /** 프로그램 종료 알림. */
  @Post('devices/current/close')
  @HttpCode(HttpStatus.NO_CONTENT)
  close(
    @CurrentStore() store: StoreUser,
    @Body() { runUid }: RunDto,
  ): Promise<void> {
    return this.acceptance.close(store, runUid);
  }
}
