import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  normalizeDeclaration,
  type DeclarationFields,
} from "@/lib/tax-declarations";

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

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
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
