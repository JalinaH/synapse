/** "#Machine Learning " -> "machine-learning". */
export function normalizeTagValue(tag: string) {
  return tag
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-")
    .toLowerCase();
}

/** Normalizes, drops empties and de-duplicates, keeping first-seen order. */
export function normalizeTags(tags: string[] = []) {
  const normalized = tags.map(normalizeTagValue).filter(Boolean);
  return Array.from(new Set(normalized));
}
