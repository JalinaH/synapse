const DEFAULT_REDIRECT_PATH = "/dashboard";

/**
 * Returns a same-origin relative path that is safe to redirect to.
 *
 * Rejects anything that could send the user to another host, such as
 * `//evil.com`, `/\evil.com`, `@evil.com` (which becomes userinfo when
 * appended to an origin) or absolute URLs. Falls back to `/dashboard`.
 */
export function getSafeRedirectPath(
  next: string | null | undefined,
  fallback: string = DEFAULT_REDIRECT_PATH,
) {
  if (!next) return fallback;
  if (!next.startsWith("/")) return fallback;
  if (next.startsWith("//")) return fallback;
  if (next.includes("\\")) return fallback;
  // Control characters (tabs, newlines) are stripped by URL parsers and can
  // turn "/\t/evil.com" into "//evil.com".
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;

  try {
    const base = "http://localhost";
    const resolved = new URL(next, base);
    if (resolved.origin !== base) return fallback;
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return fallback;
  }
}
