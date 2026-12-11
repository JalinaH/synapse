import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, createNonce } from "@/lib/csp";

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values];
    }),
  );
}

describe("buildContentSecurityPolicy", () => {
  const prod = directives(
    buildContentSecurityPolicy({
      nonce: "abc123",
      isDev: false,
      supabaseUrl: "https://proj.supabase.co",
    }),
  );

  it("allows only nonce'd scripts in production", () => {
    expect(prod.get("script-src")).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"]);
  });

  it("allows the Supabase REST and Realtime origins", () => {
    expect(prod.get("connect-src")).toEqual([
      "'self'",
      "https://proj.supabase.co",
      "wss://proj.supabase.co",
    ]);
  });

  it("blocks framing, plugins and base-tag hijacking", () => {
    expect(prod.get("frame-ancestors")).toEqual(["'none'"]);
    expect(prod.get("object-src")).toEqual(["'none'"]);
    expect(prod.get("base-uri")).toEqual(["'self'"]);
  });

  it("lets forms redirect to Stripe Checkout and the billing portal only", () => {
    expect(prod.get("form-action")).toEqual([
      "'self'",
      "https://checkout.stripe.com",
      "https://billing.stripe.com",
    ]);
  });

  it("upgrades insecure requests in production", () => {
    expect(prod.has("upgrade-insecure-requests")).toBe(true);
  });

  it("adds eval and websocket allowances only in development", () => {
    const dev = directives(
      buildContentSecurityPolicy({ nonce: "n", isDev: true, supabaseUrl: "http://127.0.0.1:54321" }),
    );
    expect(dev.get("script-src")).toContain("'unsafe-eval'");
    expect(dev.get("connect-src")).toEqual([
      "'self'",
      "http://127.0.0.1:54321",
      "ws://127.0.0.1:54321",
      "ws:",
    ]);
    expect(dev.has("upgrade-insecure-requests")).toBe(false);
  });

  it("ignores a malformed Supabase URL", () => {
    const policy = directives(
      buildContentSecurityPolicy({ nonce: "n", isDev: false, supabaseUrl: "not a url" }),
    );
    expect(policy.get("connect-src")).toEqual(["'self'"]);
  });
});

describe("createNonce", () => {
  it("returns a fresh base64 value each call", () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(createNonce()).not.toBe(a);
  });
});
