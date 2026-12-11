import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Refreshes the Supabase session cookie and guards /dashboard. Pass
 * `requestHeaders` to forward extra headers (such as the CSP nonce) to the
 * route being rendered.
 */
export async function updateSession(
  request: NextRequest,
  requestHeaders: Headers = request.headers,
) {
  const next = () => {
    // request.cookies.set() updates request.headers; carry refreshed session
    // cookies over to the forwarded copy so server components see them.
    const cookie = request.headers.get("cookie");
    if (cookie) requestHeaders.set("cookie", cookie);
    else requestHeaders.delete("cookie");
    return NextResponse.next({ request: { headers: requestHeaders } });
  };
  let supabaseResponse = next();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = next();
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Get user session to keep auth state fresh
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Protect internal routes
  if (request.nextUrl.pathname.startsWith("/dashboard")) {
    if (!user) {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }

    // Block users with unverified emails
    if (!user.email_confirmed_at) {
      const url = request.nextUrl.clone();
      url.pathname = "/auth/verify-email";
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
