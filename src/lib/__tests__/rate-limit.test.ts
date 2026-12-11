import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RateLimiter, checkUserRateLimit, getClientIp } from "@/lib/rate-limit";

describe("RateLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows requests under the limit", () => {
    const limiter = new RateLimiter({ maxRequests: 3, windowMs: 1000 });
    expect(limiter.check("user1")).toBe(true);
    expect(limiter.check("user1")).toBe(true);
    expect(limiter.check("user1")).toBe(true);
  });

  it("blocks requests over the limit", () => {
    const limiter = new RateLimiter({ maxRequests: 2, windowMs: 1000 });
    expect(limiter.check("user1")).toBe(true);
    expect(limiter.check("user1")).toBe(true);
    expect(limiter.check("user1")).toBe(false);
  });

  it("resets after the window expires", () => {
    const limiter = new RateLimiter({ maxRequests: 1, windowMs: 1000 });
    expect(limiter.check("user1")).toBe(true);
    expect(limiter.check("user1")).toBe(false);

    vi.advanceTimersByTime(1001);

    expect(limiter.check("user1")).toBe(true);
  });

  it("tracks different keys independently", () => {
    const limiter = new RateLimiter({ maxRequests: 1, windowMs: 1000 });
    expect(limiter.check("user1")).toBe(true);
    expect(limiter.check("user2")).toBe(true);
    expect(limiter.check("user1")).toBe(false);
    expect(limiter.check("user2")).toBe(false);
  });

  it("prunes expired timestamps on check", () => {
    const limiter = new RateLimiter({ maxRequests: 2, windowMs: 1000 });

    limiter.check("user1");
    vi.advanceTimersByTime(600);
    limiter.check("user1");
    // At this point: 2 requests, at t=0 and t=600

    vi.advanceTimersByTime(500);
    // Now t=1100: first request (t=0) is expired, second (t=600) still valid
    // So we should have room for 1 more
    expect(limiter.check("user1")).toBe(true);
  });

  it("handles sliding window correctly", () => {
    const limiter = new RateLimiter({ maxRequests: 3, windowMs: 1000 });

    limiter.check("a"); // t=0
    vi.advanceTimersByTime(400);
    limiter.check("a"); // t=400
    vi.advanceTimersByTime(400);
    limiter.check("a"); // t=800
    // All 3 slots used

    expect(limiter.check("a")).toBe(false); // t=800, still blocked

    vi.advanceTimersByTime(300);
    // t=1100: first request (t=0) expired, 2 remain
    expect(limiter.check("a")).toBe(true);
  });
});

describe("RateLimiter memory bound", () => {
  it("sweeps keys with no requests in the window once it tracks many keys", () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter({ maxRequests: 1, windowMs: 1000 });
    for (let i = 0; i <= 10_000; i += 1) limiter.check(`ip-${i}`);
    expect(limiter.size).toBe(10_001);

    vi.advanceTimersByTime(2000);
    limiter.check("fresh");
    expect(limiter.size).toBe(1);
    vi.useRealTimers();
  });
});

describe("checkUserRateLimit", () => {
  function fakeSupabase(result: { data?: unknown; error?: unknown } | Error) {
    return {
      rpc: vi.fn(async () => {
        if (result instanceof Error) throw result;
        return { data: result.data ?? null, error: result.error ?? null };
      }),
    } as unknown as Parameters<typeof checkUserRateLimit>[0];
  }

  it("returns the shared limiter's decision", async () => {
    expect(await checkUserRateLimit(fakeSupabase({ data: true }), "u1", "chat")).toBe(true);
    expect(await checkUserRateLimit(fakeSupabase({ data: false }), "u1", "chat")).toBe(false);
  });

  it("passes the bucket's limits to the RPC", async () => {
    const supabase = fakeSupabase({ data: true });
    await checkUserRateLimit(supabase, "u1", "embedding");
    expect(supabase.rpc).toHaveBeenCalledWith("check_rate_limit", {
      p_bucket: "embedding",
      p_max_requests: 30,
      p_window_seconds: 60,
    });
  });

  it("falls back to the in-memory limiter when the RPC errors or throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const errored = fakeSupabase({ error: { message: "function does not exist" } });
    const thrown = fakeSupabase(new Error("network"));
    expect(await checkUserRateLimit(errored, "fallback-user", "chat")).toBe(true);
    expect(await checkUserRateLimit(thrown, "fallback-user", "chat")).toBe(true);
    vi.restoreAllMocks();
  });
});

describe("getClientIp", () => {
  it("prefers proxy-set headers", () => {
    const headers = new Headers({
      "x-forwarded-for": "6.6.6.6, 1.1.1.1",
      "x-real-ip": "2.2.2.2",
    });
    expect(getClientIp(headers)).toBe("2.2.2.2");
  });

  it("uses the right-most X-Forwarded-For entry, not the spoofable first one", () => {
    const headers = new Headers({ "x-forwarded-for": "6.6.6.6, 1.1.1.1" });
    expect(getClientIp(headers)).toBe("1.1.1.1");
  });

  it("returns unknown without headers", () => {
    expect(getClientIp(new Headers())).toBe("unknown");
  });
});
