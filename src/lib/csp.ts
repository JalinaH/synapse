/**
 * Content-Security-Policy for HTML responses. A fresh nonce is generated per
 * request in the proxy; Next.js reads it from the request's CSP header and
 * attaches it to the scripts it renders. Pages must render per request for
 * this to work; the root layout reads headers() to guarantee that.
 */

type CspOptions = {
  nonce: string;
  isDev: boolean;
  supabaseUrl?: string;
};

function supabaseOrigins(supabaseUrl?: string): string[] {
  if (!supabaseUrl) return [];
  try {
    const url = new URL(supabaseUrl);
    const wsProtocol = url.protocol === "https:" ? "wss:" : "ws:";
    return [url.origin, `${wsProtocol}//${url.host}`];
  } catch {
    return [];
  }
}

export function buildContentSecurityPolicy({ nonce, isDev, supabaseUrl }: CspOptions): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // 'strict-dynamic' lets nonce'd scripts load the chunks they need.
    // React's dev overlay and Fast Refresh need eval.
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])],
    // React writes style attributes, so inline styles stay allowed.
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'", "data:"],
    // The browser Supabase client talks to the project's REST, Auth and
    // Realtime endpoints. Gemini and Stripe are only called from the server.
    "connect-src": ["'self'", ...supabaseOrigins(supabaseUrl), ...(isDev ? ["ws:"] : [])],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    // Checkout and the billing portal are reached by redirect after a form post.
    "form-action": ["'self'", "https://checkout.stripe.com", "https://billing.stripe.com"],
    "frame-ancestors": ["'none'"],
  };

  const policy = Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");

  return isDev ? policy : `${policy}; upgrade-insecure-requests`;
}

export function createNonce(): string {
  return btoa(crypto.randomUUID());
}
