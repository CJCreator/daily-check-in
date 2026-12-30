/* Shared in-memory Supabase stand-in for the job and approval tests. */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Row = Record<string, any>;
type Failure = { message: string };
type Result = { data: unknown; error: Failure | null };

/** Wraps a fake client so every select on `table` resolves { data: null, error }. */
export function failReads<T>(client: T, table: string): T {
  const broken: any = new Proxy(
    {},
    {
      get: (_t, key) =>
        key === "then"
          ? (ok: (v: unknown) => unknown) =>
              ok({ data: null, error: { message: "boom" } })
          : () => broken,
    },
  );
  const real = client as any;
  return new Proxy(real, {
    get(target, key) {
      if (key !== "from") return target[key];
      return (name: string) => {
        const query = target.from(name);
        if (name !== table) return query;
        return new Proxy(query, {
          get(q, k) {
            if (k === "select") return () => broken;
            const value = q[k];
            return typeof value === "function" ? value.bind(q) : value;
          },
        });
      };
    },
  }) as T;
}

/**
 * An in-memory stand-in for the Supabase client: equality, `in` and range filters, inserts,
 * updates and deletes. `failInsert` names tables whose inserts return an error.
 */
export function fakeDb(
  seed: Record<string, Row[]>,
  options: {
    failInsert?: string[];
    /** Returns true for a row whose update should fail, leaving it unchanged. */
    failUpdate?: (table: string, row: Row) => boolean;
    rpc?: (args: Row) => Result | Promise<Result>;
  } = {},
) {
  const tables: Record<string, Row[]> = { ...seed };
  const rpcCalls: { name: string; args: Row }[] = [];
  const rowsOf = (name: string) => (tables[name] ??= []);

  function query(table: string) {
    const rows = rowsOf(table);
    const filters: ((r: Row) => boolean)[] = [];
    let mode: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row[] = [];
    let patch: Row = {};
    let limitTo = Number.POSITIVE_INFINITY;
    let rangeFrom = 0;
    let rangeTo = Number.POSITIVE_INFINITY;

    const matched = () => rows.filter((r) => filters.every((keep) => keep(r)));

    async function run(): Promise<Result> {
      if (mode === "insert") {
        if (options.failInsert?.includes(table)) {
          return { data: null, error: { message: "insert failed" } };
        }
        rows.push(...payload);
        return { data: payload, error: null };
      }
      if (mode === "update") {
        const hit = matched();
        const failUpdate = options.failUpdate;
        if (failUpdate && hit.some((r) => failUpdate(table, r))) {
          return { data: null, error: { message: "update failed" } };
        }
        for (const r of hit) Object.assign(r, patch);
        return { data: hit, error: null };
      }
      if (mode === "delete") {
        for (const r of matched()) rows.splice(rows.indexOf(r), 1);
        return { data: null, error: null };
      }
      const hit = matched()
        .slice(rangeFrom, rangeTo + 1)
        .slice(0, limitTo);
      return { data: hit, error: null };
    }

    const q: any = {
      select: () => q,
      eq: (column: string, value: unknown) => {
        filters.push((r) => r[column] === value);
        return q;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((r) => values.includes(r[column]));
        return q;
      },
      is: (column: string, value: unknown) => {
        filters.push((r) => r[column] === value);
        return q;
      },
      like: (column: string, pattern: string) => {
        const suffix = pattern.replace(/^%/, "");
        filters.push((r) => String(r[column] ?? "").endsWith(suffix));
        return q;
      },
      lt: (column: string, value: unknown) => {
        filters.push((r) => String(r[column]) < String(value));
        return q;
      },
      lte: (column: string, value: unknown) => {
        filters.push((r) => String(r[column]) <= String(value));
        return q;
      },
      gte: (column: string, value: unknown) => {
        filters.push((r) => String(r[column]) >= String(value));
        return q;
      },
      not: (column: string, op: string, value: unknown) => {
        if (op === "is" && value === null) {
          filters.push((r) => r[column] !== null && r[column] !== undefined);
        }
        return q;
      },
      order: () => q,
      limit: (n: number) => {
        limitTo = n;
        return q;
      },
      range: (from: number, to: number) => {
        rangeFrom = from;
        rangeTo = to;
        return q;
      },
      maybeSingle: async () => {
        const result = await run();
        const rowsOut = result.data as Row[] | null;
        return {
          data: rowsOut ? (rowsOut[0] ?? null) : null,
          error: result.error,
        };
      },
      insert: (p: Row | Row[]) => {
        mode = "insert";
        payload = Array.isArray(p) ? p : [p];
        return q;
      },
      upsert: (p: Row | Row[], o?: { onConflict?: string }) => {
        const keys = (o?.onConflict ?? "id").split(",");
        mode = "insert";
        payload = (Array.isArray(p) ? p : [p]).filter(
          (n) => !rows.some((r) => keys.every((k) => r[k] === n[k])),
        );
        return q;
      },
      update: (p: Row) => {
        mode = "update";
        patch = p;
        return q;
      },
      delete: () => {
        mode = "delete";
        return q;
      },
      then: (
        resolve: (v: Result) => unknown,
        reject: (e: unknown) => unknown,
      ) => run().then(resolve, reject),
    };
    return q;
  }

  const client = {
    from: (table: string) => query(table),
    rpc: async (name: string, args: Row) => {
      rpcCalls.push({ name, args });
      return options.rpc
        ? options.rpc(args)
        : { data: { ...NOTHING_MOVED }, error: null };
    },
  };
  return { client, tables, rpcCalls };
}

/** What transition_request returns when a timeout moves nothing. */
export const NOTHING_MOVED = {
  status: "pending",
  visible_status: "applied",
  stage_order_completed: null,
  next_stage_order: null,
  skipped_stage_orders: [],
  needs_review: false,
  owner_employee_id: "emp-req",
  approver_role_of_next_stage: null,
  notify_admin: false,
};
