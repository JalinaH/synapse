import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTierForPriceId, resolveTierFromSubscription } from "@/lib/billing";

// The signature check needs the raw request body and Node's crypto.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getId(value: string | { id: string } | null | undefined) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function getPeriodEnd(subscription: Stripe.Subscription) {
  // Newer Stripe API versions report the period on the subscription item.
  const item = subscription.items.data[0] as
    | (Stripe.SubscriptionItem & { current_period_end?: number })
    | undefined;
  const legacy = (subscription as Stripe.Subscription & { current_period_end?: number })
    .current_period_end;
  const seconds = item?.current_period_end ?? legacy;
  return typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : null;
}

/**
 * Re-reads the subscription from Stripe (so out-of-order webhook deliveries
 * cannot apply stale state) and writes the resulting tier to the profile.
 */
async function syncSubscription(subscriptionId: string, fallbackUserId?: string | null) {
  const subscription = await getStripe().subscriptions.retrieve(subscriptionId);
  const customerId = getId(subscription.customer);
  const priceId = subscription.items.data[0]?.price?.id ?? null;
  const tier = resolveTierFromSubscription(subscription.status, priceId);

  if (subscription.status !== "canceled" && priceId && !getTierForPriceId(priceId)) {
    console.warn(`Stripe price ${priceId} is not mapped to a tier; user set to free.`);
  }

  const update = {
    tier,
    stripe_customer_id: customerId,
    stripe_subscription_id: subscription.id,
    subscription_status: subscription.status,
    subscription_current_period_end: getPeriodEnd(subscription),
  };

  const admin = createAdminClient();

  // Match by Stripe customer first; fall back to the user id we attached at
  // checkout, which covers the first event for a new customer.
  if (customerId) {
    const { data, error } = await admin
      .from("profiles")
      .update(update)
      .eq("stripe_customer_id", customerId)
      .select("id");
    if (error) throw new Error(error.message);
    if (data && data.length > 0) return;
  }

  const userId = subscription.metadata?.supabase_user_id || fallbackUserId;
  if (!userId) {
    throw new Error(`No profile found for Stripe customer ${customerId}`);
  }

  const { data, error } = await admin
    .from("profiles")
    .update(update)
    .eq("id", userId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error(`Profile ${userId} not found`);
}

export async function POST(request: Request) {
  const signature = request.headers.get("stripe-signature");
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!signature || !secret) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    const body = await request.text();
    event = getStripe().webhooks.constructEvent(body, signature, secret);
  } catch (error) {
    console.error("Stripe webhook signature check failed:", error);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const subscriptionId = getId(session.subscription);
        if (session.mode === "subscription" && subscriptionId) {
          await syncSubscription(subscriptionId, session.client_reference_id);
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed": {
        await syncSubscription(event.data.object.id);
        break;
      }
      default:
        break;
    }
  } catch (error) {
    // A 5xx makes Stripe retry the delivery with backoff.
    console.error(`Stripe webhook ${event.type} failed:`, error);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
