"use server";

import { revalidatePath } from "next/cache";
import { UserFacingError, toUserMessage } from "@/lib/errors";
import { normalizeTags, parseTagsInput, resolveCreditState } from "@/lib/helpers";
import { checkUserRateLimit } from "@/lib/rate-limit";
import { getTierConfig } from "@/lib/tiers";
import { getSession } from "@/server/auth";
import { BACKGROUND_EMBED_BATCH_SIZE, scheduleEmbeddingDrain } from "@/server/embedding-queue";

const MAX_IMPORT_NOTES = 50;

export async function exportNotes() {
  const { supabase, user } = await getSession();

  if (!user) return { error: "Unauthorized" };

  const BATCH_SIZE = 500;
  const allNotes: Record<string, unknown>[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from("notes")
      .select("id, content, created_at, tags")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .range(from, from + BATCH_SIZE - 1);

    if (error) {
      console.error("exportNotes:", error.message);
      return { error: "Could not export your notes. Please try again." };
    }
    if (!data || data.length === 0) break;

    allNotes.push(...data);
    if (data.length < BATCH_SIZE) break;
    from += BATCH_SIZE;
  }

  return { notes: allNotes };
}

export async function importNotes(formData: FormData) {
  const payload = formData.get("payload") as string;
  if (!payload) return { error: "Missing payload" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return { error: "Invalid JSON payload" };
  }

  const rawNotes = Array.isArray(parsed)
    ? parsed
    : (parsed as { notes?: unknown }).notes;

  if (!Array.isArray(rawNotes)) {
    return { error: "Payload must be an array of notes" };
  }

  if (rawNotes.length > MAX_IMPORT_NOTES) {
    return {
      error: `Import limit is ${MAX_IMPORT_NOTES} notes at a time.`,
    };
  }

  const cleanedNotes = rawNotes
    .map((note) => {
      if (!note || typeof note !== "object") return null;
      const content = String(
        (note as { content?: unknown }).content || "",
      ).trim();
      if (!content) return null;
      const rawTags = (note as { tags?: unknown }).tags;
      const tags = Array.isArray(rawTags)
        ? normalizeTags(rawTags.map((tag) => String(tag)))
        : typeof rawTags === "string"
          ? parseTagsInput(rawTags)
          : [];
      return { content, tags };
    })
    .filter(Boolean) as { content: string; tags: string[] }[];

  if (cleanedNotes.length === 0) {
    return { error: "No valid notes found to import." };
  }

  const { supabase, user } = await getSession();

  if (!user) return { error: "Unauthorized" };
  if (!(await checkUserRateLimit(supabase, user.id, "embedding")))
    return { error: "Too many requests. Please slow down." };

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("tier, credits_used, billing_start_date")
    .eq("id", user.id)
    .single();

  if (profileError) {
    console.error("importNotes profile:", profileError.message);
    return { error: "Could not import notes. Please try again." };
  }
  if (!profile) return { error: "Profile not found" };

  const { maxChars, notes: noteLimit } = getTierConfig(profile.tier);
  if (noteLimit !== Infinity) {
    const { count } = await supabase
      .from("notes")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    if ((count || 0) + cleanedNotes.length > noteLimit) {
      return {
        error: `Import exceeds your note limit of ${noteLimit}.`,
      };
    }
  }

  const { limit: creditLimit, normalizedUsage } = resolveCreditState(
    profile,
    new Date(),
  );

  if (
    creditLimit !== Infinity &&
    normalizedUsage + cleanedNotes.length > creditLimit
  ) {
    return {
      error: "Not enough AI credits to import these notes.",
    };
  }

  let notesToInsert: {
    user_id: string;
    content: string;
    embedding: null;
    tags: string[];
  }[] = [];
  try {
    notesToInsert = cleanedNotes.map((note) => {
      if (note.content.length > maxChars) {
        throw new UserFacingError(`Note too long. Max length is ${maxChars} characters.`);
      }

      return {
        user_id: user.id,
        content: note.content,
        embedding: null,
        tags: note.tags,
      };
    });
  } catch (err) {
    return {
      error: toUserMessage(err, "Import failed. Please try again.", "importNotes"),
      imported: 0,
    };
  }

  const { error: insertError } = await supabase
    .from("notes")
    .insert(notesToInsert);

  if (insertError) {
    return {
      error: toUserMessage(insertError, "Could not import notes. Please try again.", "importNotes"),
      imported: 0,
    };
  }

  scheduleEmbeddingDrain(
    supabase,
    user.id,
    Math.min(
      BACKGROUND_EMBED_BATCH_SIZE + notesToInsert.length,
      MAX_IMPORT_NOTES,
    ),
  );

  revalidatePath("/dashboard/notes");
  return { success: true, imported: notesToInsert.length };
}
