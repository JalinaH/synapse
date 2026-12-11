"use server";

import { parseChatHistory } from "@/lib/validation";
import { getSession } from "@/server/auth";
import { chatError, runChat, type ChatResult } from "@/server/chat";

export type { ChatResult };

/**
 * Non-streaming chat with client-supplied history. The chat page uses the
 * streaming /api/chat route, which reads history from the database instead.
 */
export async function chatWithBrain(
  rawHistory: { role: string; content: string }[],
  rawQuestion: string,
): Promise<ChatResult> {
  const { supabase, user } = await getSession();
  if (!user) return chatError("Please log in.");
  return runChat({
    supabase,
    userId: user.id,
    question: rawQuestion,
    history: parseChatHistory(rawHistory),
  });
}
