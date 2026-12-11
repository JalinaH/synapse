import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { AppSupabaseClient, Tables } from "@/lib/supabase/database.types";
import { embedText } from "@/server/ai/gemini";
import { consumeCredits, isCreditLimitError, refundCredit } from "@/server/credits";

export const BACKGROUND_EMBED_BATCH_SIZE = 8;

type EmbeddingStatus = Tables<"notes">["embedding_status"];
type EmbeddingErrorCode = NonNullable<Tables<"notes">["embedding_error"]>;

/**
 * Records why a note is not indexed, but only if it has not been edited or
 * indexed in the meantime.
 */
async function setEmbeddingStatus(
  supabase: AppSupabaseClient,
  userId: string,
  noteId: string,
  content: string,
  status: EmbeddingStatus,
  errorCode: EmbeddingErrorCode | null,
) {
  const { error } = await supabase
    .from("notes")
    .update({ embedding_status: status, embedding_error: errorCode })
    .eq("id", noteId)
    .eq("user_id", userId)
    .eq("content", content)
    .is("embedding", null);

  if (error) console.error("Failed to record embedding status:", error.message);
}

async function embedNote(
  supabase: AppSupabaseClient,
  userId: string,
  noteId: string,
  content: string,
) {
  const normalizedContent = content.trim();
  if (!normalizedContent) {
    // Nothing to embed; mark it so it stops occupying the front of the queue.
    await setEmbeddingStatus(supabase, userId, noteId, content, "failed", "empty");
    return false;
  }

  // Reserve credit atomically BEFORE doing expensive API work.
  const creditEntryId = await consumeCredits(supabase, "embedding");

  let vector: number[] | null;
  try {
    vector = await embedText(normalizedContent);
  } catch (apiError) {
    await refundCredit(supabase, creditEntryId);
    throw apiError;
  }
  if (!vector) {
    await refundCredit(supabase, creditEntryId);
    throw new Error("Failed to generate embedding");
  }

  // Update only if content still matches and embedding is still pending.
  const { data: updatedRows, error: updateError } = await supabase
    .from("notes")
    .update({ embedding: vector, embedding_status: "indexed", embedding_error: null })
    .eq("id", noteId)
    .eq("user_id", userId)
    .eq("content", content)
    .is("embedding", null)
    .select("id");

  if (updateError) {
    await refundCredit(supabase, creditEntryId);
    throw new Error(updateError.message);
  }
  // Another worker already processed this note: refund the reserved credit.
  if (!updatedRows || updatedRows.length === 0) {
    await refundCredit(supabase, creditEntryId);
    return false;
  }

  revalidatePath("/dashboard/notes");
  revalidatePath(`/dashboard/notes/${noteId}`);
  return true;
}

async function processPendingEmbeddings(
  supabase: AppSupabaseClient,
  userId: string,
  maxJobs: number,
) {
  const { data, error } = await supabase
    .from("notes")
    .select("id, content")
    .eq("user_id", userId)
    .eq("embedding_status", "pending")
    .order("created_at", { ascending: true })
    .limit(maxJobs);

  if (error) throw new Error(error.message);

  for (const note of data ?? []) {
    const noteId = String(note.id);
    const content = String(note.content || "");
    try {
      await embedNote(supabase, userId, noteId, content);
    } catch (jobError) {
      console.error("Background embedding job failed:", jobError);
      if (isCreditLimitError(jobError)) {
        // Stays pending so it is picked up again once credits are available.
        await setEmbeddingStatus(supabase, userId, noteId, content, "pending", "credit_limit");
        break;
      }
      // Failed notes are retried only when the user asks, so a note that
      // always fails does not burn API calls on every request.
      await setEmbeddingStatus(supabase, userId, noteId, content, "failed", "error");
    }
  }
}

/** Embeds up to `maxJobs` of the user's pending notes after the response is sent. */
export function scheduleEmbeddingDrain(
  supabase: AppSupabaseClient,
  userId: string,
  maxJobs = BACKGROUND_EMBED_BATCH_SIZE,
) {
  after(async () => {
    try {
      await processPendingEmbeddings(supabase, userId, maxJobs);
    } catch (error) {
      console.error("Background embedding queue failed:", error);
    }
  });
}
