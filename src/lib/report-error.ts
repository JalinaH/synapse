import { useEffect } from "react";

export type BoundaryError = Error & { digest?: string };

// Single place where client-side render errors are reported. Today that is the
// browser console; an error-monitoring SDK (roadmap P4) would hook in here.
export function reportError(error: BoundaryError, boundary: string) {
  console.error(`[${boundary}]`, error.digest ? `digest=${error.digest}` : "", error);
}

// For error.tsx / global-error.tsx: report once per distinct error.
export function useReportError(error: BoundaryError, boundary: string) {
  useEffect(() => {
    reportError(error, boundary);
  }, [error, boundary]);
}
