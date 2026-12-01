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
import type { Employee, Team } from "@/lib/data";
import { locationsQuery } from "@/lib/locations.queries";
import {
  ARCHIVED_EMPLOYEE_MESSAGE,
  isEmployeeArchived,
  validateStatutoryFields,
} from "@/lib/employee.functions";
import { ROLE_LABEL } from "@/lib/roles";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  UNSAVED_CHANGES_MESSAGE,
  useUnsavedChangesWarning,
} from "@/hooks/useUnsavedChangesWarning";

import {
  roleShownChecked,
  roleToggleDisabledReason,
} from "./employee-table-format";
import { BankDetailChangesPanel } from "./BankDetailChangesPanel";
import { ASSIGNEE_ROLES, type Draft } from "./types";

export function EmployeeEditDialog({
  draft,
  setDraft,
  teams,
  employees,
  saveEmployee,
  assignableTeams = teams,
  isHr = false,
  isSoleActiveAdmin = () => false,
}: {
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  teams: Team[];
  /** Teams the viewer may assign; a manager only gets the teams they manage. */
  assignableTeams?: Team[];
  employees: Employee[];
  saveEmployee: { isPending: boolean; mutate: (d: Draft) => void };
  isHr?: boolean;
  isSoleActiveAdmin?: (empId?: string) => boolean;
}) {
  const { data: locations = [] } = useQuery(locationsQuery);
  // Snapshot taken when the dialog opens; any difference is an unsaved change.
  const [baseline, setBaseline] = useState<string | null>(null);
  const draftId = draft?.id ?? null;
  const isOpen = !!draft;
  useEffect(() => {
    setBaseline(draft ? JSON.stringify(draft) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId, isOpen]);
  const dirty =
    baseline !== null && !!draft && JSON.stringify(draft) !== baseline;
  useUnsavedChangesWarning(dirty);
  // When the viewer cannot reassign, the (disabled) select still shows the
  // real current team rather than falling back to "No team".
  const teamOptions = draft?.can_edit_team ? assignableTeams : teams;
  // Archived (alumni) employees are read-only: saving is disabled and the server refuses too.
  const stored = draft?.id
    ? employees.find((e) => e.id === draft.id)
    : undefined;
  const archived = isEmployeeArchived(
    stored as Parameters<typeof isEmployeeArchived>[0],
  );
  const errors = draft
    ? validateStatutoryFields({
        pan: draft.pan,
        bank_ifsc: draft.bank_ifsc,
        bank_account_number: draft.bank_account_number,
      })
    : {};
  const hasErrors = Object.keys(errors).length > 0;
  const fieldError = (id: string, message: string | undefined) =>
    message ? (
      <p id={id} role="alert" className="text-xs text-destructive">
        {message}
      </p>
    ) : null;
  return (
    <Dialog
      open={!!draft}
      onOpenChange={(open) => {
        if (open) return;
        if (dirty && !window.confirm(UNSAVED_CHANGES_MESSAGE)) return;
        setDraft(null);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {draft?.id ? "Edit employee" : "New employee"}
          </DialogTitle>
          <DialogDescription>
            Update details for an existing person. New accounts are created from
            the Onboard screen.
          </DialogDescription>
        </DialogHeader>
        {draft && archived && (
          <p role="alert" className="text-sm text-destructive">
            {ARCHIVED_EMPLOYEE_MESSAGE}
          </p>
        )}
        {draft && (
          <fieldset disabled={archived} className="min-w-0 space-y-3">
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
                disabled={!draft.can_edit_team}
                aria-describedby="eteam-help"
                onChange={(e) =>
                  setDraft({ ...draft, team_id: e.target.value })
                }
                className="h-9 w-full rounded-md border bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-60"
              >
                {/* Clearing a team is HR-only: can_manage_team(NULL) is false for managers. */}
                {(isHr || !draft.team_id) && <option value="">No team</option>}
                {teamOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <p id="eteam-help" className="text-xs text-muted-foreground">
                {draft.can_edit_team
                  ? "Applied when you save."
                  : "Only HR or a manager of this person's team can reassign them."}
              </p>
            </div>
            {isHr && draft.id && (
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium leading-none">
                  Roles
                </legend>
                {/* D6: a person may hold several roles at once. Changes are
                    applied on Save through the guarded role-assignment path;
                    HR-level changes ask for a reason. Employee is the base
                    role everyone holds, so it always shows as held. */}
                <div className="grid grid-cols-2 gap-1.5 pt-1.5">
                  {ASSIGNEE_ROLES.map((r) => {
                    const checked = roleShownChecked(r, draft.roles);
                    const reason = roleToggleDisabledReason({
                      role: r,
                      checked,
                      hasUser: !!draft.user_id,
                      soleHrAdmin:
                        r === "hr_admin" && isSoleActiveAdmin(draft.id),
                    });
                    const id = `erole-${r}`;
                    return (
                      <label
                        key={r}
                        htmlFor={id}
                        className="flex min-h-[24px] items-center gap-2 text-xs cursor-pointer"
                        title={reason ?? undefined}
                      >
                        <input
                          id={id}
                          type="checkbox"
                          className="size-4 cursor-pointer rounded border-border disabled:cursor-not-allowed"
                          checked={checked}
                          disabled={reason !== null}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              roles: e.target.checked
                                ? [...draft.roles, r]
                                : draft.roles.filter((x) => x !== r),
                            })
                          }
                        />
                        {ROLE_LABEL[r]}
                      </label>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {!draft.user_id
                    ? "Roles can be set once this person has signed in."
                    : "Applied when you save. Everyone holds Employee; Admin is granted from Roles & access, not here."}
                </p>
                {draft.user_id && isSoleActiveAdmin(draft.id) && (
                  <p className="text-xs text-muted-foreground">
                    Sole HR Admin — assign another HR Admin before removing HR.
                  </p>
                )}
              </fieldset>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="ejoin">Join date</Label>
              <Input
                id="ejoin"
                type="date"
                value={draft.join_date}
                onChange={(e) =>
                  setDraft({ ...draft, join_date: e.target.value })
                }
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ephone">Phone number</Label>
                <Input
                  id="ephone"
                  value={draft.phone_number}
                  maxLength={40}
                  onChange={(e) =>
                    setDraft({ ...draft, phone_number: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ecode">Employee ID</Label>
                <Input
                  id="ecode"
                  value={draft.employee_code}
                  maxLength={40}
                  onChange={(e) =>
                    setDraft({ ...draft, employee_code: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="eloc">Location</Label>
              <select
                id="eloc"
                value={draft.location_id}
                onChange={(e) =>
                  setDraft({ ...draft, location_id: e.target.value })
                }
                className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              >
                {locations
                  .filter((l) => l.active || l.id === draft.location_id)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.active ? "" : " (inactive)"}
                    </option>
                  ))}
              </select>
              <p className="text-xs text-muted-foreground">
                Decides which holiday calendar applies to this person.
              </p>
            </div>
            {(
              [
                {
                  id: "erm",
                  label: "Reports to",
                  key: "reporting_manager_id",
                },
                {
                  id: "eskip",
                  label: "Skip-level manager",
                  key: "skip_level_manager_id",
                },
                { id: "ehr", label: "HR contact", key: "hr_contact_id" },
              ] as const
            ).map((field) => (
              <div key={field.id} className="space-y-1.5">
                <Label htmlFor={field.id}>{field.label}</Label>
                <select
                  id={field.id}
                  value={draft[field.key]}
                  onChange={(e) =>
                    setDraft({ ...draft, [field.key]: e.target.value })
                  }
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

            <div className="pt-3 border-t space-y-3">
              <p className="text-xs font-semibold text-foreground">
                Statutory Deductions &amp; Tax Details
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="epan">PAN</Label>
                  <Input
                    id="epan"
                    aria-invalid={errors.pan ? true : undefined}
                    aria-describedby={errors.pan ? "epan-error" : undefined}
                    value={draft.pan}
                    maxLength={10}
                    placeholder="ABCDE1234F"
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        pan: e.target.value.toUpperCase(),
                      })
                    }
                  />
                  {fieldError("epan-error", errors.pan)}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="euan">UAN</Label>
                  <Input
                    id="euan"
                    value={draft.uan}
                    maxLength={20}
                    placeholder="12 digits"
                    onChange={(e) =>
                      setDraft({ ...draft, uan: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="eesi">ESI Number</Label>
                  <Input
                    id="eesi"
                    value={draft.esi_number}
                    maxLength={20}
                    placeholder="17 digits"
                    onChange={(e) =>
                      setDraft({ ...draft, esi_number: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="etds">Monthly TDS (₹)</Label>
                  <Input
                    id="etds"
                    type="number"
                    min={0}
                    value={draft.monthly_tds}
                    placeholder="0"
                    onChange={(e) =>
                      setDraft({ ...draft, monthly_tds: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.is_pf_eligible}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          is_pf_eligible: e.target.checked,
                        })
                      }
                    />
                    PF Eligible (12% of Basic)
                  </label>
                  {draft.is_pf_eligible && (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground pl-5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.pf_capped}
                        onChange={(e) =>
                          setDraft({ ...draft, pf_capped: e.target.checked })
                        }
                      />
                      Cap at the PF wage ceiling (₹15,000 before 17 Sep 2026,
                      ₹25,000 from then)
                    </label>
                  )}
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.is_esi_eligible}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          is_esi_eligible: e.target.checked,
                        })
                      }
                    />
                    ESI Eligible (0.75% if Gross &le; ₹21k)
                  </label>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t space-y-3">
              <p className="text-xs font-semibold text-foreground">
                Direct Salary Bank Details
              </p>
              {draft.id && (
                <BankDetailChangesPanel
                  employeeId={draft.id}
                  onDecided={() => setDraft(null)}
                />
              )}
              {draft.id && (
                <p className="text-xs text-muted-foreground">
                  New bank details need salary permission and apply only after
                  someone else with salary permission approves them.
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ebankname">Bank Name</Label>
                  <Input
                    id="ebankname"
                    value={draft.bank_name}
                    placeholder="e.g. HDFC Bank, ICICI Bank"
                    onChange={(e) =>
                      setDraft({ ...draft, bank_name: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ebankaccname">
                    Beneficiary / Holder Name
                  </Label>
                  <Input
                    id="ebankaccname"
                    value={draft.bank_account_holder_name}
                    placeholder="Name as registered on account"
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        bank_account_holder_name: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ebankacc">Bank Account Number</Label>
                  <Input
                    id="ebankacc"
                    aria-invalid={errors.bank_account_number ? true : undefined}
                    aria-describedby={
                      errors.bank_account_number ? "ebankacc-error" : undefined
                    }
                    value={draft.bank_account_number}
                    placeholder="Account number"
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        bank_account_number: e.target.value,
                      })
                    }
                  />
                  {fieldError("ebankacc-error", errors.bank_account_number)}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ebankifsc">IFSC Code</Label>
                  <Input
                    id="ebankifsc"
                    aria-invalid={errors.bank_ifsc ? true : undefined}
                    aria-describedby={
                      errors.bank_ifsc ? "ebankifsc-error" : undefined
                    }
                    value={draft.bank_ifsc}
                    maxLength={11}
                    placeholder="e.g. HDFC0001234"
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        bank_ifsc: e.target.value.toUpperCase(),
                      })
                    }
                  />
                  {fieldError("ebankifsc-error", errors.bank_ifsc)}
                </div>
              </div>
            </div>
          </fieldset>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button
            onClick={() => draft && saveEmployee.mutate(draft)}
            disabled={saveEmployee.isPending || archived || hasErrors}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
