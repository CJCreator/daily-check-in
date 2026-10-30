import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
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
  WARNING_TEXT,
  canChangeRole,
  canGrantRole,
  reasonRequired,
  type GrantAction,
} from "@/lib/role-grants";
import { ALL_ROLES, hasRole, ROLE_LABEL, type Role } from "@/lib/roles";

import { useChangeRole } from "./useAccess";

type Pending = { role: Role; action: GrantAction };

/** Grant or revoke roles for one person, with the same rules the server applies. */
export function RoleChangeDialog({
  person,
  people,
  actorUserId,
  actorPermissions,
  onClose,
}: {
  person: AccessPerson | null;
  people: AccessPerson[];
  actorUserId: string;
  actorPermissions: PermissionKey[];
  onClose: () => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const change = useChangeRole(() => {
    setPending(null);
    setReason("");
  });

  useEffect(() => {
    setPending(null);
    setReason("");
  }, [person?.employeeId]);

  if (!person) return null;
  const currentRoles = new Set<Role>(["employee", ...person.roles]);

  function preview(target: AccessPerson, role: Role, action: GrantAction) {
    const holders = people.filter(
      (p) => p.eligible && hasRole(p.roles, role),
    ).length;
    return canGrantRole({
      action,
      actorPermissions,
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
                canChangeRole({ actorPermissions, targetRole: role });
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
                      {held ? "Held" : "Not held"}
                      {role === "employee" ? ". Everyone is an employee." : ""}
                      {!permitted ? ". You cannot change this role." : ""}
                      {!held && role !== "employee" && !person.eligible
                        ? ". This person is deactivated."
                        : ""}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant={held ? "outline" : "default"}
                    disabled={!allowed}
                    aria-label={`${held ? "Revoke" : "Grant"} ${ROLE_LABEL[role]} for ${person.name}`}
                    onClick={() => setPending({ role, action })}
                  >
                    {held ? "Revoke" : "Grant"}
                  </Button>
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
                    className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm"
                  >
                    {WARNING_TEXT[w]}
                  </p>
                ))
              : null}
            {showError && verdict && !verdict.ok ? (
              <p role="alert" className="text-sm text-destructive-text">
                {verdict.error}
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
                onChange={(e) => setReason(e.target.value)}
              />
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
                disabled={!verdict?.ok || change.isPending}
                onClick={() =>
                  change.mutate({
                    employeeId: person.employeeId,
                    role: pending.role,
                    action: pending.action,
                    ...(reason.trim() ? { reason: reason.trim() } : {}),
                  })
                }
              >
                {change.isPending ? "Saving" : "Confirm"}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
