import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { AppSupabaseClient, Tables } from "@/lib/supabase/database.types";
import { stripNoteLinks } from "@/lib/note-links";
import { chunkText, meanVector } from "@/lib/chunking";
import { embedTexts } from "@/server/ai/gemini";
import { consumeCredits, isCreditLimitError, refundCredit } from "@/server/credits";

/**
 * Embedding queue.
 *
 * Notes are saved with embedding_status = 'pending'. Two workers drain them:
 *   - scheduleEmbeddingDrain() runs right after a user's request, with that
 *     user's session, so new notes are usually searchable within seconds;
 *   - drainEmbeddingQueue() runs on a schedule (/api/cron/embeddings; see
 *     README "Background indexing") with
 *     the service role and picks up anything the first worker missed, such as
 *     notes whose serverless function was frozen before it finished.
 * Both claim notes through claim_pending_embeddings, which leases each note
 * so they never embed the same one twice.
 */

export const BACKGROUND_EMBED_BATCH_SIZE = 8;

type EmbeddingStatus = Tables<"notes">["embedding_status"];
type EmbeddingErrorCode = NonNullable<Tables<"notes">["embedding_error"]>;
type ClaimedNote = { id: string; user_id: string; content: string };

/** How a worker charges and refunds the note owner's credits. */
type CreditAccount = {
  consume: (userId: string) => Promise<string>;
  refund: (userId: string, entryId: string) => Promise<void>;
};

/** Charges the signed-in user through their own session. */
function sessionCredits(supabase: AppSupabaseClient): CreditAccount {
  return {
    consume: () => consumeCredits(supabase, "embedding"),
    refund: (_userId, entryId) => refundCredit(supabase, entryId),
  };
}

/** Charges any user; requires the service-role client. */
function serviceCredits(admin: AppSupabaseClient): CreditAccount {
  return {
    async consume(userId) {
      const { data, error } = await admin.rpc("consume_credits_for", {
        p_user_id: userId,
        p_amount: 1,
        p_reason: "embedding",
      });
      if (error) throw new Error(error.message);
      if (typeof data !== "string" || !data) throw new Error("Unable to update credits.");
      return data;
    },
    async refund(userId, entryId) {
      const { error } = await admin.rpc("refund_credits_for", {
        p_user_id: userId,
        p_entry_id: entryId,
      });
      if (error) console.error("Credit refund failed:", error.message);
    },
  };
}

/**
 * Records why a note is not indexed and releases its claim, but only if it
 * has not been edited or indexed in the meantime.
 */
async function setEmbeddingStatus(
  supabase: AppSupabaseClient,
  note: ClaimedNote,
  status: EmbeddingStatus,
  errorCode: EmbeddingErrorCode | null,
) {
  const { error } = await supabase
    .from("notes")
    .update({ embedding_status: status, embedding_error: errorCode, embedding_claimed_at: null })
    .eq("id", note.id)
    .eq("user_id", note.user_id)
    .eq("content", note.content)
    .is("embedding", null);

  if (error) console.error("Failed to record embedding status:", error.message);
}

/**
 * Splits a note into chunks, embeds them, and stores the chunks plus their
 * mean as the note's own vector. One credit per note, however many chunks.
 */
async function embedNote(supabase: AppSupabaseClient, credits: CreditAccount, note: ClaimedNote) {
  const chunks = chunkText(stripNoteLinks(note.content));
  if (chunks.length === 0) {
    // Nothing to embed; mark it so it stops occupying the front of the queue.
    await setEmbeddingStatus(supabase, note, "failed", "empty");
    return false;
  }

  // Reserve credit atomically BEFORE doing expensive API work.
  const creditEntryId = await credits.consume(note.user_id);

  let vectors: number[][];
  try {
    vectors = await embedTexts(chunks, "RETRIEVAL_DOCUMENT");
  } catch (apiError) {
    await credits.refund(note.user_id, creditEntryId);
    throw apiError;
  }

  // Atomic, and a no-op if the note was edited or indexed meanwhile.
  const { data: stored, error: storeError } = await supabase.rpc("store_note_embeddings", {
    p_note_id: note.id,
    p_content: note.content,
    p_embedding: meanVector(vectors),
    p_chunks: chunks.map((content, i) => ({ content, embedding: vectors[i] })),
  });

  if (storeError) {
    await credits.refund(note.user_id, creditEntryId);
    throw new Error(storeError.message);
  }
  if (!stored) {
    await credits.refund(note.user_id, creditEntryId);
    return false;
  }

  revalidatePath("/dashboard/notes");
  revalidatePath(`/dashboard/notes/${note.id}`);
  return true;
}

async function claimPendingNotes(supabase: AppSupabaseClient, limit: number) {
  const { data, error } = await supabase.rpc("claim_pending_embeddings", { p_limit: limit });
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Embeds claimed notes. Returns how many were indexed. */
async function processClaimedNotes(
  supabase: AppSupabaseClient,
  credits: CreditAccount,
  notes: ClaimedNote[],
) {
  const outOfCredits = new Set<string>();
  let indexed = 0;

  for (const note of notes) {
    if (outOfCredits.has(note.user_id)) {
      await setEmbeddingStatus(supabase, note, "pending", "credit_limit");
      continue;
    }
    try {
      if (await embedNote(supabase, credits, note)) indexed += 1;
    } catch (jobError) {
      console.error("Background embedding job failed:", jobError);
      if (isCreditLimitError(jobError)) {
        // Stays pending so it is picked up again once credits are available.
        outOfCredits.add(note.user_id);
        await setEmbeddingStatus(supabase, note, "pending", "credit_limit");
        continue;
      }
      // Failed notes are retried only when the user asks, so a note that
      // always fails does not burn API calls on every run.
      await setEmbeddingStatus(supabase, note, "failed", "error");
    }
  }
  return indexed;
}

/** Embeds up to `maxJobs` of the signed-in user's pending notes after the response is sent. */
export function scheduleEmbeddingDrain(
  supabase: AppSupabaseClient,
  maxJobs = BACKGROUND_EMBED_BATCH_SIZE,
) {
  after(async () => {
    try {
      const notes = await claimPendingNotes(supabase, maxJobs);
      await processClaimedNotes(supabase, sessionCredits(supabase), notes);
    } catch (error) {
      console.error("Background embedding queue failed:", error);
    }
  });
}

/**
 * Scheduled worker: drains pending notes across all users with the
 * service-role client. Returns counts for logging.
 */
export async function drainEmbeddingQueue(admin: AppSupabaseClient, limit = 50) {
  const notes = await claimPendingNotes(admin, limit);
  const indexed = await processClaimedNotes(admin, serviceCredits(admin), notes);
  return { claimed: notes.length, indexed };
}
