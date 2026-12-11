import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Simple in-memory sliding-window rate limiter for server actions.
 *
 * Each limiter instance tracks request timestamps per key (typically user ID or IP).
 * Old entries are pruned on every check to prevent unbounded memory growth.
 */

type RateLimitEntry = {
  timestamps: number[];
};

export class RateLimiter {
  private store = new Map<string, RateLimitEntry>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(opts: { maxRequests: number; windowMs: number }) {
    this.maxRequests = opts.maxRequests;
    this.windowMs = opts.windowMs;
  }

  /**
   * Returns true if the request should be allowed, false if rate-limited.
   */
  check(key: string): boolean {
    const now = Date.now();
    const cutoff = now - this.windowMs;

    if (this.store.size > MAX_TRACKED_KEYS) this.sweep(cutoff);

    let entry = this.store.get(key);
    if (!entry) {
      entry = { timestamps: [] };
      this.store.set(key, entry);
    }

    // Prune expired timestamps
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

    if (entry.timestamps.length >= this.maxRequests) {
      return false;
    }

    entry.timestamps.push(now);
    return true;
  }

  /** Number of keys currently tracked (for tests and monitoring). */
  get size() {
    return this.store.size;
  }

  // Drop keys with no requests in the current window so the map cannot grow
  // without bound on long-running servers.
  private sweep(cutoff: number) {
    for (const [key, entry] of this.store) {
      if (!entry.timestamps.some((t) => t > cutoff)) this.store.delete(key);
    }
  }
}

const MAX_TRACKED_KEYS = 10_000;

// --- Pre-configured limiters ---

/**
 * Auth actions: 10 attempts per 15 minutes per IP. Fallback only: the shared
 * limit lives in src/server/auth-rate-limit.ts.
 */
export const authLimiter = new RateLimiter({
  maxRequests: 10,
  windowMs: 15 * 60 * 1000,
});

/** Chat action: 30 requests per minute per user */
export const chatLimiter = new RateLimiter({
  maxRequests: 30,
  windowMs: 60 * 1000,
});

/** Embedding-heavy actions (add note, search, import): 30 requests per minute per user */
export const embeddingLimiter = new RateLimiter({
  maxRequests: 30,
  windowMs: 60 * 1000,
});

// --- Shared per-user limits (Supabase) ---

const USER_RATE_LIMITS = {
  chat: { limiter: chatLimiter, maxRequests: 30, windowSeconds: 60 },
  embedding: { limiter: embeddingLimiter, maxRequests: 30, windowSeconds: 60 },
} as const;

export type UserRateLimitBucket = keyof typeof USER_RATE_LIMITS;

/**
 * Checks and records one request for the signed-in user, shared across all
 * server instances via the check_rate_limit RPC
 * (supabase/migrations/20261210000000_shared_rate_limits.sql).
 *
 * If the RPC is unavailable (e.g. migration not applied yet, or a database
 * error), it falls back to the in-memory limiter rather than failing open.
 */
export async function checkUserRateLimit(
  supabase: SupabaseClient,
  userId: string,
  bucket: UserRateLimitBucket,
): Promise<boolean> {
  const config = USER_RATE_LIMITS[bucket];

  try {
    const { data, error } = await supabase.rpc("check_rate_limit", {
      p_bucket: bucket,
      p_max_requests: config.maxRequests,
      p_window_seconds: config.windowSeconds,
    });
    if (!error && typeof data === "boolean") return data;
    console.error("Shared rate limit unavailable:", error?.message);
  } catch (err) {
    console.error("Shared rate limit unavailable:", err);
  }

  return config.limiter.check(userId);
}

/**
 * Best-effort client IP for per-IP limits on unauthenticated actions.
 * Prefers headers set by the hosting proxy (Vercel, nginx) over the
 * client-controllable left-most X-Forwarded-For entry.
 */
export function getClientIp(headers: Headers) {
  const direct =
    headers.get("x-vercel-forwarded-for") ??
    headers.get("x-real-ip") ??
    headers.get("cf-connecting-ip");
  if (direct?.trim()) return direct.split(",")[0].trim();

  // The right-most entry was added by the nearest proxy; earlier entries can
  // be forged by the client.
  const forwarded = headers.get("x-forwarded-for");
  const last = forwarded?.split(",").map((part) => part.trim()).filter(Boolean).pop();
  return last || "unknown";
}
