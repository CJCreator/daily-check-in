import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  resendInvitation,
  logPasswordResetSent,
} from "@/lib/employee.functions";
import { supabase } from "@/integrations/supabase/client";
import {
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  IdCard,
  Mail,
  Phone,
  Shield,
  User,
  Users,
} from "lucide-react";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  employeesQuery,
  meQuery,
  rolesQuery,
  ROLE_LABEL,
  teamsQuery,
  type Employee,
  type Role,
} from "@/lib/data";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";

/** HR-only pay fields are not in the Employee row type; they are optional here so the HR block type-checks. */
type EmployeeWithPay = Employee & {
  base_salary?: number | null;
  tax_regime?: string | null;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employeeId: string | null;
  /** Statutory identifiers, supplied only where HR has loaded them server-side. */
  statutory?:
    | { pan: string | null; uan: string | null; esi_number: string | null }
    | undefined;
};

export function EmployeeProfileDialog({
  open,
  onOpenChange,
  employeeId,
  statutory,
}: Props) {
  const { data: me } = useQuery(meQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: roleRows = [] } = useQuery(rolesQuery);

  const empById = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees],
  );
  const teamById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );

  const employee: EmployeeWithPay | undefined = useMemo(() => {
    if (!employeeId) return me?.employee ?? undefined;
    return empById.get(employeeId);
  }, [employeeId, me?.employee, empById]);

  const assignedRoles: Role[] = useMemo(() => {
    if (!employee?.user_id) return [];
    return roleRows
      .filter((r) => r.user_id === employee.user_id)
      .map((r) => r.role);
  }, [employee?.user_id, roleRows]);

  const resendInvite = useServerFn(resendInvitation);
  const resendMutation = useMutation({
    mutationFn: async () => {
      if (!employee) return;
      return resendInvite({ data: { employeeId: employee.id } });
    },
    onSuccess: () => toast.success("Invitation resent successfully."),
    onError: (e: Error) => toast.error(e.message),
  });

  // F27: an active (not just pending) employee locked out of their account
  // previously had no recovery path besides asking someone to reset the
  // password for them by hand.
  const sendResetLog = useServerFn(logPasswordResetSent);
  const sendResetMutation = useMutation({
    mutationFn: async () => {
      if (!employee) return;
      const result = await sendResetLog({
        data: { employeeId: employee.id },
      });
      const { error } = await supabase.auth.resetPasswordForEmail(
        result.email,
        { redirectTo: `${window.location.origin}/set-password` },
      );
      if (error) throw error;
    },
    onSuccess: () => toast.success("Password reset link sent."),
    onError: (e: Error) => toast.error(e.message),
  });

  if (!employee) return null;

  const reportingManager = employee.reporting_manager_id
    ? empById.get(employee.reporting_manager_id)
    : null;
  const skipLevelManager = employee.skip_level_manager_id
    ? empById.get(employee.skip_level_manager_id)
    : null;
  const hrContact = employee.hr_contact_id
    ? empById.get(employee.hr_contact_id)
    : null;
  const teamName = employee.team_id ? teamById.get(employee.team_id) : null;

  const isHr = holdsAtLeast(me?.roles ?? [], "people.edit", "org");
  const isManager = roleGrantsAtLeast(
    me?.roles ?? [],
    "manager",
    "people.onboard",
    "managed",
  );
  const canResend = (isHr || isManager) && employee.status === "pending";
  const canSendReset = (isHr || isManager) && employee.active;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-4">
            <DialogTitle className="text-base font-semibold">
              {employee.name}
            </DialogTitle>
            <div className="flex items-center gap-2">
              <StatusChip
                status={
                  employee.status === "pending"
                    ? "pending_first_login"
                    : employee.active
                      ? "active"
                      : "archived"
                }
              />
              {canResend && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 text-[11px] px-2"
                  disabled={resendMutation.isPending}
                  onClick={() => resendMutation.mutate()}
                >
                  Resend Invite
                </Button>
              )}
              {canSendReset && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 text-[11px] px-2"
                  disabled={sendResetMutation.isPending}
                  onClick={() => sendResetMutation.mutate()}
                >
                  Send Reset Link
                </Button>
              )}
            </div>
          </div>
          <DialogDescription className="text-xs">
            {employee.employee_code ? `ID: ${employee.employee_code} • ` : ""}
            {teamName ? `${teamName} • ` : ""}
            {assignedRoles.map((r) => ROLE_LABEL[r]).join(", ") || "Employee"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 text-xs">
          {/* Contact & Basics */}
          <div className="rounded-md border bg-card p-3 space-y-2">
            <h4 className="font-semibold text-foreground flex items-center gap-1.5 text-xs">
              <User className="size-3.5 text-muted-foreground" /> Contact &
              Account
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-muted-foreground">
              <div className="flex items-center gap-2">
                <Mail className="size-3 text-muted-foreground shrink-0" />
                <span className="truncate">{employee.email}</span>
              </div>
              {employee.phone_number && (
                <div className="flex items-center gap-2">
                  <Phone className="size-3 text-muted-foreground shrink-0" />
                  <span>{employee.phone_number}</span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <Calendar className="size-3 text-muted-foreground shrink-0" />
                <span>Joined: {employee.join_date}</span>
              </div>
              {employee.first_login_at && (
                <div className="flex items-center gap-2">
                  <Clock className="size-3 text-muted-foreground shrink-0" />
                  <span>
                    First login: {employee.first_login_at.slice(0, 10)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Reporting & Organizational Hierarchy */}
          <div className="rounded-md border bg-card p-3 space-y-2.5">
            <h4 className="font-semibold text-foreground flex items-center gap-1.5 text-xs">
              <Building2 className="size-3.5 text-muted-foreground" />{" "}
              Management Hierarchy
            </h4>
            <div className="grid grid-cols-1 gap-2">
              <div className="flex items-center justify-between border-b pb-1.5">
                <span className="text-muted-foreground">Team</span>
                <span className="font-medium text-foreground">
                  {teamName ?? "No team assigned"}
                </span>
              </div>
              <div className="flex items-center justify-between border-b pb-1.5">
                <span className="text-muted-foreground">Reporting Manager</span>
                <span className="font-medium text-foreground">
                  {reportingManager
                    ? `${reportingManager.name} (${reportingManager.email})`
                    : "—"}
                </span>
              </div>
              <div className="flex items-center justify-between border-b pb-1.5">
                <span className="text-muted-foreground">
                  Skip-Level Manager
                </span>
                <span className="font-medium text-foreground">
                  {skipLevelManager
                    ? `${skipLevelManager.name} (${skipLevelManager.email})`
                    : "—"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">HR Contact</span>
                <span className="font-medium text-foreground">
                  {hrContact ? `${hrContact.name} (${hrContact.email})` : "—"}
                </span>
              </div>
            </div>
          </div>

          {/* Statutory Details (if set) */}
          {(statutory?.pan || statutory?.uan || statutory?.esi_number) && (
            <div className="rounded-md border bg-card p-3 space-y-2">
              <h4 className="font-semibold text-foreground flex items-center gap-1.5 text-xs">
                <IdCard className="size-3.5 text-muted-foreground" /> Statutory
                Details
              </h4>
              <div className="grid grid-cols-2 gap-2 text-muted-foreground">
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    PAN
                  </span>
                  <span className="font-mono text-foreground font-medium">
                    {statutory?.pan ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    UAN
                  </span>
                  <span className="font-mono text-foreground font-medium">
                    {statutory?.uan ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    ESI Number
                  </span>
                  <span className="font-mono text-foreground font-medium">
                    {statutory?.esi_number ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    PF Eligibility
                  </span>
                  <span className="text-foreground font-medium">
                    {employee.is_pf_eligible
                      ? employee.pf_capped
                        ? "Eligible (Capped)"
                        : "Eligible"
                      : "No"}
                  </span>
                </div>
              </div>
            </div>
          )}
          {/* Compensation & Tax (HR Only) */}
          {isHr && (
            <div className="rounded-md border bg-card p-3 space-y-2">
              <h4 className="font-semibold text-foreground flex items-center gap-1.5 text-xs">
                <Shield className="size-3.5 text-muted-foreground" />{" "}
                Compensation &amp; Tax (HR Only)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-muted-foreground">
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    Monthly Base Salary
                  </span>
                  <span className="font-mono text-foreground font-medium">
                    {employee.base_salary !== null &&
                    employee.base_salary !== undefined
                      ? `₹${Number(employee.base_salary).toLocaleString("en-IN")}`
                      : "Not configured"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    Salary Effective Date
                  </span>
                  <span className="font-medium text-foreground">
                    {employee.join_date ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    Tax Regime
                  </span>
                  <span className="font-medium text-foreground">
                    {employee.tax_regime === "old"
                      ? "Old Regime"
                      : "New Regime (Section 115BAC)"}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
