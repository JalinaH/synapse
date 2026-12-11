import { beforeEach, describe, expect, it, vi } from "vitest";

// A query builder whose terminal calls resolve with the configured note row.
let noteRow: unknown = null;
function builder() {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "limit", "neq"]) q[m] = () => q;
  q.single = () => Promise.resolve({ data: { tier: "free" } });
  q.maybeSingle = () => Promise.resolve({ data: noteRow });
  q.then = (resolve: (v: unknown) => unknown) => resolve({ data: [] });
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => builder(),
    rpc: async () => ({ data: [] }),
  }),
}));

const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({
  notFound: () => notFound(),
  redirect: vi.fn(),
}));

const { default: NotePage } = await import("@/app/dashboard/notes/[id]/page");

describe("note page", () => {
  beforeEach(() => {
    notFound.mockClear();
  });

  it("responds with notFound() when the note does not exist (B12)", async () => {
    noteRow = null;
    await expect(
      NotePage({ params: Promise.resolve({ id: "missing" }) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalledOnce();
  });
});
