"use server";

import { revalidatePath } from "next/cache";
import { toUserMessage } from "@/lib/errors";
import { parseTagsInput } from "@/lib/helpers";
import { checkUserRateLimit } from "@/lib/rate-limit";
import { formFields, noteIdSchema, searchQuerySchema } from "@/lib/validation";
import { embedText } from "@/server/ai/gemini";
import { getSession } from "@/server/auth";
import { assertCreditsAvailable, checkCharLimit, checkNoteLimit } from "@/server/credits";
import { BACKGROUND_EMBED_BATCH_SIZE, scheduleEmbeddingDrain } from "@/server/embedding-queue";
import { bestChunkPerNote, fetchKeywordFallbackNotes, searchChunks } from "@/server/retrieval";

const SEARCH_MATCH_THRESHOLD = 0.3;
const SEARCH_MATCH_COUNT = 5;

function revalidateNote(noteId?: string) {
  if (noteId) revalidatePath(`/dashboard/notes/${noteId}`);
  revalidatePath("/dashboard/notes");
}

export async function addNote(formData: FormData) {
  const content = formData.get("content") as string;
  if (!content) return { error: "Content is required" };
  const tags = parseTagsInput(formData.get("tags"));

  const { supabase, user } = await getSession();
  if (!user) return { error: "Unauthorized" };
  if (!(await checkUserRateLimit(supabase, user.id, "embedding")))
    return { error: "Too many requests. Please slow down." };

  try {
    await checkNoteLimit(supabase, user.id);
    await checkCharLimit(supabase, user.id, content);
    await assertCreditsAvailable(supabase, user.id);

    // Save immediately, then index in the background queue.
    const { error } = await supabase.from("notes").insert({
      user_id: user.id,
      content,
      embedding: null,
      tags,
    });
    if (error) throw new Error(error.message);

    scheduleEmbeddingDrain(supabase, BACKGROUND_EMBED_BATCH_SIZE);
    revalidateNote();
    return { success: true };
  } catch (err) {
    return {
      error: toUserMessage(err, "Failed to save note. Please try again.", "addNote"),
    };
  }
}

export async function searchNotes(rawQuery: string) {
  const parsedQuery = searchQuerySchema.safeParse(rawQuery);
  if (!parsedQuery.success) return [];
  const query = parsedQuery.data;

  const { supabase, user } = await getSession();
  if (!user) return [];
  if (!(await checkUserRateLimit(supabase, user.id, "embedding"))) return [];
  scheduleEmbeddingDrain(supabase, 2);

  try {
    const vector = await embedText(query, "RETRIEVAL_QUERY");
    if (!vector) return [];

    // Hybrid (vector + full-text) over chunks; one result per note, showing
    // the passage that matched.
    const chunks = await searchChunks(supabase, vector, query, {
      threshold: SEARCH_MATCH_THRESHOLD,
      count: SEARCH_MATCH_COUNT * 3,
    });
    const results = bestChunkPerNote(chunks)
      .slice(0, SEARCH_MATCH_COUNT)
      .map(({ id, content, similarity }) => ({ id, content, similarity }));
    if (results.length > 0) return results;

    return await fetchKeywordFallbackNotes(supabase, user.id, query, SEARCH_MATCH_COUNT);
  } catch (error) {
    console.error("Search error:", error);
    try {
      return await fetchKeywordFallbackNotes(supabase, user.id, query, SEARCH_MATCH_COUNT);
    } catch (fallbackError) {
      console.error("Search keyword fallback error:", fallbackError);
      return [];
    }
  }
}

export async function updateNote(formData: FormData) {
  const { noteId, content } = formFields(formData, ["noteId", "content"]);
  if (!noteId || !content) return { error: "Missing data" };
  if (!noteIdSchema.safeParse(noteId).success) return { error: "Invalid note id" };
  const tags = parseTagsInput(formData.get("tags"));

  const { supabase, user } = await getSession();
  if (!user) return { error: "Unauthorized" };

  try {
    await checkCharLimit(supabase, user.id, content);

    const { data: note } = await supabase
      .from("notes")
      .select("user_id, content")
      .eq("id", noteId)
      .single();
    if (!note || note.user_id !== user.id) return { error: "Unauthorized" };

    if (note.content === content) {
      const { error } = await supabase.from("notes").update({ tags }).eq("id", noteId);
      if (error) throw error;
      revalidateNote(noteId);
      return { success: true };
    }

    await assertCreditsAvailable(supabase, user.id);

    // Update immediately, then re-index in the background queue.
    const { error } = await supabase
      .from("notes")
      .update({
        content,
        embedding: null,
        embedding_status: "pending",
        embedding_error: null,
        tags,
      })
      .eq("id", noteId);
    if (error) throw error;

    scheduleEmbeddingDrain(supabase, BACKGROUND_EMBED_BATCH_SIZE);
    revalidateNote(noteId);
    return { success: true };
  } catch (err) {
    return {
      error: toUserMessage(err, "Update failed. Please try again.", "updateNote"),
    };
  }
}

export async function deleteNote(formData: FormData) {
  const { noteId } = formFields(formData, ["noteId"]);
  if (!noteId) return { error: "Missing note id" };
  if (!noteIdSchema.safeParse(noteId).success) return { error: "Invalid note id" };

  const { supabase, user } = await getSession();
  if (!user) return { error: "Unauthorized" };

  const { data: note } = await supabase
    .from("notes")
    .select("user_id")
    .eq("id", noteId)
    .single();
  if (!note || note.user_id !== user.id) return { error: "Unauthorized" };

  const { error } = await supabase
    .from("notes")
    .delete()
    .eq("id", noteId)
    .eq("user_id", user.id);

  if (error) {
    console.error("deleteNote:", error.message);
    return { error: "Could not delete the note. Please try again." };
  }
  revalidateNote();
  return { success: true };
}

/** Re-queues a note whose embedding failed. */
export async function retryNoteIndexing(noteId: string) {
  if (typeof noteId !== "string" || !noteId) return { error: "Missing note id" };

  const { supabase, user } = await getSession();
  if (!user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("notes")
    .update({ embedding_status: "pending", embedding_error: null, embedding_claimed_at: null })
    .eq("id", noteId)
    .eq("user_id", user.id)
    .is("embedding", null)
    .select("id");

  if (error) {
    console.error("retryNoteIndexing:", error.message);
    return { error: "Could not retry indexing. Please try again." };
  }
  if (!data || data.length === 0) return { error: "Note is already indexed." };

  scheduleEmbeddingDrain(supabase, BACKGROUND_EMBED_BATCH_SIZE);
  revalidateNote(noteId);
  return { success: true };
}
