import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";

const read = (p: string) =>
  fs.readFileSync(path.resolve(process.cwd(), p), "utf8");
const bell = read("src/components/NotificationBell.tsx");
const page = read("src/routes/_authenticated/notifications.tsx");

describe("notifications audit fixes", () => {
  it("uses tokens, text-xs and the shared Button", () => {
    for (const src of [bell, page]) {
      expect(src).not.toContain("text-[11px]");
      expect(src).not.toMatch(/(amber|red|blue)-\d/);
      expect(src).toContain("<Button");
    }
    expect(bell).not.toContain("bg-foreground");
  });
  it("shows loading skeleton, retry and unread text", () => {
    for (const src of [bell, page]) {
      expect(src).toContain("Loading notifications");
      expect(src).toContain("Try again");
      expect(src).toContain("Unread");
      expect(src).toContain("toastError");
    }
  });
  it("uses shared relative date helper and single toggle handler", () => {
    expect(bell).toContain("formatRelativeIst");
    expect(bell).not.toContain("setOpen((v) => !v)");
  });
  it("announces only on increase", () => {
    expect(bell).toContain("count > prev");
  });
  it("page mark-read is optimistic", () => {
    expect(page).toContain("onMutate");
  });
});
