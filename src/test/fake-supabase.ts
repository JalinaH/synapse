import { vi } from "vitest";

/**
 * Minimal stand-in for a Supabase client in unit tests.
 *
 * Every `from(table)` chain records its calls and resolves to whatever the
 * `onQuery` handler returns for that chain. RPCs go to `onRpc`. Tests assert
 * on `queries` and `rpc` to check what the code under test asked for.
 */

export type RecordedQuery = {
  table: string;
  /** e.g. "select", "insert", "update", "delete", or "select" by default. */
  operation: string;
  /** Payload passed to insert/update. */
  payload?: unknown;
  /** Filters and modifiers in call order, e.g. ["eq", "id", "n1"]. */
  calls: [string, ...unknown[]][];
};

export type QueryResult = {
  data?: unknown;
  error?: { message: string } | null;
  count?: number | null;
};

type Options = {
  user?: { id: string; email?: string } | null;
  onQuery?: (query: RecordedQuery) => QueryResult | undefined;
  onRpc?: (name: string, args: unknown) => QueryResult | undefined;
};

const OPERATIONS = new Set(["select", "insert", "update", "delete", "upsert"]);

export function createFakeSupabase(options: Options = {}) {
  const queries: RecordedQuery[] = [];

  function from(table: string) {
    const query: RecordedQuery = { table, operation: "select", calls: [] };
    let operationSet = false;
    queries.push(query);

    const builder: Record<string, unknown> = {};
    const chain = (name: string) =>
      (...args: unknown[]) => {
        if (OPERATIONS.has(name) && !operationSet) {
          query.operation = name;
          operationSet = true;
          if (name !== "select" && name !== "delete") query.payload = args[0];
        }
        query.calls.push([name, ...args]);
        return builder;
      };

    for (const name of [
      "select",
      "insert",
      "update",
      "delete",
      "upsert",
      "eq",
      "neq",
      "is",
      "in",
      "ilike",
      "contains",
      "order",
      "limit",
      "range",
      "single",
      "maybeSingle",
    ]) {
      builder[name] = chain(name);
    }

    builder.then = (
      resolve: (value: QueryResult) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => {
      try {
        const result = options.onQuery?.(query) ?? {};
        return Promise.resolve({
          data: result.data ?? null,
          error: result.error ?? null,
          count: result.count ?? null,
        }).then(resolve, reject);
      } catch (error) {
        return Promise.reject(error).then(resolve, reject);
      }
    };

    return builder;
  }

  const rpc = vi.fn(async (name: string, args: unknown) => {
    const result = options.onRpc?.(name, args) ?? {};
    return { data: result.data ?? null, error: result.error ?? null };
  });

  const client = {
    from: vi.fn(from),
    rpc,
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: options.user === undefined ? null : options.user },
        error: null,
      })),
    },
  };

  return { client, queries, rpc };
}

/** Finds the first recorded call with this name, e.g. getCall(q, "eq"). */
export function getCalls(query: RecordedQuery, name: string) {
  return query.calls.filter(([callName]) => callName === name);
}
