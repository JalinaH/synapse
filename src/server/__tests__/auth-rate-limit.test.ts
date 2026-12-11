import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));

const fallback = vi.fn(() => true);
vi.mock("@/lib/rate-limit", () => ({ authLimiter: { check: fallback } }));

const { checkAuthRateLimit } = await import("@/server/auth-rate-limit");

describe("checkAuthRateLimit (B15)", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-secret");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rpc.mockReset();
    fallback.mockClear();
  });

  it("uses the shared limit with a hashed key, never the raw IP", async () => {
    rpc.mockResolvedValue({ data: false, error: null });

    expect(await checkAuthRateLimit("203.0.113.7")).toBe(false);

    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("check_ip_rate_limit");
    expect(args).toMatchObject({ p_bucket: "auth", p_max_requests: 10, p_window_seconds: 900 });
    expect(args.p_key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(args)).not.toContain("203.0.113.7");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("gives the same address the same key and different addresses different keys", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await checkAuthRateLimit("203.0.113.7");
    await checkAuthRateLimit("203.0.113.7");
    await checkAuthRateLimit("198.51.100.1");
    const keys = rpc.mock.calls.map(([, args]) => args.p_key_hash);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).not.toBe(keys[2]);
  });

  it("falls back to the in-memory limiter when the RPC fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "function does not exist" } });
    expect(await checkAuthRateLimit("203.0.113.7")).toBe(true);
    expect(fallback).toHaveBeenCalledWith("203.0.113.7");
  });

  it("falls back without calling the database when the service role is not configured", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    await checkAuthRateLimit("203.0.113.7");
    expect(rpc).not.toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledWith("203.0.113.7");
  });
});
