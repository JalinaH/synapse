import type { AppSupabaseClient } from "@/lib/supabase/database.types";
import { rankKeywordFallbackNotes } from "@/lib/helpers";

const KEYWORD_FALLBACK_NOTE_CANDIDATES = 200;
export const KEYWORD_FALLBACK_MATCH_COUNT = 5;

export type MatchedNote = { id: string; content: string; similarity: number };

/** Vector search over the caller's notes (match_notes is scoped to auth.uid()). */
export async function matchNotes(
  supabase: AppSupabaseClient,
  vector: number[],
  { threshold, count }: { threshold: number; count: number },
): Promise<MatchedNote[]> {
  const { data, error } = await supabase.rpc("match_notes", {
    query_embedding: vector,
    match_threshold: threshold,
    match_count: count,
  });
  if (error) throw new Error("Database error");
  return data ?? [];
}

/** Keyword search over the user's most recent notes, used when vectors miss. */
export async function fetchKeywordFallbackNotes(
  supabase: AppSupabaseClient,
  userId: string,
  query: string,
  limit = KEYWORD_FALLBACK_MATCH_COUNT,
) {
  const { data, error } = await supabase
    .from("notes")
    .select("id, content, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(KEYWORD_FALLBACK_NOTE_CANDIDATES);

  if (error) throw new Error(error.message);

  return rankKeywordFallbackNotes(
    (data ?? []).map((note) => ({
      id: String(note.id),
      content: String(note.content || ""),
      created_at: note.created_at || null,
    })),
    query,
    limit,
  );
}

/** Notes newest first, for summary and synthesis context. */
export async function fetchRecentNotes(
  supabase: AppSupabaseClient,
  userId: string,
  limit: number,
) {
  const { data, error } = await supabase
    .from("notes")
    .select("id, content, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data ?? [];
}
