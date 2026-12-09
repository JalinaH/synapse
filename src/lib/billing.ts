import type { TierName } from "@/lib/tiers";

// Pure billing helpers, kept free of the Stripe SDK so they can be unit tested.

export type PaidTier = Exclude<TierName, "free">;

export function isPaidTier(value: unknown): value is PaidTier {
  return value === "pro" || value === "ultra";
}

type PriceEnv = Record<string, string | undefined>;

export function getPriceIdForTier(tier: PaidTier, env: PriceEnv = process.env) {
  const priceId =
    tier === "pro" ? env.STRIPE_PRICE_PRO : env.STRIPE_PRICE_ULTRA;
  if (!priceId) {
    throw new Error(
      `Missing Stripe price id for ${tier}. Set STRIPE_PRICE_${tier.toUpperCase()}.`,
    );
  }
  return priceId;
}

export function getTierForPriceId(
  priceId: string | null | undefined,
  env: PriceEnv = process.env,
): PaidTier | null {
  if (!priceId) return null;
  if (priceId === env.STRIPE_PRICE_PRO) return "pro";
  if (priceId === env.STRIPE_PRICE_ULTRA) return "ultra";
  return null;
}

// Stripe subscription statuses that keep paid access. "past_due" keeps access
// while Stripe retries the payment; access ends when it becomes "unpaid" or
// "canceled".
const ACTIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "past_due"]);

export function isActiveSubscriptionStatus(status: string | null | undefined) {
  return !!status && ACTIVE_SUBSCRIPTION_STATUSES.has(status);
}

/**
 * The tier a user should have for a subscription in the given state. Unknown
 * prices and inactive subscriptions fall back to free.
 */
export function resolveTierFromSubscription(
  status: string | null | undefined,
  priceId: string | null | undefined,
  env: PriceEnv = process.env,
): TierName {
  if (!isActiveSubscriptionStatus(status)) return "free";
  return getTierForPriceId(priceId, env) ?? "free";
}

/** Public base URL for Stripe redirect URLs. */
export function getAppBaseUrl(env: PriceEnv = process.env) {
  const raw = env.NEXT_PUBLIC_SITE_URL?.trim() || env.VERCEL_URL?.trim();
  if (!raw) return "http://localhost:3000";
  const trimmed = raw.replace(/\/+$/, "");
  return /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
}
