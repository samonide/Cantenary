/**
 * Formats next-stone countdown synced to server time (§2.2):
 * - `!Number.isFinite(nextAtMs)` -> `"Awaiting stone"`
 * - `remainingSec > 0` -> `"Next in MM:SS"` (or `"Next in HH:MM:SS"` when `>= 3600s`)
 * - `-5 < remainingSec <= 0` -> `"Next in 00:00"`
 * - `remainingSec <= -5` -> `"Awaiting stone"`
 */
export function formatCountdown(nextAtMs: number, serverNowMs: number): string {
  if (!Number.isFinite(nextAtMs) || !Number.isFinite(serverNowMs)) {
    return "Awaiting stone";
  }
  const remainingSec = Math.ceil((nextAtMs - serverNowMs) / 1000);
  if (remainingSec <= -5) {
    return "Awaiting stone";
  }
  if (remainingSec <= 0) {
    return "Next in 00:00";
  }
  const hrs = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  if (hrs > 0) {
    return `Next in ${String(hrs).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `Next in ${mm}:${ss}`;
}
