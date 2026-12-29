import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UseFilters,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentStore, UserTypes } from '../../auth/auth.decorators';
import type { StoreUser } from '../../auth/auth.types';
import { PosErrorResponseDto } from '../../pos/auth/dto/pos-error.response.dto';
import { PosExceptionFilter } from '../../pos/pos-error';
import { PosJwtService } from '../../pos/session/pos-jwt.service';
import { PosSessionService } from '../../pos/session/pos-session.service';
import {
  StoreOrderErrorResponseDto,
  StoreOrderEventDto,
} from './dto/store-order.response.dto';
import {
  eventNotFound,
  StoreOrderEventsService,
} from './store-order-events.service';

/** 연결을 지키는 값 — e2e 가 줄여 쓴다. */
export const STORE_ORDER_STREAM_TIMING = {
  /** 연결 유지 신호(`: ping`) 간격. 접속이 끝났는지도 이때 한 번 더 본다 (S-SYEVNT) */
  pingMs: 15_000,
  /** 보내지 못하고 쌓인 글이 이보다 크면 끊는다 */
  maxBufferedBytes: 1_000_000,
};

/**
 * 매장 프로그램의 주문 이벤트 (S-SYEVNT) — SSE 로 새 주문 · 주문 변경을 받고, 받았다고 알린다. 점포는 토큰의 점포다.
 */
@ApiBearerAuth()
@UserTypes('store')
@ApiUnauthorizedResponse({
  description: '접근 토큰이 없거나 끝난 접속 — 스트림을 열지 않는다',
  type: PosErrorResponseDto,
})
@ApiForbiddenResponse({
  description: '매장 프로그램 토큰이 아니다',
  type: PosErrorResponseDto,
})
@ApiExtraModels(StoreOrderEventDto)
@UseFilters(PosExceptionFilter)
@Controller('pickup/pos/order-events')
export class StoreOrderEventsController {
  constructor(
    private readonly events: StoreOrderEventsService,
    private readonly sessions: PosSessionService,
    private readonly jwt: PosJwtService,
  ) {}

  @ApiOperation({
    summary: '주문 이벤트 실시간 수신(SSE)',
    description: [
      '그 점포에 연결된 모든 PC 가 같은 이벤트를 받는다. 메시지는 `id:` 이벤트 ID, `event: order`, `data:` StoreOrderEventDto JSON 한 줄이다.',
      '인증은 `Authorization: Bearer` 헤더로 연결할 때 한 번 본다 — 브라우저 기본 EventSource 는 헤더를 못 붙여 쓸 수 없다.',
      '15초마다 `: ping` 을 보낸다. 접속 토큰이 만료되는 시각에 끊고, 로그아웃 · 접속 종료는 1초마다 하는 이벤트 조회 차례에 확인해 끊는다.',
      '놓친 이벤트는 다시 보내지 않는다(`Last-Event-ID` 를 읽지 않는다) — 다시 연결하면 처리할 주문(`GET /pickup/pos/active-orders`)으로 채운다.',
    ].join('\n\n'),
  })
  @ApiOkResponse({
    description:
      '이벤트 스트림 — 빈 줄로 나뉜 `id:` · `event: order` · `data:` 묶음과 `: ping` 주석 줄. `data:` 한 줄이 StoreOrderEventDto JSON 이다.',
    content: {
      'text/event-stream': {
        schema: {
          type: 'string',
          example:
            ': ping\n\nid: 2b9c…\nevent: order\ndata: {"eventId":"2b9c…","kind":"ORDER_CREATED","orderId":1024,…}\n\n',
        },
      },
    },
  })
  @Get('stream')
  stream(
    @CurrentStore() store: StoreUser,
    @Req() req: Request,
    @Res() res: Response,
  ): void {
    // 가드가 서명 · 접속을 이미 확인했다 — 끊을 시각만 읽는다
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const exp = this.jwt.decode<{ exp?: number } | null>(token)?.exp;

    // 가드가 접속을 보는 사이 끊었으면 열지 않는다 — 이미 지나간 'close' 는 다시 오지 않아 정리할 길이 없다
    if (req.destroyed || res.destroyed) return;
    // 끄는 중이면 503 — 매장 프로그램은 다른 서버로 다시 연결한다
    if (this.events.shuttingDown)
      throw new ServiceUnavailableException('서버를 다시 시작하는 중입니다.');

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // 프록시가 모아 두지 않게
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let isClosed = false;
    // close 가 먼저 불려도(이미 끊긴 응답) 읽을 수 있게 담아 둔다
    const timers: { ping?: NodeJS.Timeout; expiry?: NodeJS.Timeout } = {};
    let unsubscribe = () => {};
    /**
     * force 면 소켓을 바로 끊는다(받지 못하는 연결 · 서버 종료) — end 는 쌓인 글을 다 보낼 때까지 소켓을 쥔다. 보통 닫을 때도
     * 끝을 받지 못하는 연결이 남지 않게 잠시 뒤 끊는다.
     */
    const close = (force = false) => {
      if (isClosed) return;
      isClosed = true;
      unsubscribe();
      clearInterval(timers.ping);
      clearTimeout(timers.expiry);
      if (force) return void res.destroy();
      res.end();
      setTimeout(() => res.destroy(), 5_000).unref();
    };
    const write = (chunk: string) => {
      if (isClosed) return;
      if (res.destroyed || res.writableEnded) return close();
      res.write(chunk);
      // 받지 못하는 연결에 쌓이기만 하면 끊는다 — 매장 프로그램은 다시 연결해 처리할 주문으로 채운다
      if (res.writableLength > STORE_ORDER_STREAM_TIMING.maxBufferedBytes)
        close(true);
    };
    // 응답이 닫히면(매장이 끊음 · 네트워크) 정리한다
    res.on('close', () => close());
    unsubscribe = this.events.subscribe(store.storeId, {
      sid: store.sid,
      send: write,
      close: (force) => close(force),
    });
    write(': connected\n\n');
    timers.ping = setInterval(() => {
      void this.sessions
        .findActive(store.sid, store.storeId)
        .then((session) => (session ? write(': ping\n\n') : close()))
        // 접속을 확인하지 못하면 끊는다 — 종료된 접속에 주문 정보가 가지 않게. 매장 프로그램이 다시 연결하면 가드가 다시 본다
        .catch(() => close());
    }, STORE_ORDER_STREAM_TIMING.pingMs);
    if (exp)
      timers.expiry = setTimeout(
        () => close(),
        Math.max(0, exp * 1000 - Date.now()),
      );
  }

  @ApiOperation({
    summary: '이벤트 수신 확인',
    description:
      '처음 확인한 시각만 남기고, 이미 확인된 이벤트도 204 다. 기록용이라 확인하지 않았다고 다시 보내지 않는다.',
  })
  @ApiParam({ name: 'eventId', schema: { type: 'string', format: 'uuid' } })
  @ApiNoContentResponse({ description: '확인함' })
  @ApiNotFoundResponse({
    description: 'EVENT_NOT_FOUND — 없는 이벤트이거나 다른 점포의 이벤트',
    type: StoreOrderErrorResponseDto,
  })
  @Post(':eventId/acknowledgements')
  @HttpCode(204)
  acknowledge(
    @CurrentStore() store: StoreUser,
    @Param('eventId') eventId: string,
  ): Promise<void> {
    if (!isUUID(eventId)) throw eventNotFound();
    return this.events.acknowledge(store.storeId, eventId.toLowerCase());
  }
}
