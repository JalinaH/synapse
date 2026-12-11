"use client";

import Link from "next/link";
import { useReportError, type BoundaryError } from "@/lib/report-error";

export default function DashboardError({
  error,
  reset,
}: {
  error: BoundaryError;
  reset: () => void;
}) {
  useReportError(error, "dashboard");

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <div className="text-center">
        <h1 className="mb-2 text-xl font-semibold">Something went wrong</h1>
        <p className="mb-6 text-gray-500 dark:text-gray-400">
          There was a problem loading this page. Please try again.
        </p>
        {error.digest && (
          <p className="-mt-4 mb-6 font-mono text-xs text-gray-500 dark:text-gray-400">
            Error reference: {error.digest}
          </p>
        )}
        <div className="flex items-center justify-center gap-3">
          <button
            onClick={reset}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm transition-colors hover:bg-gray-100 dark:border-gray-700 dark:hover:bg-gray-800"
          >
            Try again
          </button>
          <Link
            href="/dashboard"
            className="rounded-lg bg-black px-4 py-2 text-sm text-white transition-colors hover:bg-gray-800 dark:bg-white dark:text-black dark:hover:bg-gray-200"
          >
            Back to dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
