"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStripe, isBillingConfigured } from "@/lib/stripe";
import { getSiteUrl } from "@/lib/site-url";
import {
  getPriceIdForTier,
  isActiveSubscriptionStatus,
  isPaidTier,
} from "@/lib/billing";

const SUBSCRIBE_PATH = "/dashboard/subscribe";

function billingErrorUrl(message: string, plan?: string) {
  const params = new URLSearchParams({ billingError: message });
  if (plan) params.set("plan", plan);
  return `${SUBSCRIBE_PATH}?${params.toString()}`;
}

async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  return user;
}

type BillingProfile = {
  stripe_customer_id: string | null;
  subscription_status: string | null;
};

async function loadBillingProfile(userId: string) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("stripe_customer_id, subscription_status")
    .eq("id", userId)
    .single();
  if (error || !data) throw new Error(error?.message || "Profile not found");
  return { admin, profile: data as BillingProfile };
}

async function createPortalUrl(customerId: string) {
  const session = await getStripe().billingPortal.sessions.create({
    customer: customerId,
    return_url: `${getSiteUrl()}/dashboard/profile`,
  });
  return session.url;
}

/**
 * Starts Stripe Checkout for a paid tier. Users who already have an active
 * subscription are sent to the billing portal to change plans instead, so
 * nobody ends up with two subscriptions.
 */
export async function startCheckout(formData: FormData) {
  const tier = formData.get("tier");
  if (!isPaidTier(tier)) redirect(billingErrorUrl("Choose a paid plan."));
  if (!isBillingConfigured()) {
    redirect(billingErrorUrl("Billing is not configured yet.", tier));
  }

  const user = await requireUser();
  let destination: string;

  try {
    const stripe = getStripe();
    const { admin, profile } = await loadBillingProfile(user.id);

    if (
      profile.stripe_customer_id &&
      isActiveSubscriptionStatus(profile.subscription_status)
    ) {
      destination = await createPortalUrl(profile.stripe_customer_id);
    } else {
      let customerId = profile.stripe_customer_id;
      if (!customerId) {
        const customer = await stripe.customers.create(
          {
            email: user.email,
            metadata: { supabase_user_id: user.id },
          },
          // Double-clicks must not create two Stripe customers.
          { idempotencyKey: `synapse-customer-${user.id}` },
        );
        customerId = customer.id;
        const { error } = await admin
          .from("profiles")
          .update({ stripe_customer_id: customerId })
          .eq("id", user.id);
        if (error) throw new Error(error.message);
      }

      const baseUrl = getSiteUrl();
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: customerId,
        client_reference_id: user.id,
        line_items: [{ price: getPriceIdForTier(tier), quantity: 1 }],
        subscription_data: { metadata: { supabase_user_id: user.id } },
        allow_promotion_codes: true,
        success_url: `${baseUrl}${SUBSCRIBE_PATH}?checkout=success`,
        cancel_url: `${baseUrl}${SUBSCRIBE_PATH}?plan=${tier}`,
      });
      if (!session.url) throw new Error("Stripe did not return a checkout URL");
      destination = session.url;
    }
  } catch (error) {
    console.error("startCheckout failed:", error);
    redirect(billingErrorUrl("Could not start checkout. Please try again.", tier));
  }

  redirect(destination);
}

/** Opens the Stripe billing portal (change plan, update card, cancel). */
export async function openBillingPortal() {
  if (!isBillingConfigured()) {
    redirect(billingErrorUrl("Billing is not configured yet."));
  }

  const user = await requireUser();
  let customerId: string | null = null;
  let destination: string | null = null;

  try {
    const { profile } = await loadBillingProfile(user.id);
    customerId = profile.stripe_customer_id;
    if (customerId) destination = await createPortalUrl(customerId);
  } catch (error) {
    console.error("openBillingPortal failed:", error);
    redirect(billingErrorUrl("Could not open billing. Please try again."));
  }

  if (!customerId || !destination) {
    redirect(billingErrorUrl("You don't have a subscription yet."));
  }
  redirect(destination);
}
