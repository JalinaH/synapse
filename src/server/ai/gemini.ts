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

/**
 * Gemini embeds documents and queries differently when told which is which,
 * which improves retrieval: notes use RETRIEVAL_DOCUMENT, questions
 * RETRIEVAL_QUERY.
 */
export type EmbeddingTask = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

/** Embeds one text. Returns null if the response carried no vector. */
export async function embedText(
  text: string,
  taskType: EmbeddingTask = "RETRIEVAL_QUERY",
): Promise<number[] | null> {
  const result = await gemini().models.embedContent({
    model: EMBEDDING_MODEL,
    contents: text,
    config: { outputDimensionality: EMBEDDING_DIMENSIONS, taskType },
  });
  return extractEmbedding(result) ?? null;
}

const EMBED_BATCH_LIMIT = 100;

/** Embeds several texts, batching requests. Throws if any vector is missing. */
export async function embedTexts(texts: string[], taskType: EmbeddingTask): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH_LIMIT) {
    const batch = texts.slice(i, i + EMBED_BATCH_LIMIT);
    const result = await gemini().models.embedContent({
      model: EMBEDDING_MODEL,
      contents: batch,
      config: { outputDimensionality: EMBEDDING_DIMENSIONS, taskType },
    });
    const values = result.embeddings?.map((embedding) => embedding.values);
    if (!values || values.length !== batch.length || values.some((v) => !v?.length)) {
      throw new Error("Failed to generate embedding");
    }
    vectors.push(...(values as number[][]));
  }
  return vectors;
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

/**
 * Streaming variant of generateAnswer: calls onDelta with each piece of text
 * as it arrives and returns the full answer. Throws if the model returns
 * nothing.
 */
export async function generateAnswerStream(
  systemInstruction: string,
  parts: string[],
  onDelta: (text: string) => void,
): Promise<string> {
  const stream = await gemini().models.generateContentStream({
    model: CHAT_MODEL,
    config: { systemInstruction },
    contents: [{ role: "user", parts: parts.map((text) => ({ text })) }],
  });

  let answer = "";
  for await (const chunk of stream) {
    const text = chunk.text;
    if (!text) continue;
    answer += text;
    onDelta(text);
  }

  const trimmed = answer.trim();
  if (!trimmed) throw new Error(EMPTY_ANSWER_ERROR);
  return trimmed;
}
