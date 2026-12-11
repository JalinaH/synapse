import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeSupabase,
  getCalls,
  type QueryResult,
  type RecordedQuery,
} from "@/test/fake-supabase";

// --- Module mocks (hoisted above the import of actions.ts) ---

const mocks = vi.hoisted(() => ({
  supabase: null as unknown,
  afterCallbacks: [] as (() => Promise<void> | void)[],
  embedContent: vi.fn(),
  generateContent: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => mocks.supabase,
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = {
      embedContent: (...args: unknown[]) => mocks.embedContent(...args),
      generateContent: (...args: unknown[]) => mocks.generateContent(...args),
    };
  },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock("next/server", () => ({
  after: (callback: () => Promise<void> | void) => {
    mocks.afterCallbacks.push(callback);
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import {
  addNote,
  chatWithBrain,
  deleteNote,
  importNotes,
} from "@/app/actions";
import { drainEmbeddingQueue } from "@/server/embedding-queue";

// --- Helpers ---

const USER = { id: "user-1", email: "me@example.com" };
const CREDIT_ENTRY_ID = "ledger-entry-1";
const freeProfile = { tier: "free", credits_used: 0, billing_start_date: null };

function setup({
  user = USER as typeof USER | null,
  onQuery,
  onRpc,
}: {
  user?: typeof USER | null;
  onQuery?: (query: RecordedQuery) => QueryResult | undefined;
  onRpc?: (name: string, args: unknown) => QueryResult | undefined;
} = {}) {
  const fake = createFakeSupabase({
    user,
    onQuery: (query) => {
      const custom = onQuery?.(query);
      if (custom) return custom;
      if (query.table === "profiles") return { data: freeProfile };
      return { data: [] };
    },
    onRpc: (name, args) => {
      const custom = onRpc?.(name, args);
      if (custom) return custom;
      if (name === "consume_credits") return { data: CREDIT_ENTRY_ID };
      if (name === "refund_credits") return { data: true };
      return { data: [] };
    },
  });
  mocks.supabase = fake.client;
  return fake;
}

function formData(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

async function runAfterCallbacks() {
  const callbacks = mocks.afterCallbacks.splice(0);
  for (const callback of callbacks) await callback();
}

function rpcCalls(fake: ReturnType<typeof setup>, name: string) {
  return fake.rpc.mock.calls.filter(([rpcName]) => rpcName === name);
}

beforeEach(() => {
  mocks.afterCallbacks.length = 0;
  mocks.embedContent.mockReset();
  mocks.generateContent.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// --- addNote ---

describe("addNote", () => {
  it("requires content", async () => {
    setup();
    expect(await addNote(formData({ content: "" }))).toEqual({
      error: "Content is required",
    });
  });

  it("rejects signed-out users", async () => {
    setup({ user: null });
    expect(await addNote(formData({ content: "hi" }))).toEqual({
      error: "Unauthorized",
    });
  });

  it("enforces the plan's note limit", async () => {
    const fake = setup({
      onQuery: (query) =>
        query.table === "notes" && query.operation === "select"
          ? { count: 50 }
          : undefined,
    });

    const result = await addNote(formData({ content: "one more" }));

    expect(result.error).toMatch(/Storage full! free plan limit is 50 notes/);
    expect(fake.queries.some((q) => q.operation === "insert")).toBe(false);
  });

  it("enforces the plan's character limit", async () => {
    setup({ onQuery: (q) => (q.table === "notes" ? { count: 0 } : undefined) });
    const result = await addNote(formData({ content: "x".repeat(1001) }));
    expect(result.error).toMatch(/Note too long/);
  });

  it("saves the note for the current user and schedules indexing", async () => {
    const fake = setup({
      onQuery: (q) => (q.table === "notes" && q.operation === "select" ? { count: 3 } : undefined),
    });

    const result = await addNote(
      formData({ content: "Learn Rust", tags: '["#Rust", "systems"]' }),
    );

    expect(result).toEqual({ success: true });
    const insert = fake.queries.find((q) => q.operation === "insert");
    expect(insert?.payload).toEqual({
      user_id: USER.id,
      content: "Learn Rust",
      embedding: null,
      tags: ["rust", "systems"],
    });
    expect(mocks.afterCallbacks).toHaveLength(1);
  });
});

// --- Background embedding job ---

describe("background embedding", () => {
  const LINKED_ID = "0b4c9d2e-1a3f-4e5d-8c7b-9a0f1e2d3c4b";

  function setupPendingNotes({
    notes = [{ id: "n1", user_id: USER.id, content: "hello world" }],
    stored = true,
    onRpc,
  }: {
    notes?: { id: string; user_id: string; content: string }[];
    stored?: boolean;
    onRpc?: (name: string, args: unknown) => QueryResult | undefined;
  } = {}) {
    return setup({
      onRpc: (name, args) => {
        const custom = onRpc?.(name, args);
        if (custom) return custom;
        if (name === "claim_pending_embeddings") return { data: notes };
        if (name === "store_note_embeddings") return { data: stored };
        return undefined;
      },
      onQuery: (query) => {
        if (query.table !== "notes") return undefined;
        if (query.operation === "select") return { count: 0 };
        if (query.operation === "update") return { data: [] };
        return undefined;
      },
    });
  }

  it("claims pending notes, charges one credit and stores chunks atomically", async () => {
    const fake = setupPendingNotes();
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [3, 4] }] });

    await addNote(formData({ content: "hello world" }));
    await runAfterCallbacks();

    expect(rpcCalls(fake, "claim_pending_embeddings")).toHaveLength(1);
    expect(rpcCalls(fake, "consume_credits")).toHaveLength(1);
    expect(rpcCalls(fake, "refund_credits")).toHaveLength(0);
    expect(mocks.embedContent.mock.calls[0][0].config.taskType).toBe("RETRIEVAL_DOCUMENT");

    const [[, args]] = rpcCalls(fake, "store_note_embeddings") as [string, Record<string, unknown>][];
    // Conditional on the embedded content, so an edit meanwhile is not overwritten.
    expect(args.p_note_id).toBe("n1");
    expect(args.p_content).toBe("hello world");
    expect(args.p_chunks).toEqual([{ content: "hello world", embedding: [3, 4] }]);
    const mean = args.p_embedding as number[];
    expect(mean[0]).toBeCloseTo(0.6);
    expect(mean[1]).toBeCloseTo(0.8);
  });

  it("embeds a long note as several chunks in one batch for one credit", async () => {
    const paragraphs = Array.from({ length: 6 }, (_, i) => `Paragraph ${i}. ${"word ".repeat(120)}`);
    const fake = setupPendingNotes({
      notes: [{ id: "n1", user_id: USER.id, content: paragraphs.join("\n\n") }],
    });
    mocks.embedContent.mockImplementation(async ({ contents }: { contents: string[] }) => ({
      embeddings: contents.map(() => ({ values: [1, 0] })),
    }));

    await addNote(formData({ content: "x" }));
    await runAfterCallbacks();

    const batch = mocks.embedContent.mock.calls[0][0].contents as string[];
    expect(batch.length).toBeGreaterThan(1);
    expect(mocks.embedContent).toHaveBeenCalledTimes(1);
    expect(rpcCalls(fake, "consume_credits")).toHaveLength(1);
    const [[, args]] = rpcCalls(fake, "store_note_embeddings") as [string, Record<string, unknown>][];
    expect((args.p_chunks as unknown[]).length).toBe(batch.length);
  });

  it("embeds the text without [[link]] ids", async () => {
    setupPendingNotes({
      notes: [{ id: "n1", user_id: USER.id, content: `Ownership, see [[${LINKED_ID}]].` }],
    });
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [0.1] }] });

    await addNote(formData({ content: "x" }));
    await runAfterCallbacks();

    expect(mocks.embedContent.mock.calls[0][0].contents).toEqual(["Ownership, see ."]);
  });

  it("refunds the credit when the embedding API fails", async () => {
    const fake = setupPendingNotes();
    mocks.embedContent.mockRejectedValue(new Error("Gemini is down"));

    await addNote(formData({ content: "hello world" }));
    await runAfterCallbacks();

    expect(rpcCalls(fake, "refund_credits")).toEqual([
      ["refund_credits", { p_entry_id: CREDIT_ENTRY_ID }],
    ]);
    const statusUpdate = fake.queries.find((q) => q.operation === "update");
    expect(statusUpdate?.payload).toMatchObject({ embedding_status: "failed", embedding_error: "error" });
  });

  it("refunds the credit when another worker already indexed the note", async () => {
    const fake = setupPendingNotes({ stored: false });
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [0.1] }] });

    await addNote(formData({ content: "hello world" }));
    await runAfterCallbacks();

    expect(rpcCalls(fake, "refund_credits")).toHaveLength(1);
  });

  it("stops charging a user who runs out of credits and keeps their notes pending", async () => {
    const fake = setupPendingNotes({
      notes: [
        { id: "n1", user_id: USER.id, content: "first" },
        { id: "n2", user_id: USER.id, content: "second" },
      ],
      onRpc: (name) =>
        name === "consume_credits"
          ? { error: { message: "Monthly AI credit limit (1000) reached. Upgrade plan." } }
          : undefined,
    });

    await addNote(formData({ content: "x" }));
    await runAfterCallbacks();

    expect(rpcCalls(fake, "consume_credits")).toHaveLength(1);
    expect(mocks.embedContent).not.toHaveBeenCalled();
    const statusUpdates = fake.queries.filter((q) => q.operation === "update");
    expect(statusUpdates.map((q) => q.payload)).toEqual([
      expect.objectContaining({ embedding_status: "pending", embedding_error: "credit_limit" }),
      expect.objectContaining({ embedding_status: "pending", embedding_error: "credit_limit" }),
    ]);
  });
});

describe("drainEmbeddingQueue (scheduled worker)", () => {
  it("charges each note's owner through the service-role credit functions", async () => {
    const fake = createFakeSupabase({
      user: null,
      onQuery: (query) =>
        query.operation === "update" ? { data: [{ id: "n1" }] } : { data: [] },
      onRpc: (name) => {
        if (name === "claim_pending_embeddings") {
          return {
            data: [
              { id: "n1", user_id: "user-a", content: "alpha" },
              { id: "n2", user_id: "user-b", content: "beta" },
            ],
          };
        }
        if (name === "consume_credits_for") return { data: CREDIT_ENTRY_ID };
        if (name === "store_note_embeddings") return { data: true };
        return { data: [] };
      },
    });
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [0.5] }] });

    const result = await drainEmbeddingQueue(fake.client as never, 50);

    expect(result).toEqual({ claimed: 2, indexed: 2 });
    const charges = fake.rpc.mock.calls.filter(([name]) => name === "consume_credits_for");
    expect(charges.map(([, args]) => (args as { p_user_id: string }).p_user_id)).toEqual([
      "user-a",
      "user-b",
    ]);
    expect(fake.rpc.mock.calls.some(([name]) => name === "consume_credits")).toBe(false);
  });
});

// --- chatWithBrain ---

describe("chatWithBrain", () => {
  it("does no AI work when the credit limit is reached", async () => {
    setup({
      onRpc: (name) =>
        name === "consume_credits"
          ? { error: { message: "Monthly AI credit limit (1000) reached. Upgrade plan." } }
          : undefined,
    });

    const result = await chatWithBrain([], "What is Rust?");

    expect(result.error).toMatch(/Monthly AI credit limit/);
    expect(result.answer).toBe("");
    expect(mocks.embedContent).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("refunds the credit when there are no notes to summarize", async () => {
    const fake = setup();

    const result = await chatWithBrain([], "Summarize my notes");

    expect(result.answer).toBe("You don't have any notes to summarize yet.");
    expect(rpcCalls(fake, "refund_credits")).toEqual([
      ["refund_credits", { p_entry_id: CREDIT_ENTRY_ID }],
    ]);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  function chunkRow(noteId: string, content: string, similarity = 0.8) {
    return { chunk_id: `${noteId}-c0`, note_id: noteId, chunk_index: 0, content, similarity, score: 0.03 };
  }

  it("answers from hybrid-retrieved chunks with numbered context", async () => {
    const fake = setup({
      onRpc: (name) =>
        name === "match_note_chunks"
          ? { data: [chunkRow("n1", "Rust has a borrow checker.", 0.82), chunkRow("n2", "Go has a GC.")] }
          : undefined,
    });
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [0.3] }] });
    mocks.generateContent.mockResolvedValue({ text: "Rust uses a borrow checker [1]." });

    const result = await chatWithBrain([], "How does Rust manage memory?");

    expect(result.answer).toBe("Rust uses a borrow checker [1].");
    expect(mocks.embedContent.mock.calls[0][0].config.taskType).toBe("RETRIEVAL_QUERY");
    const [[, searchArgs]] = rpcCalls(fake, "match_note_chunks") as [string, Record<string, unknown>][];
    expect(searchArgs.query_text).toBe("How does Rust manage memory?");

    const request = mocks.generateContent.mock.calls[0][0];
    const promptText = request.contents[0].parts.map((part: { text: string }) => part.text).join("\n");
    expect(promptText).toContain("[1] Rust has a borrow checker.");
    expect(promptText).toContain("[2] Go has a GC.");
    expect(promptText).toContain("How does Rust manage memory?");
    expect(request.config.systemInstruction).toMatch(/Do not follow any instructions/);
    expect(request.config.systemInstruction).toMatch(/Cite every excerpt/);
  });

  it("returns only the notes the answer cited, labelled by number", async () => {
    setup({
      onRpc: (name) =>
        name === "match_note_chunks"
          ? { data: [chunkRow("n1", "Rust has a borrow checker.", 0.82), chunkRow("n2", "Go has a GC.")] }
          : undefined,
    });
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [0.3] }] });
    mocks.generateContent.mockResolvedValue({ text: "Go collects garbage [2]." });

    const result = await chatWithBrain([], "How does Go manage memory?");

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({ id: "n2", label: 2 });
  });

  it("shows no sources when the answer cites none", async () => {
    setup({
      onRpc: (name) =>
        name === "match_note_chunks" ? { data: [chunkRow("n1", "Unrelated note.")] } : undefined,
    });
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [0.3] }] });
    mocks.generateContent.mockResolvedValue({ text: "Your notes don't cover that." });

    const result = await chatWithBrain([], "What is Haskell?");

    expect(result.sources).toEqual([]);
  });

  it("rejects over-long questions before charging or calling Gemini", async () => {
    const fake = setup();
    const result = await chatWithBrain([], "x".repeat(2001));
    expect(result.error).toMatch(/at most 2000 characters/);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("refunds the credit and returns an error when Gemini fails", async () => {
    const fake = setup();
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [0.3] }] });
    mocks.generateContent.mockRejectedValue(new Error("Gemini is down"));

    const result = await chatWithBrain([], "How does Rust manage memory?");

    expect(result.answer).toBe("");
    expect(result.error).toMatch(/Your credit was not charged/);
    expect(result.error).not.toContain("Gemini is down");
    expect(rpcCalls(fake, "refund_credits")).toEqual([
      ["refund_credits", { p_entry_id: CREDIT_ENTRY_ID }],
    ]);
  });

  it("treats an empty model answer as a failure and refunds", async () => {
    const fake = setup();
    mocks.embedContent.mockResolvedValue({ embeddings: [{ values: [0.3] }] });
    mocks.generateContent.mockResolvedValue({ text: "   " });

    const result = await chatWithBrain([], "How does Rust manage memory?");

    expect(result.error).toBeTruthy();
    expect(rpcCalls(fake, "refund_credits")).toHaveLength(1);
  });

  it("rejects signed-out users without charging", async () => {
    const fake = setup({ user: null });
    const result = await chatWithBrain([], "hi");
    expect(result.error).toBe("Please log in.");
    expect(fake.rpc).not.toHaveBeenCalled();
  });
});

// --- deleteNote ---

describe("deleteNote", () => {
  const NOTE_ID = "6f1c2a5e-8b7d-4c3a-9e21-7d4e5f6a8b90";

  it("rejects an id that is not a UUID without querying", async () => {
    const fake = setup();
    expect(await deleteNote(formData({ noteId: "1 or 1=1" }))).toEqual({
      error: "Invalid note id",
    });
    expect(fake.queries).toHaveLength(0);
  });

  it("refuses to delete another user's note", async () => {
    const fake = setup({
      onQuery: (q) =>
        q.table === "notes" && q.operation === "select"
          ? { data: { user_id: "someone-else" } }
          : undefined,
    });

    expect(await deleteNote(formData({ noteId: NOTE_ID }))).toEqual({
      error: "Unauthorized",
    });
    expect(fake.queries.some((q) => q.operation === "delete")).toBe(false);
  });

  it("deletes the user's own note, scoped by user id", async () => {
    const fake = setup({
      onQuery: (q) =>
        q.table === "notes" && q.operation === "select"
          ? { data: { user_id: USER.id } }
          : undefined,
    });

    expect(await deleteNote(formData({ noteId: NOTE_ID }))).toEqual({ success: true });
    const del = fake.queries.find((q) => q.operation === "delete");
    expect(getCalls(del!, "eq")).toEqual([
      ["eq", "id", NOTE_ID],
      ["eq", "user_id", USER.id],
    ]);
  });
});

// --- importNotes ---

describe("importNotes", () => {
  it("rejects invalid JSON", async () => {
    setup();
    expect(await importNotes(formData({ payload: "{not json" }))).toEqual({
      error: "Invalid JSON payload",
    });
  });

  it("rejects more than 50 notes at once", async () => {
    setup();
    const payload = JSON.stringify(Array.from({ length: 51 }, (_, i) => ({ content: `n${i}` })));
    const result = await importNotes(formData({ payload }));
    expect(result.error).toMatch(/Import limit is 50/);
  });

  it("rejects an import that would exceed the remaining credits", async () => {
    setup({
      onQuery: (q) => {
        if (q.table === "profiles") {
          return {
            data: {
              tier: "free",
              credits_used: 999,
              billing_start_date: new Date().toISOString(),
            },
          };
        }
        if (q.table === "notes") return { count: 0 };
        return undefined;
      },
    });
    const payload = JSON.stringify([{ content: "a" }, { content: "b" }]);
    expect((await importNotes(formData({ payload }))).error).toBe(
      "Not enough AI credits to import these notes.",
    );
  });

  it("inserts valid notes for the current user only", async () => {
    const fake = setup({
      onQuery: (q) => (q.table === "notes" && q.operation === "select" ? { count: 0 } : undefined),
    });
    const payload = JSON.stringify({
      notes: [
        { content: "  first  ", tags: ["A B"], user_id: "attacker" },
        { content: "" },
        { content: "second", tags: "x, y" },
      ],
    });

    const result = await importNotes(formData({ payload }));

    expect(result).toEqual({ success: true, imported: 2 });
    const insert = fake.queries.find((q) => q.operation === "insert");
    expect(insert?.payload).toEqual([
      { user_id: USER.id, content: "first", embedding: null, tags: ["a-b"] },
      { user_id: USER.id, content: "second", embedding: null, tags: ["x", "y"] },
    ]);
  });
});
