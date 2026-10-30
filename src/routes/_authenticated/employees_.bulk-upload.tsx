import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { BulkUploadFlow } from "@/components/BulkUploadFlow";
import { NotifyDialog } from "@/components/NotifyDialog";
import { Button } from "@/components/ui/button";
import { EMPLOYEE_BULK_SPEC, TEMPLATE_NOTES } from "@/lib/bulk-employees";
import type { BulkRowResult } from "@/lib/bulk-upload";
import {
  commitEmployeeBatch,
  validateEmployeeBatch,
} from "@/lib/bulk-onboarding.functions";
import { createTeam as createTeamFn } from "@/lib/employee.functions";
import { meQuery, teamsQuery } from "@/lib/data";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/employees_/bulk-upload")({
  head: () => ({
    meta: [
      { title: "Bulk onboarding — CheckInDaily" },
      {
        name: "description",
        content:
          "Add many employees at once from an Excel template, with a validated review before anything is created.",
      },
      { property: "og:title", content: "Bulk onboarding" },
      {
        property: "og:description",
        content: "Add many employees at once from an Excel template.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: BulkUploadPage,
});

function BulkUploadPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const meQ = useQuery(meQuery);
  const { data: me } = meQ;
  const { data: teams = [] } = useQuery(teamsQuery);
  const [justAdded, setJustAdded] = useState<
    { employeeId: string; name: string }[]
  >([]);
  const [notifyOpen, setNotifyOpen] = useState(false);

  const validate = useServerFn(validateEmployeeBatch);
  const commit = useServerFn(commitEmployeeBatch);
  const createTeamServer = useServerFn(createTeamFn);

  const myRoles = me?.roles ?? [];
  const isHr = holdsAtLeast(myRoles, "people.edit", "org");
  const canOnboard =
    holdsAtLeast(myRoles, "people.onboard", "org") ||
    roleGrantsAtLeast(myRoles, "manager", "people.onboard", "managed");
  const redirectTo = useMemo(
    () =>
      typeof window === "undefined"
        ? ""
        : `${window.location.origin}/set-password`,
    [],
  );
  const teamNames = useMemo(
    () => new Set(teams.map((t) => t.name.toLowerCase())),
    [teams],
  );

  async function createTeam(name: string) {
    try {
      await createTeamServer({ data: { name } });
      await queryClient.invalidateQueries({ queryKey: ["teams"] });
      toast.success(`Team "${name}" created — re-check the rows`);
    } catch (err: any) {
      toast.error(err.message || "Failed to create team.");
    }
  }

  if (!me) {
    return (
      <AppShell title="Bulk onboarding">
        <QueryState query={meQ}>{() => null}</QueryState>
      </AppShell>
    );
  }

  if (!canOnboard) {
    return (
      <AppShell title="Bulk onboarding">
        <p className="text-sm text-muted-foreground">
          You don't have access to onboarding.
        </p>
      </AppShell>
    );
  }

  return (
    <AppShell
      wide
      title="Bulk onboarding"
      actions={
        <Button variant="outline" size="sm" asChild>
          <Link to="/employees">
            <ArrowLeft className="mr-1.5 size-4" /> Employees
          </Link>
        </Button>
      }
    >
      <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
        Download the template, fill it in, then upload it. Nothing is created
        until you review the rows and choose to add them — invalid rows can be
        fixed right here and re-checked.
      </p>

      <BulkUploadFlow
        spec={EMPLOYEE_BULK_SPEC}
        notes={TEMPLATE_NOTES}
        onValidate={(args) => validate({ data: args })}
        onCommit={(args) => commit({ data: { ...args, redirectTo } })}
        onCommitted={(created) => {
          if (!created.length) return;
          setJustAdded((prev) => [...prev, ...created]);
          queryClient.invalidateQueries({ queryKey: ["employees"] });
          router.invalidate();
        }}
        renderRowAction={(row: BulkRowResult) => {
          const name = (row.data["team"] ?? "").trim();
          if (
            !isHr ||
            !row.errors["team"] ||
            !name ||
            teamNames.has(name.toLowerCase())
          )
            return null;
          return (
            <button
              className="underline underline-offset-2"
              onClick={() => createTeam(name)}
            >
              Create team "{name}"
            </button>
          );
        }}
      />

      {justAdded.length > 0 && (
        <div className="mt-6 rounded-md border bg-card p-4">
          <h2 className="text-sm font-semibold">
            {justAdded.length} accounts added
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            They show as “Pending first login” until they sign in. Send them
            their set-up email now if you like.
          </p>
          <Button
            className="mt-3"
            size="sm"
            onClick={() => setNotifyOpen(true)}
          >
            Send onboarding invitation
          </Button>
        </div>
      )}

      <NotifyDialog
        open={notifyOpen}
        onOpenChange={setNotifyOpen}
        employees={justAdded.map((a) => ({ id: a.employeeId, name: a.name }))}
      />
    </AppShell>
  );
}
