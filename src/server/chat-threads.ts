import type { AppSupabaseClient, Json } from "@/lib/supabase/database.types";
import type { CitationSource } from "@/lib/helpers";
import type { ChatHistoryMessage } from "@/server/chat";

/** How many earlier messages the model sees. */
export const HISTORY_FOR_MODEL = 12;
export const DEFAULT_THREAD_TITLE = "New thread";

export function deriveThreadTitle(question: string): string {
  const normalized = question.replace(/\s+/g, " ").trim();
  if (!normalized) return DEFAULT_THREAD_TITLE;
  return normalized.length <= 48 ? normalized : `${normalized.slice(0, 48)}...`;
}

/** The thread if the caller owns it (RLS hides other users' threads). */
export async function getOwnedThread(supabase: AppSupabaseClient, threadId: string) {
  const { data, error } = await supabase
    .from("chat_threads")
    .select("id, title")
    .eq("id", threadId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * The model's view of the conversation, read from the database rather than
 * trusted from the browser. Failed requests are left out.
 */
export async function loadHistoryForModel(
  supabase: AppSupabaseClient,
  threadId: string,
): Promise<ChatHistoryMessage[]> {
  const { data, error } = await supabase
    .from("chat_messages")
    .select("role, content")
    .eq("thread_id", threadId)
    .eq("is_error", false)
    .order("created_at", { ascending: false })
    .limit(HISTORY_FOR_MODEL);
  if (error) throw new Error(error.message);
  return (data ?? []).reverse();
}

export async function appendMessage(
  supabase: AppSupabaseClient,
  message: {
    threadId: string;
    role: "user" | "assistant";
    content: string;
    sources?: CitationSource[] | null;
    isError?: boolean;
  },
) {
  const { data, error } = await supabase
    .from("chat_messages")
    .insert({
      thread_id: message.threadId,
      role: message.role,
      content: message.content,
      sources: message.sources?.length ? (message.sources as unknown as Json) : null,
      is_error: message.isError ?? false,
    })
    .select("id, created_at")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

/** Bumps the thread to the top and names it after its first question. */
export async function touchThread(
  supabase: AppSupabaseClient,
  thread: { id: string; title: string },
  firstQuestion?: string,
) {
  const update: { updated_at: string; title?: string } = { updated_at: new Date().toISOString() };
  if (firstQuestion && thread.title === DEFAULT_THREAD_TITLE) {
    update.title = deriveThreadTitle(firstQuestion);
  }
  const { error } = await supabase.from("chat_threads").update(update).eq("id", thread.id);
  if (error) console.error("touchThread:", error.message);
  return update.title ?? thread.title;
}
