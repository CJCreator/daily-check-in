import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Mail, Plus, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { NotifyDialog } from "@/components/NotifyDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  employeesQuery,
  meQuery,
  rolesQuery,
  ROLE_LABEL,
  teamsQuery,
  type Employee,
  type Role,
} from "@/lib/data";
import { formatMoney } from "@/lib/payroll";
import { listBaseSalaries, setBaseSalary } from "@/lib/payroll.functions";


export const Route = createFileRoute("/_authenticated/employees")({
  head: () => ({
    meta: [
      { title: "Employees — Attendance Tracker" },
      { name: "description", content: "Manage employee records, teams and roles for attendance tracking." },
      { property: "og:title", content: "Employees" },
      { property: "og:description", content: "Manage employee records, teams and roles." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EmployeesPage,
});

type Draft = {
  id?: string;
  name: string;
  email: string;
  team_id: string;
  join_date: string;
  phone_number: string;
  employee_code: string;
  reporting_manager_id: string;
  skip_level_manager_id: string;
  hr_contact_id: string;
};

const ROLES: Role[] = ["employee", "team_lead", "manager", "hr_admin"];

function EmployeesPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: roleRows = [] } = useQuery(rolesQuery);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [salaryDraft, setSalaryDraft] = useState<{ id: string; name: string; amount: string } | null>(null);
  const [teamName, setTeamName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [notifyOpen, setNotifyOpen] = useState(false);


  const isHr = me?.roles.includes("hr_admin") ?? false;
  const loadSalaries = useServerFn(listBaseSalaries);
  const saveSalaryFn = useServerFn(setBaseSalary);
  const { data: salaries = {} } = useQuery({
    queryKey: ["base-salaries"],
    enabled: isHr,
    queryFn: async () => loadSalaries({}),
  });

  const saveSalary = useMutation({
    mutationFn: async ({ id, amount }: { id: string; amount: string }) => {
      const trimmed = amount.trim();
      return saveSalaryFn({ data: { employeeId: id, amount: trimmed === "" ? null : Number(trimmed) } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["base-salaries"] });
      setSalaryDraft(null);
      toast.success("Base salary saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, e.name])), [employees]);

  const rolesByUser = useMemo(() => {
    const map = new Map<string, Role[]>();
    for (const row of roleRows) {
      map.set(row.user_id, [...(map.get(row.user_id) ?? []), row.role]);
    }
    return map;
  }, [roleRows]);

  const saveEmployee = useMutation({
    mutationFn: async (d: Draft) => {
      const payload = {
        name: d.name.trim(),
        email: d.email.trim(),
        team_id: d.team_id || null,
        join_date: d.join_date,
        phone_number: d.phone_number.trim() || null,
        employee_code: d.employee_code.trim() || null,
        reporting_manager_id: d.reporting_manager_id || null,
        skip_level_manager_id: d.skip_level_manager_id || null,
        hr_contact_id: d.hr_contact_id || null,
      };
      if (!payload.name || !payload.email) throw new Error("Name and email are required");
      const { error } = d.id
        ? await supabase.from("employees").update(payload).eq("id", d.id)
        : await supabase.from("employees").insert(payload);
      if (error) throw error;
    },

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      setDraft(null);
      toast.success("Employee saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const setRole = useMutation({
    mutationFn: async ({ employee, role }: { employee: Employee; role: Role }) => {
      if (!employee.user_id) throw new Error("This person hasn't signed in yet, so no role can be set.");
      const { error: delError } = await supabase
        .from("user_roles")
        .delete()
        .eq("user_id", employee.user_id);
      if (delError) throw delError;
      const { error } = await supabase.from("user_roles").insert({ user_id: employee.user_id, role });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["all-roles"] });
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast.success("Role updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addTeam = useMutation({
    mutationFn: async (name: string) => {
      if (!name.trim()) throw new Error("Team name is required");
      const { error } = await supabase.from("teams").insert({ name: name.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teams"] });
      setTeamName("");
      toast.success("Team added");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const setTeamLead = useMutation({
    mutationFn: async ({ teamId, employeeId }: { teamId: string; employeeId: string | null }) => {
      const { error } = await supabase
        .from("teams")
        .update({ lead_employee_id: employeeId })
        .eq("id", teamId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teams"] });
      toast.success("Team lead updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <AppShell
      wide
      title="Employees"
      actions={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={selected.length === 0} onClick={() => setNotifyOpen(true)}>
            <Mail className="mr-1.5 size-4" /> Notify{selected.length ? ` (${selected.length})` : ""}
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/employees/bulk-upload">
              <Upload className="mr-1.5 size-4" /> Bulk upload
            </Link>
          </Button>
          {(isHr || (me?.roles.includes("team_lead") ?? false)) && (
            <Button size="sm" variant="outline" asChild>
              <Link to="/employees/bulk-salaries">
                <Upload className="mr-1.5 size-4" /> Bulk salaries
              </Link>
            </Button>
          )}
          <Button size="sm" asChild>
            <Link to="/onboard">
              <Plus className="mr-1.5 size-4" /> Onboard user
            </Link>
          </Button>
        </div>
      }

    >
      <div className="overflow-hidden rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium">
                <input
                  type="checkbox"
                  aria-label="Select everyone"
                  checked={selected.length > 0 && selected.length === employees.length}
                  onChange={(e) => setSelected(e.target.checked ? employees.map((x) => x.id) : [])}
                />
              </th>
              <th className="px-3 py-2 text-left font-medium">Name</th>
              <th className="px-3 py-2 text-left font-medium">Email</th>
              <th className="px-3 py-2 text-left font-medium">Employee ID</th>
              <th className="px-3 py-2 text-left font-medium">Team</th>
              <th className="px-3 py-2 text-left font-medium">Role</th>
              <th className="px-3 py-2 text-left font-medium">Reports to</th>
              <th className="px-3 py-2 text-left font-medium">Account</th>
              {isHr && <th className="px-3 py-2 text-right font-medium">Base salary</th>}
              <th className="px-3 py-2 text-left font-medium">Joined</th>
              <th className="px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {employees.map((employee) => {
              const roles = employee.user_id ? (rolesByUser.get(employee.user_id) ?? []) : [];
              return (
                <tr key={employee.id} className="border-t">
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${employee.name}`}
                      checked={selected.includes(employee.id)}
                      onChange={(e) =>
                        setSelected((prev) =>
                          e.target.checked ? [...prev, employee.id] : prev.filter((id) => id !== employee.id),
                        )
                      }
                    />
                  </td>
                  <td className="px-3 py-2 font-medium">{employee.name}</td>
                  <td className="px-3 py-2 text-muted-foreground">{employee.email}</td>
                  <td className="px-3 py-2 text-muted-foreground">{employee.employee_code ?? "—"}</td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {employee.team_id ? teamById.get(employee.team_id) : "—"}
                  </td>

                  <td className="px-3 py-2">
                    {isHr && employee.user_id ? (
                      <select
                        value={roles[0] ?? "employee"}
                        onChange={(e) => setRole.mutate({ employee, role: e.target.value as Role })}
                        className="h-8 rounded-md border bg-background px-2 text-xs"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-muted-foreground">
                        {roles.map((r) => ROLE_LABEL[r]).join(", ") || "No login yet"}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    <span
                      title={[
                        `Skip level: ${nameById.get(employee.skip_level_manager_id ?? "") ?? "—"}`,
                        `HR contact: ${nameById.get(employee.hr_contact_id ?? "") ?? "—"}`,
                      ].join("\n")}
                    >
                      {nameById.get(employee.reporting_manager_id ?? "") ?? "—"}
                    </span>
                  </td>
                  <td className="px-3 py-2">

                    <span
                      className={
                        employee.status === "pending"
                          ? "rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400"
                          : "rounded-full border px-2 py-0.5 text-xs text-muted-foreground"
                      }
                    >
                      {employee.status === "pending" ? "Pending first login" : "Active"}
                    </span>
                  </td>
                  {isHr && (
                    <td className="px-3 py-2 text-right tabular-nums">
                      <button
                        className="rounded-md px-2 py-0.5 hover:bg-accent"
                        onClick={() =>
                          setSalaryDraft({
                            id: employee.id,
                            name: employee.name,
                            amount: salaries[employee.id] === null || salaries[employee.id] === undefined
                              ? ""
                              : String(salaries[employee.id]),
                          })
                        }
                      >
                        {salaries[employee.id] === null || salaries[employee.id] === undefined
                          ? "Set"
                          : formatMoney(Number(salaries[employee.id]))}
                      </button>
                    </td>
                  )}
                  <td className="px-3 py-2 text-muted-foreground">{employee.join_date}</td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setDraft({
                          id: employee.id,
                          name: employee.name,
                          email: employee.email,
                          team_id: employee.team_id ?? "",
                          join_date: employee.join_date,
                          phone_number: employee.phone_number ?? "",
                          employee_code: employee.employee_code ?? "",
                          reporting_manager_id: employee.reporting_manager_id ?? "",
                          skip_level_manager_id: employee.skip_level_manager_id ?? "",
                          hr_contact_id: employee.hr_contact_id ?? "",
                        })

                      }
                    >
                      Edit
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h2 className="mt-8 text-base font-semibold tracking-tight">Teams</h2>
      <div className="mt-3 overflow-hidden rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Team</th>
              <th className="px-3 py-2 text-left font-medium">Lead</th>
            </tr>
          </thead>
          <tbody>
            {teams.map((team) => (
              <tr key={team.id} className="border-t">
                <td className="px-3 py-2 font-medium">{team.name}</td>
                <td className="px-3 py-2">
                  <select
                    value={team.lead_employee_id ?? ""}
                    onChange={(e) =>
                      setTeamLead.mutate({ teamId: team.id, employeeId: e.target.value || null })
                    }
                    className="h-8 rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="">No lead</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex gap-2">
        <Input
          value={teamName}
          onChange={(e) => setTeamName(e.target.value)}
          placeholder="New team name"
          className="h-9 w-56"
          maxLength={60}
        />
        <Button variant="outline" onClick={() => addTeam.mutate(teamName)}>
          Add team
        </Button>
      </div>

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit employee" : "New employee"}</DialogTitle>
            <DialogDescription>
              Update details for an existing person. New accounts are created from the Onboard screen.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="ename">Name</Label>
                <Input
                  id="ename"
                  value={draft.name}
                  maxLength={100}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="eemail">Email</Label>
                <Input
                  id="eemail"
                  type="email"
                  value={draft.email}
                  maxLength={255}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="eteam">Team</Label>
                <select
                  id="eteam"
                  value={draft.team_id}
                  onChange={(e) => setDraft({ ...draft, team_id: e.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                >
                  <option value="">No team</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ejoin">Join date</Label>
                <Input
                  id="ejoin"
                  type="date"
                  value={draft.join_date}
                  onChange={(e) => setDraft({ ...draft, join_date: e.target.value })}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ephone">Phone number</Label>
                  <Input
                    id="ephone"
                    value={draft.phone_number}
                    maxLength={40}
                    onChange={(e) => setDraft({ ...draft, phone_number: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ecode">Employee ID</Label>
                  <Input
                    id="ecode"
                    value={draft.employee_code}
                    maxLength={40}
                    onChange={(e) => setDraft({ ...draft, employee_code: e.target.value })}
                  />
                </div>
              </div>
              {(
                [
                  { id: "erm", label: "Reports to", key: "reporting_manager_id" },
                  { id: "eskip", label: "Skip-level manager", key: "skip_level_manager_id" },
                  { id: "ehr", label: "HR contact", key: "hr_contact_id" },
                ] as const
              ).map((field) => (
                <div key={field.id} className="space-y-1.5">
                  <Label htmlFor={field.id}>{field.label}</Label>
                  <select
                    id={field.id}
                    value={draft[field.key]}
                    onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="">Not set</option>
                    {employees
                      .filter((e) => e.id !== draft.id)
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                  </select>
                </div>
              ))}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button onClick={() => draft && saveEmployee.mutate(draft)} disabled={saveEmployee.isPending}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!salaryDraft} onOpenChange={(open) => !open && setSalaryDraft(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Base salary</DialogTitle>
            <DialogDescription>
              {salaryDraft?.name} — used to derive per-day pay in payroll runs. Only HR / Admin can see this.
            </DialogDescription>
          </DialogHeader>
          {salaryDraft && (
            <div className="space-y-1.5">
              <Label htmlFor="salary">Amount per period</Label>
              <Input
                id="salary"
                type="number"
                min={0}
                step="0.01"
                value={salaryDraft.amount}
                onChange={(e) => setSalaryDraft({ ...salaryDraft, amount: e.target.value })}
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSalaryDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => salaryDraft && saveSalary.mutate({ id: salaryDraft.id, amount: salaryDraft.amount })}
              disabled={saveSalary.isPending}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <NotifyDialog
        open={notifyOpen}
        onOpenChange={setNotifyOpen}
        employees={employees.filter((e) => selected.includes(e.id)).map((e) => ({ id: e.id, name: e.name }))}
      />
    </AppShell>

  );
}
