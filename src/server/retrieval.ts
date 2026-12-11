import type { AppSupabaseClient } from "@/lib/supabase/database.types";
import { rankKeywordFallbackNotes } from "@/lib/helpers";

const KEYWORD_FALLBACK_NOTE_CANDIDATES = 200;
export const KEYWORD_FALLBACK_MATCH_COUNT = 5;

export type ChunkMatch = {
  /** Note id; citations and links point at the note. */
  id: string;
  chunkId: string;
  content: string;
  similarity: number;
};

/**
 * Hybrid search over the caller's note chunks: vector similarity and
 * Postgres full-text search, merged with reciprocal rank fusion.
 */
export async function searchChunks(
  supabase: AppSupabaseClient,
  vector: number[],
  queryText: string,
  { threshold, count }: { threshold: number; count: number },
): Promise<ChunkMatch[]> {
  const { data, error } = await supabase.rpc("match_note_chunks", {
    query_embedding: vector,
    query_text: queryText,
    match_threshold: threshold,
    match_count: count,
  });
  if (error) throw new Error("Database error");
  return (data ?? []).map((row) => ({
    id: row.note_id,
    chunkId: row.chunk_id,
    content: row.content,
    similarity: row.similarity,
  }));
}

/** Keeps the best-ranked chunk per note. */
export function bestChunkPerNote<T extends { id: string }>(chunks: T[]): T[] {
  const seen = new Set<string>();
  return chunks.filter((chunk) => !seen.has(chunk.id) && seen.add(chunk.id));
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
