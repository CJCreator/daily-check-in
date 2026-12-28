import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { BackLink } from "@/components/BackLink";
import { QueryState } from "@/components/QueryState";
import { BulkUploadFlow } from "@/components/BulkUploadFlow";
import { SALARY_BULK_SPEC, SALARY_TEMPLATE_NOTES } from "@/lib/bulk-salaries";
import {
  commitSalaryBatch,
  validateSalaryBatch,
} from "@/lib/bulk-salaries.functions";
import { isHrAdmin, meQuery } from "@/lib/data";
import { formatInr, plural } from "@/lib/format";

export const Route = createFileRoute(
  "/_authenticated/employees_/bulk-salaries",
)({
  head: () => ({
    meta: [
      { title: "Bulk salary update — CheckInDaily" },
      {
        name: "description",
        content:
          "Update base salary for many employees at once from an Excel template, with a validated review first.",
      },
      { property: "og:title", content: "Bulk salary update" },
      {
        property: "og:description",
        content: "Update base salary for many employees at once.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: BulkSalariesPage,
});

function BulkSalariesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const meQ = useQuery(meQuery);
  const { data: me } = meQ;

  const validate = useServerFn(validateSalaryBatch);
  const commit = useServerFn(commitSalaryBatch);

  const roles = me?.roles ?? [];
  const isHr = isHrAdmin(roles);

  if (!me) {
    return (
      <AppShell title="Bulk salary update">
        <QueryState query={meQ}>{() => null}</QueryState>
      </AppShell>
    );
  }

  if (!isHr) {
    return (
      <AppShell title="Bulk salary update">
        <AccessDenied
          reason="Only HR admins can upload or change base salaries."
          homeTo="/employees"
          homeLabel="Back to People"
        />
      </AppShell>
    );
  }

  return (
    <AppShell
      wide
      title="Bulk salary update"
      actions={<BackLink to="/employees" label="People" />}
    >
      <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
        Download the template, fill in each person's Employee ID or email and
        their new base salary, then upload it. Nothing changes until you review
        the rows and choose to apply them. Rows with problems can be fixed here
        and re-checked. Each new amount is saved as a dated salary revision from
        the Effective From date (today if left blank). A date inside a month
        already paid adds arrears to the next payroll run.
      </p>

      <BulkUploadFlow
        spec={SALARY_BULK_SPEC}
        notes={SALARY_TEMPLATE_NOTES}
        onValidate={(args) => validate({ data: args })}
        onCommit={(args) => commit({ data: args })}
        commitLabel={(n) => `Update ${plural(n, "salary", "salaries")}`}
        committedLabel={(n) => `${plural(n, "salary", "salaries")} updated`}
        changeLabel="Current → new (monthly)"
        renderChange={(row) => {
          const next = Number(
            (row.data["base_salary"] ?? "").replace(/[, ]/g, ""),
          );
          if (row.status !== "valid" || !Number.isFinite(next))
            return <span className="text-muted-foreground">—</span>;
          return (
            <>
              <span className="text-muted-foreground">
                {formatInr(row.currentSalary, {
                  decimals: "auto",
                  fallback: "Not set",
                })}
              </span>
              {" → "}
              <span className="font-medium">
                {formatInr(next, { decimals: "auto" })}
              </span>
            </>
          );
        }}
        confirmCommit={(ready) => {
          const changes = ready.map((row) => {
            const next = Number(
              (row.data["base_salary"] ?? "").replace(/[, ]/g, ""),
            );
            return { next, current: row.currentSalary ?? 0 };
          });
          const total = changes.reduce(
            (sum, c) => sum + (c.next - c.current),
            0,
          );
          const noCurrent = ready.filter((r) => r.currentSalary == null).length;
          return {
            title: `Update ${plural(ready.length, "salary", "salaries")}?`,
            confirmLabel: `Update ${plural(ready.length, "salary", "salaries")}`,
            description:
              "This replaces each person's base salary. It does not change payroll runs that already exist. The old and new amounts are saved in the audit log.",
            body: (
              <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
                <p>
                  Total monthly change:{" "}
                  <strong className="tabular-nums">
                    {total > 0 ? "+" : total < 0 ? "−" : ""}
                    {formatInr(Math.abs(total), { decimals: "auto" })}
                  </strong>
                </p>
                {noCurrent > 0 && (
                  <p className="text-muted-foreground">
                    {plural(noCurrent, "person")} had no salary set, so their
                    full new amount counts as the change.
                  </p>
                )}
              </div>
            ),
          };
        }}
        onCommitted={(updated) => {
          if (!updated.length) return;
          queryClient.invalidateQueries({ queryKey: ["employees"] });
          queryClient.invalidateQueries({ queryKey: ["base-salaries"] });
          router.invalidate();
        }}
      />
    </AppShell>
  );
}
