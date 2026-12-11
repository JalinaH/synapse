// @vitest-environment jsdom
import "@/test/dom-polyfills";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@/components/theme-provider";

const updateNote = vi.fn();
vi.mock("@/app/actions", () => ({
  updateNote: (...args: unknown[]) => updateNote(...args),
  deleteNote: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
// Link autocomplete loads candidate notes on mount.
vi.mock("@/lib/supabase/client", () => {
  const query = {
    select: () => query,
    order: () => query,
    limit: () => Promise.resolve({ data: [] }),
  };
  return { createClient: () => ({ from: () => query }) };
});

const { NoteEditor } = await import("@/components/notes/note-editor");

afterEach(() => {
  cleanup();
  updateNote.mockReset();
});

function renderEditor() {
  render(
    <ThemeProvider>
      <NoteEditor
        note={{ id: "n1", content: "hello", created_at: "2026-12-01T00:00:00Z", tags: [] }}
        maxChars={1000}
      />
    </ThemeProvider>,
  );
}

describe("NoteEditor save", () => {
  it("re-enables Save and shows an error when the request throws (B10)", async () => {
    updateNote.mockRejectedValue(new Error("network down"));
    const user = userEvent.setup();
    renderEditor();

    await user.click(screen.getByRole("button", { name: /edit note/i }));
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText(/check your connection/i)).toBeTruthy();
    const save = screen.getByRole("button", { name: /save changes/i });
    expect((save as HTMLButtonElement).disabled).toBe(false);
  });

  it("leaves edit mode after a successful save", async () => {
    updateNote.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    renderEditor();

    await user.click(screen.getByRole("button", { name: /edit note/i }));
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText("Note updated.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /edit note/i })).toBeTruthy();
  });
});
