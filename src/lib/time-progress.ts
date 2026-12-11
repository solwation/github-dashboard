import { DEFAULT_TIMEOUT_OVERRUN_PERCENT } from "./timeouts";

/**
 * Time progress behind an In progress card or row (#493): the issue's own active work time as a
 * share of its timeout threshold, estimate × (1 + overrun %), so a full fill means a timeout.
 * Widths move in whole percent and colours in 5 % steps, so the board repaints only visible changes.
 */
export const TIME_PROGRESS_WIDTH_STEP = 0.01;
export const TIME_PROGRESS_COLOR_STEP = 0.05;
/** Share of the threshold where the calm tone has become fully red; the rest darkens it. */
export const TIME_PROGRESS_RED_AT = 0.75;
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
 * Colour stage of a fill: `red` mixes the calm tone towards red until TIME_PROGRESS_RED_AT, then
 * `deep` darkens that red to dark red at a full threshold. Both are 0–1 in colour steps.
 */
export function timeProgressColor(fraction: number): { red: number; deep: number } {
  const step = timeProgressStep(fraction, TIME_PROGRESS_COLOR_STEP);
  const round = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
  return { red: round(step / TIME_PROGRESS_RED_AT), deep: round((step - TIME_PROGRESS_RED_AT) / (1 - TIME_PROGRESS_RED_AT)) };
}

/** Milliseconds until the next visible width change (Infinity once full), at least a minute. */
export function timeProgressWakeMs(spentMs: number, thresholdMs: number): number {
  if (!Number.isFinite(spentMs) || !Number.isFinite(thresholdMs) || thresholdMs <= 0 || spentMs >= thresholdMs) return Infinity;
  const stepMs = thresholdMs * TIME_PROGRESS_WIDTH_STEP;
  const next = (Math.floor(Math.max(0, spentMs) / stepMs + 1e-9) + 1) * stepMs;
  return Math.max(TIME_PROGRESS_MIN_WAKE_MS, Math.min(next, thresholdMs + 1) - spentMs);
}
