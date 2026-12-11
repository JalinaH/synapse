import { z } from "zod";

// Server actions are plain POST endpoints: anyone can call them with any
// payload, so every input is validated here rather than trusted from the UI.

export const MAX_CHAT_QUESTION_CHARS = 2000;
export const MAX_CHAT_HISTORY_ITEMS = 50;
export const MAX_CHAT_HISTORY_ITEM_CHARS = 8000;
export const MAX_SEARCH_QUERY_CHARS = 500;
export const MAX_NAME_CHARS = 50;
export const MIN_PASSWORD_CHARS = 8;
// bcrypt, which Supabase Auth uses, ignores bytes past 72.
export const MAX_PASSWORD_CHARS = 72;

export const chatQuestionSchema = z
  .string()
  .trim()
  .min(1, "Please enter a question.")
  .max(
    MAX_CHAT_QUESTION_CHARS,
    `Questions can be at most ${MAX_CHAT_QUESTION_CHARS} characters.`,
  );

const chatHistoryItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z
    .string()
    .transform((value) => value.slice(0, MAX_CHAT_HISTORY_ITEM_CHARS)),
});

/**
 * History comes from the browser, so it is untrusted. Keeps the most recent
 * well-formed items and drops anything malformed instead of failing the chat.
 */
export function parseChatHistory(history: unknown) {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-MAX_CHAT_HISTORY_ITEMS)
    .map((item) => chatHistoryItemSchema.safeParse(item))
    .filter((result) => result.success)
    .map((result) => result.data);
}

export const searchQuerySchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_SEARCH_QUERY_CHARS);

export const noteIdSchema = z.uuid("Invalid note id");

const nameSchema = z
  .string()
  .trim()
  .max(MAX_NAME_CHARS, `Names can be at most ${MAX_NAME_CHARS} characters.`);

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Please enter a valid email address."));

export const signUpSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(
      MIN_PASSWORD_CHARS,
      `Password must be at least ${MIN_PASSWORD_CHARS} characters.`,
    )
    .max(
      MAX_PASSWORD_CHARS,
      `Password can be at most ${MAX_PASSWORD_CHARS} characters.`,
    ),
  firstName: nameSchema.min(1, "First name is required."),
  lastName: nameSchema,
});

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required.").max(MAX_PASSWORD_CHARS),
});

export const profileSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
});

/** Reads string fields from FormData; missing or non-string fields become "". */
export function formFields<K extends string>(formData: FormData, keys: K[]) {
  return Object.fromEntries(
    keys.map((key) => {
      const value = formData.get(key);
      return [key, typeof value === "string" ? value : ""];
    }),
  ) as Record<K, string>;
}

/** First human-readable message from a failed parse. */
export function firstIssue(error: z.ZodError) {
  return error.issues[0]?.message || "Invalid input.";
}

// --- Chat threads -----------------------------------------------------------

export const MAX_THREAD_TITLE_CHARS = 80;
export const MAX_IMPORTED_THREADS = 100;
export const MAX_IMPORTED_MESSAGES_PER_THREAD = 500;

export const threadIdSchema = z.uuid("Invalid thread id");

export const threadTitleSchema = z
  .string()
  .trim()
  .min(1, "Please enter a title.")
  .max(MAX_THREAD_TITLE_CHARS, `Titles can be at most ${MAX_THREAD_TITLE_CHARS} characters.`);

const isoDate = z.iso.datetime({ offset: true }).catch(() => new Date().toISOString());

/**
 * Threads saved in localStorage before threads moved to the database. The
 * browser supplies them, so every field is checked and clipped.
 */
export const localThreadsSchema = z
  .array(
    z.object({
      title: z.string().trim().min(1).catch("New thread").transform((t) => t.slice(0, MAX_THREAD_TITLE_CHARS)),
      pinned: z.boolean().catch(false),
      createdAt: isoDate,
      updatedAt: isoDate,
      messages: z
        .array(
          z.object({
            role: z.enum(["user", "assistant"]),
            content: z.string().trim().min(1).max(100000),
            createdAt: isoDate,
            isError: z.boolean().optional(),
            sources: z.array(z.record(z.string(), z.unknown())).max(20).nullish(),
          }),
        )
        .max(MAX_IMPORTED_MESSAGES_PER_THREAD),
    }),
  )
  .max(MAX_IMPORTED_THREADS);

export type LocalThread = z.infer<typeof localThreadsSchema>[number];
