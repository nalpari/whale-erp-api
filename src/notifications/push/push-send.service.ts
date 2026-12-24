import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DispatchResult, Prisma } from '@prisma/client';
import { AuthSessionService } from '../../auth-session/auth-session.service';
import { errorKind } from '../../common/error-kind';
import { PrismaService } from '../../prisma/prisma.service';
import { FcmClient, type PushResult } from './fcm.client';

/** 한 번에 가져오는 줄 수. 남은 것은 다음 차례가 가져간다. */
const BATCH_SIZE = 200;
/** Firebase 를 함께 부르는 수. */
const CONCURRENCY = 10;
/** 만든 지 이보다 오래된 발송 대기 줄은 보내지 않는다 — 앱 푸시를 켜기 전에 쌓인 줄, 서버가 멈춘 사이의 줄(NTF-18). */
const SEND_WINDOW_MS = 10 * 60_000;
/** 잡은 서버가 꺼졌다고 보는 시간. 한 줄의 발송은 1분 안에 끝난다. */
const STUCK_MS = 5 * 60_000;
/** 꺼져 있던 폰에 늦게 전하지 않는 시간. TO-DO 수행 임박은 1시간 전 알림이라 그 뒤에는 이미 지난 일이다(2026-12-24 재영). */
const TODO_TTL_SECONDS = 60 * 60;
const TTL_SECONDS = 24 * 60 * 60;
const MIN_PAUSE_MS = 10_000;
const MAX_PAUSE_MS = 2 * 60_000;

const ROW_SELECT = {
  notificationDeliveryId: true,
  notificationRecipientId: true,
  notificationRecipient: {
    select: {
      accountId: true,
      createdAt: true,
      notification: { select: { relatedType: true, title: true, body: true } },
    },
  },
} as const satisfies Prisma.NotificationDeliverySelect;

type Row = Prisma.NotificationDeliveryGetPayload<{ select: typeof ROW_SELECT }>;

/**
 * 직원 앱 푸시 발송(WHALEERP-261, S-AYBNWF). notification_deliveries 의 PUSH 줄은 이렇게 바뀐다.
 *
 * - 발송 대기: sent_at · result 가 비었다. 업무 저장이 만든다
 * - 보내는 중: sent_at 만 있다. 조건부 UPDATE 로 잡아 여러 서버가 함께 돌아도 하나만 보낸다
 * - 끝: SUCCEEDED(기기 하나라도 받았다) · FAILED(sent_at 은 비운다 — 메일 줄과 같다)
 *
 * 보낼 기기가 없거나 기한(10분)이 지난 발송 대기 줄은 보낸 것이 없어 삭제한다. 알림함 줄은 그대로다.
 */
@Injectable()
export class PushSendService {
  private readonly logger = new Logger(PushSendService.name);
  /** Firebase 가 바쁘거나 닿지 않으면 이때까지 쉰다 */
  private pausedUntil = 0;
  private pauses = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: AuthSessionService,
    /** FIREBASE_SERVICE_ACCOUNT 가 비면 null — 아무 줄도 건드리지 않는다. 같은 DB 를 쓰는 다른 서버가 보낼 수 있다 */
    @Inject(FcmClient) private readonly fcm: FcmClient | null,
  ) {}

  async processDue(): Promise<void> {
    if (!this.fcm) return;
    const now = Date.now();
    await this.closeStuck(now);
    await this.closeExpired(now);
    const rows = await this.prisma.notificationDelivery.findMany({
      where: { channel: 'PUSH', sentAt: null, result: null },
      select: ROW_SELECT,
      orderBy: { notificationDeliveryId: 'asc' },
      take: BATCH_SIZE,
    });
    const queue = rows.values();
    const worker = async (fcm: FcmClient) => {
      for (const row of queue) {
        if (Date.now() < this.pausedUntil) return;
        try {
          await this.process(fcm, row);
        } catch (error) {
          // 한 줄의 DB 오류가 나머지를 막지 않는다. 잡은 뒤였으면 closeStuck 이 실패로 끝낸다
          this.logger.error(
            `push ERROR delivery=${row.notificationDeliveryId} ${errorKind(error)}`,
          );
        }
      }
    };
    const { fcm } = this;
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(fcm)));
  }

  private async process(fcm: FcmClient, row: Row): Promise<void> {
    const { notificationDeliveryId, notificationRecipientId } = row;
    const { accountId, createdAt, notification } = row.notificationRecipient;
    const claimed = await this.prisma.notificationDelivery.updateMany({
      where: { notificationDeliveryId, sentAt: null, result: null },
      data: { sentAt: new Date() },
    });
    if (claimed.count === 0) return;

    const devices =
      accountId === null ? [] : await this.sessions.pushTokensOf(accountId);
    if (devices.length === 0) {
      await this.prisma.notificationDelivery.deleteMany({
        where: { notificationDeliveryId },
      });
      return;
    }
    const results = await Promise.all(
      devices.map(async ({ authSessionId, pushToken }) => {
        const result = await fcm.send({
          token: pushToken,
          title: notification.title,
          body: notification.body,
          // 근무지 값은 싣지 않는다 — 웹이 이 번호로 본인 알림인지 확인하고 근무지를 정한다(S-IMFWJT)
          path: `/notifications/${notificationRecipientId}`,
          tag: `notification-${notificationRecipientId}`,
          // 템플릿 코드는 운영자가 바꿀 수 있어 관련 업무로 가린다
          ttlSeconds:
            notification.relatedType === 'TODO'
              ? TODO_TTL_SECONDS
              : TTL_SECONDS,
        });
        if (result.type === 'UNREGISTERED')
          // 삭제하지 못해도 다른 기기의 결과는 기록한다. 다음 발송에서 같은 답을 받아 다시 삭제한다
          await this.sessions
            .clearPushToken(authSessionId, pushToken)
            .catch((error: unknown) =>
              this.logger.error(
                `push token NOT CLEARED session=${authSessionId} ${errorKind(error)}`,
              ),
            );
        return result;
      }),
    );
    const at = `delivery=${notificationDeliveryId}`;
    const retries = results.filter((r) => r.type === 'RETRY');
    if (retries.length) this.pause(retries);
    else this.pauses = 0;

    if (results.some((r) => r.type === 'SENT')) {
      // 한 기기라도 받았으면 다시 보내지 않는다 — 받은 기기가 또 울린다
      await this.finish(notificationDeliveryId, 'SUCCEEDED');
      return;
    }
    // 다음 차례가 다시 보낼 수 있으면 발송 대기로 돌린다
    const expiresAt = createdAt.getTime() + SEND_WINDOW_MS;
    if (retries.length && this.pausedUntil + MIN_PAUSE_MS < expiresAt) {
      await this.prisma.notificationDelivery.updateMany({
        where: { notificationDeliveryId, result: null },
        data: { sentAt: null },
      });
      return;
    }
    await this.finish(notificationDeliveryId, 'FAILED');
    const codes = results.map((r) => ('code' in r ? r.code : r.type));
    // UNREGISTERED 는 앱을 지운 기기라 늘 있는 일이다. 나머지는 설정(서버 키 · APNs 키)이나 우리 요청이 잘못됐을 수 있다
    const text = `push FAILED ${at} ${codes.join(',')}`;
    if (results.every((r) => r.type === 'UNREGISTERED')) this.logger.log(text);
    else this.logger.error(text);
  }

  private async finish(
    notificationDeliveryId: number,
    result: DispatchResult,
  ): Promise<void> {
    await this.prisma.notificationDelivery.updateMany({
      where: { notificationDeliveryId, result: null },
      data: { result, sentAt: result === 'SUCCEEDED' ? new Date() : null },
    });
  }

  /** 이어서 실패할수록 길게 쉰다(10초 → 2분). Firebase 가 시간을 정해 주면 그보다 먼저 보내지 않는다. */
  private pause(retries: Extract<PushResult, { type: 'RETRY' }>[]): void {
    const now = Date.now();
    // 함께 보내던 줄들이 같은 장애로 실패한 것은 한 번으로 친다
    if (now >= this.pausedUntil) this.pauses += 1;
    const backoff = Math.min(
      MIN_PAUSE_MS * 2 ** (this.pauses - 1),
      MAX_PAUSE_MS,
    );
    const asked = Math.max(...retries.map((r) => r.waitMs));
    this.pausedUntil = Math.max(
      this.pausedUntil,
      now + Math.max(backoff, asked),
    );
    this.logger.warn(
      `push RETRY ${retries.map((r) => r.code).join(',')} — ${Math.ceil((this.pausedUntil - now) / 1000)}초 쉰다`,
    );
  }

  /** 보내다 서버가 꺼진 줄. 나갔을 수도 있어 다시 보내지 않고 실패로 끝낸다. */
  private async closeStuck(now: number): Promise<void> {
    const { count } = await this.prisma.notificationDelivery.updateMany({
      where: {
        channel: 'PUSH',
        result: null,
        sentAt: { lt: new Date(now - STUCK_MS) },
      },
      data: { result: 'FAILED', sentAt: null },
    });
    if (count) this.logger.error(`push FAILED 발송 중 멈춘 줄 ${count}건`);
  }

  /**
   * 기한이 지난 발송 대기 줄. 보내려 한 적이 없어 삭제한다. Firebase 장애로 쉬는 중이면 그 장애 때문에 못 보낸 것이라 실패로
   * 기록한다.
   */
  private async closeExpired(now: number): Promise<void> {
    const where = {
      channel: 'PUSH',
      result: null,
      sentAt: null,
      notificationRecipient: {
        createdAt: { lt: new Date(now - SEND_WINDOW_MS) },
      },
    } as const satisfies Prisma.NotificationDeliveryWhereInput;
    if (this.pauses > 0) {
      const { count } = await this.prisma.notificationDelivery.updateMany({
        where,
        data: { result: 'FAILED' },
      });
      if (count)
        this.logger.error(`push FAILED Firebase 장애로 못 보낸 줄 ${count}건`);
      return;
    }
    const { count } = await this.prisma.notificationDelivery.deleteMany({
      where,
    });
    if (count)
      this.logger.warn(`push REMOVED 기한이 지난 발송 대기 줄 ${count}건`);
  }
}
