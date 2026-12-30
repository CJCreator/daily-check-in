import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import { DEFAULT_DECLARATION, proofSizeProblem } from "@/lib/tax-declarations";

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
