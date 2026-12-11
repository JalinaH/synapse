import { createClient } from "@/lib/supabase/server";

/**
 * The request's Supabase client and signed-in user (null when signed out).
 * Every action starts here, so auth is resolved the same way everywhere.
 */
export async function getSession() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}
