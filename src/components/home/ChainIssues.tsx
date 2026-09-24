import { useQuery } from "@tanstack/react-query";

import { StatusChip } from "@/components/StatusChip";
import { Empty, Panel } from "@/components/home/HomeBits";
import { validateChain } from "@/lib/approval";
import {
  chainsQuery,
  codesQuery,
  employeesQuery,
  rolesQuery,
  teamsQuery,
} from "@/lib/data";
import { ROLE_LABEL } from "@/lib/roles";

/** Read-only warnings about approval routes — editing stays with HR / Admin. */
export function ChainIssues() {
  const { data: chains = [], isError: chainsErr } = useQuery(chainsQuery);
  const { data: codes = [], isError: codesErr } = useQuery(codesQuery);
  const { data: roleRows = [], isError: rolesErr } = useQuery(rolesQuery);
  const { data: teams = [], isError: teamsErr } = useQuery(teamsQuery);
  const { data: employees = [], isError: employeesErr } =
    useQuery(employeesQuery);

  const isError = chainsErr || codesErr || rolesErr || teamsErr || employeesErr;

  if (isError) {
    return (
      <Panel title="Approval route diagnostics">
        <div className="text-xs text-destructive py-2">
          Unable to load approval route diagnostics. Please refresh or try again
          later.
        </div>
      </Panel>
    );
  }

  const codeById = new Map(codes.map((c) => [c.id, c]));
  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const rolesByUser = new Map<string, string[]>();
  for (const row of roleRows) {
    rolesByUser.set(row.user_id, [
      ...(rolesByUser.get(row.user_id) ?? []),
      row.role,
    ]);
  }

  /** Someone who has actually signed in and can therefore act. */
  const isActiveApprover = (
    employeeId: string | null | undefined,
    role: string,
  ) => {
    if (!employeeId) return false;
    const person = employeeById.get(employeeId);
    if (
      !person ||
      !person.user_id ||
      !person.active ||
      person.status !== "active"
    )
      return false;
    return (rolesByUser.get(person.user_id) ?? []).includes(role);
  };

  const teamsWithoutLead = teams.filter(
    (t) => !isActiveApprover(t.lead_employee_id, "team_lead"),
  );
  const anyActiveManager = employees.some(
    (e) =>
      e.user_id &&
      e.active &&
      e.status === "active" &&
      (rolesByUser.get(e.user_id) ?? []).includes("manager"),
  );

  const issues: { code: string; message: string }[] = [];
  for (const chain of chains) {
    const label = codeById.get(chain.code_id)?.short_code ?? "Code";
    const check = validateChain(chain.stages);
    if (!check.ok) {
      issues.push({
        code: label,
        message: check.message ?? "This route is invalid.",
      });
      continue;
    }
    for (const stage of chain.stages) {
      if (stage.approver_role === "team_lead" && teamsWithoutLead.length > 0) {
        issues.push({
          code: label,
          message: `Stage ${stage.stage_order} waits on a team lead, but ${teamsWithoutLead
            .map((t) => t.name)
            .join(
              ", ",
            )} ${teamsWithoutLead.length === 1 ? "has" : "have"} no active lead — that stage is skipped for them.`,
        });
      }
      if (stage.approver_role === "manager" && !anyActiveManager) {
        issues.push({
          code: label,
          message: `Stage ${stage.stage_order} waits on a ${ROLE_LABEL.manager} — nobody active holds that role.`,
        });
      }
    }
  }

  return (
    <Panel title="Approval route diagnostics">
      <ul className="space-y-2 text-sm">
        {issues.map((issue, i) => (
          <li key={i} className="flex items-start gap-2">
            <StatusChip
              variant="warning"
              label={issue.code}
              className="mt-0.5 shrink-0"
            />
            <span className="text-xs text-muted-foreground">
              {issue.message}
            </span>
          </li>
        ))}
      </ul>
      {issues.length === 0 && (
        <Empty>
          All approval chains are properly configured with active approvers.
        </Empty>
      )}
    </Panel>
  );
}
