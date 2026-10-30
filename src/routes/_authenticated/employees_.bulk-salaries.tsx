import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { BulkUploadFlow } from "@/components/BulkUploadFlow";
import { Button } from "@/components/ui/button";
import { SALARY_BULK_SPEC, SALARY_TEMPLATE_NOTES } from "@/lib/bulk-salaries";
import {
  commitSalaryBatch,
  validateSalaryBatch,
} from "@/lib/bulk-salaries.functions";
import { isHrAdmin, meQuery } from "@/lib/data";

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
        <p className="text-sm text-muted-foreground">
          Only HR / Admin can upload or change base salaries.
        </p>
      </AppShell>
    );
  }

  return (
    <AppShell
      wide
      title="Bulk salary update"
      actions={
        <Button variant="outline" size="sm" asChild>
          <Link to="/employees">
            <ArrowLeft className="mr-1.5 size-4" /> Employees
          </Link>
        </Button>
      }
    >
      <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
        Download the template, fill in each person's Employee ID or email and
        their new base salary, then upload it. Nothing changes until you review
        the rows and choose to apply them — rows with problems can be fixed here
        and re-checked. New amounts only affect payroll runs created afterwards.
      </p>

      <BulkUploadFlow
        spec={SALARY_BULK_SPEC}
        notes={SALARY_TEMPLATE_NOTES}
        onValidate={(args) => validate({ data: args })}
        onCommit={(args) => commit({ data: args })}
        commitLabel={(n) => `Update ${n} ${n === 1 ? "salary" : "salaries"}`}
        committedLabel={(n) =>
          `${n} ${n === 1 ? "salary" : "salaries"} updated`
        }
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
