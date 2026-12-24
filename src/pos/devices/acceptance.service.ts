import { HttpStatus, Injectable, Logger } from '@nestjs/common';

import type { StoreUser } from '../../auth/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import { lockStoreSetting } from '../lock-store-setting';
import { posError, sessionExpired } from '../pos-error';
import { toKstIso } from '../to-kst-iso';
import {
  appendEndedRun,
  closeDevice,
  hasNewerSession,
  isOn,
  lockDevices,
} from './device-runs';
import type { AcceptanceResponseDto } from './dto/acceptance.response.dto';

// 200 과 저장값을 답하면 잘못 끝난 것으로 기록된 살아 있는 프로그램이 모른 채 주문을 놓친다.
const runEnded = () =>
  posError(
    HttpStatus.CONFLICT,
    'RUN_ENDED',
    '이미 종료한 실행입니다. 새 실행 ID로 다시 보내 주세요.',
  );

/** 점포의 주문받기와 매장 PC 의 연결 신호 · 종료 (ORD-07 · S-SYACPT). PC 는 접속에 기록된 것이다. */
@Injectable()
export class AcceptanceService {
  private readonly logger = new Logger(AcceptanceService.name);

  constructor(private readonly prisma: PrismaService) {}

  heartbeat(store: StoreUser, runUid: string): Promise<AcceptanceResponseDto> {
    return this.signal(store, runUid);
  }

  /** 켜기 · 끄기. 연결 신호로 먼저 처리한 뒤 보낸 값을 저장한다. */
  setAccepting(
    store: StoreUser,
    runUid: string,
    isAcceptingOrders: boolean,
  ): Promise<AcceptanceResponseDto> {
    return this.signal(store, runUid, isAcceptingOrders);
  }

  /**
   * 프로그램 종료 알림. PC 는 지금 실행의 알림만 닫는다 — 옛 실행의 늦은 알림이 새 실행을 닫지 않는다. 첫 신호보다 먼저 온
   * 알림은 그 실행을 끝내고, 더 나중의 접속이 없으면 PC 도 닫는다.
   */
  async close({ storeId, sid }: StoreUser, runUid: string): Promise<void> {
    // DB 는 UUID 를 소문자로 돌려준다.
    const run = runUid.toLowerCase();
    await this.prisma.$transaction(async (tx) => {
      const setting = await lockStoreSetting(tx, storeId);
      const session = await tx.posSession.findUnique({
        where: { posSessionId: sid },
        select: { deviceUid: true },
      });
      if (!session) return;
      const { deviceUid } = session;
      const { mine, others } = await lockDevices(tx, storeId, deviceUid);
      if (!mine) return;
      const now = new Date();
      if (mine.lastRunUid !== run) {
        // 이미 있으면 넣지 않는다 — 되풀이되면 다른 실행이 20개에서 밀려난다.
        if (mine.endedRunUids.includes(run)) return;
        await tx.posDevice.update({
          where: { storeId_deviceUid: { storeId, deviceUid } },
          data: { endedRunUids: appendEndedRun(mine.endedRunUids, run) },
        });
        if (
          mine.lastRunUid !== null ||
          (await hasNewerSession(tx, storeId, deviceUid, sid, now))
        )
          return;
      }
      await closeDevice(tx, setting, mine, others, now);
    });
  }

  private signal(
    { storeId, sid }: StoreUser,
    runUid: string,
    isAcceptingOrders?: boolean,
  ): Promise<AcceptanceResponseDto> {
    const run = runUid.toLowerCase();
    return this.prisma.$transaction(async (tx) => {
      const setting = await lockStoreSetting(tx, storeId);
      // 잠금을 기다리는 사이 로그아웃했을 수 있다. 끝난 접속의 신호는 PC 를 되살리지 않는다.
      const session = await tx.posSession.findUnique({
        where: { posSessionId: sid },
        select: { deviceUid: true, revokedAt: true },
      });
      if (!session || session.revokedAt) throw sessionExpired();
      const { deviceUid } = session;
      const { mine, others } = await lockDevices(tx, storeId, deviceUid);
      // PC 행은 로그인이 만든다.
      if (!mine) throw new Error(`매장 PC 행이 없다: 점포 ${storeId}`);
      const now = new Date();
      const isSameRun = mine.lastRunUid === run;
      // 종료를 알렸거나 끝난 실행은 아무것도 바꾸지 않는다.
      if ((isSameRun && mine.closedAt) || mine.endedRunUids.includes(run)) {
        // PC 식별값 · 토큰 · 이름은 넣지 않는다.
        this.logger.warn(`끝난 실행의 요청 store=${storeId} session=${sid}`);
        throw runEnded();
      }
      await tx.posDevice.update({
        where: { storeId_deviceUid: { storeId, deviceUid } },
        data: {
          lastRunUid: run,
          endedRunUids:
            !isSameRun && mine.lastRunUid
              ? appendEndedRun(mine.endedRunUids, mine.lastRunUid)
              : undefined,
          lastHeartbeatAt: now,
          closedAt: null,
        },
      });
      // 새로 켠 PC 이고 켜져 있는 다른 PC 가 없으면 끈다.
      const isRestarted = !isSameRun && !others.some((d) => isOn(d, now));
      const saved = await tx.pickupStoreSetting.update({
        where: { storeId },
        data: {
          isAcceptingOrders:
            isAcceptingOrders ?? (isRestarted ? false : undefined),
          // 사람이 켜거나 끄면 자동으로 꺼진 이유를 비운다(S-SYACPT). 켜기는 미접수 횟수도 0 부터다(S-AUSTRK) —
          // 이유를 남긴 채 켜면 DB CHECK 에 걸린다.
          autoOffReason: isAcceptingOrders === undefined ? undefined : null,
          unacceptedStreak: isAcceptingOrders ? 0 : undefined,
          lastHeartbeatAt: now,
          // 설정을 바꾼 것이 아니다 — 주문 설정 응답의 수정 시각을 그대로 둔다.
          updatedAt: setting.updatedAt,
        },
      });
      return {
        isAcceptingOrders: saved.isAcceptingOrders,
        autoOffReason: saved.autoOffReason,
        serverTime: toKstIso(now),
      };
    });
  }
}
