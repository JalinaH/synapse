import Link from "next/link";
import { Check, Crown, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { TIER_CONFIG } from "@/lib/tiers";
import { isActiveSubscriptionStatus } from "@/lib/billing";
import { isBillingConfigured } from "@/lib/stripe";
import { openBillingPortal, startCheckout } from "@/app/billing-actions";

const plans = [
  {
    id: "free",
    name: "Free",
    price: "$0",
    cadence: "month",
    credits: TIER_CONFIG.free.credits,
    notes: TIER_CONFIG.free.notes,
    speed: "Standard",
    support: "Community",
    icon: Sparkles,
  },
  {
    id: "pro",
    name: "Pro",
    price: "$12",
    cadence: "month",
    credits: TIER_CONFIG.pro.credits,
    notes: TIER_CONFIG.pro.notes,
    speed: "Fast",
    support: "Priority",
    icon: Zap,
  },
  {
    id: "ultra",
    name: "Ultra",
    price: "$24",
    cadence: "month",
    credits: TIER_CONFIG.ultra.credits,
    notes: TIER_CONFIG.ultra.notes,
    speed: "Fastest",
    support: "VIP",
    icon: Crown,
  },
] as const;

export default async function SubscribePage({
  searchParams,
}: {
  searchParams?: Promise<{
    plan?: string;
    billingError?: string;
    checkout?: string;
  }>;
}) {
  const supabase = await createClient();
  const resolvedSearchParams = await searchParams;
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <div className="max-w-3xl mx-auto p-8">
        <div className="rounded-2xl border border-(--border) bg-(--surface) p-6 shadow-sm">
          <h1 className="text-2xl font-bold text-foreground">Subscription</h1>
          <p className="text-(--muted) mt-2">
            You need to sign in to manage your subscription.
          </p>
          <Link
            href="/auth/login"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background hover:opacity-90 transition"
          >
            Go to login
          </Link>
        </div>
      </div>
    );
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("tier, stripe_customer_id, subscription_status")
    .eq("id", user.id)
    .single();

  const currentPlan = (profile?.tier || "free") as (typeof plans)[number]["id"];
  const hasActiveSubscription =
    Boolean(profile?.stripe_customer_id) &&
    isActiveSubscriptionStatus(profile?.subscription_status);
  const billingReady = isBillingConfigured();
  const checkoutSucceeded = resolvedSearchParams?.checkout === "success";
  const billingError =
    typeof resolvedSearchParams?.billingError === "string"
      ? resolvedSearchParams.billingError.slice(0, 200)
      : null;
  const selectedPlan = (plans.find(
    (plan) => plan.id === resolvedSearchParams?.plan,
  ) ||
    plans.find((plan) => plan.id === currentPlan) ||
    plans[1]) as (typeof plans)[number];

  return (
    <div className="max-w-6xl mx-auto p-6 md:p-10 space-y-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">
            Choose your plan
          </h1>
          <p className="text-(--muted) mt-1">
            Upgrade anytime. Your notes and embeddings stay intact.
          </p>
        </div>
        <Link
          href="/dashboard/profile"
          className="text-sm font-semibold text-(--muted) hover:text-foreground transition"
        >
          Back to profile
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          {plans.map((plan) => {
            const isSelected = plan.id === selectedPlan.id;
            const isCurrent = plan.id === currentPlan;
            const Icon = plan.icon;

            return (
              <div
                key={plan.id}
                className={`rounded-2xl border p-6 transition-all shadow-sm bg-(--surface) ${
                  isSelected
                    ? "border-emerald-500/50 shadow-emerald-500/10"
                    : "border-(--border)"
                }`}
              >
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <Icon size={18} className="text-emerald-500" />
                      {plan.name}
                      {isCurrent && (
                        <span className="ml-2 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] uppercase tracking-wide text-emerald-500">
                          Current
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-(--muted) text-sm">
                      {plan.credits.toLocaleString()} credits · {plan.speed} AI ·{" "}
                      {plan.support} support
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <div className="text-2xl font-bold text-foreground">
                        {plan.price}
                      </div>
                      <div className="text-xs text-(--muted)">
                        per {plan.cadence}
                      </div>
                    </div>
                    <Link
                      href={`/dashboard/subscribe?plan=${plan.id}`}
                      className={`inline-flex items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold transition-all ${
                        isSelected
                          ? "bg-foreground text-background"
                          : "border border-(--border) text-foreground hover:border-emerald-500/40"
                      }`}
                    >
                      {isSelected ? "Selected" : "Select"}
                    </Link>
                  </div>
                </div>
                <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-(--muted)">
                  <div className="flex items-center gap-2">
                    <Check size={14} className="text-emerald-500" />
                    Vector search included
                  </div>
                  <div className="flex items-center gap-2">
                    <Check size={14} className="text-emerald-500" />
                    {plan.notes === Infinity
                      ? "Unlimited notes"
                      : `${plan.notes.toLocaleString()} notes`}
                  </div>
                  <div className="flex items-center gap-2">
                    <Check size={14} className="text-emerald-500" />
                    Export anytime
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <aside className="rounded-2xl border border-(--border) bg-(--surface) p-6 shadow-sm h-fit">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <ShieldCheck size={16} className="text-emerald-500" />
            Checkout summary
          </div>
          <div className="mt-5 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-(--muted)">Selected plan</span>
              <span className="font-semibold text-foreground">
                {selectedPlan.name}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-(--muted)">Monthly price</span>
              <span className="font-semibold text-foreground">
                {selectedPlan.price}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-(--muted)">Included credits</span>
              <span className="font-semibold text-foreground">
                {selectedPlan.credits.toLocaleString()}
              </span>
            </div>
          </div>

          <div className="mt-6 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-500">
            Billed monthly. Cancel anytime.
          </div>

          {checkoutSucceeded && (
            <p
              role="status"
              className="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-500"
            >
              Payment received. Your plan updates within a few seconds; refresh
              if it still shows the old plan.
            </p>
          )}

          {billingError && (
            <p
              role="alert"
              className="mt-6 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-500"
            >
              {billingError}
            </p>
          )}

          {selectedPlan.id === currentPlan ? (
            <button
              type="button"
              disabled
              className="mt-6 w-full rounded-xl border border-(--border) px-4 py-2 text-sm font-semibold text-(--muted) cursor-not-allowed"
            >
              Current plan
            </button>
          ) : hasActiveSubscription ? (
            // Plan changes and cancellation (moving to Free) go through the
            // Stripe portal so proration and billing stay in Stripe.
            <form action={openBillingPortal}>
              <button
                type="submit"
                disabled={!billingReady}
                className="mt-6 w-full rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background transition-all hover:opacity-90 disabled:opacity-50"
              >
                {selectedPlan.id === "free"
                  ? "Cancel subscription"
                  : `Switch to ${selectedPlan.name}`}
              </button>
            </form>
          ) : selectedPlan.id === "free" ? (
            <button
              type="button"
              disabled
              className="mt-6 w-full rounded-xl border border-(--border) px-4 py-2 text-sm font-semibold text-(--muted) cursor-not-allowed"
            >
              Free plan
            </button>
          ) : (
            <form action={startCheckout}>
              <input type="hidden" name="tier" value={selectedPlan.id} />
              <button
                type="submit"
                disabled={!billingReady}
                className="mt-6 w-full rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background transition-all hover:opacity-90 disabled:opacity-50"
              >
                {`Continue to payment for ${selectedPlan.name}`}
              </button>
            </form>
          )}

          {hasActiveSubscription && (
            <form action={openBillingPortal} className="mt-3">
              <button
                type="submit"
                className="w-full text-xs font-semibold text-(--muted) underline underline-offset-2 hover:text-foreground"
              >
                Manage billing and invoices
              </button>
            </form>
          )}

          <p className="mt-3 text-[11px] text-(--muted)">
            {billingReady
              ? "Payments are processed securely by Stripe."
              : "Billing is not configured on this deployment yet."}
          </p>
        </aside>
      </div>
    </div>
  );
}
