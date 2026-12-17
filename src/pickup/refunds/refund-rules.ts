const MINUTE_MS = 60_000;
/** 실패할 때마다 기다리는 시간(분) — 그다음부터는 1시간마다다 (ORD-19). */
const DELAYS_MINUTES = [1, 5, 30];
const HOURLY_MINUTES = 60;
const GIVE_UP_AFTER_MS = 24 * 60 * MINUTE_MS;

/** 다음 시도 시각. 처음 실패한 때부터 24시간이 지났으면 null(끝내 실패). attempt 는 지금까지 시도한 횟수다. */
export function nextAttemptOf(
  attempt: number,
  firstFailedAt: Date,
  now: Date,
): Date | null {
  if (now.getTime() - firstFailedAt.getTime() >= GIVE_UP_AFTER_MS) return null;
  const minutes = DELAYS_MINUTES[attempt - 1] ?? HOURLY_MINUTES;
  return new Date(now.getTime() + minutes * MINUTE_MS);
}
