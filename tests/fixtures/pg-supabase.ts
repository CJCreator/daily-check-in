/**
 * The slice of the Supabase client the payroll server Cores use, run against a real Postgres. It
 * lets a test drive the actual server functions through the actual triggers, constraints and
 * database functions. Each call is its own committed transaction under the requested role, as with
 * PostgREST. Storage is kept in memory.
 *
 * Rows are read back as JSON, so dates, numbers and jsonb have the same shapes PostgREST returns.
 * Of the embedded (joined) selects only the many-to-one form `alias:table(columns)` is supported.
 */
import type postgres from "postgres";

export type PgRole = "service_role" | "authenticated";

export type PgStorage = Map<string, Uint8Array>;

type Result = {
  data: any;
  error: { code: string; message: string; details?: string } | null;
  count?: number | null;
};

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name))
    throw new Error(`pg-supabase: unsupported identifier "${name}"`);
  return `"${name}"`;
};

const EMBED = /([a-z_]+):([a-z_]+)\(([^()]*)\)/g;

/** Turns each `alias:table(columns)` into a subquery along the foreign key to that table. */
async function selectList(tx: any, table: string, columns: string) {
  const embeds = [...columns.matchAll(EMBED)];
  const plain = columns.replace(EMBED, "").replace(/(,\s*)+(?=,|$)/g, "");
  if (/[(:!]/.test(plain))
    throw new Error(`pg-supabase: unsupported select "${columns}"`);
  const list = [columnList(plain)];
  for (const [, alias = "", target = "", cols = ""] of embeds) {
    const [fk] = await tx`
      SELECT a.attname AS from_column, f.attname AS to_column
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        JOIN pg_attribute f ON f.attrelid = c.confrelid AND f.attnum = c.confkey[1]
       WHERE c.contype = 'f'
         AND c.conrelid = ${`public.${table}`}::regclass
         AND c.confrelid = ${`public.${target}`}::regclass
       LIMIT 1`;
    if (!fk)
      throw new Error(`pg-supabase: no foreign key ${table} -> ${target}`);
    list.push(
      `(SELECT row_to_json(e) FROM (SELECT ${columnList(cols)} FROM public.${ident(target)}
         WHERE ${ident(fk.to_column)} = base.${ident(fk.from_column)}) e) AS ${ident(alias)}`,
    );
  }
  return list.join(", ");
}

const columnList = (columns: string) =>
  columns.trim() === "*"
    ? "*"
    : columns
        .split(",")
        .map((c) => ident(c.trim()))
        .join(", ");

const OPERATORS: Record<string, string> = {
  eq: "=",
  neq: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  like: "LIKE",
  ilike: "ILIKE",
};

type Filter =
  | { kind: "compare"; column: string; op: string; value: unknown }
  | { kind: "in"; column: string; values: unknown[]; negate: boolean }
  | { kind: "is"; column: string; value: unknown; negate: boolean }
  | { kind: "or"; parts: Filter[] }
  | { kind: "and"; parts: Filter[] };

/**
 * Filter values are sent as text and typed by the column itself. Letting the driver pick the type
 * would re-encode them (the string "true" becomes false, and timestamps lose microseconds).
 */
function toSql(table: string, filter: Filter, params: unknown[]): string {
  const bind = (column: string, value: unknown) => {
    if (value === null) return "NULL";
    params.push(String(value));
    return `(json_populate_record(NULL::public.${ident(table)}, json_build_object('${column}', $${params.length}::text))).${ident(column)}`;
  };
  switch (filter.kind) {
    case "compare":
      return `${ident(filter.column)} ${filter.op} ${bind(filter.column, filter.value)}`;
    case "in": {
      if (filter.values.length === 0) return filter.negate ? "true" : "false";
      const list = filter.values.map((v) => bind(filter.column, v)).join(", ");
      return `${ident(filter.column)} ${filter.negate ? "NOT IN" : "IN"} (${list})`;
    }
    case "is": {
      const word =
        filter.value === null
          ? "NULL"
          : filter.value === true
            ? "TRUE"
            : "FALSE";
      return `${ident(filter.column)} IS ${filter.negate ? "NOT " : ""}${word}`;
    }
    case "or":
    case "and":
      return `(${filter.parts.map((p) => toSql(table, p, params)).join(filter.kind === "or" ? " OR " : " AND ")})`;
  }
}

/** Splits on the commas that are not inside brackets. */
function splitTopLevel(expression: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < expression.length; i++) {
    if (expression[i] === "(") depth++;
    else if (expression[i] === ")") depth--;
    else if (expression[i] === "," && depth === 0) {
      parts.push(expression.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(expression.slice(start));
  return parts;
}

function parseOr(expression: string): Filter {
  return {
    kind: "or",
    parts: splitTopLevel(expression).map((part): Filter => {
      if (part.startsWith("and("))
        return {
          kind: "and",
          parts: splitTopLevel(part.slice(4, -1)).map(
            (p) => (parseOr(p) as Extract<Filter, { kind: "or" }>).parts[0]!,
          ),
        };
      const [column = "", op = "", ...rest] = part.split(".");
      const value = rest.join(".");
      if (op === "in")
        return {
          kind: "in",
          column,
          values: value.slice(1, -1).split(","),
          negate: false,
        };
      if (op === "is")
        return {
          kind: "is",
          column,
          value: value === "null" ? null : value === "true",
          negate: false,
        };
      const sqlOp = OPERATORS[op];
      if (!sqlOp) throw new Error(`pg-supabase: unsupported or() "${part}"`);
      return { kind: "compare", column, op: sqlOp, value };
    }),
  };
}

export function pgSupabase(
  sql: postgres.Sql,
  options: { role: PgRole; userId?: string; storage?: PgStorage },
) {
  const { role, userId, storage = new Map() } = options;

  async function run<T>(work: (tx: any) => Promise<T>): Promise<T> {
    return (await sql.begin(async (tx: any) => {
      const claims = JSON.stringify({ sub: userId, role, aal: "aal2" });
      await tx`SELECT set_config('request.jwt.claims', ${claims}, true)`;
      await tx`SELECT set_config('request.jwt.claim.sub', ${userId ?? ""}, true)`;
      await tx.unsafe(`SET LOCAL ROLE ${role}`);
      return work(tx);
    })) as T;
  }

  const failure = (e: any): Result => ({
    data: null,
    count: null,
    error: {
      code: String(e?.code ?? ""),
      message: String(e?.message ?? e),
      details: e?.detail,
    },
  });

  function from(table: string) {
    const filters: Filter[] = [];
    const order: string[] = [];
    let action: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let columns = "*";
    let returning = false;
    let payload: Record<string, unknown>[] = [];
    let conflict = "id";
    let limit: number | null = null;
    let offset = 0;
    let single: "one" | "maybe" | null = null;
    let wantCount = false;
    let headOnly = false;

    const where = (params: unknown[]) =>
      filters.length
        ? ` WHERE ${filters.map((f) => toSql(table, f, params)).join(" AND ")}`
        : "";

    async function rows(tx: any): Promise<any[]> {
      const target = `public.${ident(table)}`;
      const params: unknown[] = [];
      const wrap = async (statement: string) => {
        const [row] = await tx.unsafe(
          `WITH t AS (${statement}) SELECT coalesce(json_agg(t), '[]'::json)::text AS rows FROM t`,
          params,
        );
        return JSON.parse(row.rows) as any[];
      };

      if (action === "select") {
        let text = `SELECT ${await selectList(tx, table, columns)} FROM ${target} AS base${where(params)}`;
        if (order.length) text += ` ORDER BY ${order.join(", ")}`;
        if (limit !== null) text += ` LIMIT ${Number(limit)}`;
        if (offset) text += ` OFFSET ${Number(offset)}`;
        const [row] = await tx.unsafe(
          `SELECT coalesce(json_agg(t), '[]'::json)::text AS rows FROM (${text}) t`,
          params,
        );
        return JSON.parse(row.rows);
      }

      if (action === "delete")
        return wrap(
          `DELETE FROM ${target}${where(params)} RETURNING ${columnList(columns)}`,
        );

      if (payload.length === 0) return [];
      const keys = [...new Set(payload.flatMap((r) => Object.keys(r)))].filter(
        (k) => payload.some((r) => r[k] !== undefined),
      );
      const names = keys.map(ident).join(", ");

      if (action === "update") {
        params.push(JSON.stringify(payload[0]));
        const source = `SELECT ${names} FROM json_populate_record(NULL::${target}, $1::text::json)`;
        return wrap(
          `UPDATE ${target} SET (${names}) = ROW(${keys
            .map((k) => `(SELECT ${ident(k)} FROM (${source}) s)`)
            .join(", ")})${where(params)} RETURNING ${columnList(columns)}`,
        );
      }

      params.push(JSON.stringify(payload));
      let text = `INSERT INTO ${target} (${names}) SELECT ${names} FROM json_populate_recordset(NULL::${target}, $1::text::json)`;
      if (action === "upsert") {
        const targetKeys = conflict.split(",").map((c) => c.trim());
        const set = keys
          .filter((k) => !targetKeys.includes(k))
          .map((k) => `${ident(k)} = excluded.${ident(k)}`);
        text += ` ON CONFLICT (${targetKeys.map(ident).join(", ")}) ${
          set.length ? `DO UPDATE SET ${set.join(", ")}` : "DO NOTHING"
        }`;
      }
      return wrap(`${text} RETURNING ${columnList(columns)}`);
    }

    async function execute(): Promise<Result> {
      try {
        return await run(async (tx) => {
          if (headOnly) {
            const params: unknown[] = [];
            const [row] = await tx.unsafe(
              `SELECT count(*)::int AS n FROM public.${ident(table)}${where(params)}`,
              params,
            );
            return { data: null, error: null, count: row.n as number };
          }
          const out = await rows(tx);
          if (single) {
            if (out.length > 1 || (single === "one" && out.length === 0))
              return failure({
                code: "PGRST116",
                message: "expected one row",
              });
            return { data: out[0] ?? null, error: null };
          }
          return {
            data: action === "select" || returning ? out : null,
            error: null,
            count: wantCount ? out.length : null,
          };
        });
      } catch (e) {
        return failure(e);
      }
    }

    const compare = (op: string) => (column: string, value: unknown) => {
      filters.push({
        kind: "compare",
        column,
        op: OPERATORS[op] as string,
        value,
      });
      return builder;
    };

    const builder: any = {
      select(cols = "*", opts?: { count?: string; head?: boolean }) {
        columns = cols;
        if (action !== "select") returning = true;
        wantCount = !!opts?.count;
        headOnly = !!opts?.head;
        return builder;
      },
      insert(value: any) {
        action = "insert";
        payload = Array.isArray(value) ? value : [value];
        return builder;
      },
      upsert(value: any, opts?: { onConflict?: string }) {
        action = "upsert";
        payload = Array.isArray(value) ? value : [value];
        conflict = opts?.onConflict ?? "id";
        return builder;
      },
      update(value: any) {
        action = "update";
        payload = [value];
        return builder;
      },
      delete() {
        action = "delete";
        return builder;
      },
      eq: compare("eq"),
      neq: compare("neq"),
      gt: compare("gt"),
      gte: compare("gte"),
      lt: compare("lt"),
      lte: compare("lte"),
      like: compare("like"),
      ilike: compare("ilike"),
      in(column: string, values: unknown[]) {
        filters.push({ kind: "in", column, values, negate: false });
        return builder;
      },
      is(column: string, value: unknown) {
        filters.push({ kind: "is", column, value, negate: false });
        return builder;
      },
      not(column: string, op: string, value: unknown) {
        if (op === "is")
          filters.push({ kind: "is", column, value, negate: true });
        else if (op === "in")
          filters.push({
            kind: "in",
            column,
            values: String(value)
              .replace(/^\(|\)$/g, "")
              .split(",")
              .filter(Boolean),
            negate: true,
          });
        else throw new Error(`pg-supabase: unsupported not("${op}")`);
        return builder;
      },
      or(expression: string) {
        filters.push(parseOr(expression));
        return builder;
      },
      order(column: string, opts?: { ascending?: boolean }) {
        order.push(
          `${ident(column)} ${opts?.ascending === false ? "DESC" : "ASC"}`,
        );
        return builder;
      },
      limit(n: number) {
        limit = n;
        return builder;
      },
      range(fromIndex: number, toIndex: number) {
        offset = fromIndex;
        limit = toIndex - fromIndex + 1;
        return builder;
      },
      single() {
        single = "one";
        return execute();
      },
      maybeSingle() {
        single = "maybe";
        return execute();
      },
      then(resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) {
        return execute().then(resolve, reject);
      },
    };
    return builder;
  }

  async function rpc(name: string, args: Record<string, unknown> = {}) {
    try {
      return await run(async (tx): Promise<Result> => {
        const keys = Object.keys(args).filter((k) => args[k] !== undefined);
        const params = keys.map((k) => {
          const v = args[k];
          if (v === null) return null;
          return typeof v === "object" ? JSON.stringify(v) : String(v);
        });
        const list = keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ");
        const [meta] = await tx`
          SELECT proretset OR prorettype = 'record'::regtype AS many
            FROM pg_proc
           WHERE pronamespace = 'public'::regnamespace AND proname = ${name}
           LIMIT 1`;
        const call = `public.${ident(name)}(${list})`;
        const [row] = await tx.unsafe(
          meta?.many
            ? `SELECT coalesce(json_agg(t), '[]'::json)::text AS result FROM ${call} t`
            : `SELECT to_json(${call})::text AS result`,
          params,
        );
        return {
          data: row.result === null ? null : JSON.parse(row.result),
          error: null,
        };
      });
    } catch (e) {
      return failure(e);
    }
  }

  return {
    from,
    rpc,
    storage: {
      from: (bucket: string) => ({
        async upload(
          path: string,
          bytes: Uint8Array,
          opts?: { upsert?: boolean },
        ) {
          const key = `${bucket}/${path}`;
          if (storage.has(key) && !opts?.upsert)
            return {
              data: null,
              error: { message: "The resource already exists" },
            };
          storage.set(key, bytes);
          return { data: { path }, error: null };
        },
        async remove(paths: string[]) {
          for (const p of paths) storage.delete(`${bucket}/${p}`);
          return { data: [], error: null };
        },
        async createSignedUrl(path: string) {
          return storage.has(`${bucket}/${path}`)
            ? {
                data: { signedUrl: `https://storage.test/${bucket}/${path}` },
                error: null,
              }
            : { data: null, error: { message: "Object not found" } };
        },
      }),
    },
  };
}
