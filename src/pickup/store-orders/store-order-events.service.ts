import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { toKstIso } from '../../pos/to-kst-iso';
import { PrismaService } from '../../prisma/prisma.service';
import type { StoreOrderEventDto } from './dto/store-order.response.dto';
import { STORE_ORDER_INCLUDE, toStoreOrder } from './store-order-view';

/** SSE 로 보낼 때를 정하는 값 — e2e 가 줄여 쓴다. */
export const STORE_ORDER_EVENT_TIMING = {
  /** 새 이벤트를 찾는 간격 — 결제 뒤 매장 수신 3초 목표(S-SYEVNT) */
  pollMs: 1_000,
  /**
   * 이만큼 앞서 만든 이벤트까지 다시 본다. 이벤트 번호는 커밋 순서가 아니라 INSERT 순서라, 늦게 커밋된 이벤트가 이미 지나간 번호를
   * 가질 수 있다. 그보다 늦게 커밋된 것은 매장이 30초마다 하는 처리할 주문 조회가 채운다.
   */
  lookBackMs: 10_000,
};

/**
 * 연결 하나 — SSE 한 덩어리(`id:` · `event:` · `data:`)를 받고, 서버가 끌 때 · 접속(`sid`)이 끝났을 때 닫힌다.
 */
type Listener = {
  sid: number;
  send: (chunk: string) => void;
  /** force 면 소켓을 바로 끊는다(서버 종료). 아니면 스트림을 정상으로 마친다(접속 종료) */
  close: (force: boolean) => void;
};

/**
 * 점포별 주문 이벤트 전달 (S-SYEVNT) — 이 서버에 연결된 매장 PC 에 SSE 로 보낸다.
 *
 * 서버가 여러 대라 이벤트를 만든 서버가 바로 보내지 않는다. 연결이 하나라도 있으면 서버마다 1초마다 표를 읽어 자기 연결에 보낸다.
 * 놓친 이벤트를 다시 보내지 않는다 — 매장 프로그램이 처리할 주문 조회로 채운다(ORD-13).
 */
@Injectable()
export class StoreOrderEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(StoreOrderEventsService.name);
  private readonly listeners = new Map<number, Set<Listener>>();
  /** 보낸 이벤트 번호 → 보낸 시각. 다시 보는 구간이 지나면 지운다 */
  private readonly sent = new Map<number, number>();
  private timer: NodeJS.Timeout | null = null;
  private isPolling = false;
  private isShuttingDown = false;

  constructor(private readonly prisma: PrismaService) {}

  /** 점포의 이벤트를 받기 시작한다. 돌려준 함수를 부르면 그만 받는다. */
  subscribe(storeId: number, listener: Listener): () => void {
    // 끄는 중이면 받지 않는다 — 닫은 뒤 곧바로 다시 붙은 연결이 종료를 또 붙잡지 않게(컨트롤러가 먼저 503 을 준다)
    if (this.isShuttingDown) {
      listener.close(true);
      return () => {};
    }
    let set = this.listeners.get(storeId);
    if (!set) this.listeners.set(storeId, (set = new Set()));
    set.add(listener);
    this.timer ??= setInterval(
      () => void this.poll(),
      STORE_ORDER_EVENT_TIMING.pollMs,
    );
    return () => {
      set.delete(listener);
      if (!set.size) this.listeners.delete(storeId);
      if (!this.listeners.size && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  /** 수신 확인 — 처음 확인한 시각만 남긴다. 다른 점포의 이벤트 · 없는 이벤트는 404. */
  async acknowledge(storeId: number, eventUid: string): Promise<void> {
    const { count } = await this.prisma.pickupOrderEvent.updateMany({
      where: { eventUid, storeId, acknowledgedAt: null },
      data: { acknowledgedAt: new Date() },
    });
    if (count) return;
    const event = await this.prisma.pickupOrderEvent.findFirst({
      where: { eventUid, storeId },
      select: { pickupOrderEventId: true },
    });
    if (!event) throw eventNotFound();
  }

  /** 서버를 끄는 중인지 — 새 연결을 받지 않는다. */
  get shuttingDown(): boolean {
    return this.isShuttingDown;
  }

  /** 이 서버에 열린 연결 수 — e2e 가 정리를 확인한다. */
  get connectionCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    return count;
  }

  /**
   * 서버를 끌 때 열린 연결을 모두 닫는다 — `server.close()` 는 쉬는 연결만 닫아, 열린 스트림이 토큰 만료(최대 15분)까지 종료를 붙잡는다.
   */
  onModuleDestroy(): void {
    this.isShuttingDown = true;
    for (const set of [...this.listeners.values()])
      for (const listener of [...set]) listener.close(true);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** 연결된 점포의 새 이벤트를 찾아 보낸다. 앞 차례가 끝나지 않았으면 건너뛴다. */
  async poll(): Promise<void> {
    if (this.isPolling || !this.listeners.size) return;
    this.isPolling = true;
    try {
      // 접속 확인이 실패해도 이벤트는 보낸다 — 끊기는 ping 확인(실패하면 끊음)이 맡는다
      await this.closeEndedSessions().catch((error: unknown) =>
        this.logger.warn(`접속 확인 실패: ${String(error)}`),
      );
      if (!this.listeners.size) return;
      const now = Date.now();
      const since = new Date(now - STORE_ORDER_EVENT_TIMING.lookBackMs);
      // 보낸 시각 ≥ 만든 시각이라 되짚는 구간이 지난 것은 다시 읽히지 않는다. 서버 사이 시계 차이만큼 여유를 둔다
      for (const [id, at] of this.sent)
        if (at < now - STORE_ORDER_EVENT_TIMING.lookBackMs - 5_000)
          this.sent.delete(id);
      // 번호만 가볍게 읽고 보낸 것은 메모리에서 거른다 — 같은 이벤트가 10초 동안 매초 다시 읽히므로 주문까지 읽는 것은 새 것만이다
      const recent = await this.prisma.pickupOrderEvent.findMany({
        where: {
          storeId: { in: [...this.listeners.keys()] },
          createdAt: { gte: since },
        },
        select: { pickupOrderEventId: true },
      });
      const fresh = recent
        .map((e) => e.pickupOrderEventId)
        .filter((id) => !this.sent.has(id));
      if (!fresh.length) return;
      const events = await this.prisma.pickupOrderEvent.findMany({
        where: { pickupOrderEventId: { in: fresh } },
        include: { order: { include: STORE_ORDER_INCLUDE } },
        orderBy: { pickupOrderEventId: 'asc' },
      });
      for (const event of events) {
        this.sent.set(event.pickupOrderEventId, now);
        const order = toStoreOrder(event.order);
        const data: StoreOrderEventDto = {
          eventId: event.eventUid,
          kind: event.kind,
          orderId: order.orderId,
          // 행의 상태가 아니라 지금 주문의 상태다 — 환불이 끝났으면 「환불」(ORD-01)
          status: order.status,
          occurredAt: toKstIso(event.createdAt),
          order,
        };
        const chunk = `id: ${event.eventUid}\nevent: order\ndata: ${JSON.stringify(data)}\n\n`;
        for (const listener of this.listeners.get(event.storeId) ?? [])
          try {
            listener.send(chunk);
          } catch (error) {
            // 한 PC 에 쓰지 못해도 같은 점포의 다른 PC 에는 보낸다
            this.logger.warn(
              `점포 ${event.storeId} 에 이벤트를 쓰지 못함: ${String(error)}`,
            );
          }
      }
    } catch (error) {
      // 한 번 실패해도 다음 차례에 다시 본다. 그 사이 놓친 것은 처리할 주문 조회가 채운다
      this.logger.error(
        `주문 이벤트 전달 실패: ${error instanceof Error ? error.stack : String(error)}`,
      );
    } finally {
      this.isPolling = false;
    }
  }

  /**
   * 로그아웃 · 접속 종료 · 만료된 접속의 연결을 닫는다 (S-SYEVNT 「바로 끊는다」). 접속 종료는 DB 에 적히므로 어느 서버가 로그아웃을
   * 받았든 다음 조회 차례(1초마다)에 끊긴다. 확인에 실패하면 부르는 쪽이 기록만 하고 다음 차례에 다시 본다 — 컨트롤러의 ping 확인이 그대로 있다.
   */
  private async closeEndedSessions(): Promise<void> {
    const connected = [...this.listeners].flatMap(([storeId, set]) =>
      [...set].map((listener) => ({ storeId, listener })),
    );
    const live = await this.prisma.posSession.findMany({
      where: {
        posSessionId: {
          in: [...new Set(connected.map((c) => c.listener.sid))],
        },
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { posSessionId: true, storeId: true },
    });
    const alive = new Set(live.map((s) => `${s.storeId}:${s.posSessionId}`));
    for (const { storeId, listener } of connected)
      if (!alive.has(`${storeId}:${listener.sid}`)) listener.close(false);
  }
}

export const eventNotFound = () =>
  new HttpException(
    {
      statusCode: HttpStatus.NOT_FOUND,
      error: 'Not Found',
      code: 'EVENT_NOT_FOUND',
      message: '이벤트를 찾을 수 없습니다.',
    },
    HttpStatus.NOT_FOUND,
  );
