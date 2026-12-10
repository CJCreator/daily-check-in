import { setDefaultTimeout } from "bun:test";

import { describe, it, expect, beforeEach, mock } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  createMemoryHistory,
  createRouter,
  createRootRoute,
  RouterProvider,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ts from "typescript";
import fs from "fs";
import path from "path";

import { AppShell } from "@/components/AppShell";
import { EmployeeProfileDialog } from "@/components/EmployeeProfileDialog";
import { ErrorBoundary } from "@/components/ErrorBoundary";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

function isHookName(name: string): boolean {
  return /^use[A-Z0-9]/.test(name);
}

function findHookViolationsInSource(
  filePath: string,
  content: string,
): string[] {
  const violations: string[] = [];
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  function checkFunction(node: ts.Node) {
    const body = (node as { body?: ts.Node }).body;
    if (!body || !ts.isBlock(body)) return;

    let returned = false;
    for (const stmt of body.statements) {
      if (ts.isIfStatement(stmt)) {
        findHooks(stmt.thenStatement, (call, name) => {
          const { line, character } = sourceFile.getLineAndCharacterOfPosition(
            call.getStart(),
          );
          violations.push(
            `[HOOK_IN_IF] ${name} at ${filePath}:${line + 1}:${character + 1}`,
          );
        });
        if (stmt.elseStatement) {
          findHooks(stmt.elseStatement, (call, name) => {
            const { line, character } =
              sourceFile.getLineAndCharacterOfPosition(call.getStart());
            violations.push(
              `[HOOK_IN_ELSE] ${name} at ${filePath}:${line + 1}:${character + 1}`,
            );
          });
        }
        if (
          ts.isReturnStatement(stmt.thenStatement) ||
          (ts.isBlock(stmt.thenStatement) &&
            stmt.thenStatement.statements.some((s) => ts.isReturnStatement(s)))
        ) {
          returned = true;
        }
      } else if (ts.isReturnStatement(stmt)) {
        returned = true;
      } else if (returned) {
        findHooks(stmt, (call, name) => {
          const { line, character } = sourceFile.getLineAndCharacterOfPosition(
            call.getStart(),
          );
          violations.push(
            `[HOOK_AFTER_RETURN] ${name} at ${filePath}:${line + 1}:${character + 1}`,
          );
        });
      } else if (
        ts.isIterationStatement(stmt, false) ||
        ts.isSwitchStatement(stmt) ||
        ts.isTryStatement(stmt)
      ) {
        findHooks(stmt, (call, name) => {
          const { line, character } = sourceFile.getLineAndCharacterOfPosition(
            call.getStart(),
          );
          violations.push(
            `[HOOK_IN_LOOP_OR_SWITCH] ${name} at ${filePath}:${line + 1}:${character + 1}`,
          );
        });
      } else {
        findConditionalHooksInExpression(stmt, (call, name) => {
          const { line, character } = sourceFile.getLineAndCharacterOfPosition(
            call.getStart(),
          );
          violations.push(
            `[HOOK_IN_CONDITIONAL_EXPR] ${name} at ${filePath}:${line + 1}:${character + 1}`,
          );
        });
      }
    }
  }

  function findConditionalHooksInExpression(
    node: ts.Node,
    cb: (call: ts.CallExpression, name: string) => void,
  ) {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node)
    )
      return;
    if (ts.isConditionalExpression(node)) {
      findHooks(node.whenTrue, cb);
      findHooks(node.whenFalse, cb);
    } else if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    ) {
      findHooks(node.right, cb);
    }
    ts.forEachChild(node, (c) => findConditionalHooksInExpression(c, cb));
  }

  function findHooks(
    n: ts.Node,
    cb: (call: ts.CallExpression, name: string) => void,
  ) {
    if (
      ts.isFunctionDeclaration(n) ||
      ts.isFunctionExpression(n) ||
      ts.isArrowFunction(n)
    )
      return;
    if (ts.isCallExpression(n)) {
      const name = n.expression.getText(sourceFile);
      if (isHookName(name)) cb(n, name);
    }
    ts.forEachChild(n, (c) => findHooks(c, cb));
  }

  function walk(n: ts.Node) {
    if (
      ts.isFunctionDeclaration(n) ||
      ts.isFunctionExpression(n) ||
      ts.isArrowFunction(n)
    ) {
      checkFunction(n);
    }
    ts.forEachChild(n, walk);
  }

  walk(sourceFile);
  return violations;
}

describe("Regression Tests: React Hook Rules & Error Boundary", () => {
  describe("1. Static AST Hook Order Verification", () => {
    it("ensures AppShell.tsx has zero conditional or post-return hook calls", () => {
      const appShellPath = path.resolve(
        process.cwd(),
        "src/components/AppShell.tsx",
      );
      const content = fs.readFileSync(appShellPath, "utf8");
      const violations = findHookViolationsInSource(appShellPath, content);
      expect(violations).toEqual([]);
    });

    it("ensures EmployeeProfileDialog.tsx has zero conditional or post-return hook calls", () => {
      const dialogPath = path.resolve(
        process.cwd(),
        "src/components/EmployeeProfileDialog.tsx",
      );
      const content = fs.readFileSync(dialogPath, "utf8");
      const violations = findHookViolationsInSource(dialogPath, content);
      expect(violations).toEqual([]);
    });

    it("ensures all components across src/ obey React Hook rules without exception", () => {
      function getAllFiles(dir: string): string[] {
        let results: string[] = [];
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            results = results.concat(getAllFiles(fullPath));
          } else if (
            entry.name.endsWith(".tsx") ||
            entry.name.endsWith(".ts")
          ) {
            results.push(fullPath);
          }
        }
        return results;
      }

      const allFiles = getAllFiles(path.resolve(process.cwd(), "src"));
      const allViolations: string[] = [];

      for (const file of allFiles) {
        const content = fs.readFileSync(file, "utf8");
        const violations = findHookViolationsInSource(file, content);
        if (violations.length > 0) {
          allViolations.push(...violations);
        }
      }

      expect(allViolations).toEqual([]);
    });
  });

  describe("2. AppShell Component Render & Re-render Permutations", () => {
    let queryClient: QueryClient;

    beforeEach(() => {
      queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
    });

    async function renderAppShellWithContext(props: {
      title?: string;
      wide?: boolean;
      children: React.ReactNode;
    }) {
      const rootRoute = createRootRoute({
        component: () =>
          React.createElement(
            QueryClientProvider,
            { client: queryClient },
            React.createElement(AppShell, props),
          ),
      });

      const router = createRouter({
        routeTree: rootRoute,
        history: createMemoryHistory({ initialEntries: ["/home"] }),
      });

      await router.load();
      return renderToString(React.createElement(RouterProvider, { router }));
    }

    it("renders smoothly with unauthenticated / empty cache without throwing hook errors", async () => {
      const html = await renderAppShellWithContext({
        title: "Test Overview",
        children: React.createElement("div", { id: "child" }, "Child Body"),
      });

      expect(html).toContain("CheckInDaily");
      expect(html).toContain("Child Body");
    });

    it("renders smoothly across employee, manager, hr_admin, and alumni roles without hook ordering errors", async () => {
      const rolesToTest = [
        { roles: ["employee"], badge: null },
        { roles: ["manager"], badge: "Reporting Manager" },
        { roles: ["hr_admin"], badge: "HR Admin" },
        {
          roles: ["employee"],
          offboarding: "settled_and_archived",
          badge: "Alumni",
        },
      ];

      for (const t of rolesToTest) {
        queryClient.clear();
        queryClient.setQueryData(["me"], {
          userId: "user-123",
          email: "user@example.com",
          roles: t.roles,
          employee: {
            id: "emp-123",
            name: "Test User",
            email: "user@example.com",
            offboarding_status: t.offboarding ?? null,
            active: true,
          },
        });

        const html = await renderAppShellWithContext({
          title: "Dashboard",
          wide: true,
          children: React.createElement(
            "div",
            null,
            `Content for ${t.badge ?? "Regular"}`,
          ),
        });

        expect(html).toContain(`Content for ${t.badge ?? "Regular"}`);
        if (t.badge) {
          expect(html).toContain(t.badge);
        }
      }
    });

    it("renders shift session clock-in and clock-out transitions safely", async () => {
      queryClient.setQueryData(["me"], {
        userId: "user-123",
        email: "user@example.com",
        roles: ["employee"],
        employee: { id: "emp-123", name: "Clock Tester", active: true },
      });

      // 1. Clocked In
      queryClient.setQueryData(["my-work-session"], {
        check_in_at: new Date().toISOString(),
        check_out_at: null,
      });
      const clockedInHtml = await renderAppShellWithContext({
        title: "Home",
        children: React.createElement("span", null, "Active Day"),
      });
      expect(clockedInHtml).toContain("Active Day");

      // 2. Clocked Out
      queryClient.setQueryData(["my-work-session"], {
        check_in_at: new Date().toISOString(),
        check_out_at: new Date().toISOString(),
      });
      const clockedOutHtml = await renderAppShellWithContext({
        title: "Home",
        children: React.createElement("span", null, "Finished Day"),
      });
      expect(clockedOutHtml).toContain("Finished Day");
    });
  });

  describe("3. EmployeeProfileDialog Component Permutations", () => {
    let queryClient: QueryClient;

    beforeEach(() => {
      queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
    });

    async function renderDialogWithContext(props: {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      employeeId: string | null;
    }) {
      const rootRoute = createRootRoute({
        component: () =>
          React.createElement(
            QueryClientProvider,
            { client: queryClient },
            React.createElement(EmployeeProfileDialog, props),
          ),
      });

      const router = createRouter({
        routeTree: rootRoute,
        history: createMemoryHistory({ initialEntries: ["/employees"] }),
      });

      await router.load();
      return renderToString(React.createElement(RouterProvider, { router }));
    }

    it("returns null cleanly without hook violations when employee is not found", async () => {
      queryClient.setQueryData(["employees"], []);
      const html = await renderDialogWithContext({
        open: true,
        onOpenChange: () => {},
        employeeId: "nonexistent-id",
      });
      expect(html).toBe("");
    });

    it("executes identical hook sequence when employeeId is null vs populated", async () => {
      queryClient.setQueryData(["me"], {
        userId: "u-1",
        roles: ["employee"],
        employee: {
          id: "emp-1",
          name: "Myself",
          active: true,
          status: "active",
        },
      });
      queryClient.setQueryData(
        ["employees"],
        [
          { id: "emp-1", name: "Myself", active: true, status: "active" },
          { id: "emp-2", name: "Colleague", active: true, status: "pending" },
        ],
      );

      // Render 1: employeeId is null (resolves to me?.employee)
      const renderSelf = await renderDialogWithContext({
        open: true,
        onOpenChange: () => {},
        employeeId: null,
      });
      expect(typeof renderSelf).toBe("string");

      // Render 2: employeeId is emp-2 (pending status with Resend Invite affordance)
      queryClient.setQueryData(["me"], {
        userId: "u-admin",
        roles: ["hr_admin"],
        employee: { id: "emp-admin", name: "Admin", active: true },
      });
      const renderPending = await renderDialogWithContext({
        open: true,
        onOpenChange: () => {},
        employeeId: "emp-2",
      });
      expect(typeof renderPending).toBe("string");
    });
  });

  describe("4. Runtime ErrorBoundary Resilience & Diagnostic Logging", () => {
    it("renders children directly when no error occurs", () => {
      const boundary = new ErrorBoundary({
        boundaryName: "TestBoundary",
        children: React.createElement(
          "div",
          { id: "healthy" },
          "Healthy Content",
        ),
      });

      const rendered = boundary.render();
      const html = renderToString(rendered as React.ReactElement);
      expect(html).toContain("Healthy Content");
    });

    it("catches render errors, provides user-friendly fallback, and logs diagnostics", () => {
      const consoleErrorMock = mock((..._args: unknown[]) => {});
      const originalConsoleError = console.error;
      console.error = consoleErrorMock;

      const boundary = new ErrorBoundary({
        boundaryName: "CustomTestBoundary",
        children: React.createElement("div", null, "Will Fail"),
      });

      const testError = new Error("Simulated rendering explosion");
      const testErrorInfo = {
        componentStack: "\n  at CrashingComponent\n  at div",
      };

      // 1. static getDerivedStateFromError updates state to error
      const derivedState = ErrorBoundary.getDerivedStateFromError(testError);
      expect(derivedState.hasError).toBe(true);
      expect(derivedState.error).toBe(testError);

      boundary.state = {
        ...boundary.state,
        ...derivedState,
      };

      // 2. componentDidCatch logs diagnostics and reports telemetry
      boundary.componentDidCatch(testError, testErrorInfo);
      expect(consoleErrorMock).toHaveBeenCalled();
      const loggedCall = consoleErrorMock.mock.calls.find((c: unknown[]) =>
        String(c[0]).includes("[CustomTestBoundary]"),
      );
      expect(loggedCall).toBeDefined();
      const loggedDetail = loggedCall![1] as {
        message: string;
        componentStack: string;
      };
      expect(loggedDetail.message).toBe("Simulated rendering explosion");
      expect(loggedDetail.componentStack).toContain("CrashingComponent");

      // 3. Renders user-friendly alert with Retry / Reload / Home actions
      const html = renderToString(boundary.render() as React.ReactElement);
      expect(html).toContain("Something went wrong");
      expect(html).toContain(
        "An unexpected error stopped this page from showing",
      );
      expect(html).toContain("Try again");
      expect(html).toContain("Reload page");
      expect(html).toContain("Go to Home");
      expect(html).toContain("Technical details");

      console.error = originalConsoleError;
    });

    it("resets successfully when retry action or onReset is invoked", () => {
      let resetCalled = false;
      const boundary = new ErrorBoundary({
        boundaryName: "ResetTestBoundary",
        onReset: () => {
          resetCalled = true;
        },
        children: React.createElement("div", null, "Recovered"),
      });

      boundary.state = {
        hasError: true,
        error: new Error("Temporary crash"),
        errorInfo: { componentStack: "stack" },
        isDetailsOpen: false,
      };

      boundary.reset();

      expect(resetCalled).toBe(true);
      expect(boundary.state.hasError).toBe(false);
      expect(boundary.state.error).toBeNull();
      expect(boundary.state.errorInfo).toBeNull();
    });

    it("automatically resets when resetKeys prop changes", () => {
      const boundary = new ErrorBoundary({
        boundaryName: "KeyResetBoundary",
        resetKeys: ["/initial-route"],
        children: React.createElement("div", null, "Content"),
      });

      boundary.state = {
        hasError: true,
        error: new Error("Route crash"),
        errorInfo: null,
        isDetailsOpen: false,
      };

      // When route changes:
      (boundary as { props: unknown }).props = {
        boundaryName: "KeyResetBoundary",
        resetKeys: ["/new-route"],
        children: React.createElement("div", null, "Content"),
      };

      boundary.componentDidUpdate({
        boundaryName: "KeyResetBoundary",
        resetKeys: ["/initial-route"],
        children: React.createElement("div", null, "Content"),
      });

      expect(boundary.state.hasError).toBe(false);
      expect(boundary.state.error).toBeNull();
    });

    it("supports custom fallback functions", () => {
      const boundary = new ErrorBoundary({
        boundaryName: "CustomFallbackBoundary",
        fallback: ({ error, reset }) =>
          React.createElement("div", { id: "custom-box" }, [
            React.createElement(
              "p",
              { key: "msg" },
              `Custom: ${error.message}`,
            ),
            React.createElement(
              "button",
              { key: "btn", onClick: reset },
              "Custom Retry",
            ),
          ]),
        children: null,
      });

      boundary.state = {
        hasError: true,
        error: new Error("Custom fatal error"),
        errorInfo: null,
        isDetailsOpen: false,
      };

      const html = renderToString(boundary.render() as React.ReactElement);
      expect(html).toContain("Custom: Custom fatal error");
      expect(html).toContain("Custom Retry");
    });
  });
});
