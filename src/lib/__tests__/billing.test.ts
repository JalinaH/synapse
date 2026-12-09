import { describe, expect, it } from "vitest";
import {
  getAppBaseUrl,
  getPriceIdForTier,
  getTierForPriceId,
  isActiveSubscriptionStatus,
  isPaidTier,
  resolveTierFromSubscription,
} from "@/lib/billing";

const env = { STRIPE_PRICE_PRO: "price_pro", STRIPE_PRICE_ULTRA: "price_ultra" };

describe("isPaidTier", () => {
  it("accepts only pro and ultra", () => {
    expect(isPaidTier("pro")).toBe(true);
    expect(isPaidTier("ultra")).toBe(true);
    expect(isPaidTier("free")).toBe(false);
    expect(isPaidTier("enterprise")).toBe(false);
    expect(isPaidTier(null)).toBe(false);
  });
});

describe("price mapping", () => {
  it("maps tiers to price ids and back", () => {
    expect(getPriceIdForTier("pro", env)).toBe("price_pro");
    expect(getPriceIdForTier("ultra", env)).toBe("price_ultra");
    expect(getTierForPriceId("price_pro", env)).toBe("pro");
    expect(getTierForPriceId("price_ultra", env)).toBe("ultra");
  });

  it("returns null for unknown prices and throws for missing config", () => {
    expect(getTierForPriceId("price_other", env)).toBeNull();
    expect(getTierForPriceId(null, env)).toBeNull();
    expect(() => getPriceIdForTier("pro", {})).toThrow(/STRIPE_PRICE_PRO/);
  });
});

describe("resolveTierFromSubscription", () => {
  it.each(["active", "trialing", "past_due"])("keeps paid tier while %s", (status) => {
    expect(resolveTierFromSubscription(status, "price_ultra", env)).toBe("ultra");
  });

  it.each(["canceled", "unpaid", "incomplete", "incomplete_expired", "paused", null])(
    "downgrades to free when %s",
    (status) => {
      expect(resolveTierFromSubscription(status, "price_pro", env)).toBe("free");
    },
  );

  it("downgrades to free for an unmapped price", () => {
    expect(resolveTierFromSubscription("active", "price_other", env)).toBe("free");
  });

  it("exposes the active-status check", () => {
    expect(isActiveSubscriptionStatus("active")).toBe(true);
    expect(isActiveSubscriptionStatus(undefined)).toBe(false);
  });
});

describe("getAppBaseUrl", () => {
  it("prefers NEXT_PUBLIC_SITE_URL, then VERCEL_URL, then localhost", () => {
    expect(getAppBaseUrl({ NEXT_PUBLIC_SITE_URL: "https://synapse.app/" })).toBe(
      "https://synapse.app",
    );
    expect(getAppBaseUrl({ VERCEL_URL: "x.vercel.app" })).toBe("https://x.vercel.app");
    expect(getAppBaseUrl({})).toBe("http://localhost:3000");
  });
});
