import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware"; // We will create this helper below

export async function middleware(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    // Stripe webhooks carry no session, so they skip the auth middleware.
    "/((?!_next/static|_next/image|favicon.ico|api/stripe/webhook|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
