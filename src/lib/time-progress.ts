import { DEFAULT_TIMEOUT_OVERRUN_PERCENT } from "./timeouts";

/**
 * Time progress behind an In progress card or row (#493): the issue's own active work time as a
 * share of its timeout threshold, estimate × (1 + overrun %), so a full fill means a timeout.
 * Widths move in whole percent and colours in 5 % steps, so the board repaints only visible changes.
 */
export const TIME_PROGRESS_WIDTH_STEP = 0.01;
export const TIME_PROGRESS_COLOR_STEP = 0.05;
/** Share of the estimate where the calm tone starts turning amber; amber is reached at the estimate (#495). */
export const TIME_PROGRESS_CAUTION_FROM = 0.8;
/** Wake at most once a minute unless the next visible width step is further away. */
export const TIME_PROGRESS_MIN_WAKE_MS = 60000;

export function timeProgressThresholdMs(estimateMs: number, overrunPercent?: number | null): number | null {
  const percent = overrunPercent != null && Number.isFinite(overrunPercent) && overrunPercent >= 0 ? overrunPercent : DEFAULT_TIMEOUT_OVERRUN_PERCENT;
  const threshold = estimateMs * (1 + percent / 100);
  return Number.isFinite(threshold) && threshold > 0 ? threshold : null;
}

/** Elapsed share of the threshold, 0–1, or null when nothing justifies a fill. */
export function timeProgressFraction(spentMs: number, estimateMs: number, overrunPercent?: number | null): number | null {
  const threshold = timeProgressThresholdMs(estimateMs, overrunPercent);
  if (threshold === null || !Number.isFinite(spentMs)) return null;
  return Math.min(1, Math.max(0, spentMs / threshold));
}

/** Rounds down to a step, so a fill reaches 100 % only once the threshold is actually passed. */
export function timeProgressStep(fraction: number, step: number): number {
  return Math.min(1, Math.max(0, Math.floor(fraction / step + 1e-9) * step));
}

/**
 * Colour stage of a fill, measured against the estimate rather than the threshold (#495): calm green
 * until 80 % of the estimate, `caution` turns it amber by the estimate, `heat` turns amber red over
 * the first half of the overrun and `deep` darkens red to dark red by the timeout. All 0–1, in
 * 5 % steps of the estimate. Without an overrun the estimate itself is the timeout.
 */
export function timeProgressColor(spentMs: number, estimateMs: number, overrunPercent?: number | null, timedOut = false): { caution: number; heat: number; deep: number } {
  if (timedOut) return { caution: 1, heat: 1, deep: 1 };
  const threshold = timeProgressThresholdMs(estimateMs, overrunPercent);
  if (threshold === null || !Number.isFinite(spentMs)) return { caution: 0, heat: 0, deep: 0 };
  const share = Math.floor(Math.max(0, spentMs) / estimateMs / TIME_PROGRESS_COLOR_STEP + 1e-9) * TIME_PROGRESS_COLOR_STEP;
  const half = (threshold / estimateMs - 1) / 2;
  const clamp = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
  const past = (from: number, span: number) => span > 0 ? clamp((share - from) / span) : share >= from ? 1 : 0;
  return { caution: past(TIME_PROGRESS_CAUTION_FROM, 1 - TIME_PROGRESS_CAUTION_FROM), heat: past(1, half), deep: past(1 + half, half) };
}

/** Milliseconds until the next visible width change (Infinity once full), at least a minute. */
export function timeProgressWakeMs(spentMs: number, thresholdMs: number): number {
  if (!Number.isFinite(spentMs) || !Number.isFinite(thresholdMs) || thresholdMs <= 0 || spentMs >= thresholdMs) return Infinity;
  const stepMs = thresholdMs * TIME_PROGRESS_WIDTH_STEP;
  const next = (Math.floor(Math.max(0, spentMs) / stepMs + 1e-9) + 1) * stepMs;
  return Math.max(TIME_PROGRESS_MIN_WAKE_MS, Math.min(next, thresholdMs + 1) - spentMs);
}
