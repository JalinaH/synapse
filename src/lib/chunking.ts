/**
 * Splits note text into overlapping chunks for embedding.
 *
 * gemini-embedding-001 reads about 2,048 tokens per input, so a long note
 * embedded whole loses its tail. Chunks of about 1,800 characters (roughly
 * 400-500 tokens of English) keep each vector focused. Splits prefer
 * paragraph breaks, then sentence ends, then spaces; a 200-character overlap
 * keeps a thought that straddles a boundary findable from either side.
 */

export const CHUNK_MAX_CHARS = 1800;
export const CHUNK_OVERLAP_CHARS = 200;

function findBreak(text: string, start: number, end: number): number {
  const window = text.slice(start, end);
  const minimum = Math.floor((end - start) * 0.5);
  for (const pattern of [/\n\s*\n/g, /[.!?](?=\s)/g, /\s/g]) {
    let best = -1;
    for (const match of window.matchAll(pattern)) {
      const at = (match.index ?? 0) + match[0].length;
      if (at >= minimum) best = at;
    }
    if (best > 0) return start + best;
  }
  return end;
}

export function chunkText(
  text: string,
  { maxChars = CHUNK_MAX_CHARS, overlap = CHUNK_OVERLAP_CHARS } = {},
): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const step = Math.max(1, Math.min(overlap, Math.floor(maxChars / 2)));
  const chunks: string[] = [];
  let start = 0;

  while (start < normalized.length) {
    const hardEnd = Math.min(start + maxChars, normalized.length);
    const end = hardEnd === normalized.length ? hardEnd : findBreak(normalized, start, hardEnd);
    const chunk = normalized.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= normalized.length) break;

    // Step back for overlap, then forward to a word boundary.
    let next = Math.max(end - step, start + 1);
    const space = normalized.indexOf(" ", next);
    if (space !== -1 && space < end) next = space + 1;
    start = next;
  }

  return chunks;
}

/** Element-wise mean of L2-normalized vectors, normalized again. */
export function meanVector(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const dimensions = vectors[0].length;
  const sum = new Array<number>(dimensions).fill(0);
  for (const vector of vectors) {
    const norm = Math.hypot(...vector) || 1;
    for (let i = 0; i < dimensions; i++) sum[i] += vector[i] / norm;
  }
  const norm = Math.hypot(...sum) || 1;
  return sum.map((value) => value / norm);
}
