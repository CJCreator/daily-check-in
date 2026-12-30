import { useEffect, useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { toastError } from "@/lib/friendly-error";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AccessPerson } from "@/lib/access.functions";
import type { PermissionKey } from "@/lib/permissions";
import {
  ADMIN_ONLY_REASON,
  WARNING_TEXT,
  canChangeRole,
  canGrantRole,
  reasonRequired,
  type GrantAction,
} from "@/lib/role-grants";
import { ALL_ROLES, hasRole, ROLE_LABEL, type Role } from "@/lib/roles";

import { useChangeRole } from "./useAccess";

type Pending = { role: Role; action: GrantAction };

export function RoleChangeDialog({
  person,
  people,
  actorUserId,
  actorPermissions,
  actorIsAdmin,
  onClose,
}: {
  person: AccessPerson | null;
  people: AccessPerson[];
  actorUserId: string;
  actorPermissions: PermissionKey[];
  actorIsAdmin: boolean;
  onClose: () => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const change = useChangeRole(() => {
    setPending(null);
    setReason("");
  });

  useEffect(() => {
    setConfirmOpen(false);
    setPending(null);
    setReason("");
  }, [person?.employeeId]);

  if (!person) return null;
  const needsConfirm =
    pending !== null &&
    (pending.action === "revoke" || pending.role === "admin");
  const vars = (target: AccessPerson, p: Pending) => ({
    employeeId: target.employeeId,
    role: p.role,
    action: p.action,
    ...(reason.trim() ? { reason: reason.trim() } : {}),
  });
  const currentRoles = new Set<Role>(["employee", ...person.roles]);

  function preview(target: AccessPerson, role: Role, action: GrantAction) {
    const holders = people.filter(
      (p) => p.eligible && hasRole(p.roles, role),
    ).length;
    return canGrantRole({
      action,
      actorPermissions,
      actorIsAdmin,
      actorUserId,
      targetUserId: target.userId,
      targetRole: role,
      reason,
      targetEmployee: { active: target.eligible },
      activeHolderCount: holders,
      targetHoldsRole: hasRole(target.roles, role),
    });
  }

  const verdict = pending
    ? preview(person, pending.role, pending.action)
    : null;
  // A missing reason is not shown as an error until the person has started typing one.
  const showError =
    verdict && !verdict.ok && !(verdict.code === "reason_required" && !reason);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Roles for {person.name}</DialogTitle>
          <DialogDescription>{person.email}</DialogDescription>
        </DialogHeader>

        {!pending ? (
          <ul className="divide-y rounded-md border">
            {ALL_ROLES.map((role) => {
              const held = currentRoles.has(role);
              const action: GrantAction = held ? "revoke" : "grant";
              const permitted =
                role === "employee" ||
                canChangeRole({
                  actorPermissions,
                  actorIsAdmin,
                  targetRole: role,
                });
              const allowed =
                role !== "employee" && permitted && (held || person.eligible);
              return (
                <li
                  key={role}
                  className="flex items-center justify-between gap-3 px-3 py-2"
                >
                  <div>
                    <div className="text-sm font-medium">
                      {ROLE_LABEL[role]}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {role === "employee"
                        ? "Everyone is an employee."
                        : !permitted
                          ? role === "admin" &&
                            actorPermissions.includes("roles.assign")
                            ? ADMIN_ONLY_REASON
                            : "You can't change this role."
                          : !held && !person.eligible
                            ? "This person is deactivated."
                            : held
                              ? "Held"
                              : "Not held"}
                    </div>
                  </div>
                  {role !== "employee" && (
                    <Button
                      size="sm"
                      variant={held ? "outline" : "default"}
                      disabled={!allowed}
                      aria-label={`${held ? "Revoke" : "Grant"} ${ROLE_LABEL[role]} for ${person.name}`}
                      onClick={() => setPending({ role, action })}
                    >
                      {held ? "Revoke" : "Grant"}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">
              {pending.action === "grant" ? "Grant" : "Revoke"}{" "}
              <strong>{ROLE_LABEL[pending.role]}</strong>{" "}
              {pending.action === "grant" ? "to" : "from"} {person.name}?
            </p>
            {verdict?.ok
              ? verdict.warnings.map((w) => (
                  <p
                    key={w}
                    role="alert"
                    className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm"
                  >
                    {WARNING_TEXT[w]}
                  </p>
                ))
              : null}
            {pending.action === "grant" && pending.role === "admin" ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm"
              >
                <strong>Admin is the most powerful role.</strong> Admins can
                change company settings and give out roles. Grant it only to
                someone who needs full control.
              </p>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="role-reason">
                Reason
                {reasonRequired(pending.role) ? " (required)" : " (optional)"}
              </Label>
              <Textarea
                id="role-reason"
                value={reason}
                maxLength={500}
                rows={3}
                aria-invalid={showError ? true : undefined}
                aria-describedby={showError ? "role-error" : undefined}
                onChange={(e) => setReason(e.target.value)}
              />
              <FieldError id="role-error">
                {showError && verdict && !verdict.ok ? verdict.error : null}
              </FieldError>
            </div>
          </div>
        )}

        <DialogFooter>
          {pending ? (
            <>
              <Button variant="outline" onClick={() => setPending(null)}>
                Back
              </Button>
              <Button
                variant={
                  pending.action === "revoke" || pending.role === "admin"
                    ? "destructive"
                    : "default"
                }
                disabled={!verdict?.ok}
                loading={change.isPending}
                onClick={() => {
                  if (needsConfirm) setConfirmOpen(true);
                  else
                    change.mutate(vars(person, pending), {
                      onError: (e) => toastError(e, "That did not work."),
                    });
                }}
              >
                {pending.action === "revoke" ? "Revoke role" : "Grant role"}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          )}
        </DialogFooter>
        {pending ? (
          <ConfirmDialog
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            tone="destructive"
            title={
              pending.action === "revoke"
                ? `Revoke ${ROLE_LABEL[pending.role]} from ${person.name}?`
                : `Grant ${ROLE_LABEL[pending.role]} to ${person.name}?`
            }
            description={
              pending.action === "revoke"
                ? `${person.name} will lose the access that comes with ${ROLE_LABEL[pending.role]}. You can grant it again later.`
                : `${person.name} will get the full access that comes with ${ROLE_LABEL[pending.role]}.`
            }
            confirmLabel={
              pending.action === "revoke"
                ? `Revoke ${ROLE_LABEL[pending.role]}`
                : `Grant ${ROLE_LABEL[pending.role]}`
            }
            onConfirm={async () => {
              await change.mutateAsync(vars(person, pending));
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
