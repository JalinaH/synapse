import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { Plus, Calendar, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { getTierConfig } from "@/lib/tiers";
import { TagFilterBar } from "@/components/notes/tag-filter-bar";
import { ImportExportPanel } from "@/components/notes/import-export-panel";
import { IndexingBadge } from "@/components/notes/indexing-status";

const PAGE_SIZE = 12;

function normalizeTag(value: string) {
  return value
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-")
    .toLowerCase();
}

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

// Distinct tags via the user_note_tags RPC. Falls back to reading the tags
// column (capped at 1,000 rows by PostgREST) if the migration is not applied.
async function loadDistinctTags(supabase: ServerSupabase): Promise<string[]> {
  const { data, error } = await supabase.rpc("user_note_tags");
  if (!error && Array.isArray(data)) {
    return (data as { tag: string | null }[])
      .map((row) => row.tag || "")
      .filter(Boolean);
  }

  const { data: rows } = await supabase.from("notes").select("tags");
  return (rows || []).flatMap((row) => (row.tags as string[] | null) || []);
}

export default async function NotesLibraryPage({
  searchParams,
}: {
  searchParams?: Promise<{ tag?: string | string[]; page?: string }>;
}) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: profile } = user
    ? await supabase.from("profiles").select("tier").eq("id", user.id).single()
    : { data: null };

  const resolvedSearchParams = await searchParams;
  const tagParam = resolvedSearchParams?.tag;
  const selectedTagsRaw = Array.isArray(tagParam)
    ? tagParam
    : tagParam
      ? tagParam.split(",")
      : [];
  const selectedTags = Array.from(
    new Set(selectedTagsRaw.map((tag) => normalizeTag(tag)).filter(Boolean)),
  );

  const page = Math.max(1, parseInt(resolvedSearchParams?.page || "1", 10) || 1);
  const from = (page - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  // Total note count without downloading rows.
  const countQuery = supabase
    .from("notes")
    .select("id", { count: "exact", head: true });

  // Paginated query for the current page of notes. The embedding column is
  // deliberately not selected: it is ~15 KB per note and never shown.
  let notesQuery = supabase
    .from("notes")
    .select("id, content, tags, created_at, embedding_status, embedding_error", {
      count: "exact",
    })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (selectedTags.length > 0) {
    notesQuery = notesQuery.contains("tags", selectedTags);
  }

  const [{ count: totalCount }, { data: notes, count: filteredCount }, tagList] =
    await Promise.all([countQuery, notesQuery, loadDistinctTags(supabase)]);

  const allTags = Array.from(
    new Set(tagList.map((tag) => normalizeTag(tag)).filter(Boolean)),
  ).sort();

  const notesCount = totalCount ?? 0;
  const totalFiltered = filteredCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));
  const { notes: notesLimit } = getTierConfig(profile?.tier);
  const hasNoteLimit = Number.isFinite(notesLimit);
  const isAtLimit = hasNoteLimit && notesCount >= notesLimit;
  const notesUsageLabel = hasNoteLimit
    ? `${notesCount.toLocaleString()} of ${notesLimit.toLocaleString()} memories used`
    : `${notesCount.toLocaleString()} memories stored`;

  // Build pagination href preserving existing query params
  function pageHref(p: number) {
    const params = new URLSearchParams();
    if (selectedTags.length > 0) params.set("tag", selectedTags.join(","));
    if (p > 1) params.set("page", String(p));
    const qs = params.toString();
    return `/dashboard/notes${qs ? `?${qs}` : ""}`;
  }

  return (
    <div className="max-w-6xl mx-auto p-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-10">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            My Library
          </h1>
          <p className="text-muted mt-1">{notesUsageLabel}</p>
          {selectedTags.length > 0 && (
            <p className="text-xs text-muted mt-1">
              Showing {totalFiltered.toLocaleString()} matching notes.
            </p>
          )}
          {isAtLimit && (
            <p className="text-xs text-red-500 mt-1">
              Note limit reached. Upgrade to add more notes.
            </p>
          )}
          {allTags.length > 0 && (
            <TagFilterBar allTags={allTags} selectedTags={selectedTags} />
          )}
          <ImportExportPanel />
        </div>
        {isAtLimit ? (
          <div className="bg-surface text-muted px-4 py-2 rounded-lg flex items-center gap-2 cursor-not-allowed border border-border">
            <Plus size={18} /> Note limit reached
          </div>
        ) : (
          <Link
            href="/dashboard"
            className="bg-foreground text-background px-4 py-2 rounded-lg flex items-center gap-2 hover:opacity-90 transition"
          >
            <Plus size={18} /> New Note
          </Link>
        )}
      </div>

      {/* Grid of Notes */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {notes?.map((note) => (
          <Link
            key={note.id}
            href={`/dashboard/notes/${note.id}`}
            className="group block bg-surface border border-border rounded-2xl p-6 hover:shadow-lg hover:border-emerald-500/30 transition-all duration-200"
          >
            <div className="h-32 overflow-hidden mb-4 relative">
              {/* Fade out effect at bottom of text */}
              <div className="absolute inset-x-0 bottom-0 h-12 bg-linear-to-t from-surface to-transparent" />
              <p className="text-muted line-clamp-5 font-mono text-sm leading-relaxed">
                {note.content}
              </p>
            </div>
            {note.tags?.length > 0 && (
              <div className="mb-4 flex flex-wrap gap-2">
                {note.tags.slice(0, 4).map((tag: string) => (
                  <span
                    key={tag}
                    className="rounded-full bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-500"
                  >
                    #{tag}
                  </span>
                ))}
                {note.tags.length > 4 && (
                  <span className="text-[10px] text-muted">
                    +{note.tags.length - 4}
                  </span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <div className="flex items-center gap-2 text-xs text-muted">
                <Calendar size={12} />
                {new Date(note.created_at).toLocaleDateString()}
                <IndexingBadge
                  status={note.embedding_status}
                  error={note.embedding_error}
                />
              </div>
              <span className="text-emerald-500 opacity-0 group-hover:opacity-100 transition-opacity transform -translate-x-2.5 group-hover:translate-x-0 duration-200">
                <ArrowRight size={16} />
              </span>
            </div>
          </Link>
        ))}

        {/* Empty State */}
        {notes?.length === 0 && (
          <div className="col-span-full text-center py-20 bg-surface rounded-2xl border border-dashed border-border">
            <h3 className="text-muted font-medium">
              Your brain is empty.
            </h3>
            <p className="text-sm text-muted mb-4">
              Add your first note to start building connections.
            </p>
            <Link
              href="/dashboard"
              className="text-emerald-500 hover:underline"
            >
              Go to Dashboard
            </Link>
          </div>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 mt-10">
          {page > 1 ? (
            <Link
              href={pageHref(page - 1)}
              className="flex items-center gap-1 px-3 py-2 text-sm rounded-lg bg-surface border border-border hover:border-emerald-500/30 transition"
            >
              <ChevronLeft size={16} /> Previous
            </Link>
          ) : (
            <span className="flex items-center gap-1 px-3 py-2 text-sm rounded-lg bg-surface border border-border text-muted cursor-not-allowed opacity-50">
              <ChevronLeft size={16} /> Previous
            </span>
          )}
          <span className="text-sm text-muted px-2">
            Page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <Link
              href={pageHref(page + 1)}
              className="flex items-center gap-1 px-3 py-2 text-sm rounded-lg bg-surface border border-border hover:border-emerald-500/30 transition"
            >
              Next <ChevronRight size={16} />
            </Link>
          ) : (
            <span className="flex items-center gap-1 px-3 py-2 text-sm rounded-lg bg-surface border border-border text-muted cursor-not-allowed opacity-50">
              Next <ChevronRight size={16} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}
