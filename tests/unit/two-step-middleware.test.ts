import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

let bearer = "";
const realServer = await import("@tanstack/react-start/server");
mock.module("@tanstack/react-start/server", () => ({
  ...realServer,
  getRequest: () =>
    new Request("http://app.test/_serverFn", {
      headers: { authorization: `Bearer ${bearer}` },
    }),
}));

const { requireSupabaseAuth } =
  await import("@/integrations/supabase/auth-middleware");

const part = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function token(aal: string) {
  const exp = Math.floor(Date.now() / 1000) + 600;
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "user-1", aal, exp })}.sig`;
}

let roles: string[] | "fail" = [];
let roleReads = 0;
const realFetch = globalThis.fetch;
const env = { ...process.env };

beforeEach(() => {
  process.env["SUPABASE_URL"] = "http://supabase.test";
  process.env["SUPABASE_PUBLISHABLE_KEY"] = "sb_publishable_test";
  roleReads = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/auth/v1/user")) return Response.json({ id: "user-1" });
    if (url.includes("/rest/v1/user_roles")) {
      roleReads += 1;
      if (roles === "fail")
        return Response.json({ message: "boom" }, { status: 500 });
      return Response.json(roles.map((role) => ({ role })));
    }
    throw new Error(`unexpected request ${url}`);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...env };
});

type Step = {
  options: {
    middleware?: Step[];
    server?: (args: {
      context: object;
      next: (result?: { context?: object }) => Promise<unknown>;
    }) => Promise<unknown>;
  };
};

/** Runs a middleware and the ones it depends on, the way a server function call does. */
async function run(middleware: unknown): Promise<string> {
  const flatten = (m: Step): Step[] => [
    ...(m.options.middleware ?? []).flatMap(flatten),
    m,
  ];
  const chain = flatten(middleware as Step);
  const step = async (i: number, context: object): Promise<unknown> => {
    const server = chain[i]?.options.server;
    if (!server) return "handler ran";
    return server({
      context,
      next: (result) => step(i + 1, { ...context, ...result?.context }),
    });
  };
  return (await step(0, {})) as string;
}

describe("two-step sign-in on every server call", () => {
  for (const role of ["hr_admin", "admin"]) {
    test(`a password-only ${role} session is refused`, async () => {
      roles = [role];
      bearer = token("aal1");
      await expect(run(requireSupabaseAuth)).rejects.toThrow(
        "Two-Step Sign-In is required",
      );
    });
  }

  test("a session that passed the code is allowed without reading roles", async () => {
    roles = ["hr_admin"];
    bearer = token("aal2");
    expect(await run(requireSupabaseAuth)).toBe("handler ran");
    expect(roleReads).toBe(0);
  });

  test("staff without a privileged role are never blocked", async () => {
    roles = ["manager", "team_lead"];
    bearer = token("aal1");
    expect(await run(requireSupabaseAuth)).toBe("handler ran");
  });

  test("a failed role read refuses", async () => {
    roles = "fail";
    bearer = token("aal1");
    await expect(run(requireSupabaseAuth)).rejects.toThrow(
      "Could not check your sign-in level",
    );
  });
});
