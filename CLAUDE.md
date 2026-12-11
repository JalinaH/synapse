# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Synapse is a full-stack AI-powered knowledge management app built with Next.js 16, React 19, Supabase (PostgreSQL + Auth + RLS), and Google Gemini (chat & embeddings). Users create notes, generate vector embeddings, and query their knowledge base through hybrid (vector + full-text) search and a streaming chat that cites the notes it used.

## Commands

```bash
pnpm install --frozen-lockfile  # Install dependencies (pnpm and Node 22 are pinned in package.json)
pnpm dev                        # Start dev server (localhost:3000)
pnpm build                      # Production build (standalone output)
pnpm start                      # Serve production build
pnpm lint                       # ESLint (flat config, Next.js core-web-vitals + TypeScript rules)
pnpm test                       # Vitest: unit, action and route tests (*.test.ts, *.test.tsx with jsdom)
pnpm test:db                    # Migrations + pgTAP tests on PGlite (no Docker)
pnpm test:e2e                   # Playwright smoke tests
```

CI (`.github/workflows/ci.yml`) runs lint, unit tests, database tests, build and the Playwright smoke tests on pushes to main/test/dev and on PRs.

## Architecture

### Routing (Next.js App Router)

```
/                       Landing page
/auth/login, /register  Auth
/auth/callback          Email confirmation (validates the `next` redirect)
/dashboard              Protected layout; all sub-routes require auth
  /notes                Notes library with tag filtering
  /notes/[id]           Note editor, backlinks, related notes
  /chat                 Chat (threads stored in Postgres, answers streamed)
  /profile, /settings, /subscribe
/api/chat               POST: streaming chat (NDJSON)
/api/cron/embeddings    Scheduled embedding worker (CRON_SECRET)
/api/stripe/webhook     Stripe webhook (sets tier with the service role)
```

### Layout

- **`src/app/actions/`**: server actions, one "use server" module per area (`notes`, `chat`, `chat-threads`, `import-export`, `auth`, `billing`). They validate input (Zod, `src/lib/validation.ts`) and delegate. `index.ts` re-exports them, so import from `@/app/actions`.
- **`src/server/`**: server-only logic. `ai/gemini.ts` (client, `embedText`/`embedTexts` with task types, `generateAnswer`/`generateAnswerStream`), `ai/prompts.ts`, `chat.ts` (`runChat`, shared by the action and `/api/chat`), `chat-threads.ts`, `credits.ts`, `embedding-queue.ts`, `retrieval.ts`, `auth.ts` (`getSession`).
- **`src/proxy.ts`**: Next 16 proxy (formerly middleware). Refreshes the Supabase session, guards `/dashboard`, and sets a per-request CSP nonce. Static security headers are in `next.config.mjs`.
- **`src/lib/supabase/`**: client factories (`server.ts`, `client.ts`, `admin.ts` for the service role) bound to `database.types.ts`. The types are hand-written to match the migrations (or regenerate with `supabase gen types typescript --local`); update them with every migration.
- **`supabase/migrations/`**: schema changes, applied in filename order. `supabase/tests/database/*.sql` are pgTAP tests; `20261208000000_base_schema.sql` holds the base `notes`/`profiles` tables, their RLS and the sign-up profile trigger. `supabase/tests/base-schema.stub.sql` stands in for the Supabase platform (roles, `auth` schema) when tests run on PGlite.

### Data flow

1. **Auth**: Supabase Auth (email/password). RLS scopes every table to `auth.uid()`. Clients can only update `first_name`/`last_name` on `profiles`; billing columns are revoked.
2. **Notes**: saved with `embedding_status = 'pending'`. The embedding queue claims notes with a lease (`claim_pending_embeddings`), splits them into chunks (`src/lib/chunking.ts`), embeds them (`RETRIEVAL_DOCUMENT`) and stores them with `store_note_embeddings` into `note_chunks`. `notes.embedding` holds the mean vector. The queue is drained right after a request (`after()`, user session) and on a schedule by `/api/cron/embeddings` (service role; daily via `vercel.json`).
3. **Links**: `[[note-id]]` in content. A trigger keeps `note_links` in sync for backlinks. Link markup is stripped before embedding and before notes reach the model (`src/lib/note-links.ts`).
4. **Chat**: `POST /api/chat` → history from `chat_messages` → question embedded (`RETRIEVAL_QUERY`) → `match_note_chunks` (vector + full-text, reciprocal rank fusion) → numbered context → Gemini streams the answer → only the notes cited as `[n]` are returned as sources → both turns saved.
5. **Credits**: charged only through the `consume_credits` RPC (atomic, append-only `credit_ledger`) and refunded with `refund_credits` when the work fails. The cron worker uses the service-role variants `consume_credits_for`/`refund_credits_for`. Limits per tier: Free 1K, Pro 5K, Ultra 10K per rolling 30 days; indexing costs 1 credit per note, chat 1 per question.
6. **Billing**: Stripe Checkout and customer portal (`src/app/actions/billing.ts`); the webhook re-reads the subscription and sets `tier` with the service role.
7. **Rate limits**: per user via the `check_rate_limit` RPC; sign-in/sign-up per IP via `check_ip_rate_limit` (service role, HMAC of the IP; `src/server/auth-rate-limit.ts`). Both are shared across instances, with an in-memory fallback.

### Conventions

- **Package manager**: pnpm (pinned via `packageManager`); Node 22.
- **Path alias**: `@/*` maps to `./src/*`.
- **Styling**: Tailwind CSS v4 with CSS variables for theming (light/dark via `data-theme`). Global CSS at `src/app/globals.css`.
- **Server actions**: thin; validate with Zod, get the user with `getSession()`, return `{ error }` with a user-safe message (`toUserMessage`, `UserFacingError`) and log details server-side.
- **Database changes**: add a migration, update `database.types.ts`, add pgTAP tests, run `pnpm test:db`.
- **Dialogs**: use `src/components/ui/modal.tsx` (focus trap, Escape, labelled).
- **React Compiler**: enabled (`next.config.mjs`). Don't read refs during render.
- **TypeScript**: strict mode. Module resolution: `bundler`.
- **Icons**: Lucide React.

## Workflow for Features and Bug Fixes

When implementing a feature or fixing a bug, follow this workflow:

1. **Pull latest**: Fetch and pull latest changes into the local `dev` branch.
2. **Branch**: Create a new branch from `dev` (e.g., `feat/short-description` or `fix/short-description`).
3. **Implement**: Make the code changes.
4. **Test**: Write tests if appropriate. Run `pnpm test`, `pnpm test:db` (for SQL changes) and `pnpm lint` to verify nothing is broken.
5. **Commit & Push**: If everything passes, commit and push the branch.
6. **PR**: Create a pull request targeting the `dev` branch.

### Environment Variables

See `.env.example` for the full list. Key ones:

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Supabase project (public, RLS-protected; inlined at build time)
- `NEXT_PUBLIC_SITE_URL`: public base URL for email and Stripe redirect links
- `GEMINI_API_KEY`: Google Gemini API key (server-only)
- `GEMINI_EMBEDDING_MODEL`, `GEMINI_CHAT_MODEL`: optional model overrides
- `SUPABASE_SERVICE_ROLE_KEY`: server-only; Stripe webhook, embedding cron and the shared per-IP auth limit
- `CRON_SECRET`: protects `/api/cron/embeddings`
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_ULTRA`: billing
