"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { AlertTriangle, Loader2, RotateCw } from "lucide-react";
import { retryNoteIndexing } from "@/app/actions";

export type EmbeddingStatus = "pending" | "indexed" | "failed";

function describe(status: EmbeddingStatus | null | undefined, error?: string | null) {
  if (!status || status === "indexed") return null;
  if (status === "pending" && error === "credit_limit") {
    return {
      tone: "warning" as const,
      label: "Waiting for credits",
      detail: "This note will become searchable when you have AI credits again.",
    };
  }
  if (status === "pending") {
    return {
      tone: "info" as const,
      label: "Indexing…",
      detail: "This note will appear in search and chat in a moment.",
    };
  }
  return {
    tone: "error" as const,
    label: "Not searchable",
    detail:
      error === "empty"
        ? "This note has no text to index."
        : "Indexing failed, so this note does not appear in search or chat.",
  };
}

const toneClasses = {
  info: "border-sky-500/30 bg-sky-500/10 text-sky-500",
  warning: "border-amber-500/30 bg-amber-500/10 text-amber-500",
  error: "border-red-500/30 bg-red-500/10 text-red-500",
};

/** Small pill for note cards in the library. Renders nothing when indexed. */
export function IndexingBadge({
  status,
  error,
}: {
  status?: EmbeddingStatus | null;
  error?: string | null;
}) {
  const info = describe(status, error);
  if (!info) return null;
  return (
    <span
      title={info.detail}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses[info.tone]}`}
    >
      {info.tone === "error" ? <AlertTriangle size={10} /> : null}
      {info.label}
    </span>
  );
}

/** Status line for the note page, with a retry button when indexing failed. */
export function IndexingStatus({
  noteId,
  status,
  error,
}: {
  noteId: string;
  status?: EmbeddingStatus | null;
  error?: string | null;
}) {
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const info = describe(status, error);
  if (!info) return null;

  const canRetry = status === "failed" && error !== "empty";

  return (
    <div
      role="status"
      className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${toneClasses[info.tone]}`}
    >
      <div className="flex items-center gap-2">
        {info.tone === "info" ? (
          <Loader2 size={16} className="animate-spin" />
        ) : (
          <AlertTriangle size={16} />
        )}
        <span>
          <strong className="font-semibold">{info.label}.</strong> {message || info.detail}
        </span>
      </div>
      {canRetry && (
        <button
          type="button"
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              const result = await retryNoteIndexing(noteId);
              setMessage(result?.error ?? "Retrying now.");
            })
          }
          className="inline-flex items-center gap-1.5 rounded-lg border border-current px-3 py-1 text-xs font-semibold disabled:opacity-60"
        >
          <RotateCw size={12} className={isPending ? "animate-spin" : ""} />
          Retry indexing
        </button>
      )}
      {status === "pending" && error === "credit_limit" && (
        <Link
          href="/dashboard/subscribe"
          className="text-xs font-semibold underline underline-offset-2"
        >
          View plans
        </Link>
      )}
    </div>
  );
}
