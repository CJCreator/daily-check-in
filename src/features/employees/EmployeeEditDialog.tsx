import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Employee, Team } from "@/lib/data";
import { locationsQuery } from "@/lib/locations.queries";
import { meQuery } from "@/lib/employees.queries";
import {
  ARCHIVED_EMPLOYEE_MESSAGE,
  isEmployeeArchived,
  listStatutoryDetails,
  validateStatutoryFields,
  getSignInEmail,
} from "@/lib/employee.functions";
import { GENDERS } from "@/lib/bulk-employees";
import { holdsAtLeast } from "@/lib/permissions";
import { hasRole, ROLE_LABEL } from "@/lib/roles";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useUnsavedChangesWarning } from "@/hooks/useUnsavedChangesWarning";

import {
  roleShownChecked,
  roleToggleDisabledReason,
} from "./employee-table-format";
import {
  statutoryLockReason,
  withStatutoryDetails,
  type StatutoryStatus,
} from "./employee-draft";
import { BankDetailChangesPanel } from "./BankDetailChangesPanel";
import { ASSIGNEE_ROLES, type Draft } from "./types";

const SELECT_CLASS =
  "h-9 w-full rounded-md border bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-60 max-md:h-11";

function FormSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0"
    >
      <div className="space-y-0.5">
        <h3 id={id} className="text-sm font-semibold text-foreground">
          {title}
        </h3>
        {description && (
          <p className="text-xs text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

/** What saving will do to the person's sign-in, said before they save. */
function signInChangeNotice({
  draft,
  recordEmail,
  signInEmail,
  pending,
  actorIsAdmin,
}: {
  draft: Draft;
  recordEmail: string;
  signInEmail: string | null;
  pending: boolean;
  actorIsAdmin: boolean;
}): string | null {
  if (!draft.id || !draft.user_id) return null;
  const next = draft.email.trim().toLowerCase();
  const edited = next !== recordEmail.toLowerCase();
  const behind = !!signInEmail && signInEmail.toLowerCase() !== next;
  if (!edited && !behind) return null;
  const name = draft.name.trim() || "this person";
  if (hasRole(draft.initial_roles, "admin") && !actorIsAdmin)
    return edited
      ? "Only an Admin can change an Admin's sign-in email."
      : `${name} still signs in with ${signInEmail}. Only an Admin can change that.`;
  const then = pending ? "a new invitation" : "a link to set a new password";
  const current = behind ? `${name} signs in with ${signInEmail} now. ` : "";
  return `${current}Saving signs ${name} out everywhere and emails ${then} to ${next}.`;
}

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
  const { data: me } = useQuery(meQuery);
  // The statutory and bank details come from the same cached query as the People table.
  const canSeeStatutory = holdsAtLeast(me?.roles ?? [], "salary.edit", "org");
  const statutoryQuery = useQuery({
    queryKey: ["statutory-details"],
    enabled: isHr && canSeeStatutory && !!draft?.id,
    queryFn: async () => listStatutoryDetails({}),
  });
  const statutory = draft?.id
    ? statutoryQuery.data?.find((row) => row.id === draft.id)
    : undefined;
  // A viewer without salary permission never gets these details; the form then saves as before.
  const statutoryStatus: StatutoryStatus =
    !isHr || !canSeeStatutory
      ? "not_permitted"
      : statutoryQuery.isError
        ? "error"
        : statutoryQuery.isSuccess
          ? statutory
            ? "ready"
            : "error"
          : "loading";
  // Snapshot taken when the dialog opens; any difference is an unsaved change.
  const [baseline, setBaseline] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const draftId = draft?.id ?? null;
  const isOpen = !!draft;
  useEffect(() => {
    setBaseline(draft ? JSON.stringify(draft) : null);
    setDiscardOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId, isOpen]);
  const dirty =
    baseline !== null && !!draft && JSON.stringify(draft) !== baseline;
  useUnsavedChangesWarning(dirty);
  // Details that load after the form opened fill in the draft, and the baseline too, so they
  // are not counted as edits.
  useEffect(() => {
    if (!draft || !statutory || draft.statutory_loaded) return;
    setDraft(withStatutoryDetails(draft, statutory));
    setBaseline((base) =>
      base === null
        ? base
        : JSON.stringify(
            withStatutoryDetails(JSON.parse(base) as Draft, statutory),
          ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, statutory]);
  const statutoryLock = draft
    ? statutoryLockReason({ draft, status: statutoryStatus })
    : null;
  /** Every way out (Cancel, the X, Escape, a click outside) asks first when there are edits. */
  const requestClose = () => {
    if (dirty) setDiscardOpen(true);
    else setDraft(null);
  };
  // When the viewer cannot reassign, the (disabled) select still shows the
  // real current team rather than falling back to "No team".
  const teamOptions = draft?.can_edit_team ? assignableTeams : teams;
  // Archived (former) employees are read-only: saving is disabled and the server refuses too.
  const stored = draft?.id
    ? employees.find((e) => e.id === draft.id)
    : undefined;
  const archived = isEmployeeArchived(
    stored as Parameters<typeof isEmployeeArchived>[0],
  );
  // The address they sign in with can lag behind the record; saving brings it into line.
  const signInQuery = useQuery({
    queryKey: ["sign-in-email", draftId],
    enabled: isHr && !!draftId && !!draft?.user_id,
    queryFn: async () => getSignInEmail({ data: { employeeId: draftId! } }),
  });
  const signInNotice = draft
    ? signInChangeNotice({
        draft,
        recordEmail: stored?.email ?? "",
        signInEmail: signInQuery.data?.email ?? null,
        pending:
          (stored as { status?: string } | undefined)?.status === "pending",
        actorIsAdmin: hasRole(me?.roles, "admin"),
      })
    : null;
  // Someone changing their own sign-in address types it twice: a typo would lock them out.
  const askTwice = !!signInNotice && !!draft && draft.id === me?.employee?.id;
  const retyped = draft?.confirm_email?.trim().toLowerCase() ?? "";
  const emailsMatch =
    !askTwice || retyped === draft?.email.trim().toLowerCase();
  const errors = draft
    ? validateStatutoryFields({
        pan: draft.pan,
        bank_ifsc: draft.bank_ifsc,
        bank_account_number: draft.bank_account_number,
      })
    : {};
  const hasErrors = Object.keys(errors).length > 0;
  return (
    <>
      <Dialog
        open={!!draft}
        onOpenChange={(open) => {
          if (!open) requestClose();
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? "Edit employee" : "New employee"}
            </DialogTitle>
            <DialogDescription>
              Update details for an existing person. New accounts are created
              from the Onboard screen.
            </DialogDescription>
          </DialogHeader>
          {draft && archived && (
            <p role="alert" className="text-sm text-destructive-text">
              {ARCHIVED_EMPLOYEE_MESSAGE}
            </p>
          )}
          {draft && (
            <fieldset disabled={archived} className="min-w-0 space-y-5">
              <FormSection id="esec-personal" title="Personal">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ename">Name</Label>
                    <Input
                      id="ename"
                      value={draft.name}
                      maxLength={100}
                      onChange={(e) =>
                        setDraft({ ...draft, name: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="eemail">Email</Label>
                    <Input
                      id="eemail"
                      type="email"
                      value={draft.email}
                      maxLength={255}
                      aria-describedby={
                        signInNotice ? "eemail-signin" : undefined
                      }
                      onChange={(e) =>
                        setDraft({ ...draft, email: e.target.value })
                      }
                    />
                    {signInNotice && (
                      <p
                        id="eemail-signin"
                        role="status"
                        className="text-xs text-muted-foreground"
                      >
                        {signInNotice}
                      </p>
                    )}
                  </div>
                  {askTwice && (
                    <div className="space-y-1.5">
                      <Label htmlFor="eemail-again">New email again</Label>
                      <Input
                        id="eemail-again"
                        type="email"
                        value={draft.confirm_email ?? ""}
                        maxLength={255}
                        aria-invalid={!emailsMatch && retyped !== ""}
                        aria-describedby="eemail-again-error"
                        onChange={(e) =>
                          setDraft({ ...draft, confirm_email: e.target.value })
                        }
                      />
                      <FieldError id="eemail-again-error">
                        {!emailsMatch && retyped !== ""
                          ? "The two email addresses don't match."
                          : undefined}
                      </FieldError>
                    </div>
                  )}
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
                    <Label htmlFor="egender">Gender (optional)</Label>
                    <select
                      id="egender"
                      value={draft.gender}
                      disabled={!!draft.id && !draft.statutory_loaded}
                      onChange={(e) =>
                        setDraft({ ...draft, gender: e.target.value })
                      }
                      className="h-9 w-full rounded-md border bg-background px-2 text-sm max-md:h-11"
                    >
                      <option value="">Not recorded</option>
                      {[
                        ...new Set([...GENDERS, draft.gender].filter(Boolean)),
                      ].map((g) => (
                        <option key={g} value={g}>
                          {g.charAt(0).toUpperCase() + g.slice(1)}
                        </option>
                      ))}
                    </select>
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
              </FormSection>

              <FormSection id="esec-job" title="Job">
                <div className="grid gap-3 sm:grid-cols-2">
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
                      className={SELECT_CLASS}
                    >
                      {/* Clearing a team is HR-only: can_manage_team(NULL) is false for managers. */}
                      {(isHr || !draft.team_id) && (
                        <option value="">No team</option>
                      )}
                      {teamOptions.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <p
                      id="eteam-help"
                      className="text-xs text-muted-foreground"
                    >
                      {draft.can_edit_team
                        ? "Applied when you save."
                        : "Only HR or a manager of this person's team can reassign them."}
                    </p>
                  </div>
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
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="eloc">Location</Label>
                    <select
                      id="eloc"
                      value={draft.location_id}
                      aria-describedby="eloc-help"
                      onChange={(e) =>
                        setDraft({ ...draft, location_id: e.target.value })
                      }
                      className={SELECT_CLASS}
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
                    <p id="eloc-help" className="text-xs text-muted-foreground">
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
                      {
                        id: "ehr",
                        label: "HR contact",
                        key: "hr_contact_id",
                      },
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
                        className={SELECT_CLASS}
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
                {isHr && draft.id && (
                  <fieldset className="space-y-1.5">
                    <legend className="text-sm font-medium leading-none">
                      Roles
                    </legend>
                    {/* A person may hold several roles at once. Changes are
                    applied on Save through the guarded role-assignment path;
                    HR-level changes ask for a reason. Employee is the base
                    role everyone holds, so it always shows as held. */}
                    <div className="grid grid-cols-2 gap-1.5 pt-1.5 sm:grid-cols-4">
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
                            className="flex min-h-6 cursor-pointer items-center gap-2 text-xs max-md:min-h-11"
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
                        : "Applied when you save. Everyone holds Employee. Only an Admin can give or remove Admin, from Roles & access."}
                    </p>
                    {draft.user_id && isSoleActiveAdmin(draft.id) && (
                      <p className="text-xs text-muted-foreground">
                        Sole HR Admin — assign another HR Admin before removing
                        HR.
                      </p>
                    )}
                  </fieldset>
                )}
              </FormSection>

              <FormSection
                id="esec-pay"
                title="Pay and statutory details"
                description="Used when payroll is calculated. Changing PAN, tax or bank details needs salary permission."
              >
                {statutoryLock && (
                  <p className="text-xs text-muted-foreground">
                    {statutoryLock}
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="epan">PAN</Label>
                    <Input
                      id="epan"
                      disabled={!!statutoryLock}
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
                    <FieldError id="epan-error">{errors.pan}</FieldError>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="euan">UAN</Label>
                    <Input
                      id="euan"
                      disabled={!!statutoryLock}
                      value={draft.uan}
                      maxLength={20}
                      placeholder="12 digits"
                      onChange={(e) =>
                        setDraft({ ...draft, uan: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="eesi">ESI number</Label>
                    <Input
                      id="eesi"
                      disabled={!!statutoryLock}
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
                      disabled={!!statutoryLock}
                      type="number"
                      min={0}
                      value={draft.monthly_tds}
                      placeholder="0"
                      onChange={(e) =>
                        setDraft({ ...draft, monthly_tds: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1 pt-1">
                    <label className="flex min-h-6 cursor-pointer items-center gap-2 text-xs font-medium max-md:min-h-11">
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
                      Provident fund (PF) applies: 12% of basic
                    </label>
                    {draft.is_pf_eligible && (
                      <label className="flex min-h-6 cursor-pointer items-center gap-2 pl-5 text-xs text-muted-foreground max-md:min-h-11">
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
                    <label className="flex min-h-6 cursor-pointer items-center gap-2 text-xs font-medium max-md:min-h-11">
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
                      ESI applies: 0.75% if gross is ₹21,000 or less
                    </label>
                  </div>
                </div>
              </FormSection>

              <FormSection id="esec-bank" title="Bank details for salary">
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
                {statutoryLock && (
                  <p className="text-xs text-muted-foreground">
                    {statutoryLock}
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ebankname">Bank name</Label>
                    <Input
                      id="ebankname"
                      disabled={!!statutoryLock}
                      value={draft.bank_name}
                      placeholder="e.g. HDFC Bank, ICICI Bank"
                      onChange={(e) =>
                        setDraft({ ...draft, bank_name: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ebankaccname">Account holder name</Label>
                    <Input
                      id="ebankaccname"
                      disabled={!!statutoryLock}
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
                    <Label htmlFor="ebankacc">Bank account number</Label>
                    <Input
                      id="ebankacc"
                      disabled={!!statutoryLock}
                      aria-invalid={
                        errors.bank_account_number ? true : undefined
                      }
                      aria-describedby={
                        errors.bank_account_number
                          ? "ebankacc-error"
                          : undefined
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
                    <FieldError id="ebankacc-error">
                      {errors.bank_account_number}
                    </FieldError>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ebankifsc">IFSC code</Label>
                    <Input
                      id="ebankifsc"
                      disabled={!!statutoryLock}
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
                    <FieldError id="ebankifsc-error">
                      {errors.bank_ifsc}
                    </FieldError>
                  </div>
                </div>
              </FormSection>
            </fieldset>
          )}

          <DialogFooter className="sticky bottom-0 -mx-6 -mb-6 border-t bg-background px-6 py-3">
            <Button variant="outline" onClick={requestClose}>
              Cancel
            </Button>
            <Button
              loading={saveEmployee.isPending}
              onClick={() => draft && saveEmployee.mutate(draft)}
              disabled={
                saveEmployee.isPending || archived || hasErrors || !emailsMatch
              }
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        title={`Discard your changes to ${draft?.name || "this person"}?`}
        description="You have edits that are not saved yet. If you close now, they are lost."
        tone="destructive"
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => setDraft(null)}
      />
    </>
  );
}
