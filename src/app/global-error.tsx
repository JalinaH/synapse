"use client";

import { useReportError, type BoundaryError } from "@/lib/report-error";

export default function GlobalError({
  error,
  reset,
}: {
  error: BoundaryError;
  reset: () => void;
}) {
  useReportError(error, "global");

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "system-ui, sans-serif",
          backgroundColor: "#050505",
          color: "#f9fafb",
        }}
      >
        <div style={{ textAlign: "center", padding: "2rem" }}>
          <h1 style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>
            Something went wrong
          </h1>
          <p style={{ color: "#9ca3af", marginBottom: "1.5rem" }}>
            An unexpected error occurred. Please try again.
          </p>
          {error.digest && (
            <p
              style={{
                color: "#6b7280",
                fontFamily: "ui-monospace, monospace",
                fontSize: "0.75rem",
                marginTop: "-1rem",
                marginBottom: "1.5rem",
              }}
            >
              Error reference: {error.digest}
            </p>
          )}
          <button
            onClick={reset}
            style={{
              padding: "0.5rem 1.5rem",
              borderRadius: "0.5rem",
              border: "1px solid #374151",
              backgroundColor: "#111",
              color: "#f9fafb",
              cursor: "pointer",
              fontSize: "0.875rem",
            }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
