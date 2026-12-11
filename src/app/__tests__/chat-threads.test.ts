import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type RecordedQuery } from "@/test/fake-supabase";

const mocks = vi.hoisted(() => ({ supabase: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.supabase }));

import {
  importLocalChatThreads,
  listChatThreads,
  renameChatThread,
} from "@/app/actions/chat-threads";

const THREAD_ID = "6f1c2a5e-8b7d-4c3a-9e21-7d4e5f6a8b90";

function setup(onQuery?: (query: RecordedQuery) => { data?: unknown } | undefined) {
  const fake = createFakeSupabase({
    user: { id: "user-1" },
    onQuery: (query) => onQuery?.(query) ?? { data: { id: "new-thread" } },
  });
  mocks.supabase = fake.client;
  return fake;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("listChatThreads", () => {
  it("returns pinned threads first, then the most recent", async () => {
    const fake = setup(() => ({
      data: [
        { id: "t1", title: "A", pinned: true, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-02T00:00:00Z" },
      ],
    }));
    const result = await listChatThreads();
    expect(result.threads).toEqual([
      { id: "t1", title: "A", pinned: true, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z" },
    ]);
    expect(fake.queries[0].calls).toContainEqual(["order", "pinned", { ascending: false }]);
  });
});

describe("renameChatThread", () => {
  it("validates the id and title before writing", async () => {
    const fake = setup();
    expect(await renameChatThread("nope", "Title")).toEqual({ error: "Invalid thread id" });
    expect((await renameChatThread(THREAD_ID, "   ")).error).toBeTruthy();
    expect((await renameChatThread(THREAD_ID, "x".repeat(81))).error).toMatch(/at most 80/);
    expect(fake.queries).toHaveLength(0);
  });

  it("saves a trimmed title", async () => {
    const fake = setup();
    expect(await renameChatThread(THREAD_ID, "  Rust  ")).toEqual({ success: true });
    expect(fake.queries[0].payload).toEqual({ title: "Rust" });
  });
});

describe("importLocalChatThreads", () => {
  const localThread = {
    id: "local-1",
    title: "Old chat",
    pinned: true,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-02T10:00:00.000Z",
    messages: [
      { role: "assistant", content: "Hello! I am your second brain.", createdAt: "2026-11-01T10:00:00.000Z" },
      { role: "user", content: "What is Rust?", createdAt: "2026-11-01T10:01:00.000Z" },
      { role: "assistant", content: "Server error", createdAt: "2026-11-01T10:02:00.000Z", isError: true },
    ],
  };

  it("uploads threads with their messages, dropping the welcome message and failed requests", async () => {
    const fake = setup();
    expect(await importLocalChatThreads([localThread])).toEqual({ success: true, imported: 1 });

    const threadInsert = fake.queries.find((q) => q.table === "chat_threads");
    expect(threadInsert?.payload).toMatchObject({ title: "Old chat", pinned: true, user_id: "user-1" });
    const messageInsert = fake.queries.find((q) => q.table === "chat_messages");
    expect((messageInsert?.payload as { content: string }[]).map((m) => m.content)).toEqual([
      "What is Rust?",
    ]);
  });

  it("skips threads with no questions in them", async () => {
    const fake = setup();
    const empty = { ...localThread, messages: [localThread.messages[0]] };
    expect(await importLocalChatThreads([empty])).toEqual({ success: true, imported: 0 });
    expect(fake.queries).toHaveLength(0);
  });

  it("rejects input that is not a list of threads", async () => {
    setup();
    expect((await importLocalChatThreads({ not: "an array" })).error).toBeTruthy();
    expect((await importLocalChatThreads([{ ...localThread, messages: [{ role: "system", content: "x" }] }])).error).toBeTruthy();
  });
});
