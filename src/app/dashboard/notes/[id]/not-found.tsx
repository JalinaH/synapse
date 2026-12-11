import Link from "next/link";
import { FileQuestion } from "lucide-react";

export default function NoteNotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <div className="text-center">
        <FileQuestion className="mx-auto mb-4 text-(--muted)" size={40} aria-hidden="true" />
        <h1 className="mb-2 text-xl font-semibold text-foreground">Note not found</h1>
        <p className="mb-6 text-(--muted)">
          This note doesn&rsquo;t exist, or it was deleted.
        </p>
        <Link
          href="/dashboard/notes"
          className="rounded-lg bg-foreground px-4 py-2 text-sm text-background transition-opacity hover:opacity-90"
        >
          Back to notes
        </Link>
      </div>
    </div>
  );
}
