import { GoogleGenAI } from "@google/genai";
import { extractEmbedding } from "@/lib/helpers";

/** Embedding model; override with GEMINI_EMBEDDING_MODEL. */
export const EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
/** Chat model; override with GEMINI_CHAT_MODEL. */
export const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || "gemini-2.5-flash";
/** Must match the vector(768) columns and the match_notes argument. */
export const EMBEDDING_DIMENSIONS = 768;

export const EMPTY_ANSWER_ERROR = "The AI returned an empty response.";

let client: GoogleGenAI | null = null;

function gemini(): GoogleGenAI {
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  return client;
}

/** Embeds text. Returns null if the response carried no vector. */
export async function embedText(text: string): Promise<number[] | null> {
  const result = await gemini().models.embedContent({
    model: EMBEDDING_MODEL,
    contents: text,
    config: { outputDimensionality: EMBEDDING_DIMENSIONS },
  });
  return extractEmbedding(result) ?? null;
}

/**
 * Sends one user turn made of labelled text parts and returns the answer.
 * Throws if the model returns nothing, so callers treat it as a failure.
 */
export async function generateAnswer(systemInstruction: string, parts: string[]): Promise<string> {
  const response = await gemini().models.generateContent({
    model: CHAT_MODEL,
    config: { systemInstruction },
    contents: [{ role: "user", parts: parts.map((text) => ({ text })) }],
  });
  const answer = response.text?.trim();
  if (!answer) throw new Error(EMPTY_ANSWER_ERROR);
  return answer;
}
