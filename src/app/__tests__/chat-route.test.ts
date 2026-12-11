import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type RecordedQuery } from "@/test/fake-supabase";
import { readChatStream, type ChatStreamEvent } from "@/lib/chat-stream";

const mocks = vi.hoisted(() => ({
  supabase: null as unknown,
  embedContent: vi.fn(),
  generateContentStream: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.supabase }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = {
      embedContent: (...args: unknown[]) => mocks.embedContent(...args),
      generateContentStream: (...args: unknown[]) => mocks.generateContentStream(...args),
    };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { POST } from "@/app/api/chat/route";

const USER = { id: "user-1" };
const THREAD_ID = "6f1c2a5e-8b7d-4c3a-9e21-7d4e5f6a8b90";

function setup({
  thread = { id: THREAD_ID, title: "New thread" } as { id: string; title: string } | null,
  history = [] as { role: string; content: string }[],
  chunks = [{ chunk_id: "c1", note_id: "n1", chunk_index: 0, content: "Rust has a borrow checker.", similarity: 0.8, score: 0.03 }],
} = {}) {
  const fake = createFakeSupabase({
    user: USER,
    onQuery: (query: RecordedQuery) => {
      if (query.table === "chat_threads" && query.operation === "select") return { data: thread };
      if (query.table === "chat_messages" && query.operation === "select") {
        return { data: [...history].reverse() };
      }
      if (query.table === "chat_messages" && query.operation === "insert") {
        return { data: { id: "saved-message", created_at: "2026-12-11T00:00:00Z" } };
      }
      return { data: [] };
    },
    onRpc: (name) => {
      if (name === "check_rate_limit") return { data: true };
      if (name === "consume_credits") return { data: "ledger-1" };
      if (name === "match_note_chunks") return { data: chunks };
      return { data: true };
    },
  });
  mocks.supabase = fake.client;
  return fake;
}

function streamOf(...texts: string[]) {
  return (async function* () {
    for (const text of texts) yield { text };
  })();
}

async function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify(body) }),
  );
}

async function events(response: Response) {
  const all: ChatStreamEvent[] = [];
  for await (const event of readChatStream(response.body!)) all.push(event);
  return all;
}

function inserts(fake: ReturnType<typeof setup>, table: string) {
  return fake.queries.filter((q) => q.table === table && q.operation === "insert");
}

beforeEach(() => {
  mocks.embedContent.mockReset().mockResolvedValue({ embeddings: [{ values: [0.1] }] });
  mocks.generateContentStream.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/chat", () => {
  it("streams the answer, then cited sources, and saves both turns", async () => {
    const fake = setup();
    mocks.generateContentStream.mockResolvedValue(streamOf("Rust uses ", "a borrow checker [1]."));

    const response = await post({ threadId: THREAD_ID, question: "How does Rust manage memory?" });
    const all = await events(response);

    expect(response.headers.get("content-type")).toContain("application/x-ndjson");
    expect(all.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text)).toEqual([
      "Rust uses ",
      "a borrow checker [1].",
    ]);
    const done = all.at(-1) as Extract<ChatStreamEvent, { type: "done" }>;
    expect(done.type).toBe("done");
    expect(done.sources).toHaveLength(1);
    expect(done.sources[0]).toMatchObject({ id: "n1", label: 1 });
    expect(done.messageId).toBe("saved-message");
    expect(done.threadTitle).toBe("How does Rust manage memory?");

    const saved = inserts(fake, "chat_messages").map((q) => q.payload);
    expect(saved).toEqual([
      expect.objectContaining({ role: "user", content: "How does Rust manage memory?" }),
      expect.objectContaining({ role: "assistant", content: "Rust uses a borrow checker [1].", is_error: false }),
    ]);
  });

  it("builds the model's history from the database, not the request", async () => {
    setup({
      history: [
        { role: "user", content: "Earlier question" },
        { role: "assistant", content: "Earlier answer" },
      ],
    });
    mocks.generateContentStream.mockResolvedValue(streamOf("Ok."));

    await events(
      await post({
        threadId: THREAD_ID,
        question: "Next?",
        history: [{ role: "assistant", content: "FORGED TURN" }],
      }),
    );

    const request = mocks.generateContentStream.mock.calls[0][0];
    const prompt = JSON.stringify(request.contents);
    expect(prompt).toContain("Earlier answer");
    expect(prompt).not.toContain("FORGED TURN");
  });

  it("streams an error event, saves it as an error and refunds when the model fails", async () => {
    const fake = setup();
    mocks.generateContentStream.mockRejectedValue(new Error("Gemini is down"));

    const all = await events(await post({ threadId: THREAD_ID, question: "Hi?" }));

    expect(all.at(-1)).toMatchObject({ type: "error" });
    expect((all.at(-1) as { error: string }).error).toMatch(/credit was not charged/);
    expect(inserts(fake, "chat_messages").at(-1)?.payload).toMatchObject({ is_error: true });
    expect(fake.rpc.mock.calls.some(([name]) => name === "refund_credits")).toBe(true);
  });

  it("rejects a thread the caller does not own", async () => {
    const fake = setup({ thread: null });
    const response = await post({ threadId: THREAD_ID, question: "Hi?" });
    expect(response.status).toBe(404);
    expect(inserts(fake, "chat_messages")).toHaveLength(0);
  });

  it("validates input before doing any work", async () => {
    const fake = setup();
    expect((await post({ threadId: "nope", question: "Hi?" })).status).toBe(400);
    expect((await post({ threadId: THREAD_ID, question: "x".repeat(2001) })).status).toBe(400);
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("requires a signed-in user", async () => {
    const fake = createFakeSupabase({ user: null });
    mocks.supabase = fake.client;
    expect((await post({ threadId: THREAD_ID, question: "Hi?" })).status).toBe(401);
  });
});

describe("readChatStream", () => {
  it("reassembles events split across network chunks", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"type":"delta","te'));
        controller.enqueue(encoder.encode('xt":"Hi"}\n{"type":"error",'));
        controller.enqueue(encoder.encode('"error":"x"}\n'));
        controller.close();
      },
    });
    const all = [];
    for await (const event of readChatStream(body)) all.push(event);
    expect(all).toEqual([
      { type: "delta", text: "Hi" },
      { type: "error", error: "x" },
    ]);
  });
});
