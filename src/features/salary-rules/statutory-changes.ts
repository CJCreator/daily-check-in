import { formatInr } from "@/lib/format";
import type { RuleParams } from "@/lib/payroll";

export type StatutoryChange = { label: string; from: string; to: string };

const pct = (n: number) => `${Number(n)}%`;
const rupees = (n: number) => formatInr(n, { decimals: "auto" });

const FIELDS: {
  key:
    | "pf_rate_percentage"
    | "pf_wage_ceiling"
    | "esi_rate_percentage"
    | "esi_wage_ceiling";
  label: string;
  fmt: (n: number) => string;
}[] = [
  { key: "pf_rate_percentage", label: "PF rate", fmt: pct },
  { key: "pf_wage_ceiling", label: "PF wage ceiling", fmt: rupees },
  { key: "esi_rate_percentage", label: "ESI rate", fmt: pct },
  { key: "esi_wage_ceiling", label: "ESI gross threshold", fmt: rupees },
];

/** PF and ESI values that differ between the saved rule and the draft. */
export function statutoryChanges(
  saved: RuleParams,
  draft: RuleParams,
): StatutoryChange[] {
  return FIELDS.filter(
    (f) => Number(saved[f.key]) !== Number(draft[f.key]),
  ).map((f) => ({
    label: f.label,
    from: f.fmt(saved[f.key]),
    to: f.fmt(draft[f.key]),
  }));
}
