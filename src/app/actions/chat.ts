"use server";

import {
  buildCitationSources,
  buildHistoryContext,
  buildSummaryContext,
  isSummaryRequest,
  isSynthesisRequest,
  mergeNotesById,
  MAX_CHAT_HISTORY_CHARS,
  MAX_CHAT_HISTORY_MESSAGES,
  type CitationSource,
} from "@/lib/helpers";
import { stripNoteLinks } from "@/lib/note-links";
import { checkUserRateLimit } from "@/lib/rate-limit";
import type { AppSupabaseClient } from "@/lib/supabase/database.types";
import { chatQuestionSchema, firstIssue, parseChatHistory } from "@/lib/validation";
import { embedText, generateAnswer } from "@/server/ai/gemini";
import { ANSWER_PROMPT, SUMMARY_PROMPT, SYNTHESIS_PROMPT } from "@/server/ai/prompts";
import { getSession } from "@/server/auth";
import { consumeCredits, isCreditLimitError, refundCredit } from "@/server/credits";
import { scheduleEmbeddingDrain } from "@/server/embedding-queue";
import {
  fetchKeywordFallbackNotes,
  fetchRecentNotes,
  matchNotes,
  type MatchedNote,
} from "@/server/retrieval";

const MAX_SUMMARY_CONTEXT_CHARS = 20000;
const MAX_SUMMARY_NOTES = 100;
const MAX_SYNTHESIS_CONTEXT_CHARS = 20000;
const MAX_SYNTHESIS_NOTES = 40;
const SYNTHESIS_MATCH = { threshold: 0.2, count: 15 };
const ANSWER_MATCH = { threshold: 0.3, count: 5 };

export type ChatResult = {
  answer: string;
  sources: CitationSource[];
  /** Set when the request failed. Shown as an error, never as an answer. */
  error?: string;
};

/** Note text as the model sees it: [[uuid]] link markup removed. */
function forModel<T extends { content: string }>(notes: T[]): T[] {
  return notes.map((note) => ({ ...note, content: stripNoteLinks(note.content) }));
}

function chatError(error: string): ChatResult {
  return { answer: "", sources: [], error };
}

/** Vector search for the question; logs and returns [] on any failure. */
async function retrieve(
  supabase: AppSupabaseClient,
  question: string,
  match: { threshold: number; count: number },
  label: string,
): Promise<MatchedNote[]> {
  try {
    const vector = await embedText(question);
    return vector ? await matchNotes(supabase, vector, match) : [];
  } catch (error) {
    console.error(`${label} retrieval error:`, error);
    return [];
  }
}

export async function chatWithBrain(
  rawHistory: { role: string; content: string }[],
  rawQuestion: string,
): Promise<ChatResult> {
  const parsedQuestion = chatQuestionSchema.safeParse(rawQuestion);
  if (!parsedQuestion.success) return chatError(firstIssue(parsedQuestion.error));
  const userQuestion = parsedQuestion.data;
  const history = parseChatHistory(rawHistory);

  const { supabase, user } = await getSession();
  if (!user) return chatError("Please log in.");
  if (!(await checkUserRateLimit(supabase, user.id, "chat")))
    return chatError("You're sending messages too quickly. Please slow down.");
  scheduleEmbeddingDrain(supabase, 2);

  let creditEntryId: string | null = null;

  // Ends the request without an AI call, giving the reserved credit back.
  async function freeAnswer(answer: string): Promise<ChatResult> {
    if (creditEntryId) await refundCredit(supabase, creditEntryId);
    return { answer, sources: [] };
  }

  try {
    // Reserve credit atomically BEFORE doing any work, so concurrent
    // requests cannot bypass the limit.
    creditEntryId = await consumeCredits(supabase, "chat");
    const historyPart = `RECENT_CHAT_CONTEXT:\n${
      buildHistoryContext(history, MAX_CHAT_HISTORY_MESSAGES, MAX_CHAT_HISTORY_CHARS) || "None"
    }`;

    if (isSummaryRequest(userQuestion)) {
      const notes = await fetchRecentNotes(supabase, user.id, MAX_SUMMARY_NOTES);
      if (notes.length === 0) return freeAnswer("You don't have any notes to summarize yet.");

      const contextText = buildSummaryContext(forModel(notes), MAX_SUMMARY_CONTEXT_CHARS);
      if (!contextText) return freeAnswer("I couldn't find any note content to summarize.");

      const answer = await generateAnswer(SUMMARY_PROMPT, [historyPart, `NOTES:\n${contextText}`]);
      return { answer, sources: buildCitationSources(notes, userQuestion) };
    }

    if (isSynthesisRequest(userQuestion)) {
      const relatedNotes = await retrieve(supabase, userQuestion, SYNTHESIS_MATCH, "Synthesis");
      const recentNotes = await fetchRecentNotes(supabase, user.id, MAX_SYNTHESIS_NOTES);
      const mergedNotes = mergeNotesById<{ id: string; content: string; similarity?: number }>(
        relatedNotes,
        recentNotes,
      );
      if (!mergedNotes.length) return freeAnswer("You don't have any notes to use yet.");

      const contextText = buildSummaryContext(forModel(mergedNotes), MAX_SYNTHESIS_CONTEXT_CHARS);
      if (!contextText) return freeAnswer("I couldn't build a context from your notes.");

      const answer = await generateAnswer(SYNTHESIS_PROMPT, [
        historyPart,
        `NOTES:\n${contextText}`,
        `QUESTION:\n${userQuestion}`,
      ]);
      return { answer, sources: buildCitationSources(mergedNotes, userQuestion) };
    }

    let relatedNotes = await retrieve(supabase, userQuestion, ANSWER_MATCH, "Chat");
    if (!relatedNotes.length) {
      relatedNotes = await fetchKeywordFallbackNotes(
        supabase,
        user.id,
        userQuestion,
        ANSWER_MATCH.count,
      );
    }

    const contextText =
      forModel(relatedNotes).map((note) => note.content).join("\n---\n") || "No notes found.";
    const answer = await generateAnswer(ANSWER_PROMPT, [
      historyPart,
      `CONTEXT:\n${contextText}`,
      `QUESTION:\n${userQuestion}`,
    ]);
    return { answer, sources: buildCitationSources(relatedNotes, userQuestion) };
  } catch (err) {
    console.error("Chat failed:", err);

    // The user should not pay for a failed answer.
    if (creditEntryId) await refundCredit(supabase, creditEntryId);

    if (isCreditLimitError(err)) return chatError(err.message);
    return chatError(
      "I ran into a problem answering that. Your credit was not charged. Please try again.",
    );
  }
}
