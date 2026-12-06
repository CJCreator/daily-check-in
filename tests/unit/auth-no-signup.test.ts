/**
 * ISS-17 / REQ-008 AC-7: /auth offers sign-in and password reset only. There is no sign-up mode,
 * no "Create the admin account" link and no "Request a demo" link. Accounts are created by HR, and
 * the first admin of a fresh environment by scripts/grant-admin.ts (migration 0115 refuses
 * anyone without an employee record).
 *
 * The page is rendered with the query cache saying sign-up is open (what signup_open() returned
 * on an empty user_roles before 0115), so a page that still consulted it would show the link.
 */
import { beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import { Route } from "@/routes/auth";

const authSource = readFileSync(
  join(
    (import.meta as ImportMeta & { dir: string }).dir,
    "..",
    "..",
    "src",
    "routes",
    "auth.tsx",
  ),
  "utf8",
);

describe("/auth offers no sign-up (ISS-17, REQ-008 AC-7)", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["company_profile"], null);
    // The pre-0115 answer on an empty user_roles: sign-up "open".
    queryClient.setQueryData(["signup-open"], true);
  });

  async function renderAuthPage(): Promise<string> {
    const AuthPage = Route.options.component!;
    const rootRoute = createRootRoute({
      component: () =>
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(AuthPage),
        ),
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ["/auth"] }),
    });
    await router.load();
    const raw = renderToString(React.createElement(RouterProvider, { router }));
    return raw.replace(/<!--.*?-->/g, "");
  }

  it("renders the sign-in form", async () => {
    const html = await renderAuthPage();
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Sign in<\/button>/);
    expect(html).toContain('id="email"');
    expect(html).toContain('id="password"');
    expect(html).toMatch(/autocomplete="current-password"/i);
    expect(html).toContain("Forgot password?");
  });

  it("shows no sign-up, admin-account or demo entry point, even when signup_open() says open", async () => {
    const html = await renderAuthPage();
    expect(html).not.toMatch(/sign[\s-]?up/i);
    expect(html).not.toMatch(/create (the )?(admin )?account/i);
    expect(html).not.toMatch(/first time here/i);
    expect(html).not.toMatch(/request a demo/i);
    expect(html).not.toMatch(/administrative owner/i);
    // No new-account fields: no name input, no new-password field.
    expect(html).not.toContain('id="name"');
    expect(html).not.toContain("new-password");
  });

  it("tells people that accounts are created by the administrator", async () => {
    const html = await renderAuthPage();
    expect(html).toContain("Accounts are created by your administrator.");
  });

  it("has no sign-up code path: never calls auth.signUp and never asks signup_open()", () => {
    expect(authSource).not.toMatch(/\bauth\s*\.\s*signUp\s*\(/);
    expect(authSource).not.toMatch(/signupOpenQuery|signup_open/);
    expect(authSource).not.toMatch(/["']signup["']/);
    expect(authSource).not.toMatch(/request a demo/i);
  });
});
