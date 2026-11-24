import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  normalizeDeclaration,
  type DeclarationFields,
} from "@/lib/tax-declarations";
import { calculateProjectedMonthlyTds, type TaxDeclarations } from "@/lib/tax";

type AmountKey =
  | "section_80c"
  | "section_80d"
  | "section_80ccd_1b"
  | "section_80e"
  | "section_80g"
  | "section_80tta"
  | "section_24b"
  | "other_exemptions";

const AMOUNT_FIELDS: { key: AmountKey; label: string; hint: string }[] = [
  {
    key: "section_80c",
    label: "Section 80C",
    hint: "PF, ELSS, life insurance, tuition fees. Up to 1,50,000.",
  },
  {
    key: "section_80d",
    label: "Section 80D",
    hint: "Medical insurance premium. Up to 1,00,000.",
  },
  {
    key: "section_80ccd_1b",
    label: "Section 80CCD(1B)",
    hint: "Additional NPS contribution. Up to 50,000.",
  },
  {
    key: "section_80e",
    label: "Section 80E",
    hint: "Interest on an education loan.",
  },
  { key: "section_80g", label: "Section 80G", hint: "Donations." },
  {
    key: "section_80tta",
    label: "Section 80TTA",
    hint: "Savings account interest. Up to 10,000.",
  },
  {
    key: "section_24b",
    label: "Section 24(b)",
    hint: "Home loan interest. Up to 2,00,000.",
  },
  {
    key: "other_exemptions",
    label: "Other exemptions",
    hint: "Any other amount you can claim.",
  },
];

const REGIMES = [
  ["new", "New regime", "Lower slab rates. No investment deductions."],
  ["old", "Old regime", "Higher slab rates. Claim the deductions below."],
] as const;

interface Props {
  initial: DeclarationFields;
  readOnly: boolean;
  saving: boolean;
  onSave: (declaration: DeclarationFields) => void;
}

export function DeclarationForm({ initial, readOnly, saving, onSave }: Props) {
  const [form, setForm] = useState<Record<string, string | boolean | number>>(
    () => ({ ...initial, landlord_pan: initial.landlord_pan ?? "" }),
  );
  const [error, setError] = useState<string | null>(null);
  const [simulatedSalary, setSimulatedSalary] = useState<string>("1200000");
  const old = form["regime"] === "old";

  function set(key: string, value: string | boolean) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function submit() {
    try {
      const declaration = normalizeDeclaration(form);
      setError(null);
      onSave(declaration);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the declaration.");
    }
  }

  // Real-time tax regime simulation
  const annualGross = Math.max(0, Number(simulatedSalary) || 0);
  const monthlyGross = Math.round(annualGross / 12);

  const currentDeclarations: Partial<TaxDeclarations> = {
    regime: "old",
    section_80c: Number(form["section_80c"] || 0),
    section_80d: Number(form["section_80d"] || 0),
    section_80ccd_1b: Number(form["section_80ccd_1b"] || 0),
    section_80e: Number(form["section_80e"] || 0),
    section_80g: Number(form["section_80g"] || 0),
    section_80tta: Number(form["section_80tta"] || 0),
    section_24b: Number(form["section_24b"] || 0),
    annual_rent_paid: Number(form["annual_rent_paid"] || 0),
    metro_city: Boolean(form["metro_city"]),
    other_exemptions: Number(form["other_exemptions"] || 0),
  };

  const newRegimeSim = calculateProjectedMonthlyTds({
    ytdGross: 0,
    ytdTdsDeducted: 0,
    currentMonthGross: monthlyGross,
    monthsCompleted: 0,
    regime: "new",
  });

  const oldRegimeSim = calculateProjectedMonthlyTds({
    ytdGross: 0,
    ytdTdsDeducted: 0,
    currentMonthGross: monthlyGross,
    monthsCompleted: 0,
    regime: "old",
    declarations: currentDeclarations,
  });

  const newAnnualTax = newRegimeSim.annualTaxResult.totalAnnualTax;
  const oldAnnualTax = oldRegimeSim.annualTaxResult.totalAnnualTax;
  const newMonthlyTds = newRegimeSim.monthlyTds;
  const oldMonthlyTds = oldRegimeSim.monthlyTds;

  const annualVariance = Math.abs(newAnnualTax - oldAnnualTax);
  const monthlyVariance = Math.abs(newMonthlyTds - oldMonthlyTds);
  const recommendedRegime =
    newAnnualTax < oldAnnualTax
      ? "new"
      : oldAnnualTax < newAnnualTax
        ? "old"
        : "equal";

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {/* Real-time Side-by-Side Tax Regime Simulator (F-04 / E-01) */}
      <div className="rounded-md border border-border bg-card p-4 space-y-4 shadow-none">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-border/70">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Tax Regime Simulator
            </h3>
            <p className="text-xs text-muted-foreground">
              Real-time projection under Section 115BAC (New Regime) vs. Old
              Regime
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="simSalary" className="text-xs whitespace-nowrap">
              Simulated Gross:
            </Label>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                ₹
              </span>
              <Input
                id="simSalary"
                inputMode="decimal"
                value={simulatedSalary}
                onChange={(e) => setSimulatedSalary(e.target.value)}
                className="h-8 w-36 pl-6 text-xs"
                placeholder="12,00,000"
              />
            </div>
          </div>
        </div>

        {/* Side-by-Side Comparison Grid */}
        <div className="grid gap-3 sm:grid-cols-2">
          {/* Section 115BAC - New Regime */}
          <div
            className={`rounded-md border p-3.5 space-y-2.5 transition-colors ${
              form["regime"] === "new"
                ? "border-primary bg-primary/5"
                : "border-border bg-background/50"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Section 115BAC (New Regime)
              </span>
              {recommendedRegime === "new" && (
                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  Recommended
                </span>
              )}
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Standard Deduction:</span>
                <span className="font-medium text-foreground">
                  ₹
                  {newRegimeSim.annualTaxResult.standardDeduction.toLocaleString(
                    "en-IN",
                  )}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Net Taxable Income:</span>
                <span className="font-medium text-foreground">
                  ₹
                  {newRegimeSim.annualTaxResult.netTaxableIncome.toLocaleString(
                    "en-IN",
                  )}
                </span>
              </div>
              <div className="flex justify-between border-t border-border/50 pt-1 font-semibold text-foreground">
                <span>Projected Annual Tax:</span>
                <span className="text-primary tabular-nums">
                  ₹{newAnnualTax.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>Monthly TDS:</span>
                <span className="font-medium tabular-nums">
                  ₹{newMonthlyTds.toLocaleString("en-IN")}/mo
                </span>
              </div>
            </div>

            {!readOnly && (
              <button
                type="button"
                onClick={() => set("regime", "new")}
                className="w-full text-center text-xs text-primary hover:underline font-medium pt-1 cursor-pointer"
              >
                {form["regime"] === "new"
                  ? "✓ Currently Selected"
                  : "Switch to New Regime"}
              </button>
            )}
          </div>

          {/* Old Regime */}
          <div
            className={`rounded-md border p-3.5 space-y-2.5 transition-colors ${
              form["regime"] === "old"
                ? "border-primary bg-primary/5"
                : "border-border bg-background/50"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Old Regime
              </span>
              {recommendedRegime === "old" && (
                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  Recommended
                </span>
              )}
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Total Deductions:</span>
                <span className="font-medium text-foreground">
                  ₹
                  {oldRegimeSim.annualTaxResult.totalDeductions.toLocaleString(
                    "en-IN",
                  )}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Net Taxable Income:</span>
                <span className="font-medium text-foreground">
                  ₹
                  {oldRegimeSim.annualTaxResult.netTaxableIncome.toLocaleString(
                    "en-IN",
                  )}
                </span>
              </div>
              <div className="flex justify-between border-t border-border/50 pt-1 font-semibold text-foreground">
                <span>Projected Annual Tax:</span>
                <span className="text-primary tabular-nums">
                  ₹{oldAnnualTax.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>Monthly TDS:</span>
                <span className="font-medium tabular-nums">
                  ₹{oldMonthlyTds.toLocaleString("en-IN")}/mo
                </span>
              </div>
            </div>

            {!readOnly && (
              <button
                type="button"
                onClick={() => set("regime", "old")}
                className="w-full text-center text-xs text-primary hover:underline font-medium pt-1 cursor-pointer"
              >
                {form["regime"] === "old"
                  ? "✓ Currently Selected"
                  : "Switch to Old Regime"}
              </button>
            )}
          </div>
        </div>

        {/* Variance Summary Callout */}
        <div className="rounded-md bg-muted/40 border border-border/60 p-2.5 text-xs text-muted-foreground">
          {recommendedRegime === "new" ? (
            <p>
              <strong className="text-foreground">Variance Insight:</strong>{" "}
              Section 115BAC (New Regime with ₹75k standard deduction) saves{" "}
              <strong className="text-foreground">
                ₹{annualVariance.toLocaleString("en-IN")}
              </strong>{" "}
              in annual tax (~
              <strong className="text-foreground">
                ₹{monthlyVariance.toLocaleString("en-IN")}/mo
              </strong>{" "}
              TDS variance) over Old Regime.
            </p>
          ) : recommendedRegime === "old" ? (
            <p>
              <strong className="text-foreground">Variance Insight:</strong> Old
              Regime saves{" "}
              <strong className="text-foreground">
                ₹{annualVariance.toLocaleString("en-IN")}
              </strong>{" "}
              in annual tax (~
              <strong className="text-foreground">
                ₹{monthlyVariance.toLocaleString("en-IN")}/mo
              </strong>{" "}
              TDS variance) with your declared investments.
            </p>
          ) : (
            <p>
              <strong className="text-foreground">Variance Insight:</strong>{" "}
              Both regimes yield identical tax liability (₹0) for this simulated
              income level.
            </p>
          )}
        </div>
      </div>
      <fieldset className="space-y-2" disabled={readOnly}>
        <legend className="text-sm font-semibold">Tax regime</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {REGIMES.map(([value, title, text]) => (
            <label
              key={value}
              className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"
            >
              <input
                type="radio"
                name="regime"
                value={value}
                checked={form["regime"] === value}
                onChange={() => set("regime", value)}
                className="mt-1"
              />
              <span>
                <span className="block font-medium">{title}</span>
                <span className="block text-xs text-muted-foreground">
                  {text}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {old ? (
        <fieldset className="space-y-4" disabled={readOnly}>
          <legend className="text-sm font-semibold">
            Investments and deductions for the year
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {AMOUNT_FIELDS.map(({ key, label, hint }) => (
              <div key={key} className="space-y-1">
                <Label htmlFor={key}>{label}</Label>
                <Input
                  id={key}
                  inputMode="decimal"
                  value={String(form[key] ?? 0)}
                  onChange={(e) => set(key, e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="annual_rent_paid">Annual rent paid</Label>
              <Input
                id="annual_rent_paid"
                inputMode="decimal"
                value={String(form["annual_rent_paid"] ?? 0)}
                onChange={(e) => set("annual_rent_paid", e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Used for the HRA exemption.
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="landlord_pan">Landlord PAN</Label>
              <Input
                id="landlord_pan"
                value={String(form["landlord_pan"] ?? "")}
                onChange={(e) =>
                  set("landlord_pan", e.target.value.toUpperCase())
                }
                maxLength={10}
              />
              <p className="text-xs text-muted-foreground">
                Needed when rent is over 1,00,000 a year.
              </p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form["metro_city"] === true}
              onChange={(e) => set("metro_city", e.target.checked)}
            />
            I live in a metro city (Delhi, Mumbai, Kolkata or Chennai)
          </label>
        </fieldset>
      ) : (
        <p className="text-xs text-muted-foreground">
          The new regime allows the standard deduction only, so there is nothing
          else to declare.
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      {!readOnly && (
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save declaration"}
        </Button>
      )}
    </form>
  );
}
