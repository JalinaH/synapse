"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getClientIp } from "@/lib/rate-limit";
import { checkAuthRateLimit } from "@/server/auth-rate-limit";
import { getSiteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import {
  firstIssue,
  formFields,
  profileSchema,
  signInSchema,
  signUpSchema,
} from "@/lib/validation";
import { getSession } from "@/server/auth";

export async function signUp(formData: FormData) {
  const ip = getClientIp(await headers());
  if (!(await checkAuthRateLimit(ip)))
    return { error: "Too many attempts. Please try again later." };

  const parsed = signUpSchema.safeParse(
    formFields(formData, ["email", "password", "firstName", "lastName"]),
  );
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { email, password, firstName, lastName } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${getSiteUrl()}/auth/callback`,
      data: { first_name: firstName, last_name: lastName },
    },
  });

  if (error) return { error: error.message };
  redirect("/auth/login?message=Check your email");
}

export async function signIn(formData: FormData) {
  const ip = getClientIp(await headers());
  if (!(await checkAuthRateLimit(ip)))
    return { error: "Too many attempts. Please try again later." };

  const parsed = signInSchema.safeParse(
    formFields(formData, ["email", "password"]),
  );
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { email, password } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: error.message };
  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/auth/login");
}

// Used directly as a <form action>, so it reports results through the URL
// (?profile=saved or ?profileError=...) instead of a return value.
export async function updateProfile(formData: FormData) {
  const profilePath = "/dashboard/profile";
  const parsed = profileSchema.safeParse(
    formFields(formData, ["firstName", "lastName"]),
  );
  if (!parsed.success) {
    redirect(
      `${profilePath}?profileError=${encodeURIComponent(firstIssue(parsed.error))}`,
    );
  }

  const { supabase, user } = await getSession();
  if (!user) redirect("/auth/login");

  const { error } = await supabase
    .from("profiles")
    .update({
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName,
    })
    .eq("id", user.id);

  if (error) {
    console.error("Profile update failed:", error.message);
    redirect(
      `${profilePath}?profileError=${encodeURIComponent("Could not save your profile. Please try again.")}`,
    );
  }

  revalidatePath(profilePath);
  redirect(`${profilePath}?profile=saved`);
}
