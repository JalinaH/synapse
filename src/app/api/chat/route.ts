import { encodeEvent, type ChatStreamEvent } from "@/lib/chat-stream";
import { chatQuestionSchema, firstIssue, threadIdSchema } from "@/lib/validation";
import { getSession } from "@/server/auth";
import { runChat } from "@/server/chat";
import {
  appendMessage,
  getOwnedThread,
  loadHistoryForModel,
  touchThread,
} from "@/server/chat-threads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function jsonError(error: string, status: number) {
  return Response.json({ error }, { status });
}

/**
 * Streams an answer to a question in one of the caller's chat threads.
 * Body: { threadId, question }. History comes from the database, so the
 * client cannot forge earlier turns.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { threadId?: unknown; question?: unknown }
    | null;

  const threadId = threadIdSchema.safeParse(body?.threadId);
  if (!threadId.success) return jsonError("Invalid thread id", 400);
  const question = chatQuestionSchema.safeParse(body?.question);
  if (!question.success) return jsonError(firstIssue(question.error), 400);

  const { supabase, user } = await getSession();
  if (!user) return jsonError("Please log in.", 401);

  const thread = await getOwnedThread(supabase, threadId.data).catch(() => null);
  if (!thread) return jsonError("Thread not found", 404);

  // History is read before the new question is stored.
  const history = await loadHistoryForModel(supabase, thread.id);
  const isFirstQuestion = !history.some((m) => m.role === "user");
  await appendMessage(supabase, { threadId: thread.id, role: "user", content: question.data });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatStreamEvent) => controller.enqueue(encoder.encode(encodeEvent(event)));

      const result = await runChat({
        supabase,
        userId: user.id,
        question: question.data,
        history,
        onDelta: (text) => send({ type: "delta", text }),
      });

      try {
        const content = result.error ?? result.answer;
        const saved = await appendMessage(supabase, {
          threadId: thread.id,
          role: "assistant",
          content,
          sources: result.error ? null : result.sources,
          isError: Boolean(result.error),
        });
        const threadTitle = await touchThread(
          supabase,
          thread,
          isFirstQuestion ? question.data : undefined,
        );

        if (result.error) send({ type: "error", error: result.error });
        else send({ type: "done", sources: result.sources, messageId: saved.id, threadTitle });
      } catch (error) {
        console.error("Saving chat message failed:", error);
        if (result.error) send({ type: "error", error: result.error });
        // The answer was streamed but not saved; still return its sources.
        else send({ type: "done", sources: result.sources, messageId: null, threadTitle: thread.title });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
