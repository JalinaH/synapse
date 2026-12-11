/**
 * Numbered context for grounded answers: the model sees excerpts as
 * "[1] …", "[2] …", is asked to cite them, and the answer's [n] markers decide
 * which notes are shown as sources.
 */

export type ContextBlock = { id: string; content: string; similarity?: number };

export const CITATION_INSTRUCTIONS =
  "The context is a numbered list of excerpts from the user's notes. Cite every excerpt you rely on with its number in square brackets, like [1] or [2][3]. Never cite a number that is not in the list.";

/**
 * Formats blocks as a numbered list within maxChars. A block that does not
 * fit whole is truncated rather than skipped, so one long note cannot empty
 * the context (audit B5).
 */
export function buildNumberedContext(blocks: ContextBlock[], maxChars: number) {
  const used: ContextBlock[] = [];
  const parts: string[] = [];
  let total = 0;

  for (const block of blocks) {
    const content = block.content.trim();
    if (!content) continue;
    const label = `[${used.length + 1}] `;
    const remaining = maxChars - total - label.length;
    if (remaining <= 0) break;
    const text = content.length > remaining ? `${content.slice(0, Math.max(remaining - 1, 0))}…` : content;
    parts.push(label + text);
    used.push({ ...block, content: text });
    total += label.length + text.length + 2;
  }

  return { text: parts.join("\n\n"), used };
}

/** Citation numbers in the answer, in order of first appearance. */
export function extractCitationNumbers(answer: string): number[] {
  const numbers: number[] = [];
  for (const match of answer.matchAll(/\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g)) {
    for (const part of match[1].split(",")) {
      const n = Number(part.trim());
      if (Number.isInteger(n) && n > 0 && !numbers.includes(n)) numbers.push(n);
    }
  }
  return numbers;
}

/**
 * The blocks the answer cited, in citation order, one per note, each with
 * the number it was cited by.
 */
export function pickCitedBlocks(
  answer: string,
  used: ContextBlock[],
): (ContextBlock & { label: number })[] {
  const seen = new Set<string>();
  const cited: (ContextBlock & { label: number })[] = [];
  for (const n of extractCitationNumbers(answer)) {
    const block = used[n - 1];
    if (!block || seen.has(block.id)) continue;
    seen.add(block.id);
    cited.push({ ...block, label: n });
  }
  return cited;
}
