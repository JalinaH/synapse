const LOCAL_SITE_URL = "http://localhost:3000";

function normalize(url: string) {
  const trimmed = url.trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * The public base URL of the app, used in links sent by email.
 *
 * Never derived from request headers: the Origin header can be missing
 * (giving "null/auth/callback") or forged to point confirmation links at
 * another site. Set NEXT_PUBLIC_SITE_URL in each deployment; Vercel preview
 * deployments fall back to VERCEL_URL.
 */
export function getSiteUrl(env: Record<string, string | undefined> = process.env) {
  if (env.NEXT_PUBLIC_SITE_URL?.trim()) return normalize(env.NEXT_PUBLIC_SITE_URL);
  if (env.VERCEL_URL?.trim()) return normalize(env.VERCEL_URL);
  if (env.NODE_ENV === "production") {
    console.warn("NEXT_PUBLIC_SITE_URL is not set; email links will point to localhost.");
  }
  return LOCAL_SITE_URL;
}
