"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  createChatThread,
  deleteChatThread,
  getChatMessages,
  importLocalChatThreads,
  listChatThreads,
  renameChatThread,
  setChatThreadPinned,
  type ChatThreadSummary,
} from "@/app/actions";
import {
  Bot,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Send,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import Markdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { useTheme } from "@/components/theme-provider";
import { Modal, dialogButtonClass } from "@/components/ui/modal";
import { createClient } from "@/lib/supabase/client";
import { MAX_CHAT_QUESTION_CHARS } from "@/lib/validation";
import { readChatStream } from "@/lib/chat-stream";
import {
  getChatStorageKeys,
  removeLegacyChatStorage,
} from "@/lib/chat-storage";

interface Source {
  id: string;
  content: string;
  similarity: number;
  snippet?: string;
  highlight?: string;
  /** Citation number used in the answer text. */
  label?: number;
}

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  sources?: Source[] | null;
  /** Failed request; shown as an error and never sent back to the model. */
  isError?: boolean;
};

type Thread = ChatThreadSummary;

const DEFAULT_THREAD_TITLE = "New thread";
const WELCOME_MESSAGE: Message = {
  id: "welcome",
  role: "assistant",
  content: "Hello! I am your second brain. Ask me anything about your notes.",
  createdAt: new Date(0).toISOString(),
};

function createId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createMessage(role: "user" | "assistant", content: string): Message {
  return { id: createId(), role, content, createdAt: new Date().toISOString() };
}

function sortThreads(threads: Thread[]) {
  return [...threads].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

function clipText(value: string, limit: number) {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, limit)}...`;
}

function formatShortDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function buildCitationHref(source: Source) {
  const params = new URLSearchParams();
  const highlight = (source.highlight || source.snippet || "").trim();
  if (highlight) {
    params.set("highlight", highlight);
  }
  const query = params.toString();
  return query
    ? `/dashboard/notes/${source.id}?${query}`
    : `/dashboard/notes/${source.id}`;
}

/**
 * Threads used to live in localStorage. Uploads any this browser still has
 * for the user, then removes them. Returns true if anything was imported.
 */
async function migrateLocalThreads(userId: string) {
  const keys = getChatStorageKeys(userId);
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(keys.threads);
  } catch {
    return false;
  }
  if (!raw) return false;

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Unreadable; drop it below.
  }
  const result = Array.isArray(parsed) ? await importLocalChatThreads(parsed) : null;
  // Keep the local copy if the upload failed, so nothing is lost.
  if (result && "error" in result && result.error) return false;
  try {
    window.localStorage.removeItem(keys.threads);
    window.localStorage.removeItem(keys.activeThread);
  } catch {
    // localStorage may be unavailable
  }
  return Boolean(result && "imported" in result && result.imported);
}

export default function ChatPage() {
  const [input, setInput] = useState("");
  const [threads, setThreads] = useState<Thread[]>([]);
  const [messagesByThread, setMessagesByThread] = useState<Record<string, Message[]>>({});
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isWaitingForAnswer, setIsWaitingForAnswer] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);

  const activeThread = threads.find((thread) => thread.id === activeThreadId) || null;
  const loadedMessages = activeThreadId ? messagesByThread[activeThreadId] : undefined;
  const activeMessages =
    loadedMessages && loadedMessages.length > 0 ? loadedMessages : [WELCOME_MESSAGE];

  function setThreadMessages(threadId: string, update: (messages: Message[]) => Message[]) {
    setMessagesByThread((prev) => ({ ...prev, [threadId]: update(prev[threadId] ?? []) }));
  }

  function updateThread(threadId: string, patch: Partial<Thread>) {
    setThreads((prev) =>
      sortThreads(prev.map((thread) => (thread.id === threadId ? { ...thread, ...patch } : thread))),
    );
  }

  function getThreadPreview(thread: Thread) {
    const messages = messagesByThread[thread.id] ?? [];
    const latestUser = [...messages].reverse().find((message) => message.role === "user");
    return clipText(latestUser?.content ?? "", 56);
  }

  // Load threads from the server (after uploading any left in localStorage).
  useEffect(() => {
    let isActive = true;
    removeLegacyChatStorage();

    (async () => {
      const {
        data: { session },
      } = await createClient().auth.getSession();
      if (session?.user.id) await migrateLocalThreads(session.user.id);

      let result = await listChatThreads();
      if (result.threads && result.threads.length === 0) {
        const created = await createChatThread();
        result = created.thread ? { threads: [created.thread] } : { error: created.error };
      }
      if (!isActive) return;

      if (result.error || !result.threads) {
        setLoadError(result.error ?? "Could not load your threads.");
      } else {
        setThreads(sortThreads(result.threads));
        setActiveThreadId(result.threads[0]?.id ?? null);
      }
      setIsHydrated(true);
    })();

    return () => {
      isActive = false;
    };
  }, []);

  // Load a thread's messages the first time it is opened.
  useEffect(() => {
    if (!activeThreadId || messagesByThread[activeThreadId]) return;
    let isActive = true;
    getChatMessages(activeThreadId).then((result) => {
      if (!isActive) return;
      setMessagesByThread((prev) =>
        prev[activeThreadId] ? prev : { ...prev, [activeThreadId]: result.messages ?? [] },
      );
    });
    return () => {
      isActive = false;
    };
  }, [activeThreadId, messagesByThread]);

  // Follow the conversation, including while an answer streams in.
  const lastMessageLength = activeMessages.at(-1)?.content.length ?? 0;
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeThreadId, activeMessages.length, lastMessageLength, isWaitingForAnswer]);

  async function createNewThread(activate = true) {
    const result = await createChatThread();
    if (!result.thread) return;
    const thread = result.thread;
    setThreads((prev) => sortThreads([thread, ...prev]));
    setMessagesByThread((prev) => ({ ...prev, [thread.id]: [] }));
    if (activate) setActiveThreadId(thread.id);
  }

  async function renameThread(threadId: string, nextTitle: string) {
    const thread = threads.find((item) => item.id === threadId);
    if (!thread) return;
    const title = clipText(nextTitle.trim(), 80);
    if (!title) return;

    const previous = thread.title;
    updateThread(threadId, { title });
    const result = await renameChatThread(threadId, title);
    if (result.error) updateThread(threadId, { title: previous });
  }

  async function toggleThreadPin(threadId: string) {
    const thread = threads.find((item) => item.id === threadId);
    if (!thread) return;
    updateThread(threadId, { pinned: !thread.pinned });
    const result = await setChatThreadPinned(threadId, !thread.pinned);
    if (result.error) updateThread(threadId, { pinned: thread.pinned });
  }

  async function deleteThread(threadId: string) {
    const result = await deleteChatThread(threadId);
    if (result.error) return;

    const remaining = threads.filter((item) => item.id !== threadId);
    setThreads(remaining);
    if (remaining.length === 0) {
      await createNewThread(true);
    } else if (activeThreadId === threadId) {
      setActiveThreadId(remaining[0].id);
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading || !activeThread) return;

    const question = input.trim();
    const threadId = activeThread.id;
    const userMessage = createMessage("user", question);
    const answerId = createId();

    setInput("");
    setIsLoading(true);
    setIsWaitingForAnswer(true);
    setThreadMessages(threadId, (messages) => [...messages, userMessage]);
    updateThread(threadId, { updatedAt: new Date().toISOString() });

    // Writes into the assistant message being streamed, creating it on first use.
    const patchAnswer = (patch: (message: Message) => Message) =>
      setThreadMessages(threadId, (messages) => {
        const exists = messages.some((message) => message.id === answerId);
        const base = exists ? messages : [...messages, { ...createMessage("assistant", ""), id: answerId }];
        return base.map((message) => (message.id === answerId ? patch(message) : message));
      });
    const showError = (error: string) => {
      setIsWaitingForAnswer(false);
      patchAnswer((message) => ({ ...message, content: error, isError: true, sources: null }));
    };

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId, question }),
      });

      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        showError(body?.error || "Sorry, I couldn't reach the server. Please try again.");
        return;
      }

      for await (const event of readChatStream(response.body)) {
        if (event.type === "delta") {
          setIsWaitingForAnswer(false);
          patchAnswer((message) => ({ ...message, content: message.content + event.text }));
        } else if (event.type === "done") {
          setIsWaitingForAnswer(false);
          patchAnswer((message) => ({
            ...message,
            id: event.messageId ?? message.id,
            sources: event.sources.length > 0 ? event.sources : null,
          }));
          updateThread(threadId, { title: event.threadTitle, updatedAt: new Date().toISOString() });
        } else {
          showError(event.error);
        }
      }
    } catch {
      showError("Sorry, I couldn't reach the server. Please try again.");
    } finally {
      setIsLoading(false);
      setIsWaitingForAnswer(false);
    }
  };

  if (loadError) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-6">
        <p role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-red-500">
          {loadError}
        </p>
      </div>
    );
  }

  if (!isHydrated) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-6">
        <div
          className={`rounded-2xl border p-6 ${
            isDark
              ? "bg-neutral-900/80 border-neutral-800"
              : "bg-white/80 border-gray-100"
          }`}
        >
          <p className={isDark ? "text-gray-400" : "text-gray-500"}>
            Loading threads...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 h-[calc(100vh-64px)]">
      <aside
        className={`rounded-2xl border shadow-lg overflow-hidden transition-colors flex flex-col ${
          isDark
            ? "bg-neutral-900/80 border-neutral-800 shadow-black/30"
            : "bg-white/80 border-gray-100 shadow-gray-200/60"
        }`}
      >
        <div
          className={`p-4 border-b flex items-center justify-between ${
            isDark ? "border-neutral-800" : "border-gray-200"
          }`}
        >
          <div className="flex items-center gap-2">
            <MessageSquare size={16} className="text-emerald-500" />
            <span className="text-sm font-semibold">Saved Threads</span>
          </div>
          <button
            type="button"
            onClick={() => createNewThread(true)}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isDark
                ? "bg-white text-black hover:bg-gray-100"
                : "bg-black text-white hover:bg-gray-900"
            }`}
          >
            <Plus size={14} /> New
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {threads.map((thread) => {
            const isActive = thread.id === activeThreadId;
            return (
              <div
                key={thread.id}
                className={`w-full rounded-xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-emerald-500/50 ${
                  isActive
                    ? isDark
                      ? "border-emerald-500/50 bg-neutral-800"
                      : "border-emerald-500/40 bg-emerald-50"
                    : isDark
                      ? "border-neutral-800 bg-neutral-900/70 hover:border-neutral-700"
                      : "border-gray-200 bg-white hover:border-gray-300"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveThreadId(thread.id)}
                    aria-current={isActive ? "true" : undefined}
                    className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-none"
                  >
                    <p className="text-sm font-semibold truncate">
                      {thread.title}
                    </p>
                    <p
                      className={`text-xs mt-1 truncate ${
                        isDark ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      {getThreadPreview(thread) || "No messages yet"}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      {thread.pinned && (
                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-500">
                          Pinned
                        </span>
                      )}
                      <span
                        className={`text-[10px] ${
                          isDark ? "text-gray-400" : "text-gray-500"
                        }`}
                      >
                        {formatShortDate(thread.updatedAt)}
                      </span>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleThreadPin(thread.id)}
                      aria-label={`${thread.pinned ? "Unpin" : "Pin"} thread ${thread.title}`}
                      aria-pressed={thread.pinned}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                        isDark
                          ? "border-neutral-700 text-gray-300 hover:border-amber-500/40"
                          : "border-gray-200 text-gray-600 hover:border-amber-500/40"
                      }`}
                      title={thread.pinned ? "Unpin thread" : "Pin thread"}
                    >
                      {thread.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenameTarget({ id: thread.id, title: thread.title })}
                      aria-label={`Rename thread ${thread.title}`}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                        isDark
                          ? "border-neutral-700 text-gray-300 hover:border-neutral-500"
                          : "border-gray-200 text-gray-600 hover:border-gray-400"
                      }`}
                      title="Rename thread"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ id: thread.id, title: thread.title })}
                      aria-label={`Delete thread ${thread.title}`}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                        isDark
                          ? "border-neutral-700 text-red-400 hover:border-red-500/40"
                          : "border-gray-200 text-red-500 hover:border-red-500/40"
                      }`}
                      title="Delete thread"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      <div
        className={`flex flex-col rounded-2xl border shadow-lg overflow-hidden transition-colors ${
          isDark
            ? "bg-neutral-900/80 border-neutral-800 shadow-black/30"
            : "bg-white/80 border-gray-100 shadow-gray-200/60"
        }`}
      >
        <div
          className={`px-5 py-3 border-b flex items-center justify-between ${
            isDark ? "border-neutral-800" : "border-gray-200"
          }`}
        >
          <div>
            <p className="text-sm font-semibold">
              {activeThread?.title || DEFAULT_THREAD_TITLE}
            </p>
            <p className={isDark ? "text-xs text-gray-400" : "text-xs text-gray-500"}>
              Continue any past conversation from your saved threads.
            </p>
          </div>
        </div>

        <div
          className="flex-1 overflow-y-auto p-6 space-y-4"
          role="log"
          aria-live="polite"
          aria-label="Conversation"
        >
          {activeMessages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 ${
                msg.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              {msg.role === "assistant" && (
                <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center shrink-0 shadow-lg shadow-blue-500/20">
                  <Bot size={18} className="text-white" />
                </div>
              )}

              <div
                role={msg.isError ? "alert" : undefined}
                className={`max-w-[78%] rounded-2xl p-4 ${
                  msg.role === "user"
                    ? isDark
                      ? "bg-white text-black"
                      : "bg-black text-white"
                    : msg.isError
                      ? isDark
                        ? "bg-red-950/40 border border-red-800 text-red-200"
                        : "bg-red-50 border border-red-200 text-red-700"
                      : isDark
                      ? "bg-neutral-800 border border-neutral-700"
                      : "bg-gray-50 border border-gray-200"
                }`}
              >
                <div
                  className={`prose prose-sm max-w-none ${
                    msg.role === "user"
                      ? isDark
                        ? ""
                        : "prose-invert"
                      : isDark
                        ? "prose-invert"
                        : ""
                  }`}
                >
                  <Markdown rehypePlugins={[rehypeSanitize]}>{msg.content}</Markdown>
                </div>

                {msg.sources && msg.sources.length > 0 && (
                  <div
                    className={`mt-3 pt-3 border-t ${
                      isDark ? "border-neutral-700" : "border-gray-200"
                    }`}
                  >
                    <p
                      className={`text-xs font-semibold mb-2 flex items-center gap-1 ${
                        isDark ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      <Sparkles size={12} className="text-amber-500" /> Sources
                      used:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {msg.sources.map((source) => (
                        <Link
                          key={`${msg.id}-${source.id}`}
                          href={buildCitationHref(source)}
                          className={`text-xs px-2 py-1 rounded-lg border truncate max-w-[160px] ${
                            isDark
                              ? "bg-neutral-900 border-neutral-700 text-gray-300 hover:border-amber-500/50 hover:text-gray-100"
                              : "bg-white border-gray-200 text-gray-600 hover:border-amber-500/50 hover:text-gray-900"
                          }`}
                          title={source.snippet || source.content}
                        >
                          {source.label ? `[${source.label}] ` : ""}
                          {(source.snippet || source.content).substring(0, 24)}
                          {(source.snippet || source.content).length > 24
                            ? "..."
                            : ""}
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {msg.role === "user" && (
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isDark ? "bg-neutral-700" : "bg-gray-200"
                  }`}
                >
                  <User
                    size={18}
                    className={isDark ? "text-gray-300" : "text-gray-600"}
                  />
                </div>
              )}
            </div>
          ))}

          {isWaitingForAnswer && (
            <div className="flex gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center shadow-lg shadow-blue-500/20">
                <Bot size={18} className="text-white animate-pulse" />
              </div>
              <div
                className={`p-4 rounded-2xl border ${
                  isDark
                    ? "bg-neutral-800 border-neutral-700"
                    : "bg-gray-50 border-gray-200"
                }`}
              >
                <span className={isDark ? "text-gray-400" : "text-gray-500"}>
                  Thinking...
                </span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div
          className={`p-4 border-t ${
            isDark
              ? "bg-neutral-900 border-neutral-800"
              : "bg-white border-gray-200"
          }`}
        >
          <form onSubmit={handleSubmit} className="flex gap-3">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={MAX_CHAT_QUESTION_CHARS}
              placeholder="Continue this thread..."
              aria-label="Message"
              className={`flex-1 p-4 rounded-xl border transition-colors ${
                isDark
                  ? "bg-neutral-950 border-neutral-800 text-gray-100 placeholder:text-gray-500 focus:border-neutral-600"
                  : "bg-gray-50 border-gray-200 text-gray-900 placeholder:text-gray-400 focus:border-gray-400"
              } outline-none`}
              disabled={isLoading || !activeThread}
            />
            <button
              type="submit"
              disabled={!input.trim() || isLoading || !activeThread}
              className="px-6 py-3 rounded-xl font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg shadow-blue-500/20 flex items-center gap-2"
            >
              {isLoading ? (
                "Thinking..."
              ) : (
                <>
                  <Send size={18} /> Send
                </>
              )}
            </button>
          </form>
        </div>
      </div>

      {renameTarget && (
        <Modal title="Rename thread" onClose={() => setRenameTarget(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const title = new FormData(event.currentTarget).get("title");
              renameThread(renameTarget.id, typeof title === "string" ? title : "");
              setRenameTarget(null);
            }}
          >
            <label htmlFor="rename-thread-title" className="sr-only">
              Thread title
            </label>
            <input
              id="rename-thread-title"
              name="title"
              data-autofocus
              defaultValue={renameTarget.title}
              maxLength={80}
              required
              className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${
                isDark
                  ? "bg-neutral-950 border-neutral-800 text-gray-100 focus:border-neutral-600"
                  : "bg-gray-50 border-gray-200 text-gray-900 focus:border-gray-400"
              }`}
            />
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className={dialogButtonClass("secondary", isDark)}
              >
                Cancel
              </button>
              <button type="submit" className={dialogButtonClass("primary", isDark)}>
                Save
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleteTarget && (
        <Modal
          title="Delete thread"
          titleClassName="text-red-500"
          role="alertdialog"
          onClose={() => setDeleteTarget(null)}
        >
          <p className="text-sm leading-relaxed">
            Delete &ldquo;{deleteTarget.title}&rdquo;? This cannot be undone.
          </p>
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              data-autofocus
              onClick={() => setDeleteTarget(null)}
              className={dialogButtonClass("secondary", isDark)}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                deleteThread(deleteTarget.id);
                setDeleteTarget(null);
              }}
              className={dialogButtonClass("danger", isDark)}
            >
              Delete
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
