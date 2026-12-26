export type RateLimiter = Pick<RateLimit, "limit">;

export const RATE_LIMIT_RETRY_SECONDS = 60;

/**
 * @name withinRateLimit
 * @description Counts one request against a limiter. A deployment without the
 * binding does not limit.
 *
 * @example
 * if (!(await withinRateLimit(env.AUTH_RATE_LIMIT, clientAddress))) return tooManyRequests();
 */
export async function withinRateLimit(
  limiter: RateLimiter | undefined,
  key: string,
): Promise<boolean> {
  if (!limiter) return true;
  return (await limiter.limit({ key })).success;
}
