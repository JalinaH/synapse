# Synapse

Synapse is a second-brain web app for capturing ideas, turning them into searchable vectors, and chatting with your personal knowledge base.

## What It Does

Synapse combines note-taking, semantic retrieval, and AI chat so you can recall and synthesize ideas quickly.

Key capabilities:

- Create, edit, tag, and delete notes with embedding generation.
- Semantic search over your notes using vector similarity.
- AI chat grounded in your stored notes, with source-aware responses.
- Note import/export in JSON, CSV, and Markdown.
- Supabase auth with protected dashboard routes.
- Tier-based usage controls (credits, note limits, character limits).
- Light and dark themes with persisted preference.

## Tech Stack

- Next.js 16 + React 19
- TypeScript
- Tailwind CSS v4
- Supabase (Auth + Postgres + RLS)
- Google Gemini via `@google/genai`
- Lucide icons and `react-markdown`

## Requirements

- Node.js 22 (pinned in `package.json` `engines`; CI and Docker use the same)
- pnpm 10 (pinned in `packageManager`; run `corepack enable` to get the exact version)
- A Supabase project
- A Gemini API key

## Quick Start

1. Install dependencies.

```bash
pnpm install
```

2. Copy the example env file and fill in your keys.

```bash
cp .env.example .env.local
```

3. Start the dev server.

```bash
pnpm dev
```

4. Open http://localhost:3000.

## Environment Variables

| Variable                        | Required | Description                                                   |
| ------------------------------- | -------- | ------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`      | Yes      | Supabase project URL.                                         |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes      | Supabase anon public key.                                     |
| `GEMINI_API_KEY`                | Yes      | API key used for chat and embeddings.                         |
| `GEMINI_EMBEDDING_MODEL`        | No       | Embedding model override. Defaults to `gemini-embedding-001`. |
| `GEMINI_CHAT_MODEL`             | No       | Chat model override. Defaults to `gemini-2.5-flash`.          |
| `NEXT_PUBLIC_SITE_URL`          | Yes (production) | Public base URL used in confirmation-email links, e.g. `https://synapse.example.com`. Falls back to `VERCEL_URL`, then `http://localhost:3000`. |
| `STRIPE_SECRET_KEY`             | For billing | Stripe secret key (`sk_test_…` in test mode).              |
| `STRIPE_WEBHOOK_SECRET`         | For billing | Signing secret of the webhook endpoint (`whsec_…`).        |
| `STRIPE_PRICE_PRO`              | For billing | Stripe price id of the monthly Pro plan.                   |
| `STRIPE_PRICE_ULTRA`            | For billing | Stripe price id of the monthly Ultra plan.                 |
| `SUPABASE_SERVICE_ROLE_KEY`     | For billing, the embedding worker and shared login limits | Server-only key used by the Stripe webhook, `/api/cron/embeddings` and the per-IP sign-in/sign-up limit (without it that limit is per server instance). Never expose it to the browser. |
| `CRON_SECRET`                   | For the embedding worker | Shared secret for `/api/cron/embeddings`. Vercel Cron sends it automatically; other schedulers must send `Authorization: Bearer <CRON_SECRET>`. The endpoint returns 401 while it is unset. |

## Billing (Stripe)

Billing stays disabled (the subscribe button is greyed out) until all five billing variables are set.

1. In Stripe, create two recurring monthly prices for Pro and Ultra and put their ids in `STRIPE_PRICE_PRO` and `STRIPE_PRICE_ULTRA`. The prices shown on the subscribe page are display text only; Stripe charges the price on the price id.
2. Enable the [customer portal](https://dashboard.stripe.com/test/settings/billing/portal) and allow plan switching between the two prices and cancellation.
3. Add a webhook endpoint at `https://<your-site>/api/stripe/webhook` for these events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.
4. Apply `supabase/migrations/20261210000300_stripe_billing.sql`.

For local testing, forward events with the Stripe CLI:

```bash
stripe listen --forward-to localhost:3000/api/stripe/webhook
```

The webhook is the only thing that changes a user's `tier`. It re-reads the subscription from Stripe on every event, so out-of-order deliveries are safe.

## Expected Supabase Schema

Synapse expects these database objects:

- `notes` table with: `id`, `user_id`, `content`, `embedding` (vector 768), `tags` (text[]), `created_at`.
- `profiles` table with: `id`, `first_name`, `last_name`, `email`, `tier`, `credits_used`, `billing_start_date`.
- `match_notes` RPC with params `query_embedding`, `match_threshold`, `match_count`, returning `id`, `content`, `similarity`.
- RLS policies on `notes` and `profiles` that scope reads/writes to `auth.uid()`.

## Credit Tiers

| Tier  | Monthly Credits | Note Limit | Max Characters Per Note |
| ----- | --------------- | ---------- | ----------------------- |
| Free  | 1,000           | 50         | 1,000                   |
| Pro   | 5,000           | 250        | 20,000                  |
| Ultra | 10,000          | Unlimited  | 100,000                 |

Credits are consumed by embedding generation and chat operations. Usage resets based on `billing_start_date`.

## Available Scripts

- `pnpm dev` - Run the development server.
- `pnpm build` - Build for production.
- `pnpm start` - Start the production server.
- `pnpm lint` - Run ESLint.
- `pnpm test` - Unit and action tests (Vitest).
- `pnpm test:db` - Apply the migrations and run the pgTAP tests on PGlite (no Docker needed).

## Retrieval

Notes are split into overlapping chunks of about 1,800 characters (`src/lib/chunking.ts`). Each chunk gets a Gemini embedding (task type `RETRIEVAL_DOCUMENT`) and a Postgres full-text vector, stored in `note_chunks`. Indexing a note costs one credit, however many chunks it has.

Questions are embedded with `RETRIEVAL_QUERY`. `match_note_chunks` merges the vector and full-text rankings with reciprocal rank fusion, so exact terms and names are found even when the embedding misses them. The model sees the results as a numbered list, cites them as `[n]`, and only the notes it cited are shown as sources.


New and edited notes are saved with `embedding_status = 'pending'` and embedded in the background:

- Right after the request, using the user's own session (usually within seconds).
- By `/api/cron/embeddings`, using the service role. This catches notes whose request-time worker was cut off, for example when a serverless function was frozen. `vercel.json` runs it daily, because Vercel's Hobby plan allows only daily crons. On Vercel Pro, change the schedule to `*/5 * * * *`; anywhere else, use the `pg_cron` example below.

Both workers claim notes through `claim_pending_embeddings`, which leases each note so it is never embedded twice. Off Vercel, call the endpoint from any scheduler, for example `pg_cron` with `pg_net`:

```sql
select cron.schedule('synapse-embeddings', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://synapse.example.com/api/cron/embeddings',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
  )
$$);
```

## Docker

The multi-stage `Dockerfile` builds Next.js in standalone mode, so the final image holds only `server.js`, the traced dependencies and static assets.

`NEXT_PUBLIC_*` values are inlined into the browser bundle at build time, so pass them as build args:

```bash
docker build -t synapse \
	--build-arg NEXT_PUBLIC_SUPABASE_URL=your_supabase_url \
	--build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key \
	--build-arg NEXT_PUBLIC_SITE_URL=https://synapse.example.com \
	.
```

Server-only secrets go in at run time:

```bash
docker run --rm -p 3000:3000 \
	-e GEMINI_API_KEY=your_gemini_api_key \
	synapse
```

Add the Stripe and `SUPABASE_SERVICE_ROLE_KEY` variables with `-e` if billing is enabled.

## Project Structure

- `src/app` - App routes and layouts. `src/app/actions/` holds the server actions, one module per area (notes, chat, import/export, auth, billing).
- `src/server` - Server-only logic the actions delegate to: Gemini client and prompts, credits, the embedding queue, retrieval.
- `src/components` - Reusable UI and note/chat components.
- `src/lib` - Shared helpers, validation, tier config, Supabase clients and schema types (`src/lib/supabase/database.types.ts`).
- `src/types` - Shared TypeScript types.
- `public` - Static assets.

## Notes

- Chat threads are stored in Postgres (`chat_threads`, `chat_messages`). Threads left in a browser's localStorage by older versions are uploaded once, the first time the chat page opens.
- Chat answers stream from `POST /api/chat` as newline-delimited JSON (`src/lib/chat-stream.ts`). The model's history is read from the database, not sent by the browser.
- Production deployments should run with strict Supabase RLS policies enabled.
