import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import { DEFAULT_DECLARATION } from "@/lib/tax-declarations";

afterEach(() => setSystemTime());

function deductions(today: string, financialYear: string) {
  setSystemTime(new Date(`${today}T06:00:00Z`));
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={{
          ...DEFAULT_DECLARATION,
          regime: "old",
          section_80c: 150000,
        }}
        readOnly={false}
        saving={false}
        onSave={() => {}}
        financialYear={financialYear}
        cutoff="02-15"
      />
    </QueryClientProvider>,
  );
  return /Total deductions:<\/span><span[^>]*>₹(?:<!-- -->)?([\d,]+)/.exec(
    html,
  )?.[1];
}

describe("the estimate on the declaration screen", () => {
  it("counts nothing HR never checked from the cut-off day on, as pay does", () => {
    expect(deductions("2027-02-15", "2026-27")).toBe("50,000");
    expect(deductions("2027-03-01", "2026-27")).toBe("50,000");
  });

  it("counts claims before the cut-off, and for next year", () => {
    expect(deductions("2027-02-14", "2026-27")).toBe("2,00,000");
    expect(deductions("2027-03-01", "2027-28")).toBe("2,00,000");
  });
});
