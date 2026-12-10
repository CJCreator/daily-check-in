import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  resendInvitation,
  logPasswordResetSent,
} from "@/lib/employee.functions";
import {
  featureNotReadyText,
  isFeatureNotReady,
  resetEmployeeMfa,
} from "@/lib/mfa-recovery.functions";
import { supabase } from "@/integrations/supabase/client";
import { IdCard, Shield } from "lucide-react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  EmployeeProfileDetails,
  type ProfilePerson,
} from "@/components/EmployeeProfileDetails";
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
import { formatRupees } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employeeId: string | null;
  /** Statutory identifiers, supplied only where HR has loaded them server-side. */
  statutory?:
    | { pan: string | null; uan: string | null; esi_number: string | null }
    | undefined;
  /** Monthly base salary, supplied only where HR has loaded it through the audited server function. */
  baseSalary?: number | null | undefined;
  /** When given, HR sees an "Edit" button. The page decides what editing opens. */
  onEdit?: ((employeeId: string) => void) | undefined;
};

export function EmployeeProfileDialog({
  open,
  onOpenChange,
  employeeId,
  statutory,
  baseSalary,
  onEdit,
}: Props) {
  const { data: me } = useQuery(meQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: roleRows = [] } = useQuery(rolesQuery);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const empById = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees],
  );
  const teamById = useMemo(
    () => new Map(teams.map((t) => [t.id, t.name])),
    [teams],
  );

  const employee: Employee | undefined = useMemo(() => {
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
    onSuccess: () => toast.success("Invitation resent."),
    onError: (e: unknown) => toastError(e),
  });

  // An active (not just pending) employee locked out of their account needs a way back in.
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
    onError: (e: unknown) => toastError(e),
  });

  const resetMfa = useServerFn(resetEmployeeMfa);
  const resetMfaMutation = useMutation({
    mutationFn: (id: string) => resetMfa({ data: { employeeId: id } }),
  });

  if (!employee) return null;

  const person = (id: string | null): ProfilePerson | null => {
    const p = id ? empById.get(id) : null;
    return p ? { name: p.name, email: p.email } : null;
  };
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
  const canResetMfa =
    holdsAtLeast(me?.roles ?? [], "roles.assign", "org") &&
    !!employee.user_id &&
    employee.status !== "pending" &&
    employee.id !== me?.employee?.id;
  const canOffboard = isHr && employee.active && employee.status !== "pending";

  const confirmReset = async () => {
    try {
      await resetMfaMutation.mutateAsync(employee.id);
      toast.success(`Two-step sign-in reset for ${employee.name}.`);
    } catch (e) {
      if (isFeatureNotReady(e)) {
        toast.message("Not switched on yet", {
          description: featureNotReadyText(e),
        });
        return;
      }
      throw e;
    }
  };

  const hasActions =
    (isHr && !!onEdit) ||
    canResend ||
    canSendReset ||
    canResetMfa ||
    canOffboard;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">
            {employee.name}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {employee.employee_code ? `ID: ${employee.employee_code} • ` : ""}
            {teamName ? `${teamName} • ` : ""}
            {assignedRoles.map((r) => ROLE_LABEL[r]).join(", ") || "Employee"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 text-xs">
          <EmployeeProfileDetails
            showAskHr={employee.id === me?.employee?.id}
            data={{
              name: employee.name,
              email: employee.email,
              employeeCode: employee.employee_code,
              phone: employee.phone_number,
              team: teamName ?? null,
              joinDate: employee.join_date,
              exitDate: employee.exit_date,
              firstLoginAt: employee.first_login_at,
              status: employee.status,
              active: employee.active,
              reportingManager: person(employee.reporting_manager_id),
              skipLevelManager: person(employee.skip_level_manager_id),
              hrContact: person(employee.hr_contact_id),
            }}
          />

          {/* Statutory details (if set) */}
          {(statutory?.pan || statutory?.uan || statutory?.esi_number) && (
            <div className="rounded-md border bg-card p-3 space-y-2">
              <h4 className="font-semibold text-foreground flex items-center gap-1.5 text-xs">
                <IdCard className="size-3.5 text-muted-foreground" /> Statutory
                details
              </h4>
              <div className="grid grid-cols-2 gap-2 text-muted-foreground">
                <div>
                  <span className="text-xs text-muted-foreground block">
                    PAN
                  </span>
                  <span className="font-mono text-foreground font-medium">
                    {statutory?.pan ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">
                    UAN
                  </span>
                  <span className="font-mono text-foreground font-medium">
                    {statutory?.uan ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">
                    ESI number
                  </span>
                  <span className="font-mono text-foreground font-medium">
                    {statutory?.esi_number ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">
                    PF eligibility
                  </span>
                  <span className="text-foreground font-medium">
                    {employee.is_pf_eligible
                      ? employee.pf_capped
                        ? "Eligible (capped)"
                        : "Eligible"
                      : "No"}
                  </span>
                </div>
              </div>
            </div>
          )}
          {/* Compensation (HR only) */}
          {isHr && (
            <div className="rounded-md border bg-card p-3 space-y-2">
              <h4 className="font-semibold text-foreground flex items-center gap-1.5 text-xs">
                <Shield className="size-3.5 text-muted-foreground" />{" "}
                Compensation (HR only)
              </h4>
              <div className="grid grid-cols-1 gap-2 text-muted-foreground">
                <div>
                  <span className="text-xs text-muted-foreground block">
                    Monthly base salary
                  </span>
                  <span className="font-mono text-foreground font-medium">
                    {baseSalary !== null && baseSalary !== undefined
                      ? formatRupees(baseSalary)
                      : "Not set"}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {hasActions && (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {isHr && onEdit && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onEdit(employee.id)}
              >
                Edit
              </Button>
            )}
            {canResend && (
              <Button
                variant="outline"
                size="sm"
                loading={resendMutation.isPending}
                onClick={() => resendMutation.mutate()}
              >
                Resend invite
              </Button>
            )}
            {canSendReset && (
              <Button
                variant="outline"
                size="sm"
                loading={sendResetMutation.isPending}
                onClick={() => sendResetMutation.mutate()}
              >
                Send reset link
              </Button>
            )}
            {canResetMfa && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmResetOpen(true)}
              >
                Reset two-step sign-in
              </Button>
            )}
            {canOffboard && (
              <Button variant="outline" size="sm" asChild>
                <Link
                  to="/employees/offboarding"
                  search={{ employeeId: employee.id } as never}
                  onClick={() => onOpenChange(false)}
                >
                  Start offboarding
                </Link>
              </Button>
            )}
          </div>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </DialogFooter>

        <ConfirmDialog
          open={confirmResetOpen}
          onOpenChange={setConfirmResetOpen}
          title={`Reset two-step sign-in for ${employee.name}?`}
          description={`${employee.name}'s authenticator app and backup codes will stop working. They will need to set up two-step sign-in again. If a phone was stolen, also ask your admin to end their open sessions.`}
          confirmLabel="Reset two-step sign-in"
          tone="destructive"
          irreversible
          onConfirm={confirmReset}
        />
      </DialogContent>
    </Dialog>
  );
}
