import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const shell = read("src/components/AppShell.tsx");
const route = read("src/routes/_authenticated/route.tsx");
const theme = read("src/components/ThemeToggle.tsx");
const all = [shell, route, theme].join("\n");

describe("shell audit", () => {
  test("AUTH-12: the menu is the shared Sheet, with no hand-made Escape handler", () => {
    expect(shell).toContain('from "@/components/ui/sheet"');
    expect(shell).toContain("<Sheet ");
    expect(shell).not.toContain("DialogPrimitive");
    expect(shell).not.toContain('e.key === "Escape"');
  });

  test("AUTH-13: one entry per width, label matches what is shown, padding follows the bar", () => {
    expect(shell).toContain("max-md:hidden min-[1280px]:hidden");
    expect(shell).not.toContain('aria-label="Toggle navigation drawer"');
    expect(shell).toMatch(/pb-20 [^"]*md:pb-6/);
    expect(shell).not.toContain("lg:pb-6");
  });

  test("AUTH-14: the sidebar and the drawer are the same menu", () => {
    // Redesign: one menu component, shown as a sidebar from 1280px and as a drawer below it.
    expect(shell).toContain("min-[1280px]:flex");
    expect(shell.match(/<AppNav\b/g)?.length).toBe(2);
  });

  test("AUTH-15: header icon buttons use the shared Button", () => {
    expect(shell).toContain('size="icon"');
    expect(theme).toContain('size="icon"');
    expect(theme).not.toContain("min-h-[44px]");
  });

  test("AUTH-17: idle warning is announced at 1 minute and 10 seconds, in sentence case", () => {
    expect(shell).toContain('from "@/components/LiveAnnouncer"');
    expect(shell).toContain("signed out in 1 minute");
    expect(shell).toContain("signed out in 10 seconds");
    expect(shell).toContain("Session inactivity warning");
    expect(shell).toContain("Stay signed in");
    expect(shell).not.toContain("Stay Signed In");
    expect(shell).not.toContain("Session Inactivity Warning");
  });

  test("AUTH-17: idle sign-out still keeps pending records", () => {
    expect(shell).toContain("signOutRef.current({ keepPendingRecords: true })");
    expect(shell).toContain("Leave withdrawal still being sent");
  });

  test("AUTH-18/19: no 11px text, no clashing alignment", () => {
    expect(all).not.toContain("text-[11px]");
    expect(shell).not.toMatch(
      /text-right[^"]*text-left|text-left[^"]*text-right/,
    );
  });

  test("AUTH-27: Ctrl K for non-Mac people", () => {
    expect(shell).toContain('"Ctrl K"');
    expect(shell).not.toContain("⌘K or Ctrl+K");
  });

  test("AUTH-32: loading skeleton matches the shell's header and width", () => {
    expect(route).toContain("max-w-[1600px]");
    expect(route).toContain("max-w-3xl");
    expect(route).toMatch(/pb-20 [^"]*md:pb-6/);
    expect(route).toContain("--sidebar-width");
    expect(route).not.toContain("max-w-5xl");
    expect(route).not.toContain("h-12");
    expect(route).toContain('role="status"');
  });

  test("AUTH-33: a blocked page leaves a notice that stays until dismissed", () => {
    expect(route).not.toContain("toast.error");
    expect(shell).toContain("takeAccessDeniedNotice");
    expect(shell).toContain("ACCESS_DENIED_NOTICE");
    expect(shell).toContain("Dismiss notice");
  });

  test("AUTH-35: no raw palette colours", () => {
    expect(all).not.toMatch(
      /(amber|red|rose|yellow|orange|emerald|green|sky|blue)-\d{2,3}/,
    );
  });
});
