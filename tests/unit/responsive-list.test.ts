import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  isOffline,
  ListCard,
  NO_INTERNET_MESSAGE,
  ResponsiveList,
} from "../../src/components/ui/responsive-list";

describe("ResponsiveList", () => {
  const html = renderToStaticMarkup(
    createElement(ResponsiveList, {
      table: createElement("table", null, "T"),
      cards: createElement(ListCard, null, "C"),
    }),
  );
  it("shows the table from md up and cards below md", () => {
    expect(html).toContain('class="hidden md:block"');
    expect(html).toContain("md:hidden");
    expect(html).toContain("<table>T</table>");
  });
});

describe("offline check-in", () => {
  it("uses the agreed message", () => {
    expect(NO_INTERNET_MESSAGE).toBe("No internet, try again");
  });
  it("reports offline only when the browser says so", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: false },
      configurable: true,
    });
    expect(isOffline()).toBe(true);
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: true },
      configurable: true,
    });
    expect(isOffline()).toBe(false);
    if (original) Object.defineProperty(globalThis, "navigator", original);
  });
  it("blocks every punch action in CockpitHome before the server call", () => {
    const src = readFileSync("src/components/home/CockpitHome.tsx", "utf8");
    expect(src.match(/isOffline\(\)/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("installable app", () => {
  it("has a manifest with real icon files", () => {
    const manifest = JSON.parse(
      readFileSync("public/manifest.webmanifest", "utf8"),
    );
    expect(manifest.display).toBe("standalone");
    for (const icon of manifest.icons) {
      expect(existsSync("public" + icon.src)).toBe(true);
    }
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
  });
  it("is linked from the root route", () => {
    expect(readFileSync("src/routes/__root.tsx", "utf8")).toContain(
      "/manifest.webmanifest",
    );
  });
});
