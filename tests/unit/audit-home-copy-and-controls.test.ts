import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";

const read = (p: string) => readFileSync(p, "utf8");
const cockpit = read("src/components/home/CockpitHome.tsx");
const rail = read("src/features/home/ScheduleRail.tsx");
const strip = read("src/features/home/AttentionStrip.tsx");
const collision = read("src/features/home/LeaveCollisionDialog.tsx");
const slot = read("src/features/attendance/SlotSelector.tsx");
const home = read("src/routes/_authenticated/home.tsx");
const team = read("src/components/home/TeamBlock.tsx");
const balance = read("src/components/LeaveBalanceSummary.tsx");
const bits = read("src/components/home/HomeBits.tsx");
const all = [cockpit, rail, strip, collision, slot, home, team, balance, bits];

describe("home audit: owner terms", () => {
  it("uses Check in / Check out, not Start day / End day / punch jargon", () => {
    for (const src of [cockpit, collision, rail]) {
      expect(src).not.toMatch(/Start Day|Start day|End Day|End day/);
    }
    const flat = cockpit.replace(/\s+/g, " ");
    expect(flat).toContain("Check in (Office)");
    expect(flat).toContain("Check out </Button>");
    expect(collision).toContain("Cancel leave and check in");
  });
  it("uses the product name CheckInDaily", () => {
    expect(home).not.toContain("Attendance Tracker");
    expect(home).toContain("CheckInDaily");
  });
  it("has no jargon or celebratory copy", () => {
    for (const src of all) {
      expect(src).not.toMatch(
        /Compliance Guardrail|Contact lead|Shift Clock active|Session concluded|Great job/,
      );
    }
  });
});

describe("home audit: behaviour and accessibility", () => {
  it("does not pre-fill the regularization reason", () => {
    expect(cockpit).not.toContain("Missed punch-out");
    expect(cockpit).toContain('setRegularizationReason("")');
  });
  it("banner heading is not repeated in the paragraph", () => {
    const flat = cockpit.replace(/\s+/g, " ");
    expect(flat).toContain("You did not check out yesterday");
    expect(flat).not.toContain("Incomplete punch yesterday");
  });
  it("announces check-in results and uses friendly error text", () => {
    expect(cockpit).toContain("announce(message");
    expect(cockpit).not.toMatch(/\(err as Error\)\.message/);
    expect(cockpit).toContain("toUserMessage(err");
  });
  it("SlotSelector is a ToggleGroup and keeps its props", () => {
    expect(slot).toContain("ToggleGroup");
    expect(slot).toContain("selected");
    expect(slot).toContain("onSelect");
  });
  it("Home controls keep 44px targets", () => {
    expect(cockpit).not.toContain("sm:min-h-0");
    expect(cockpit).toContain("min-h-11");
  });
  it("attention count has a spoken label", () => {
    expect(strip).toContain("sr-only");
    expect(strip).toContain('plural(g.items.length, "item")');
  });
  it("team block reserves space instead of popping in", () => {
    expect(home).toContain("min-h-96");
    expect(home).toContain('role="status"');
    expect(home).not.toMatch(/showTeam && secondaryReady/);
  });
});

describe("home audit: design tokens", () => {
  const palette =
    /\b(?:bg|text|border|ring|fill|stroke)-(?:red|rose|amber|yellow|orange|emerald|green|sky|blue)-\d{2,3}/;
  it("has no raw palette colours or text-[11px]", () => {
    for (const src of all) {
      expect(src).not.toMatch(palette);
      expect(src).not.toContain("text-[11px]");
      expect(src).not.toMatch(/text-destructive(?!-text|\/|-foreground)/);
    }
  });
  it("shows dates through shared helpers", () => {
    expect(balance).toContain("formatDateIst(token.date)");
    expect(team).toContain("formatDayShortIst(request.date)");
    expect(team).toContain("formatDayShortIst(today)");
  });
});
