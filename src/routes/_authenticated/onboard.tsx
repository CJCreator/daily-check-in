import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  employeesQuery,
  meQuery,
  ROLE_LABEL,
  teamsQuery,
  type Role,
} from "@/lib/data";
import { onboardUser } from "@/lib/onboarding.functions";
import { resendInvitation } from "@/lib/employee.functions";

export const Route = createFileRoute("/_authenticated/onboard")({
  head: () => ({
    meta: [
      { title: "Onboard users — Attendance Tracker" },
      {
        name: "description",
        content:
          "Create accounts for new joiners and invite them to set a password.",
      },
      { property: "og:title", content: "Onboard users" },
      {
        property: "og:description",
        content: "Create accounts for new joiners and send an invitation.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: OnboardPage,
});

function OnboardPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const onboard = useServerFn(onboardUser);

  const isHr = me?.roles.includes("hr_admin") ?? false;
  const isManager = me?.roles.includes("manager") ?? false;

  const { data: myTeamIds = [] } = useQuery({
    queryKey: ["my-managed-teams", me?.employee?.id],
    enabled: !!me?.employee?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("manager_teams")
        .select("team_id")
        .eq("manager_employee_id", me!.employee!.id);
      if (error) throw error;
      return (data ?? []).map((r) => r.team_id as string);
    },
  });

  const availableTeams = useMemo(
    () => (isHr ? teams : teams.filter((t) => myTeamIds.includes(t.id))),
    [isHr, teams, myTeamIds],
  );
  const availableRoles: Role[] = isHr
    ? ["employee", "team_lead", "manager", "hr_admin"]
    : ["employee", "team_lead"];

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("employee");
  const [teamId, setTeamId] = useState("");
  const [phone, setPhone] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [reportingManagerId, setReportingManagerId] = useState("");
  const [skipLevelManagerId, setSkipLevelManagerId] = useState("");
  const [hrContactId, setHrContactId] = useState("");

  const pending = employees.filter((e) => e.status === "pending");

  const submit = useMutation({
    mutationFn: async () =>
      onboard({
        data: {
          name,
          email,
          role,
          teamId: teamId || null,
          phoneNumber: phone || null,
          employeeCode: employeeCode || null,
          reportingManagerId: reportingManagerId || null,
          skipLevelManagerId: skipLevelManagerId || null,
          hrContactId: hrContactId || null,
          redirectTo: `${window.location.origin}/set-password`,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      queryClient.invalidateQueries({ queryKey: ["all-roles"] });
      setName("");
      setEmail("");
      setTeamId("");
      setRole("employee");
      setPhone("");
      setEmployeeCode("");
      setReportingManagerId("");
      setSkipLevelManagerId("");
      setHrContactId("");
      toast.success(
        "Invitation sent. They'll set their own password from the email.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const resendInvite = useServerFn(resendInvitation);
  const resendMutation = useMutation({
    mutationFn: async (employeeId: string) => {
      return resendInvite({ data: { employeeId } });
    },
    onSuccess: () => {
      toast.success("Invitation resent successfully.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isHr && !isManager) {
    return (
      <AppShell title="Onboard users">
        <p className="text-sm text-muted-foreground">
          You do not have access to onboarding.
        </p>
      </AppShell>
    );
  }

  return (
    <AppShell title="Onboard users">
      <div className="rounded-md border bg-card p-4 text-card-foreground">
        <p className="text-sm text-muted-foreground">
          Create an account for a new employee. An invitation email will be
          delivered to set up their password.
        </p>
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="on-name">Full name</Label>
            <Input
              id="on-name"
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="on-email">Email address</Label>
            <Input
              id="on-email"
              type="email"
              value={email}
              maxLength={255}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="on-role">Role</Label>
            <select
              id="on-role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            >
              {availableRoles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="on-team">Team</Label>
            <select
              id="on-team"
              value={teamId}
              onChange={(e) => setTeamId(e.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            >
              <option value="">No team assigned</option>
              {availableTeams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="on-phone">Phone number</Label>
            <Input
              id="on-phone"
              value={phone}
              maxLength={20}
              placeholder="+91..."
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="on-code">Employee ID</Label>
            <Input
              id="on-code"
              value={employeeCode}
              maxLength={40}
              onChange={(e) => setEmployeeCode(e.target.value)}
            />
          </div>
          {[
            {
              id: "on-rm",
              label: "Reports to",
              value: reportingManagerId,
              set: setReportingManagerId,
            },
            {
              id: "on-skip",
              label: "Skip-level manager",
              value: skipLevelManagerId,
              set: setSkipLevelManagerId,
            },
            {
              id: "on-hr",
              label: "HR contact",
              value: hrContactId,
              set: setHrContactId,
            },
          ].map((field) => (
            <div key={field.id} className="space-y-1.5">
              <Label htmlFor={field.id}>{field.label}</Label>
              <select
                id={field.id}
                value={field.value}
                onChange={(e) => field.set(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              >
                <option value="">Not set</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="sm:col-span-2 pt-1">
            <Button type="submit" disabled={submit.isPending}>
              {submit.isPending
                ? "Sending invitation…"
                : "Send onboarding invitation"}
            </Button>
          </div>
        </form>
      </div>

      <h2 className="mt-8 text-base font-semibold tracking-tight text-foreground">
        Pending first login
      </h2>
      <DataTableFrame className="mt-3 rounded-md border bg-card text-card-foreground">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Name
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Email
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Status
              </th>
              <th className="px-3 py-2 text-right font-medium text-foreground">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {pending.length === 0 && (
              <tr>
                <td
                  colSpan={4}
                  className="px-3 py-6 text-center text-xs text-muted-foreground"
                >
                  All invited employees have completed their first login.
                </td>
              </tr>
            )}
            {pending.map((e) => (
              <tr
                key={e.id}
                className="border-t hover:bg-muted/30 transition-colors"
              >
                <td className="px-3 py-2 font-medium">{e.name}</td>
                <td className="px-3 py-2 text-muted-foreground">{e.email}</td>
                <td className="px-3 py-2">
                  <StatusChip
                    status={
                      !e.active
                        ? "offboarded"
                        : e.status === "pending"
                          ? "pending_first_login"
                          : "active"
                    }
                  />
                </td>
                <td className="px-3 py-2 text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={resendMutation.isPending}
                    onClick={() => resendMutation.mutate(e.id)}
                  >
                    Resend Invite
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataTableFrame>
    </AppShell>
  );
}
