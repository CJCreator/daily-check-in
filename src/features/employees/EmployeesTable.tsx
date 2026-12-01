import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { MoreHorizontal, Users } from "lucide-react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Employee } from "@/lib/data";
import {
  resendInvitation,
  type listStatutoryDetails,
} from "@/lib/employee.functions";
import { isArchivedStatus } from "@/lib/fnf";
import { canManageTeam } from "@/lib/nav";
import { formatMoney } from "@/lib/payroll";
import { queryKeys } from "@/lib/queryKeys";
import { rehireEmployee, withdrawResignation } from "@/lib/rehire.functions";
import type { Role } from "@/lib/roles";
import { getTodayInIst } from "@/lib/timezone";

import type { EmployeesSearchParams } from "./employee-filter";
import {
  formatJoinDate,
  formatRoles,
  formatTeamName,
} from "./employee-table-format";
import type { Draft } from "./types";

type StatutoryRow = Awaited<ReturnType<typeof listStatutoryDetails>>[number];

/** Exit started but not finalised: Resignation Withdrawal is still possible. */
const PENDING_EXIT = new Set([
  "notice_period",
  "clearance_pending",
  "settlement_drafted",
]);

/**
 * UIS-11: rows are read-only. Team and roles are edited in the Edit dialog
 * and applied on an explicit save; Offboard lives in the row's overflow menu
 * so a destructive link is not one click away on every row.
 */
export function EmployeesTable({
  employees,
  filteredEmployees,
  isHr,
  selected,
  setSelected,
  searchQuery,
  teamFilter,
  updateSearch,
  rolesByUser,
  myRoles,
  managedTeamIds,
  teamById,
  managerByEmployee,
  salaryByEmployee,
  statutoryById,
  setViewingEmployeeId,
  setDraft,
}: {
  employees: Employee[];
  filteredEmployees: Employee[];
  isHr: boolean;
  selected: string[];
  setSelected: (ids: string[]) => void;
  searchQuery: string;
  teamFilter: string;
  updateSearch: (updates: Partial<EmployeesSearchParams>) => void;
  rolesByUser: Map<string, Role[]>;
  myRoles: Role[];
  managedTeamIds: Set<string>;
  teamById: Map<string, string>;
  managerByEmployee: Map<string, string>;
  salaryByEmployee: Map<string, number>;
  statutoryById: Map<string, StatutoryRow>;
  setViewingEmployeeId: (id: string | null) => void;
  setDraft: (d: Draft | null) => void;
}) {
  const queryClient = useQueryClient();
  const resendFn = useServerFn(resendInvitation);
  const withdrawFn = useServerFn(withdrawResignation);
  const rehireFn = useServerFn(rehireEmployee);
  const [exitAction, setExitAction] = useState<{
    kind: "withdraw" | "rehire";
    employee: Employee;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [serviceStart, setServiceStart] = useState("");

  const resendMutation = useMutation({
    mutationFn: (employeeId: string) => resendFn({ data: { employeeId } }),
    onSuccess: () => toast.success("Invitation sent again."),
    onError: (e: Error) => toast.error(e.message),
  });

  const exitMutation = useMutation({
    mutationFn: async () => {
      if (!exitAction) return;
      if (exitAction.kind === "withdraw") {
        await withdrawFn({
          data: { employeeId: exitAction.employee.id, reason: actionReason },
        });
        return;
      }
      await rehireFn({
        data: {
          employeeId: exitAction.employee.id,
          serviceStartDate: serviceStart,
          reason: actionReason.trim() || null,
        },
      });
    },
    onSuccess: () => {
      const name = exitAction?.employee.name ?? "The employee";
      toast.success(
        exitAction?.kind === "withdraw"
          ? `${name}'s exit was withdrawn. They are active again.`
          : `${name} was rehired and can sign in again.`,
      );
      setExitAction(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.employees() });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openExitAction = (kind: "withdraw" | "rehire", employee: Employee) => {
    setActionReason("");
    setServiceStart(kind === "rehire" ? getTodayInIst() : "");
    setExitAction({ kind, employee });
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 600);

    let frameId: number | null = null;
    const onScroll = () => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(() => {
        frameId = null;
        setScrollTop(el.scrollTop);
      });
    };

    const onResize = () => {
      setViewportHeight(el.clientHeight || 600);
    };
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(onResize)
        : null;
    if (observer) {
      observer.observe(el);
    } else {
      window.addEventListener("resize", onResize);
    }

    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (observer) {
        observer.disconnect();
      } else {
        window.removeEventListener("resize", onResize);
      }
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
  }, []);

  const ROW_HEIGHT = 48;
  const OVERSCAN = 10;
  const totalRows = filteredEmployees.length;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    totalRows,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalRows - endIndex) * ROW_HEIGHT);

  const visibleRows = useMemo(() => {
    return filteredEmployees.slice(startIndex, endIndex);
  }, [filteredEmployees, startIndex, endIndex]);

  const totalColumns = isHr ? 11 : 10;

  const withdrawing = exitAction?.kind === "withdraw";
  const canSubmitExitAction = withdrawing
    ? actionReason.trim().length >= 5
    : /^\d{4}-\d{2}-\d{2}$/.test(serviceStart);

  return (
    <>
      <Dialog
        open={exitAction !== null}
        onOpenChange={(open) => {
          if (!open && !exitMutation.isPending) setExitAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {withdrawing
                ? `Withdraw ${exitAction?.employee.name ?? ""}'s exit`
                : `Rehire ${exitAction?.employee.name ?? ""}`}
            </DialogTitle>
            <DialogDescription>
              {withdrawing
                ? "They go back to active. The draft settlement and its clearance checkpoints are cancelled. This is recorded in the audit log."
                : "They come back on their original record, keeping all history, and can sign in again. Their original join date stays; the new period of service starts on the date below."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {!withdrawing && (
              <div className="space-y-1">
                <Label htmlFor="rehire-service-start">
                  New service start date
                </Label>
                <Input
                  id="rehire-service-start"
                  type="date"
                  value={serviceStart}
                  onChange={(e) => setServiceStart(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="exit-action-reason">
                {withdrawing ? "Reason (required)" : "Note (optional)"}
              </Label>
              <Textarea
                id="exit-action-reason"
                value={actionReason}
                maxLength={1000}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder={
                  withdrawing
                    ? "For example: resignation withdrawn after discussion with manager"
                    : "For example: rejoining the support team"
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={exitMutation.isPending}
              onClick={() => setExitAction(null)}
            >
              Cancel
            </Button>
            <Button
              disabled={!canSubmitExitAction || exitMutation.isPending}
              onClick={() => exitMutation.mutate()}
            >
              {withdrawing ? "Withdraw exit" : "Rehire"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DataTableFrame className="rounded-md border border-border/80 bg-card text-card-foreground shadow-xs">
        {/* Every cell is nowrap so a row stays on one line at 1440px; the
          frame scrolls horizontally below that instead of wrapping. */}
        <div ref={containerRef} className="max-h-[70vh] overflow-auto">
          <table className="w-full text-sm whitespace-nowrap">
            <thead className="sticky top-0 z-10 bg-muted text-xs">
              <tr>
                <th className="px-3 py-2 text-left font-medium">
                  <div className="flex items-center justify-center min-h-[24px] min-w-[24px]">
                    <input
                      type="checkbox"
                      className="size-4 cursor-pointer rounded border-border"
                      aria-label="Select everyone"
                      checked={
                        selected.length > 0 &&
                        selected.length === filteredEmployees.length
                      }
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? filteredEmployees.map((x) => x.id)
                            : [],
                        )
                      }
                    />
                  </div>
                </th>
                <th className="px-3 py-2 text-left font-medium">Name</th>
                <th className="px-3 py-2 text-left font-medium">Email</th>
                <th className="px-3 py-2 text-left font-medium">Employee ID</th>
                <th className="px-3 py-2 text-left font-medium">Team</th>
                <th className="px-3 py-2 text-left font-medium">Role</th>
                <th className="px-3 py-2 text-left font-medium">Reports to</th>
                <th className="px-3 py-2 text-left font-medium">Account</th>
                {isHr && (
                  <th className="px-3 py-2 text-right font-medium">
                    Base salary
                  </th>
                )}
                <th className="px-3 py-2 text-left font-medium">Joined</th>
                <th className="px-3 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={totalColumns} className="p-0">
                    <EmptyState
                      icon={Users}
                      heading={
                        employees.length === 0
                          ? "No employees found"
                          : "No matching employees"
                      }
                      subtext={
                        employees.length === 0
                          ? "No active employees or team members match your current view."
                          : "No employees match your search or filter criteria."
                      }
                      action={
                        employees.length > 0 &&
                        (searchQuery || teamFilter !== "all") ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              updateSearch({
                                search: undefined,
                                teamId: undefined,
                              })
                            }
                          >
                            Clear filters
                          </Button>
                        ) : undefined
                      }
                    />
                  </td>
                </tr>
              ) : (
                <>
                  {topSpacerHeight > 0 && (
                    <tr
                      aria-hidden="true"
                      style={{ height: `${topSpacerHeight}px` }}
                      className="pointer-events-none"
                    >
                      <td
                        colSpan={totalColumns}
                        style={{
                          height: `${topSpacerHeight}px`,
                          padding: 0,
                          border: 0,
                        }}
                      />
                    </tr>
                  )}
                  {visibleRows.map((employee) => {
                    const roles = employee.user_id
                      ? (rolesByUser.get(employee.user_id) ?? [])
                      : [];
                    const canAssignTeam = canManageTeam({
                      roles: myRoles,
                      teamId: employee.team_id,
                      managedTeamIds,
                    });
                    const teamName = formatTeamName(employee.team_id, teamById);
                    const reportsTo = managerByEmployee.get(employee.id) ?? "—";
                    return (
                      <tr
                        key={employee.id}
                        className="border-t hover:bg-muted/30 transition-colors"
                      >
                        <td className="px-3 py-2">
                          <div className="flex items-center justify-center min-h-[24px] min-w-[24px]">
                            <input
                              type="checkbox"
                              className="size-4 cursor-pointer rounded border-border"
                              aria-label={`Select ${employee.name}`}
                              checked={selected.includes(employee.id)}
                              onChange={(e) =>
                                setSelected(
                                  e.target.checked
                                    ? [...selected, employee.id]
                                    : selected.filter((x) => x !== employee.id),
                                )
                              }
                            />
                          </div>
                        </td>
                        <td className="px-3 py-2 font-medium">
                          <button
                            type="button"
                            onClick={() => setViewingEmployeeId(employee.id)}
                            className="text-left hover:underline hover:text-primary transition-colors cursor-pointer"
                            title="View employee profile"
                          >
                            {employee.name}
                          </button>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          <span
                            className="block max-w-[16rem] truncate"
                            title={employee.email}
                          >
                            {employee.email}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs font-mono text-muted-foreground">
                          {employee.employee_code ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">
                          <span
                            className="block max-w-[11rem] truncate"
                            title={teamName}
                          >
                            {teamName}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">
                          {formatRoles(roles)}
                        </td>
                        <td className="px-3 py-2 text-xs">
                          <span
                            className="block max-w-[11rem] truncate"
                            title={reportsTo}
                          >
                            {reportsTo}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <StatusChip
                            status={
                              !employee.active
                                ? "offboarded"
                                : !employee.user_id ||
                                    employee.status === "pending"
                                  ? "pending_first_login"
                                  : "active"
                            }
                          />
                        </td>
                        {isHr && (
                          <td className="px-3 py-2 text-right">
                            {salaryByEmployee.has(employee.id) ? (
                              <span className="font-mono text-xs">
                                {formatMoney(
                                  salaryByEmployee.get(employee.id) ?? 0,
                                )}
                              </span>
                            ) : (
                              <StatusChip status="missing_salary" />
                            )}
                          </td>
                        )}
                        <td className="px-3 py-2 text-xs text-muted-foreground tabular-nums">
                          {formatJoinDate(employee.join_date)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Edit ${employee.name}`}
                              onClick={() =>
                                setDraft({
                                  id: employee.id,
                                  user_id: employee.user_id ?? null,
                                  initial_roles: roles,
                                  roles,
                                  can_edit_team: canAssignTeam,
                                  name: employee.name,
                                  email: employee.email,
                                  team_id: employee.team_id ?? "",
                                  initial_team_id: employee.team_id ?? "",
                                  join_date: employee.join_date,
                                  phone_number: employee.phone_number ?? "",
                                  employee_code: employee.employee_code ?? "",
                                  reporting_manager_id:
                                    employee.reporting_manager_id ?? "",
                                  skip_level_manager_id:
                                    employee.skip_level_manager_id ?? "",
                                  hr_contact_id: employee.hr_contact_id ?? "",
                                  location_id: employee.location_id ?? "",
                                  pan:
                                    statutoryById.get(employee.id)?.pan ?? "",
                                  uan:
                                    statutoryById.get(employee.id)?.uan ?? "",
                                  esi_number:
                                    statutoryById.get(employee.id)
                                      ?.esi_number ?? "",
                                  is_pf_eligible:
                                    employee.is_pf_eligible ?? true,
                                  pf_capped: employee.pf_capped ?? true,
                                  is_esi_eligible:
                                    employee.is_esi_eligible ?? true,
                                  monthly_tds: String(
                                    statutoryById.get(employee.id)
                                      ?.monthly_tds ?? "",
                                  ),
                                  bank_name:
                                    statutoryById.get(employee.id)?.bank_name ??
                                    "",
                                  bank_account_number:
                                    statutoryById.get(employee.id)
                                      ?.bank_account_number ?? "",
                                  bank_ifsc:
                                    statutoryById.get(employee.id)?.bank_ifsc ??
                                    "",
                                  bank_account_holder_name:
                                    statutoryById.get(employee.id)
                                      ?.bank_account_holder_name ?? "",
                                })
                              }
                            >
                              Edit
                            </Button>
                            {employee.active &&
                              employee.status === "pending" &&
                              (isHr || canAssignTeam) && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  aria-label={`Resend invite to ${employee.name}`}
                                  disabled={
                                    resendMutation.isPending &&
                                    resendMutation.variables === employee.id
                                  }
                                  onClick={() =>
                                    resendMutation.mutate(employee.id)
                                  }
                                >
                                  Resend invite
                                </Button>
                              )}
                            {isHr &&
                              (employee.active ||
                                isArchivedStatus(
                                  employee.offboarding_status,
                                )) && (
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="size-8"
                                      aria-label={`More actions for ${employee.name}`}
                                    >
                                      <MoreHorizontal className="size-4" />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    {/* L11: one offboarding path, the settlement flow. */}
                                    {employee.active && (
                                      <DropdownMenuItem
                                        asChild
                                        className="text-destructive-text focus:bg-destructive/10 focus:text-destructive-text"
                                      >
                                        <Link to="/employees/offboarding">
                                          Offboard…
                                        </Link>
                                      </DropdownMenuItem>
                                    )}
                                    {employee.active &&
                                      PENDING_EXIT.has(
                                        employee.offboarding_status ?? "",
                                      ) && (
                                        <DropdownMenuItem
                                          onSelect={() =>
                                            openExitAction("withdraw", employee)
                                          }
                                        >
                                          Withdraw exit…
                                        </DropdownMenuItem>
                                      )}
                                    {!employee.active &&
                                      isArchivedStatus(
                                        employee.offboarding_status,
                                      ) && (
                                        <DropdownMenuItem
                                          onSelect={() =>
                                            openExitAction("rehire", employee)
                                          }
                                        >
                                          Rehire…
                                        </DropdownMenuItem>
                                      )}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {bottomSpacerHeight > 0 && (
                    <tr
                      aria-hidden="true"
                      style={{ height: `${bottomSpacerHeight}px` }}
                      className="pointer-events-none"
                    >
                      <td
                        colSpan={totalColumns}
                        style={{
                          height: `${bottomSpacerHeight}px`,
                          padding: 0,
                          border: 0,
                        }}
                      />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </DataTableFrame>
    </>
  );
}
