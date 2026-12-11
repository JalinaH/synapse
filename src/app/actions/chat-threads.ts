"use server";

import type { CitationSource } from "@/lib/helpers";
import type { Json } from "@/lib/supabase/database.types";
import {
  firstIssue,
  localThreadsSchema,
  threadIdSchema,
  threadTitleSchema,
} from "@/lib/validation";
import { getSession } from "@/server/auth";
import { DEFAULT_THREAD_TITLE } from "@/server/chat-threads";

export type ChatThreadSummary = {
  id: string;
  title: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ChatMessageRecord = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  sources: CitationSource[] | null;
  isError: boolean;
};

const GENERIC_ERROR = "Something went wrong. Please try again.";

function toSummary(row: {
  id: string;
  title: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}): ChatThreadSummary {
  return {
    id: row.id,
    title: row.title,
    pinned: row.pinned,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The caller's threads, pinned first, then most recently active. */
export async function listChatThreads(): Promise<{ threads?: ChatThreadSummary[]; error?: string }> {
  const { supabase, user } = await getSession();
  if (!user) return { error: "Please log in." };

  const { data, error } = await supabase
    .from("chat_threads")
    .select("id, title, pinned, created_at, updated_at")
    .order("pinned", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("listChatThreads:", error.message);
    return { error: GENERIC_ERROR };
  }
  return { threads: (data ?? []).map(toSummary) };
}

export async function getChatMessages(
  threadId: string,
): Promise<{ messages?: ChatMessageRecord[]; error?: string }> {
  if (!threadIdSchema.safeParse(threadId).success) return { error: "Invalid thread id" };
  const { supabase, user } = await getSession();
  if (!user) return { error: "Please log in." };

  const { data, error } = await supabase
    .from("chat_messages")
    .select("id, role, content, created_at, sources, is_error")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) {
    console.error("getChatMessages:", error.message);
    return { error: GENERIC_ERROR };
  }
  return {
    messages: (data ?? []).map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content,
      createdAt: row.created_at,
      sources: Array.isArray(row.sources) ? (row.sources as unknown as CitationSource[]) : null,
      isError: row.is_error,
    })),
  };
}

export async function createChatThread(): Promise<{ thread?: ChatThreadSummary; error?: string }> {
  const { supabase, user } = await getSession();
  if (!user) return { error: "Please log in." };

  const { data, error } = await supabase
    .from("chat_threads")
    .insert({ user_id: user.id, title: DEFAULT_THREAD_TITLE })
    .select("id, title, pinned, created_at, updated_at")
    .single();
  if (error) {
    console.error("createChatThread:", error.message);
    return { error: GENERIC_ERROR };
  }
  return { thread: toSummary(data) };
}

export async function renameChatThread(threadId: string, rawTitle: string) {
  if (!threadIdSchema.safeParse(threadId).success) return { error: "Invalid thread id" };
  const title = threadTitleSchema.safeParse(rawTitle);
  if (!title.success) return { error: firstIssue(title.error) };

  const { supabase, user } = await getSession();
  if (!user) return { error: "Please log in." };

  const { error } = await supabase
    .from("chat_threads")
    .update({ title: title.data })
    .eq("id", threadId);
  if (error) {
    console.error("renameChatThread:", error.message);
    return { error: GENERIC_ERROR };
  }
  return { success: true };
}

export async function setChatThreadPinned(threadId: string, pinned: boolean) {
  if (!threadIdSchema.safeParse(threadId).success) return { error: "Invalid thread id" };
  const { supabase, user } = await getSession();
  if (!user) return { error: "Please log in." };

  const { error } = await supabase
    .from("chat_threads")
    .update({ pinned: pinned === true })
    .eq("id", threadId);
  if (error) {
    console.error("setChatThreadPinned:", error.message);
    return { error: GENERIC_ERROR };
  }
  return { success: true };
}

export async function deleteChatThread(threadId: string) {
  if (!threadIdSchema.safeParse(threadId).success) return { error: "Invalid thread id" };
  const { supabase, user } = await getSession();
  if (!user) return { error: "Please log in." };

  const { error } = await supabase.from("chat_threads").delete().eq("id", threadId);
  if (error) {
    console.error("deleteChatThread:", error.message);
    return { error: GENERIC_ERROR };
  }
  return { success: true };
}

/**
 * One-time upload of threads saved in this browser's localStorage before
 * threads moved to the database.
 */
export async function importLocalChatThreads(raw: unknown) {
  const parsed = localThreadsSchema.safeParse(raw);
  if (!parsed.success) return { error: "Could not read the saved threads." };

  const { supabase, user } = await getSession();
  if (!user) return { error: "Please log in." };

  let imported = 0;
  for (const thread of parsed.data) {
    // Drop failed requests and the old client-side welcome message (any
    // assistant message before the first question).
    const firstQuestion = thread.messages.findIndex((m) => m.role === "user");
    if (firstQuestion === -1) continue;
    const messages = thread.messages.slice(firstQuestion).filter((m) => !m.isError);

    const { data: created, error: threadError } = await supabase
      .from("chat_threads")
      .insert({
        user_id: user.id,
        title: thread.title,
        pinned: thread.pinned,
        created_at: thread.createdAt,
        updated_at: thread.updatedAt,
      })
      .select("id")
      .single();
    if (threadError) {
      console.error("importLocalChatThreads:", threadError.message);
      return { error: GENERIC_ERROR, imported };
    }

    const { error: messageError } = await supabase.from("chat_messages").insert(
      messages.map((m) => ({
        thread_id: created.id,
        user_id: user.id,
        role: m.role,
        content: m.content,
        created_at: m.createdAt,
        sources: m.sources?.length ? (m.sources as unknown as Json) : null,
      })),
    );
    if (messageError) {
      console.error("importLocalChatThreads:", messageError.message);
      return { error: GENERIC_ERROR, imported };
    }
    imported += 1;
  }
  return { success: true, imported };
}
