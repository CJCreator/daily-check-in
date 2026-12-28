/**
 * Design quality gates (docs/design/DESIGN.md, section 11): layout shift, focus visibility, zoom and
 * reflow, and state coverage. Run with `bun run test:quality`.
 */
import type { Page } from "@playwright/test";

import {
  authenticateAs,
  expect,
  mockServerFunctions,
  test,
  waitForScreen,
} from "../fixtures/playwright-fixtures";

type Role = Parameters<typeof authenticateAs>[1];
interface Screen {
  path: string;
  role: Role;
}

const SCREENS: Screen[] = [
  { path: "/home", role: "employee" },
  { path: "/home", role: "hrAdmin" },
  { path: "/mark", role: "employee" },
  { path: "/requests", role: "employee" },
  { path: "/my-payslips", role: "employee" },
  { path: "/approvals", role: "manager" },
  { path: "/report", role: "teamLead" },
  { path: "/employees", role: "hrAdmin" },
  { path: "/payroll-runs", role: "hrAdmin" },
  { path: "/settings", role: "hrAdmin" },
];

const ATTENTION = {
  groups: ["payroll", "settlements", "approvals", "joiners"].map((key, i) => ({
    key,
    title: `${key} group with a longer title than usual`,
    href: "/approvals",
    available: i !== 3,
    items: Array.from({ length: i * 2 }, (_, n) => ({
      id: `${key}-${n}`,
      label: `Person ${n}`,
      detail: "needs a decision",
    })),
  })),
};

async function open(page: Page, { path, role }: Screen, delayMs = 0) {
  await authenticateAs(page, role);
  await mockServerFunctions(page, {
    listOvertimeToApprove: { items: [] },
    listUnconfirmedDays: { items: [] },
    getAttentionStrip: role === "hrAdmin" ? ATTENTION : null,
  });
  if (delayMs > 0) {
    // Registered last, so it runs first: hold every data response, then hand it to the mock.
    const hold = async (route: { fallback: () => Promise<void> }) => {
      await new Promise((r) => setTimeout(r, delayMs));
      await route.fallback();
    };
    await page.route("**/_serverFn/**", hold);
    await page.route(/supabase\.co\/rest/, async (route) => {
      await new Promise((r) => setTimeout(r, delayMs));
      await route.fallback();
    });
  }
  await page.goto(path);
  await waitForScreen(page);
}

/** Fails with the elements that stick out, not only the number of pixels. */
async function noSidewaysScroll(page: Page, when: string) {
  const { over, culprits } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const clipped = (el: Element) => {
      for (let a = el.parentElement; a; a = a.parentElement)
        if (a !== document.body && getComputedStyle(a).overflowX !== "visible")
          return true;
      return false;
    };
    const out = [...document.querySelectorAll("body *")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > width + 1 && !clipped(el);
    });
    return {
      over: document.documentElement.scrollWidth - width,
      culprits: out
        .filter((el) => !out.some((o) => o !== el && el.contains(o)))
        .slice(0, 4)
        .map(
          (el) =>
            `${el.tagName}.${el.getAttribute("class")?.slice(0, 90)} "${el.textContent?.slice(0, 30)}"`,
        ),
    };
  });
  expect(over, `${when}: ${culprits.join(" ;; ")}`).toBeLessThanOrEqual(0);
}

test.describe("layout shift", () => {
  for (const width of [390, 1280]) {
    for (const screen of SCREENS) {
      test(`${screen.role} ${screen.path} at ${width}px, slow data and CPU, first and repeat visit`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.addInitScript(() => {
          const w = window as unknown as { cls: number; moved: string[] };
          w.cls = 0;
          w.moved = [];
          new PerformanceObserver((list) => {
            for (const e of list.getEntries() as unknown as {
              value: number;
              hadRecentInput: boolean;
              sources: { node?: Element }[];
            }[]) {
              if (e.hadRecentInput) continue;
              w.cls += e.value;
              w.moved.push(
                `${e.value.toFixed(3)} ${e.sources
                  .map((s) => (s.node as HTMLElement)?.className ?? "?")
                  .join(" | ")
                  .slice(0, 200)}`,
              );
            }
          }).observe({ type: "layout-shift", buffered: true });
        });
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        for (const visit of ["first", "repeat"]) {
          if (visit === "first") await open(page, screen, 400);
          else {
            await page.reload();
            await waitForScreen(page);
          }
          await page.waitForTimeout(2500);
          const { cls, moved } = await page.evaluate(() => {
            const w = window as unknown as { cls: number; moved: string[] };
            return { cls: w.cls, moved: w.moved };
          });
          console.log(
            `[cls] ${screen.role} ${screen.path} ${width} ${visit} ${cls.toFixed(4)}`,
          );
          expect(cls, moved.join("\n")).toBeLessThan(0.1);
        }
      });
    }
  }
});

test.describe("focus visibility", () => {
  const setups = [
    { name: "light", theme: "light", forced: "none", width: 1280 },
    { name: "dark", theme: "dark", forced: "none", width: 1280 },
    { name: "forced colours", theme: "light", forced: "active", width: 1280 },
    // 1280px at 200% zoom.
    { name: "200% zoom", theme: "light", forced: "none", width: 640 },
  ] as const;
  for (const setup of setups) {
    for (const screen of SCREENS) {
      test(`${screen.role} ${screen.path}, ${setup.name}`, async ({ page }) => {
        await page.setViewportSize({
          width: setup.width,
          height: setup.width === 640 ? 450 : 800,
        });
        await page.emulateMedia({
          colorScheme: setup.theme,
          forcedColors: setup.forced,
          reducedMotion: "reduce",
        });
        await open(page, screen);
        await page.waitForTimeout(500);
        const seen = new Set<string>();
        const problems: string[] = [];
        for (let i = 0; i < 80; i++) {
          await page.keyboard.press("Tab");
          const look = () =>
            page.evaluate(() => {
              const el = document.activeElement as HTMLElement | null;
              if (!el || el === document.body) return null;
              const all = [...document.querySelectorAll("*")];
              const key = `${all.indexOf(el)}`;
              const name = `${el.tagName} "${(el.getAttribute("aria-label") ?? el.innerText ?? "").slice(0, 40)}"`;
              const css = getComputedStyle(el);
              const after = getComputedStyle(el, "::after");
              const ringed = (shadow: string) =>
                shadow
                  .split(/,(?![^(]*\))/)
                  .some(
                    (s) =>
                      !/rgba?\(0, 0, 0, 0\)|\/ 0\)/.test(s) &&
                      /0px 0px 0px [1-9]/.test(s),
                  );
              const outlined =
                css.outlineStyle !== "none" &&
                parseFloat(css.outlineWidth) >= 1;
              const visible =
                outlined || ringed(css.boxShadow) || ringed(after.boxShadow);
              const r = el.getBoundingClientRect();
              // Is anything on top of its middle? Taller than the screen counts from what is visible.
              const x = Math.min(
                innerWidth - 1,
                Math.max(0, r.left + r.width / 2),
              );
              const top = Math.max(0, r.top);
              const bottom = Math.min(innerHeight, r.bottom);
              const hit = document.elementFromPoint(x, (top + bottom) / 2);
              const covered =
                r.width > 0 &&
                (bottom <= top ||
                  !hit ||
                  !(el.contains(hit) || hit.contains(el)));
              return { key, name, visible, covered };
            });
          let info = await look();
          // A busy machine may not have painted the ring yet: give it up to a second.
          for (let wait = 0; info && !info.visible && wait < 10; wait++) {
            await page.waitForTimeout(100);
            info = await look();
          }
          if (!info) break;
          if (seen.has(info.key)) break;
          seen.add(info.key);
          if (!info.visible) problems.push(`no focus mark: ${info.name}`);
          if (info.covered) problems.push(`hidden: ${info.name}`);
        }
        console.log(
          `[focus] ${setup.name} ${screen.role} ${screen.path} ${seen.size} stops`,
        );
        expect(seen.size).toBeGreaterThan(5);
        expect(problems).toEqual([]);
      });
    }
  }
});

test.describe("zoom and reflow", () => {
  for (const screen of SCREENS) {
    test(`${screen.role} ${screen.path} at 200%, 400% and with large text`, async ({
      page,
    }) => {
      // A 1280x800 window at 200% and 400% zoom is 640x400 and 320x256 CSS px (WCAG 1.4.10).
      await page.setViewportSize({ width: 640, height: 400 });
      await open(page, screen);
      await page.waitForTimeout(500);
      await noSidewaysScroll(page, "200% zoom");
      await page.setViewportSize({ width: 320, height: 256 });
      await noSidewaysScroll(page, "400% zoom");
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addStyleTag({ content: "html { font-size: 200% }" });
      await noSidewaysScroll(page, "200% text on a phone");
      // Words 40% longer, as a translation can be.
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.addStyleTag({ content: "html { font-size: 125% }" });
      await page.evaluate(() => {
        const walk = document.createTreeWalker(
          document.body,
          NodeFilter.SHOW_TEXT,
        );
        const nodes: Text[] = [];
        while (walk.nextNode()) nodes.push(walk.currentNode as Text);
        for (const n of nodes) {
          if (
            /[a-z]{4}/i.test(n.data) &&
            !n.parentElement?.closest("script,style")
          )
            n.data = n.data.replace(
              /[a-z]{4,}/gi,
              (word) => word + word.slice(0, Math.ceil(word.length * 0.4)),
            );
        }
      });
      await noSidewaysScroll(page, "125% text and long words");
    });
  }
});
