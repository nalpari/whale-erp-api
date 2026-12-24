const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** /pickup/pos 응답 · 오류 본문의 시각 — 밀리초를 늘 포함한 한국 시각 +09:00. 저장은 UTC 그대로다. */
export function toKstIso(date: Date): string {
  return new Date(date.getTime() + KST_OFFSET_MS)
    .toISOString()
    .replace('Z', '+09:00');
}
