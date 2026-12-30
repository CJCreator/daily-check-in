import { expect, test as base, type Page } from "@playwright/test";
import { AUTH_FIXTURES } from "./auth-fixtures";

export async function authenticateAs(
  page: Page,
  roleKey: keyof typeof AUTH_FIXTURES = "employee",
) {
  page.on("console", (msg) => {
    if (msg.type() === "error")
      console.log("[BROWSER ERROR]:", msg.text(), msg.location());
  });
  page.on("pageerror", (err) => console.log("[PAGE ERROR]:", err));
  const session = AUTH_FIXTURES[roleKey];
  const projectId =
    process.env.VITE_SUPABASE_PROJECT_ID || "hphsehdynimpbrsciekl";

  const now = Math.floor(Date.now() / 1000);
  const storageKey = `sb-${projectId}-auth-token`;
  const storageValue = JSON.stringify({
    access_token: session.token,
    token_type: "bearer",
    expires_in: 3600 * 24 * 7,
    expires_at: now + 3600 * 24 * 7,
    refresh_token: "mock-refresh-token",
    user: {
      id: session.userId,
      email: session.email,
      role: "authenticated",
      aud: "authenticated",
      app_metadata: { role: session.role },
      user_metadata: { name: session.name },
    },
  });

  // Inject session into page localStorage before any scripts load
  await page.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
    },
    { key: storageKey, value: storageValue },
  );

  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "*",
    "Access-Control-Allow-Headers": "*",
  };

  // Intercept all Supabase Auth & REST endpoints with CORS headers on context level
  await page.context().route(
    (url) => url.href.includes("supabase.co"),
    async (route) => {
      const req = route.request();
      const url = req.url();
      const method = req.method();

      if (method === "OPTIONS") {
        return route.fulfill({
          status: 200,
          headers: corsHeaders,
        });
      }

      if (url.includes("/auth/v1/user")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: corsHeaders,
          body: JSON.stringify({
            id: session.userId,
            email: session.email,
            role: "authenticated",
            aud: "authenticated",
            app_metadata: { role: session.role },
            user_metadata: { name: session.name },
          }),
        });
      }

      if (url.includes("/auth/v1/token")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: corsHeaders,
          body: JSON.stringify({
            access_token: session.token,
            token_type: "bearer",
            expires_in: 3600 * 24 * 7,
            expires_at: now + 3600 * 24 * 7,
            refresh_token: "mock-refresh-token",
            user: {
              id: session.userId,
              email: session.email,
              role: "authenticated",
              aud: "authenticated",
              app_metadata: { role: session.role },
              user_metadata: { name: session.name },
            },
          }),
        });
      }

      if (url.includes("/rest/v1/user_roles")) {
        const roles =
          (session.role as string) === "dualRole"
            ? ["manager", "team_lead"]
            : [session.role];
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: corsHeaders,
          body: JSON.stringify(roles.map((r) => ({ role: r }))),
        });
      }

      if (url.includes("/rest/v1/employees")) {
        const reqHeaders = req.headers();
        const accept = reqHeaders["accept"] || "";
        const employeeObj = {
          id: session.employeeId,
          user_id: session.userId,
          name: session.name,
          email: session.email,
          team_id: session.teamId,
        };
        const isSingle = accept.includes("vnd.pgrst.object+json");
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: {
            ...corsHeaders,
            "content-range": "0-0/1",
          },
          body: JSON.stringify(isSingle ? employeeObj : [employeeObj]),
        });
      }

      const mockAttendanceEntries: unknown[] = [];

      if (url.includes("/rest/v1/attendance_codes")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: {
            ...corsHeaders,
            "content-range": "0-4/5",
          },
          body: JSON.stringify([
            {
              id: "code-present",
              short_code: "P",
              label: "Present",
              color: "#10b981",
              requires_approval: false,
              archived: false,
              sort_order: 1,
            },
            {
              id: "code-wfh",
              short_code: "WFH",
              label: "Work From Home",
              color: "#3b82f6",
              requires_approval: false,
              archived: false,
              sort_order: 2,
            },
            {
              id: "code-cl",
              short_code: "CL",
              label: "Casual Leave",
              color: "#f59e0b",
              requires_approval: true,
              archived: false,
              sort_order: 3,
            },
            {
              id: "code-wo",
              short_code: "WO",
              label: "Week Off",
              color: "#6b7280",
              requires_approval: false,
              archived: false,
              sort_order: 4,
            },
            {
              id: "code-ph",
              short_code: "PH",
              label: "Paid Holiday",
              color: "#0ea5e9",
              requires_approval: false,
              archived: false,
              sort_order: 5,
            },
          ]),
        });
      }

      if (url.includes("/rest/v1/attendance_entries")) {
        if (method === "POST" || method === "PUT" || method === "PATCH") {
          try {
            const postData = req.postDataJSON();
            if (Array.isArray(postData)) {
              mockAttendanceEntries.push(...postData);
            } else if (postData) {
              mockAttendanceEntries.push(postData);
            }
          } catch {
            // Ignore invalid JSON body
          }
          return route.fulfill({
            status: 201,
            contentType: "application/json",
            headers: corsHeaders,
            body: JSON.stringify(mockAttendanceEntries),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: {
            ...corsHeaders,
            "content-range": `0-${Math.max(0, mockAttendanceEntries.length - 1)}/${mockAttendanceEntries.length}`,
          },
          body: JSON.stringify(mockAttendanceEntries),
        });
      }

      if (url.includes("/rest/v1/leave_balances")) {
        // Own balance only, as row-level security would return it: 1 carried + 4 accrued - 2 used.
        const year = Number(
          new Date()
            .toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
            .slice(0, 4),
        );
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { ...corsHeaders, "content-range": "0-0/1" },
          body: JSON.stringify([
            {
              id: "balance-cl",
              employee_id: session.employeeId,
              code_id: "code-cl",
              year,
              carried_forward_days: 1,
              accrued_days: 4,
              used_days: 2,
            },
          ]),
        });
      }

      if (url.includes("/rest/v1/teams")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: corsHeaders,
          body: JSON.stringify([
            {
              id: "team-alpha-001",
              name: "Engineering Alpha",
              lead_employee_id: "emp-lead-001",
            },
            {
              id: "team-beta-002",
              name: "Design Beta",
              lead_employee_id: null,
            },
          ]),
        });
      }

      if (url.includes("/rest/v1/company_profile")) {
        const companyObj = {
          id: "mock-company-1",
          name: "Acme Corp",
          legal_name: "Acme Corporation India Pvt Ltd",
          cin: "U72200KA2020PTC123456",
          pan: "ABCDE1234F",
          tan: "BLRA12345B",
          epfo_code: "BG/BNG/1234567/000",
          esic_code: "50001234560000001",
          pt_reg_number: "PT/12345/KAR",
          address_line1: "100 Feet Road",
          address_line2: "Indiranagar",
          city: "Bengaluru",
          state: "Karnataka",
          pincode: "560071",
          payslip_title: "PAYSLIP",
          signatory_name: "Kiran Deshmukh",
          signatory_designation: "Head of People Operations",
        };
        const isSingle = req
          .headers()
          ["accept"]?.includes("vnd.pgrst.object+json");
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: corsHeaders,
          body: JSON.stringify(isSingle ? companyObj : [companyObj]),
        });
      }

      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: corsHeaders,
        body: JSON.stringify([]),
      });
    },
  );
}

/**
 * Browser errors that are proven to be outside the app's control. Keep this empty unless an
 * upstream bug genuinely cannot be fixed here; add the upstream issue link in the comment so the
 * entry can be removed once it lands. Everything else must fail the test: an uncaught exception or
 * a React error is a user-facing failure even when the screen still renders.
 */
const IGNORED_BROWSER_ERRORS: RegExp[] = [];

export const test = base.extend<{
  authenticatedPage: (role: keyof typeof AUTH_FIXTURES) => Promise<Page>;
  browserErrorGuard: void;
  /** Errors a test causes on purpose: `test.use({ expectedBrowserErrors: { patterns: [/.../] } })`. */
  expectedBrowserErrors: { patterns: RegExp[] };
  healthProbeMock: void;
}>({
  // Auto fixture: the HealthGate probe (/api/public/health) is answered locally on every page. The
  // real route reaches the production Supabase gateway, so without this the suite failed whenever
  // that gateway was unreachable, and a 503 from the probe was logged as a browser error.
  healthProbeMock: [
    async ({ page }, use) => {
      await page.route(/\/api\/public\/health(\?|$)/, (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true }),
        }),
      );
      await use();
    },
    { auto: true },
  ],
  expectedBrowserErrors: [{ patterns: [] }, { option: true }],
  // Auto fixture: every test importing this `test` fails if the page logged an error. This is what
  // caught the router's "state update on a component that hasn't mounted yet" warning, which the
  // browser console reported but no assertion checked.
  browserErrorGuard: [
    async ({ page, expectedBrowserErrors }, use) => {
      const ignored = [
        ...IGNORED_BROWSER_ERRORS,
        ...expectedBrowserErrors.patterns,
      ];
      const errors: string[] = [];
      const record = (kind: string, text: string) => {
        if (ignored.some((pattern) => pattern.test(text))) return;
        errors.push(`${kind}: ${text}`);
      };
      page.on("pageerror", (error) => record("pageerror", error.message));
      page.on("console", (message) => {
        if (message.type() === "error") record("console.error", message.text());
      });

      await use();

      expect(
        errors,
        `the page logged ${errors.length} error(s) during the test`,
      ).toEqual([]);
    },
    { auto: true },
  ],
  authenticatedPage: async ({ page }, use) => {
    const fn = async (role: keyof typeof AUTH_FIXTURES) => {
      await authenticateAs(page, role);
      return page;
    };
    await use(fn);
  },
});

/**
 * Waits until the screen behind the route is actually showing. While a route loads, the app renders
 * a skeleton that also has a <main>, so "main is visible" is true for a page that has not appeared
 * yet; a test (or an axe scan) run at that moment would be checking the placeholder.
 */
export async function waitForScreen(page: Page, timeout = 60_000) {
  await page.waitForFunction(
    () =>
      !document.querySelector(
        '[data-testid="authenticated-pending-skeleton"]',
      ) && (document.querySelector("main")?.innerText ?? "").trim().length > 20,
    undefined,
    { timeout },
  );
}

/**
 * Opens a screen, waits for it to render and for its level-one heading. Returns a check that no
 * uncaught exception was thrown while it was on screen.
 */
export async function openScreen(
  page: Page,
  path: string,
  heading: string | RegExp,
) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(path);
  await waitForScreen(page);
  await expect(
    page.getByRole("heading", { level: 1, name: heading }),
  ).toBeVisible();
  return { assertNoPageErrors: () => expect(errors).toEqual([]) };
}

/** Name of the server function a dev-server URL calls: /_serverFn/<base64url of {file, export}>. */
function serverFunctionName(url: string): string | null {
  const id = new URL(url).pathname.split("/_serverFn/")[1] ?? "";
  try {
    const decoded = JSON.parse(
      Buffer.from(id, "base64url").toString("utf8"),
    ) as { export?: string };
    return decoded.export?.replace(/_createServerFn_handler$/, "") ?? null;
  } catch {
    return null;
  }
}

/**
 * Answers every server function in the browser, by function name. Server functions run on the dev
 * server, which checks the session with the real auth service, so the mock session above is refused
 * there and the screen shows its error state. A function not named in `results` gets an empty list.
 */
export async function mockServerFunctions(
  page: Page,
  results: Record<string, unknown> = {},
) {
  await page.route("**/_serverFn/**", (route) => {
    const name = serverFunctionName(route.request().url());
    const result = name !== null && name in results ? results[name] : [];
    return route.fulfill({ status: 200, json: { result, context: {} } });
  });
}

/** The header names the signed-in person's role, next to their name. */
export async function expectSignedInAs(page: Page, roleLabel: string) {
  await expect(
    page
      .getByRole("banner")
      .getByRole("button", { name: new RegExp(`\\s${roleLabel}$`) }),
  ).toBeVisible();
}

export { expect };
