import "server-only";
import { createHmac } from "node:crypto";
import { authLimiter } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";

// Sign-in and sign-up: 10 attempts per 15 minutes per client IP, shared across
// server instances through check_ip_rate_limit
// (supabase/migrations/20261212000000_shared_ip_rate_limits.sql).
const AUTH_LIMIT = { bucket: "auth", maxRequests: 10, windowSeconds: 15 * 60 } as const;

// The database stores an HMAC of the IP, never the address itself. An
// unkeyed hash of an IPv4 address could be reversed by trying all 2^32, so it
// is keyed with a server-only secret that is always set when this path runs.
function hashClientKey(ip: string, secret: string) {
  return createHmac("sha256", secret).update(`ip-rate-limit:${ip}`).digest("hex");
}

/**
 * Records one auth attempt for this IP and returns false once it is over the
 * limit. Without the service role (not configured, or the migration not yet
 * applied) it falls back to the per-process limiter rather than failing open.
 */
export async function checkAuthRateLimit(ip: string): Promise<boolean> {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (secret && process.env.NEXT_PUBLIC_SUPABASE_URL) {
    try {
      const { data, error } = await createAdminClient().rpc("check_ip_rate_limit", {
        p_key_hash: hashClientKey(ip, secret),
        p_bucket: AUTH_LIMIT.bucket,
        p_max_requests: AUTH_LIMIT.maxRequests,
        p_window_seconds: AUTH_LIMIT.windowSeconds,
      });
      if (!error && typeof data === "boolean") return data;
      console.error("Shared auth rate limit unavailable:", error?.message);
    } catch (err) {
      console.error("Shared auth rate limit unavailable:", err);
    }
  }
  return authLimiter.check(ip);
}
