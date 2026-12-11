import { timingSafeEqual } from "node:crypto";

/**
 * True if the request carries `Authorization: Bearer <CRON_SECRET>`. Vercel
 * Cron sends this header automatically when CRON_SECRET is set; other
 * schedulers (pg_cron + pg_net, GitHub Actions) must send it themselves.
 * Always false when CRON_SECRET is unset, so the endpoint is closed by default.
 */
export function isAuthorizedCronRequest(
  authorization: string | null,
  secret = process.env.CRON_SECRET,
): boolean {
  if (!secret || !authorization) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(authorization);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
