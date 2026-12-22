import { Injectable } from '@nestjs/common';
import type {
  PickupStoreDevice,
  PickupStoreSetting,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { StoreAcceptanceDto } from './store-acceptance.response.dto';

/** 이 시간 안에 신호를 보낸 PC 를 켜져 있는 것으로 본다. 모두 넘기면 끊긴 것이다 (ORD-07). */
const ONLINE_MS = 60_000;
/** 미접수 자동 취소가 이만큼 이어지면 주문받기를 끈다. */
const MAX_UNACCEPTED_STREAK = 2;

/** 매장 프로그램이 신호마다 싣는 값. */
export type StoreDevice = {
  /** PC 식별값 — 그 PC 에서 처음 실행할 때 한 번 만든다 */
  deviceUid: string;
  /** 실행 ID — 로그인할 때마다 새로 만든다 */
  runUid: string;
};

/** 끝난 실행 ID 를 몇 개까지 기억하는지 */
const KEPT_ENDED_RUNS = 20;

type DeviceKey = { storeId: number; deviceUid: string };

// DB 는 UUID 를 소문자로 돌려준다 — 대문자로 온 실행 ID 를 그대로 견주면 신호마다 다시 켠 것으로 본다
const keyOf = (storeId: number, device: StoreDevice): DeviceKey => ({
  storeId,
  deviceUid: device.deviceUid.toLowerCase(),
});
const runOf = (device: StoreDevice) => device.runUid.toLowerCase();

/**
 * 점포의 주문받기 ON/OFF 와 매장 PC 연결 신호 (S-SYACPT · S-AUSTRK, PL ORD-07).
 * 설정 행을 잠그고 판단한다 — PC 여러 대의 신호 · 사람의 조작 · 자동 OFF 가 차례로 된다.
 */
@Injectable()
export class StoreAcceptanceService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 사람이 주문받기를 켜거나 끈다. 자동으로 꺼진 이유를 비우고, 켜면 미접수 횟수를 0 부터 다시 센다.
   * 누른 PC 의 신호로도 친다 — 첫 신호보다 먼저 켜도 다음 신호가 「새로 켠 PC」로 보고 끄지 않는다.
   */
  async setAccepting(
    storeId: number,
    device: StoreDevice,
    isAcceptingOrders: boolean,
  ): Promise<StoreAcceptanceDto> {
    return this.change(storeId, async (tx, _, now) => {
      const key = keyOf(storeId, device);
      if ((await this.runStateOf(tx, key, device)) === 'ENDED') return {};
      await this.see(tx, key, device, now);
      return {
        lastHeartbeatAt: now,
        isAcceptingOrders,
        autoOffReason: null,
        ...(isAcceptingOrders && { unacceptedStreak: 0 }),
      };
    });
  }

  /**
   * 매장 PC 의 연결 신호(15~20초마다). 지금 상태를 돌려주고 매장 프로그램은 그대로 따른다.
   *
   * 새 실행이면 다시 켠 것이다 — 켜져 있는 다른 PC 가 없으면 주문받기를 끈다. 연결이 끊겨 꺼진 점포는 처음 돌아온 신호 하나로
   * 정한다: 같은 실행이면 다시 켜고, 다른 실행이면 끈 채로 둔다.
   */
  async heartbeat(
    storeId: number,
    device: StoreDevice,
  ): Promise<StoreAcceptanceDto> {
    return this.change(storeId, async (tx, setting, now) => {
      const key = keyOf(storeId, device);
      const run = await this.runStateOf(tx, key, device);
      if (run === 'ENDED') return {};
      const isSameRun = run === 'SAME';
      const isOnlyOne = !(await this.findOtherOnline(tx, key, now));
      await this.see(tx, key, device, now);
      if (setting.autoOffReason === 'DISCONNECTED')
        return {
          lastHeartbeatAt: now,
          isAcceptingOrders: isSameRun,
          autoOffReason: null,
        };
      return {
        lastHeartbeatAt: now,
        ...(!isSameRun && isOnlyOne && { isAcceptingOrders: false }),
      };
    });
  }

  /** 로그아웃 · 종료 알림. 켜져 있는 다른 PC 가 없으면 바로 끈다. 이미 새로 로그인한 PC 의 늦은 알림은 무시한다. */
  async close(
    storeId: number,
    device: StoreDevice,
  ): Promise<StoreAcceptanceDto> {
    return this.change(storeId, async (tx, setting, now) => {
      const key = keyOf(storeId, device);
      const { count } = await tx.pickupStoreDevice.updateMany({
        where: { ...key, lastRunUid: runOf(device), closedAt: null },
        data: { closedAt: now },
      });
      if (count === 0) {
        await this.endUnseenRun(tx, key, device, now);
        return {};
      }
      const other = await this.findOtherOnline(tx, key, now);
      // 주문 · 결제를 막는 30초는 켜져 있는 PC 의 신호로 세야 한다 — 종료한 PC 의 시각을 남기지 않는다
      if (other) return { lastHeartbeatAt: other.lastHeartbeatAt };
      return {
        isAcceptingOrders: false,
        // 끊겨서 꺼져 있었으면 되돌리지 않게 비운다. 미접수 연속은 매장이 까닭을 봐야 하므로 남긴다
        ...(setting.autoOffReason === 'DISCONNECTED' && {
          autoOffReason: null,
        }),
      };
    });
  }

  /** 모든 PC 의 신호가 1분 넘게 끊긴 점포의 주문받기를 끈다. 끈 점포 수를 돌려준다. */
  async turnOffDisconnected(): Promise<number> {
    const { count } = await this.prisma.pickupStoreSetting.updateMany({
      where: {
        isAcceptingOrders: true,
        OR: [
          { lastHeartbeatAt: null },
          { lastHeartbeatAt: { lt: new Date(Date.now() - ONLINE_MS) } },
        ],
      },
      data: { isAcceptingOrders: false, autoOffReason: 'DISCONNECTED' },
    });
    return count;
  }

  /** 점포가 주문을 접수했다 — 미접수 횟수를 0 부터 다시 센다. */
  async resetStreak(
    tx: Prisma.TransactionClient,
    storeId: number,
  ): Promise<void> {
    // 0 인지 먼저 보지 않는다 — 커밋 중인 자동 취소가 올린 횟수를 놓치면 안 된다
    await tx.pickupStoreSetting.updateMany({
      where: { storeId },
      data: { unacceptedStreak: 0 },
    });
  }

  /**
   * 미접수로 자동 취소됐다 — 2건이 이어지면 주문받기를 끈다. 사람이 이미 꺼 두었으면 횟수만 센다.
   * 연결이 끊겨 꺼져 있었으면 이유를 미접수 연속으로 바꾼다 — 안 그러면 신호가 돌아올 때 아무도 확인하지 않은 점포가 저절로 켜진다.
   */
  async countUnaccepted(
    tx: Prisma.TransactionClient,
    storeId: number,
  ): Promise<void> {
    const { unacceptedStreak } = await tx.pickupStoreSetting.update({
      where: { storeId },
      data: { unacceptedStreak: { increment: 1 } },
    });
    if (unacceptedStreak < MAX_UNACCEPTED_STREAK) return;
    await tx.pickupStoreSetting.updateMany({
      where: {
        storeId,
        OR: [{ isAcceptingOrders: true }, { autoOffReason: 'DISCONNECTED' }],
      },
      data: { isAcceptingOrders: false, autoOffReason: 'UNACCEPTED_STREAK' },
    });
  }

  /** 설정 행을 잠그고(없으면 만든다) 바꿀 값을 정해 저장한다. */
  private async change(
    storeId: number,
    decide: (
      tx: Prisma.TransactionClient,
      setting: PickupStoreSetting,
      now: Date,
    ) => Promise<Prisma.PickupStoreSettingUpdateInput>,
  ): Promise<StoreAcceptanceDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO pickup_store_settings (store_id) VALUES (${storeId}) ON CONFLICT DO NOTHING`;
      await tx.$queryRaw`SELECT 1 FROM pickup_store_settings WHERE store_id = ${storeId} FOR UPDATE`;
      const setting = await tx.pickupStoreSetting.findUniqueOrThrow({
        where: { storeId },
      });
      // 잠금을 얻은 뒤의 시각으로 켜져 있는 PC 를 가린다
      const now = new Date();
      const updated = await tx.pickupStoreSetting.update({
        where: { storeId },
        data: await decide(tx, setting, now),
      });
      return {
        isAcceptingOrders: updated.isAcceptingOrders,
        autoOffReason: updated.autoOffReason,
        serverTime: now.toISOString(),
      };
    });
  }

  /**
   * 이 요청을 보낸 실행이 새 실행인지, 지금 실행인지, 이미 끝난 실행(종료를 알렸거나 앞 로그인)인지. 끝난 실행의 늦은 요청은
   * 무시한다 — 실행 ID 는 로그인마다 새로 만들므로 되살아날 수 없고, 받아들이면 아무도 없는 점포가 켜지거나 영업 중인 점포가 꺼진다.
   */
  private async runStateOf(
    tx: Prisma.TransactionClient,
    key: DeviceKey,
    device: StoreDevice,
  ): Promise<'NEW' | 'SAME' | 'ENDED'> {
    const seen = await tx.pickupStoreDevice.findUnique({
      where: { storeId_deviceUid: key },
    });
    const run = runOf(device);
    if (seen?.lastRunUid === run) return seen.closedAt ? 'ENDED' : 'SAME';
    return seen?.endedRunUids.includes(run) ? 'ENDED' : 'NEW';
  }

  /**
   * 이 PC 를 켜져 있는 것으로 남긴다. 새 실행이면 앞 실행을 끝난 실행에 더한다 — 늦은 요청은 길어야 몇 분 안에 오므로 최근 것만 둔다.
   */
  private async see(
    tx: Prisma.TransactionClient,
    key: DeviceKey,
    device: StoreDevice,
    now: Date,
  ): Promise<void> {
    const run = runOf(device);
    await tx.$executeRaw`
      INSERT INTO pickup_store_devices AS d (store_id, device_uid, last_run_uid, last_heartbeat_at)
      VALUES (${key.storeId}, ${key.deviceUid}::uuid, ${run}::uuid, ${now})
      ON CONFLICT (store_id, device_uid) DO UPDATE
        SET ended_run_uids = CASE WHEN d.last_run_uid = ${run}::uuid THEN d.ended_run_uids
              ELSE (array_append(d.ended_run_uids, d.last_run_uid))[greatest(cardinality(d.ended_run_uids) - ${KEPT_ENDED_RUNS - 2}, 1):] END,
            last_run_uid = ${run}::uuid,
            last_heartbeat_at = ${now},
            closed_at = NULL`;
  }

  /**
   * 첫 신호보다 먼저 온 종료 알림 — 그 실행을 끝난 실행으로만 남겨, 늦게 온 첫 신호가 꺼진 PC 를 되살리지 않게 한다.
   * 지금 실행은 바꾸지 않는다. 이미 아는 실행(지금 실행이나 끝난 실행)이면 아무것도 하지 않는다.
   */
  private async endUnseenRun(
    tx: Prisma.TransactionClient,
    key: DeviceKey,
    device: StoreDevice,
    now: Date,
  ): Promise<void> {
    const run = runOf(device);
    await tx.$executeRaw`
      INSERT INTO pickup_store_devices AS d (store_id, device_uid, last_run_uid, last_heartbeat_at, closed_at)
      VALUES (${key.storeId}, ${key.deviceUid}::uuid, ${run}::uuid, ${now}, ${now})
      ON CONFLICT (store_id, device_uid) DO UPDATE
        SET ended_run_uids = (array_append(d.ended_run_uids, ${run}::uuid))[greatest(cardinality(d.ended_run_uids) - ${KEPT_ENDED_RUNS - 2}, 1):]
        WHERE d.last_run_uid <> ${run}::uuid AND NOT ${run}::uuid = ANY(d.ended_run_uids)`;
  }

  /** 켜져 있는 다른 PC 가운데 마지막으로 신호를 보낸 것. */
  private findOtherOnline(
    tx: Prisma.TransactionClient,
    { storeId, deviceUid }: DeviceKey,
    now: Date,
  ): Promise<PickupStoreDevice | null> {
    return tx.pickupStoreDevice.findFirst({
      where: {
        storeId,
        deviceUid: { not: deviceUid },
        closedAt: null,
        lastHeartbeatAt: { gte: new Date(now.getTime() - ONLINE_MS) },
      },
      orderBy: { lastHeartbeatAt: 'desc' },
    });
  }
}
