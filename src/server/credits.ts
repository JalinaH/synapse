import type { AppSupabaseClient } from "@/lib/supabase/database.types";
import { UserFacingError } from "@/lib/errors";
import { resolveCreditState } from "@/lib/helpers";
import { getTierConfig } from "@/lib/tiers";

export function isCreditLimitError(error: unknown): error is Error {
  return error instanceof Error && error.message.includes("Monthly AI credit limit");
}

/**
 * Charges credits atomically in the database (consume_credits RPC) and returns
 * the ledger entry id, which refundCredit needs if the work later fails.
 * Clients cannot write credits_used or tier directly; see
 * supabase/migrations/20261209000000_lock_down_profile_billing.sql.
 */
export async function consumeCredits(
  supabase: AppSupabaseClient,
  reason: string,
  amount = 1,
): Promise<string> {
  const { data, error } = await supabase.rpc("consume_credits", {
    p_amount: amount,
    p_reason: reason,
  });

  if (error) throw new Error(error.message);
  if (typeof data !== "string" || !data) {
    throw new Error("Unable to update credits. Please retry.");
  }
  return data;
}

/** Refunds a charge. Best-effort: failures are logged, not thrown. */
export async function refundCredit(supabase: AppSupabaseClient, ledgerEntryId: string) {
  const { error } = await supabase.rpc("refund_credits", { p_entry_id: ledgerEntryId });
  if (error) console.error("Credit refund failed:", error.message);
}

/** Read-only pre-check used before queueing background embedding work. */
export async function assertCreditsAvailable(supabase: AppSupabaseClient, userId: string) {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("tier, credits_used, billing_start_date")
    .eq("id", userId)
    .single();

  if (error) throw new Error(error.message);
  if (!profile) throw new Error("Profile not found");

  const { limit, normalizedUsage } = resolveCreditState(profile, new Date());
  if (normalizedUsage >= limit) {
    throw new UserFacingError(`Monthly AI credit limit (${limit}) reached. Upgrade plan.`);
  }
}

async function getTier(supabase: AppSupabaseClient, userId: string) {
  const { data: profile } = await supabase
    .from("profiles")
    .select("tier")
    .eq("id", userId)
    .single();
  return getTierConfig(profile?.tier);
}

/** Throws a UserFacingError if the user's plan has no room for another note. */
export async function checkNoteLimit(supabase: AppSupabaseClient, userId: string) {
  const { tier, notes: limit } = await getTier(supabase, userId);
  if (limit === Infinity) return;

  const { count } = await supabase
    .from("notes")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId);

  if ((count || 0) >= limit) {
    throw new UserFacingError(`Storage full! ${tier} plan limit is ${limit} notes.`);
  }
}

/** Throws a UserFacingError if the note exceeds the plan's character limit. */
export async function checkCharLimit(supabase: AppSupabaseClient, userId: string, content: string) {
  const { tier, maxChars: limit } = await getTier(supabase, userId);
  if (content.length > limit) {
    throw new UserFacingError(`Note too long! ${tier} limit is ${limit} characters.`);
  }
}
