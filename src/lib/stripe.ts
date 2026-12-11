import "server-only";
import Stripe from "stripe";

let stripeClient: Stripe | null = null;

/** Lazily created so builds and pages that never bill do not need the key. */
export function getStripe() {
  if (stripeClient) return stripeClient;
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) throw new Error("STRIPE_SECRET_KEY is not set.");
  stripeClient = new Stripe(secretKey, {
    appInfo: { name: "Synapse" },
  });
  return stripeClient;
}

export function isBillingConfigured() {
  return Boolean(
    process.env.STRIPE_SECRET_KEY &&
      process.env.STRIPE_PRICE_PRO &&
      process.env.STRIPE_PRICE_ULTRA &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}
