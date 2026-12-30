import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { AppShell } from "@/components/AppShell";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { QueryState } from "@/components/QueryState";
import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import { PreviousEmployerCard } from "@/features/tax/components/PreviousEmployerCard";
import { Form16Button } from "@/features/tax/components/Form16Button";
import { useSaveTaxDeclaration } from "@/features/tax/hooks/useTaxDeclaration";
import { formatDateIst } from "@/lib/format";
import { employeesQuery, meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";
import {
  getTaxDeclaration,
  listChangedDeclarations,
} from "@/lib/tax.functions";
import { financialYearOf } from "@/lib/tax-declarations";
import { getTodayInIst } from "@/lib/timezone";

export const Route = createFileRoute("/_authenticated/tax-declaration")({
  head: () => ({
    meta: [
      { title: "Tax declaration — CheckInDaily" },
      {
        name: "description",
        content:
          "Choose your tax regime and declare investments so payroll deducts the right TDS.",
      },
    ],
  }),
  component: TaxDeclarationPage,
});

function TaxDeclarationPage() {
  const { data: me } = useQuery(meQuery);
  const isHr = me ? holdsAtLeast(me.roles, "salary.view", "org") : false;
  const current = financialYearOf(getTodayInIst());
  const next = financialYearOf(`${Number(current.slice(0, 4)) + 1}-04-01`);
  const [financialYear, setFinancialYear] = useState(current);
  const [employeeId, setEmployeeId] = useState<string>("");
  const employees = useQuery({ ...employeesQuery, enabled: isHr });

  const load = useServerFn(getTaxDeclaration);
  const query = useQuery({
    queryKey: ["tax-declaration", financialYear, employeeId || "me"],
    queryFn: () =>
      load({ data: { financialYear, employeeId: employeeId || null } }),
    enabled: Boolean(me),
  });
  const save = useSaveTaxDeclaration(financialYear);
  const listChanged = useServerFn(listChangedDeclarations);
  const changed = useQuery({
    queryKey: ["tax-declaration", "changed", financialYear],
    queryFn: () => listChanged({ data: { financialYear } }),
    enabled: isHr,
  });

  return (
    <AppShell title="Tax declaration">
      <div className="max-w-3xl space-y-5">
        <p className="text-sm text-muted-foreground">
          Payroll uses this to work out the TDS taken from your salary each
          month. If you do not declare, the new tax regime applies with no
          investments. You can change it during the year and the remaining
          months adjust.
        </p>

        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1">
            <label htmlFor="fy" className="text-xs font-medium">
              Financial year
            </label>
            <select
              id="fy"
              value={financialYear}
              onChange={(e) => setFinancialYear(e.target.value)}
              className="h-9 rounded-md border bg-background px-2 text-sm"
            >
              {[current, next].map((fy) => (
                <option key={fy} value={fy}>
                  {fy}
                </option>
              ))}
            </select>
          </div>
          {isHr && (
            <div className="space-y-1">
              <label htmlFor="employee" className="text-xs font-medium">
                Employee (view only)
              </label>
              <Select
                value={employeeId || "me"}
                onValueChange={(v) => setEmployeeId(v === "me" ? "" : v)}
              >
                <SelectTrigger id="employee" className="min-w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="me">My own declaration</SelectItem>
                  {(employees.data ?? []).map((emp) => (
                    <SelectItem key={emp.id} value={emp.id}>
                      {emp.name}
                      {changed.data?.includes(emp.id) &&
                        " (changed after HR's check)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {changed.isError && (
          <p role="alert" className="text-sm text-destructive-text">
            Could not check which declarations changed after HR&apos;s check.
          </p>
        )}

        <QueryState query={query}>
          {(view) => (
            <section className="space-y-4 surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">
                    {view.readOnly ? view.employeeName : "Your declaration"} for{" "}
                    {view.financialYear}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {view.filed
                      ? `Submitted. Last saved ${view.updatedAt ? formatDateIst(view.updatedAt) : ""}.`
                      : view.readOnly
                        ? "Not filed. Payroll uses the new regime with no investments."
                        : "Not filed yet. Payroll uses the new regime with no investments until you save."}
                  </p>
                </div>
                {view.readOnly && (
                  <Form16Button
                    financialYear={view.financialYear}
                    employeeId={view.employeeId}
                  />
                )}
              </div>
              <DeclarationForm
                key={`${view.employeeId}:${view.financialYear}:${view.updatedAt ?? "new"}`}
                initial={view.declaration}
                saved={Boolean(view.updatedAt)}
                readOnly={view.readOnly}
                saving={save.isPending}
                onSave={(declaration) => save.mutateAsync(declaration)}
                financialYear={view.financialYear}
                cutoff={view.cutoff}
                employeeId={view.employeeId}
                isHr={isHr}
                updatedAt={view.updatedAt}
              />
            </section>
          )}
        </QueryState>

        {isHr && employeeId && (
          <PreviousEmployerCard
            employeeId={employeeId}
            financialYear={financialYear}
          />
        )}
      </div>
    </AppShell>
  );
}
