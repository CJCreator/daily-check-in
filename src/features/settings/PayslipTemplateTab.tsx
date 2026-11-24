import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { CompanyProfile } from "@/lib/company.functions";

export function PayslipTemplateTab({
  profileDraft,
  setProfileDraft,
}: {
  profileDraft: CompanyProfile;
  setProfileDraft: (next: CompanyProfile) => void;
}) {
  return (
    <>
      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="border-b pb-3">
          <h2 className="text-sm font-semibold text-foreground">
            Payslip Document Parameters
          </h2>
          <p className="text-xs text-muted-foreground">
            Customizable labels and footnote disclaimers on employee payslips.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="payslip-title">Document Title</Label>
            <Input
              id="payslip-title"
              value={profileDraft.payslip_title}
              placeholder="PAYSLIP"
              onChange={(e) =>
                setProfileDraft({
                  ...profileDraft,
                  payslip_title: e.target.value,
                })
              }
            />
            <p className="text-[11px] text-muted-foreground">
              Header title rendered on the payslip (e.g. PAYSLIP or SALARY
              SLIP).
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="other-deductions">
              Custom Deductions Line Label
            </Label>
            <Input
              id="other-deductions"
              value={profileDraft.other_deductions_label}
              placeholder="Other deductions"
              onChange={(e) =>
                setProfileDraft({
                  ...profileDraft,
                  other_deductions_label: e.target.value,
                })
              }
            />
            <p className="text-[11px] text-muted-foreground">
              Description for manual/variable deductions line item.
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="disclaimer">
            Payslip Footnote / Legal Disclaimer
          </Label>
          <textarea
            id="disclaimer"
            rows={3}
            value={profileDraft.payslip_disclaimer ?? ""}
            placeholder="This is a computer-generated document and does not require a physical signature."
            onChange={(e) =>
              setProfileDraft({
                ...profileDraft,
                payslip_disclaimer: e.target.value || null,
              })
            }
            className="w-full rounded-md border bg-background p-2.5 text-sm"
          />
        </div>

        <div className="border-t pt-4 space-y-3">
          <h3 className="text-xs font-semibold text-foreground">
            Line-Item Visibility Toggles
          </h3>
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label htmlFor="toggle-late" className="text-sm font-normal">
                Show Late Arrivals Count
              </Label>
              <p className="text-[11px] text-muted-foreground">
                Displays employee late check-in count and deduction calculation
                on the payslip.
              </p>
            </div>
            <Switch
              id="toggle-late"
              checked={profileDraft.show_late_arrivals}
              onCheckedChange={(v) =>
                setProfileDraft({
                  ...profileDraft,
                  show_late_arrivals: v,
                })
              }
            />
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label htmlFor="toggle-comp" className="text-sm font-normal">
                Show Comp-Off Leave Balances
              </Label>
              <p className="text-[11px] text-muted-foreground">
                Displays earned compensatory off balance alongside casual leave
                on the payslip.
              </p>
            </div>
            <Switch
              id="toggle-comp"
              checked={profileDraft.show_comp_off}
              onCheckedChange={(v) =>
                setProfileDraft({ ...profileDraft, show_comp_off: v })
              }
            />
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label
                htmlFor="optional-holiday-quota"
                className="text-sm font-normal"
              >
                Optional Holiday Quota (per year)
              </Label>
              <p className="text-[11px] text-muted-foreground">
                How many optional holidays an employee may claim per year.
                Claims still go through the normal approval chain.
              </p>
            </div>
            <Input
              id="optional-holiday-quota"
              type="number"
              min={0}
              step={1}
              className="w-20"
              value={profileDraft.optional_holiday_quota}
              onChange={(e) =>
                setProfileDraft({
                  ...profileDraft,
                  optional_holiday_quota: Math.max(
                    0,
                    Math.round(Number(e.target.value) || 0),
                  ),
                })
              }
            />
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label
                htmlFor="tax-verification-cutoff-date"
                className="text-sm font-normal"
              >
                Tax Proof Verification Cutoff (MM-DD)
              </Label>
              <p className="text-[11px] text-muted-foreground">
                After this cutoff date, TDS calculation switches strictly to
                HR-verified proofs. Unverified declarations drop to zero for Q4
                shortfall recovery.
              </p>
            </div>
            <Input
              id="tax-verification-cutoff-date"
              placeholder="02-15"
              className="w-24 text-center font-mono text-sm"
              maxLength={5}
              value={profileDraft.tax_verification_cutoff_date ?? ""}
              onChange={(e) =>
                setProfileDraft({
                  ...profileDraft,
                  tax_verification_cutoff_date: e.target.value || null,
                })
              }
            />
          </div>
        </div>
      </div>

      {/* Live Letterhead Preview */}
      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-3">
        <div className="border-b pb-3">
          <h2 className="text-sm font-semibold text-foreground">
            Live Letterhead Preview
          </h2>
          <p className="text-xs text-muted-foreground">
            Authoritative typographic preview of how your company letterhead
            renders on generated PDF payslips.
          </p>
        </div>

        <div className="rounded-md border bg-muted/20 p-6 font-sans">
          <div className="border-b-2 border-foreground pb-4 space-y-1">
            <div className="text-xl font-bold tracking-tight text-foreground">
              {profileDraft.legal_name || "Company Legal Name"}
            </div>
            {profileDraft.brand_name && (
              <div className="text-xs font-medium text-muted-foreground">
                ({profileDraft.brand_name})
              </div>
            )}
            <div className="text-xs text-muted-foreground pt-1">
              {[
                profileDraft.address_line1,
                profileDraft.address_line2,
                profileDraft.city,
                profileDraft.state,
                profileDraft.pincode,
              ]
                .filter(Boolean)
                .join(", ") || "Registered Office Address"}
            </div>
            <div className="flex flex-wrap gap-x-4 text-[11px] text-muted-foreground pt-1">
              {profileDraft.cin && <span>CIN: {profileDraft.cin}</span>}
              {profileDraft.gstin && <span>GSTIN: {profileDraft.gstin}</span>}
              {profileDraft.pan && <span>PAN: {profileDraft.pan}</span>}
            </div>
          </div>

          <div className="py-4 text-center">
            <span className="rounded bg-muted px-3 py-1 text-xs font-bold uppercase tracking-wider text-foreground">
              {profileDraft.payslip_title || "PAYSLIP"}
            </span>
          </div>

          <div className="border-t border-dashed pt-4 flex justify-between items-end text-xs text-muted-foreground">
            <div className="max-w-md italic">
              {profileDraft.payslip_disclaimer ||
                "Computer generated document."}
            </div>
            <div className="text-right">
              <div className="font-semibold text-foreground">
                {profileDraft.signatory_name || "Authorized Signatory"}
              </div>
              <div>
                {profileDraft.signatory_designation || "Signatory Designation"}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
