export const SKIP_SECONDS = 15;
export const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;

/** Formats seconds as m:ss or h:mm:ss. */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const paddedSecs = String(secs).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${paddedSecs}`
    : `${minutes}:${paddedSecs}`;
}

/** Clamps a seek target to [0, duration]; ignores unknown durations. */
export function clampSeekTime(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds)) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return Math.max(0, seconds);
  return Math.min(Math.max(0, seconds), duration);
}

/** Cycles through playback rates: 1 -> 1.25 -> 1.5 -> 2 -> 1. */
export function nextPlaybackRate(rate: number): number {
  const index = PLAYBACK_RATES.indexOf(rate as (typeof PLAYBACK_RATES)[number]);
  return PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length] ?? 1;
}
