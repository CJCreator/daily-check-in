import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("Approvals comments are per request (DAY-24)", () => {
  const page = read("src/routes/_authenticated/approvals.tsx");
  const waiting = read("src/features/approvals/components/WaitingSection.tsx");
  const actions = read("src/features/approvals/hooks/useApprovalsActions.ts");

  it("the page no longer holds one comment shared by every card", () => {
    expect(page).not.toMatch(/\[comment, setComment\]/);
    expect(page).not.toContain("setComment=");
  });

  it("the decision hook never falls back to a shared comment", () => {
    expect(actions).not.toContain("comment.trim()");
    expect(actions).not.toContain("setComment");
  });

  it("each card reads and writes its own comment by request id", () => {
    expect(waiting).toContain("commentById");
    expect(waiting).toContain("commentById[request.id]");
    expect(waiting).toMatch(/\[request\.id\]: e\.target\.value/);
  });

  it("approve sends only that request's comment, then clears it", () => {
    expect(waiting).toMatch(
      /handleApproveWithDeferredUndo\(\s*request\.id,\s*request,\s*false,\s*commentById\[request\.id\]\?\.trim\(\) \|\| null,/,
    );
    expect(waiting).toMatch(
      /const \{ \[request\.id\]: _sent, \.\.\.rest \} =\s*prev/,
    );
  });

  it("the comment box has a label and a name that includes the request", () => {
    expect(waiting).toContain("htmlFor={`approval-comment-${request.id}`}");
    expect(waiting).toContain("id={`approval-comment-${request.id}`}");
    expect(waiting).toContain("aria-label={`Comment for ");
  });

  it("bulk approve and keyboard approve pass no card comment", () => {
    const keyboard = read(
      "src/features/approvals/hooks/useApprovalsKeyboard.ts",
    );
    expect(
      read("src/features/approvals/components/ApproveAllDialog.tsx"),
    ).toContain('comment: "Bulk approved"');
    expect(keyboard).not.toContain("commentById");
  });
});
