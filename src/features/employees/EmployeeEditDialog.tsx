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
import { useQuery } from "@tanstack/react-query";

import type { Draft } from "./types";

export function EmployeeEditDialog({
  draft,
  setDraft,
  teams,
  employees,
  saveEmployee,
}: {
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  teams: Team[];
  employees: Employee[];
  saveEmployee: { isPending: boolean; mutate: (d: Draft) => void };
}) {
  const { data: locations = [] } = useQuery(locationsQuery);
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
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
                onChange={(e) =>
                  setDraft({ ...draft, team_id: e.target.value })
                }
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
                      Cap at ₹15k wage ceiling (₹1,800/mo)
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
                    value={draft.bank_account_number}
                    placeholder="Account number"
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        bank_account_number: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ebankifsc">IFSC Code</Label>
                  <Input
                    id="ebankifsc"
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
                </div>
              </div>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button
            onClick={() => draft && saveEmployee.mutate(draft)}
            disabled={saveEmployee.isPending}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
