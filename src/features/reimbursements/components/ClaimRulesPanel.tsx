import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  claimRulesQuery,
  useSaveClaimRules,
} from "@/features/reimbursements/hooks/useReimbursements";
import type { ClaimRules } from "@/lib/reimbursements.functions";

type Draft = {
  secondApprovalAbove: string;
  categories: Record<string, { cap: string; taxable: boolean }>;
};

function toDraft(rules: ClaimRules): Draft {
  return {
    secondApprovalAbove:
      rules.secondApprovalAbove == null
        ? ""
        : String(rules.secondApprovalAbove),
    categories: Object.fromEntries(
      rules.categories.map((c) => [
        c.id,
        {
          cap: c.cap_amount == null ? "" : String(c.cap_amount),
          taxable: c.taxable,
        },
      ]),
    ),
  };
}

function RulesForm({ rules }: { rules: ClaimRules }) {
  const save = useSaveClaimRules();
  const [draft, setDraft] = useState<Draft>(() => toDraft(rules));
  useEffect(() => setDraft(toDraft(rules)), [rules]);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (save.isPending) return;
        save.mutate({
          data: {
            secondApprovalAbove: draft.secondApprovalAbove.trim() || null,
            categories: rules.categories.map((c) => ({
              id: c.id,
              capAmount: draft.categories[c.id]?.cap.trim() || null,
              taxable: draft.categories[c.id]?.taxable ?? false,
            })),
          },
        });
      }}
    >
      {!rules.ready && (
        <p
          role="status"
          className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
        >
          Claim rules can be set once a pending update (0136, claim rules) is
          applied to your account. Until then there are no caps, no claim is
          taxed and no claim needs an extra approval.
        </p>
      )}
      <div className="max-w-sm space-y-1.5">
        <Label htmlFor="rules-second-approval">
          Extra approval for claims above (INR)
        </Label>
        <Input
          id="rules-second-approval"
          type="number"
          inputMode="decimal"
          min="0.01"
          step="0.01"
          placeholder="Leave empty to turn off"
          disabled={!rules.ready}
          value={draft.secondApprovalAbove}
          onChange={(e) =>
            setDraft((d) => ({ ...d, secondApprovalAbove: e.target.value }))
          }
        />
        <p className="text-xs text-muted-foreground">
          A claim above this amount needs a second approval from a different
          approver. Applies to claims filed after you save.
        </p>
      </div>
      <DataTableFrame className="rounded-md border bg-card text-card-foreground shadow-xs">
        <table className="w-full text-xs">
          <thead className="bg-muted/50">
            <tr>
              <th className="px-4 py-2.5 text-left font-medium">Category</th>
              <th className="px-4 py-2.5 text-left font-medium">
                Cap per claim (INR)
              </th>
              <th className="px-4 py-2.5 text-left font-medium">Taxable</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {rules.categories.map((c) => {
              const row = draft.categories[c.id] ?? { cap: "", taxable: false };
              return (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-medium">
                    {c.label}
                    {!c.active && (
                      <span className="ml-2 font-normal text-muted-foreground">
                        (not in use)
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Input
                      aria-label={`Cap per claim for ${c.label}`}
                      className="w-40"
                      type="number"
                      inputMode="decimal"
                      min="0.01"
                      step="0.01"
                      placeholder="No cap"
                      disabled={!rules.ready}
                      value={row.cap}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          categories: {
                            ...d.categories,
                            [c.id]: { ...row, cap: e.target.value },
                          },
                        }))
                      }
                    />
                  </td>
                  <td className="px-4 py-3">
                    <Checkbox
                      aria-label={`${c.label} claims are taxable`}
                      disabled={!rules.ready}
                      checked={row.taxable}
                      onCheckedChange={(v) =>
                        setDraft((d) => ({
                          ...d,
                          categories: {
                            ...d.categories,
                            [c.id]: { ...row, taxable: v === true },
                          },
                        }))
                      }
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </DataTableFrame>
      <p className="text-xs text-muted-foreground">
        Taxable claims are paid as taxable pay and TDS applies to them. Changes
        apply to claims filed after you save; claims already filed keep the
        rules they were filed under.
      </p>
      <Button type="submit" disabled={!rules.ready || save.isPending}>
        {save.isPending ? "Saving..." : "Save claim rules"}
      </Button>
    </form>
  );
}

/** HR with payroll access: per-category caps, taxable flags and the extra-approval amount. */
export function ClaimRulesPanel() {
  const query = useQuery(claimRulesQuery);
  return (
    <QueryState query={query}>
      {(rules) => <RulesForm rules={rules} />}
    </QueryState>
  );
}
