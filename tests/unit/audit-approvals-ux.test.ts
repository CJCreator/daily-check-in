import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { resolveApprovalsShortcut } from "@/features/approvals/hooks/useApprovalsKeyboard";

const root = join(import.meta.dir, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const dir = "src/features/approvals/components";
const waiting = read(`${dir}/WaitingSection.tsx`);

describe("approvals audit fixes", () => {
  it("has no raw palette colours or 11px text in approvals files", () => {
    const files = [
      ...readdirSync(join(root, dir)).map((f) => `${dir}/${f}`),
      "src/routes/_authenticated/approvals.tsx",
    ];
    for (const f of files) {
      const src = read(f);
      expect(src).not.toMatch(/text-\[11px\]/);
      expect(src).not.toMatch(
        /(?:red|rose|amber|yellow|orange|emerald|green|sky|blue)-\d{2,3}/,
      );
    }
  });

  it("Approve all is a secondary button, not a solid green one", () => {
    expect(waiting).toMatch(
      /variant="outline"[\s\S]{0,120}Approve all|variant="outline"\s+size="sm"\s+disabled=\{batchAct/,
    );
    expect(waiting).not.toContain("bg-emerald");
  });

  it("action group wraps and the LOP box shows only with a shortfall", () => {
    expect(waiting).toContain("flex w-full flex-wrap");
    expect(waiting).toContain("{hasShortfall && (");
    expect(waiting).toContain("Convert shortfall to Loss of Pay (LOP)");
    expect(waiting).not.toContain("to LWP");
    expect(waiting).toContain("hasShortfall && !!convertToLwpById[request.id]");
  });

  it("buttons name the employee and date, and own requests are labelled", () => {
    expect(waiting).toContain(
      "Approve ${employeeName}'s request for ${dateLabel}",
    );
    expect(waiting).toContain(
      "Reject ${employeeName}'s request for ${dateLabel}",
    );
    expect(waiting).toContain("Your own request");
    expect(waiting).toContain("formatDayShortIst(request.date)");
  });

  it("keeps one comment per request", () => {
    expect(waiting).toContain("commentById");
  });

  it("shortcuts ignore typing in fields", () => {
    const base = {
      key: "a",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
    };
    const ctx = {
      dialogOpen: false,
      rowCount: 3,
      focusedIndex: 0,
      armed: true,
    };
    expect(
      resolveApprovalsShortcut({ ...base, targetIsTextEntry: true }, ctx),
    ).toBeNull();
    expect(
      resolveApprovalsShortcut({ ...base, targetIsTextEntry: false }, ctx),
    ).toBe("approve");
  });

  it("toasts use friendly errors, not raw messages", () => {
    expect(
      read("src/features/approvals/hooks/useApprovalsActions.ts"),
    ).not.toContain("toast.error(e.message)");
    expect(read(`${dir}/ResolveOnBehalfDialog.tsx`)).not.toContain(
      "toast.error(e.message)",
    );
  });

  it("uses the product name CheckInDaily", () => {
    const route = read("src/routes/_authenticated/approvals.tsx");
    expect(route).toContain("CheckInDaily");
    expect(route).not.toContain("Attendance Tracker");
  });
});
