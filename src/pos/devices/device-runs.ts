import { Logger } from '@nestjs/common';
import type { PickupStoreSetting, PosDevice, Prisma } from '@prisma/client';
import { OPEN_HEARTBEAT_MS } from '../../pickup/stores/store-open';

// 매장 PC 의 실행 · 종료 규칙(ORD-07). 로그인을 뺀 모두는 설정 행을 잠근 트랜잭션에서 부른다.

const logger = new Logger('PosDevices');

/** 끝난 실행 ID 를 기억하는 수 — DB CHECK 와 같다. */
const KEPT_ENDED_RUNS = 20;

/** 실행이 있는 PC — 종료를 알리지 않았고, 로그인 뒤 첫 신호를 보냈다. 로그인은 `last_run_uid` 만 비우고 신호 시각은 둔다. */
const isRunning = (device: PosDevice): boolean =>
  !device.closedAt && device.lastRunUid !== null;

/** 켜져 있는 PC — 종료를 알리지 않았고 1분 안(60초 포함)에 신호를 보냈다. */
export function isOn(device: PosDevice, now: Date): boolean {
  return (
    isRunning(device) &&
    !!device.lastHeartbeatAt &&
    now.getTime() - device.lastHeartbeatAt.getTime() <= OPEN_HEARTBEAT_MS
  );
}

export const appendEndedRun = (ended: string[], runUid: string): string[] =>
  [...ended, runUid].slice(-KEPT_ENDED_RUNS);

/** 이 PC 의 행을 잠근 뒤 점포의 PC 를 읽는다 — 같은 PC 의 새 로그인과 차례를 지킨다. */
export async function lockDevices(
  tx: Prisma.TransactionClient,
  storeId: number,
  deviceUid: string,
): Promise<{ mine: PosDevice | undefined; others: PosDevice[] }> {
  await tx.$queryRaw`SELECT 1 FROM pos_devices WHERE store_id = ${storeId} AND device_uid = ${deviceUid}::uuid FOR UPDATE`;
  const devices = await tx.posDevice.findMany({ where: { storeId } });
  const mine = devices.find((d) => d.deviceUid === deviceUid);
  // 로그인이 만드는 행이라 없으면 이상이다.
  if (!mine) logger.warn(`매장 PC 행이 없다 store=${storeId}`);
  return {
    mine,
    others: devices.filter((d) => d.deviceUid !== deviceUid),
  };
}

/**
 * 이 PC 의 종료를 기록한다. 점포의 마지막 신호는 실행이 있는 다른 PC 의 것으로 바꾸고(결제 전 30초 확인이 종료한 PC 의
 * 시각으로 통과하지 않게), 켜져 있는 다른 PC 가 없으면 주문받기를 끈다. 이미 닫힌 PC 면 아무것도 바꾸지 않는다.
 */
export async function closeDevice(
  tx: Prisma.TransactionClient,
  setting: PickupStoreSetting,
  mine: PosDevice,
  others: PosDevice[],
  now: Date,
): Promise<void> {
  if (mine.closedAt) return;
  const { storeId, deviceUid } = mine;
  await tx.posDevice.update({
    where: { storeId_deviceUid: { storeId, deviceUid } },
    data: { closedAt: now },
  });
  const beats = others.flatMap((d) =>
    isRunning(d) && d.lastHeartbeatAt ? [d.lastHeartbeatAt.getTime()] : [],
  );
  await tx.pickupStoreSetting.update({
    where: { storeId },
    data: {
      lastHeartbeatAt: beats.length ? new Date(Math.max(...beats)) : null,
      ...(others.some((d) => isOn(d, now)) ? {} : { isAcceptingOrders: false }),
      // 설정을 바꾼 것이 아니다 — 주문 설정 응답의 수정 시각을 그대로 둔다.
      updatedAt: setting.updatedAt,
    },
  });
}

/**
 * 그 PC 에 이 접속보다 더 나중에 만든 살아 있는 접속이 있는가. 있으면 로그아웃 · 종료 알림이 PC 를 닫지 않는다 — 늦게 온
 * 요청이 새 로그인을 닫지 않게 한다.
 */
export async function hasNewerSession(
  tx: Prisma.TransactionClient,
  storeId: number,
  deviceUid: string,
  posSessionId: number,
  now: Date,
): Promise<boolean> {
  const newer = await tx.posSession.findFirst({
    where: {
      storeId,
      deviceUid,
      posSessionId: { gt: posSessionId },
      revokedAt: null,
      expiresAt: { gt: now },
      // 토스 POS 플러그인 접속은 매장 PC 가 아니다 — 기기 ID 가 겹쳐도 PC 종료를 막지 않는다.
      tossMerchantId: null,
    },
    select: { posSessionId: true },
  });
  return !!newer;
}

/** 로그아웃하는 접속의 PC 를 종료한다. 더 나중의 살아 있는 접속이 있으면 닫지 않는다. */
export async function closeDeviceOnLogout(
  tx: Prisma.TransactionClient,
  setting: PickupStoreSetting,
  posSessionId: number,
): Promise<void> {
  const { storeId } = setting;
  const { deviceUid } = await tx.posSession.findUniqueOrThrow({
    where: { posSessionId },
    select: { deviceUid: true },
  });
  const { mine, others } = await lockDevices(tx, storeId, deviceUid);
  if (!mine) return;
  const now = new Date();
  if (await hasNewerSession(tx, storeId, deviceUid, posSessionId, now)) return;
  await closeDevice(tx, setting, mine, others, now);
}

/**
 * 로그인한 PC 의 앞 실행을 끝낸다. 늦게 온 옛 실행의 신호 · 종료가 새 로그인을 건드리지 않고, 다음 신호는 새 실행이 된다.
 * PC 행을 만든(잠근) 로그인 트랜잭션에서 부른다.
 */
export async function endCurrentRun(
  tx: Prisma.TransactionClient,
  storeId: number,
  deviceUid: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE pos_devices
    SET ended_run_uids = (array_append(ended_run_uids, last_run_uid))[greatest(cardinality(ended_run_uids) - ${KEPT_ENDED_RUNS - 2}::int, 1):],
        last_run_uid = NULL
    WHERE store_id = ${storeId} AND device_uid = ${deviceUid}::uuid AND last_run_uid IS NOT NULL`;
}
