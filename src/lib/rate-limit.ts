export interface RateLimitInfo { remaining: number; limit: number; resetAt: number }
/** Keep the larger of an absolute reserve or a quarter of the hourly quota for the board. */
export const BACKGROUND_RATE_RESERVE = 1000;
export const BACKGROUND_RATE_RESERVE_SHARE = 0.25;
export function rateLimitLow(info: RateLimitInfo | null | undefined) {
  if (!info) return false;
  return info.remaining < Math.max(BACKGROUND_RATE_RESERVE, info.limit * BACKGROUND_RATE_RESERVE_SHARE);
}
