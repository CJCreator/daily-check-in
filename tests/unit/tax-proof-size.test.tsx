import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import { DEFAULT_DECLARATION, proofSizeProblem } from "@/lib/tax-declarations";
import { proofFileInput } from "@/lib/tax.functions";

const LIMIT = 3 * 1024 * 1024;

describe("the size of a tax proof", () => {
  it("is accepted up to 3 MB", () => {
    expect(proofSizeProblem(LIMIT - 1)).toBeNull();
    expect(proofSizeProblem(LIMIT)).toBeNull();
  });

  it("is refused over 3 MB, naming the limit", () => {
    expect(proofSizeProblem(LIMIT + 1)).toBe(
      "The file is larger than 3 MB. Upload a smaller scan or photo.",
    );
  });

  it("is stated next to the upload box", () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <DeclarationForm
          initial={DEFAULT_DECLARATION}
          readOnly={false}
          saving={false}
          onSave={() => {}}
          financialYear="2026-27"
        />
      </QueryClientProvider>,
    );
    expect(html).toContain("PDF, PNG or JPG, up to 3 MB.");
  });
});

describe("the server's check on a proof file", () => {
  const file = (bytes: number) => ({
    financialYear: "2026-27",
    fileName: "scan.pdf",
    contentType: "application/pdf",
    base64: Buffer.alloc(bytes).toString("base64"),
  });

  it("takes a file of exactly 3 MB", () => {
    expect(proofFileInput(file(LIMIT)).bytes.byteLength).toBe(LIMIT);
  });

  it("refuses one byte more, and anything far larger", () => {
    for (const bytes of [LIMIT + 1, LIMIT * 2])
      expect(() => proofFileInput(file(bytes))).toThrow(
        "The file is larger than 3 MB.",
      );
  });
});
