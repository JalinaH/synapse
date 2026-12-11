import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { drainEmbeddingQueue } from "@/server/embedding-queue";

// Scheduled worker for the embedding queue; see src/server/embedding-queue.ts.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH_SIZE = 50;

async function handle(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await drainEmbeddingQueue(createAdminClient(), BATCH_SIZE);
    return NextResponse.json(result);
  } catch (error) {
    console.error("Embedding cron failed:", error);
    return NextResponse.json({ error: "Embedding queue failed" }, { status: 500 });
  }
}

// Vercel Cron sends GET; other schedulers may POST.
export const GET = handle;
export const POST = handle;
