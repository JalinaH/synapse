"use server";

import {
  buildCitationSources,
  buildHistoryContext,
  isSummaryRequest,
  isSynthesisRequest,
  mergeNotesById,
  MAX_CHAT_HISTORY_CHARS,
  MAX_CHAT_HISTORY_MESSAGES,
  type CitationSource,
} from "@/lib/helpers";
import {
  buildNumberedContext,
  CITATION_INSTRUCTIONS,
  pickCitedBlocks,
  type ContextBlock,
} from "@/lib/citations";
import { stripNoteLinks } from "@/lib/note-links";
import { checkUserRateLimit } from "@/lib/rate-limit";
import type { AppSupabaseClient } from "@/lib/supabase/database.types";
import { chatQuestionSchema, firstIssue, parseChatHistory } from "@/lib/validation";
import { embedText, generateAnswer } from "@/server/ai/gemini";
import { ANSWER_PROMPT, SUMMARY_PROMPT, SYNTHESIS_PROMPT } from "@/server/ai/prompts";
import { getSession } from "@/server/auth";
import { consumeCredits, isCreditLimitError, refundCredit } from "@/server/credits";
import { scheduleEmbeddingDrain } from "@/server/embedding-queue";
import { fetchKeywordFallbackNotes, fetchRecentNotes, searchChunks } from "@/server/retrieval";

const MAX_CONTEXT_CHARS = 20000;
const MAX_SUMMARY_NOTES = 100;
const MAX_SYNTHESIS_NOTES = 40;
const SYNTHESIS_MATCH = { threshold: 0.2, count: 15 };
const ANSWER_MATCH = { threshold: 0.3, count: 8 };

export type ChatResult = {
  answer: string;
  sources: CitationSource[];
  /** Set when the request failed. Shown as an error, never as an answer. */
  error?: string;
};

function chatError(error: string): ChatResult {
  return { answer: "", sources: [], error };
}

/** Note text as the model sees it: [[uuid]] link markup removed. */
function forModel<T extends { content: string }>(notes: T[]): T[] {
  return notes.map((note) => ({ ...note, content: stripNoteLinks(note.content) }));
}

/** Hybrid chunk search for the question; logs and returns [] on any failure. */
async function retrieve(
  supabase: AppSupabaseClient,
  question: string,
  match: { threshold: number; count: number },
  label: string,
): Promise<ContextBlock[]> {
  try {
    const vector = await embedText(question, "RETRIEVAL_QUERY");
    return vector ? await searchChunks(supabase, vector, question, match) : [];
  } catch (error) {
    console.error(`${label} retrieval error:`, error);
    return [];
  }
}

/**
 * Asks the model with a numbered context and returns the answer with only
 * the notes it cited as sources.
 */
async function answerWithCitations(
  systemPrompt: string,
  historyPart: string,
  blocks: ContextBlock[],
  question: string,
  { includeQuestion = true } = {},
): Promise<ChatResult> {
  const { text, used } = buildNumberedContext(forModel(blocks), MAX_CONTEXT_CHARS);
  const parts = [historyPart, `CONTEXT:\n${text || "No notes found."}`];
  if (includeQuestion) parts.push(`QUESTION:\n${question}`);

  const answer = await generateAnswer(`${systemPrompt} ${CITATION_INSTRUCTIONS}`, parts);
  const cited = pickCitedBlocks(answer, used);
  const labels = new Map(cited.map((block) => [block.id, block.label]));
  const sources = buildCitationSources(cited, question).map((source) => ({
    ...source,
    label: labels.get(source.id),
  }));
  return { answer, sources };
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
      if (!notes.some((note) => note.content.trim())) {
        return freeAnswer("You don't have any notes to summarize yet.");
      }
      return await answerWithCitations(SUMMARY_PROMPT, historyPart, notes, userQuestion, {
        includeQuestion: false,
      });
    }

    if (isSynthesisRequest(userQuestion)) {
      const related = await retrieve(supabase, userQuestion, SYNTHESIS_MATCH, "Synthesis");
      const recent = await fetchRecentNotes(supabase, user.id, MAX_SYNTHESIS_NOTES);
      const blocks = mergeNotesById<ContextBlock>(related, recent);
      if (!blocks.some((block) => block.content.trim())) {
        return freeAnswer("You don't have any notes to use yet.");
      }
      return await answerWithCitations(SYNTHESIS_PROMPT, historyPart, blocks, userQuestion);
    }

    let blocks = await retrieve(supabase, userQuestion, ANSWER_MATCH, "Chat");
    if (!blocks.length) {
      blocks = await fetchKeywordFallbackNotes(supabase, user.id, userQuestion, ANSWER_MATCH.count);
    }
    return await answerWithCitations(ANSWER_PROMPT, historyPart, blocks, userQuestion);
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
