// [[note-id]] links inside note content. Keep LINK_PATTERN in step with
// public.extract_note_link_ids in
// supabase/migrations/20261211000000_note_links_and_embedding_queue.sql.

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const LINK_PATTERN = new RegExp(`\\[\\[\\s*(${UUID})\\s*(?:\\|([^\\]]*))?\\]\\]`, "g");

/** Distinct note ids linked from the text, in first-seen order. */
export function extractLinkedIds(content: string): string[] {
  const ids = Array.from(content.matchAll(LINK_PATTERN), (match) => match[1].toLowerCase());
  return Array.from(new Set(ids));
}

/**
 * Removes link markup before text is embedded or sent to the model. A link
 * with a label (`[[id|Title]]`) keeps the label; a bare id is dropped, since
 * a UUID only adds noise to embeddings and answers.
 */
export function stripNoteLinks(content: string): string {
  return content
    .replace(LINK_PATTERN, (_match, _id, label?: string) => label?.trim() ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
