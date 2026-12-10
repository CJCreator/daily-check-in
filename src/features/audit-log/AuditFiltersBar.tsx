import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  EMPTY_AUDIT_FILTERS,
  normalizeFilters,
  type AuditFilters,
} from "@/lib/audit-log";

/** Record types the app writes to the log; shown as suggestions, any exact value still works. */
const ENTITY_TYPE_SUGGESTIONS = [
  "employees",
  "leave_request",
  "fnf_settlements",
  "payroll_runs",
  "work_session",
  "employee_documents",
  "teams",
  "reimbursement_claims",
  "salary_rules",
  "attendance_codes",
  "attendance_entries",
  "user_roles",
  "payment_batch",
  "company_profile",
  "company_holidays",
  "payslips",
  "leave_rules",
  "approval_chains",
];

const FIELDS: {
  key: keyof AuditFilters;
  label: string;
  type?: "date";
  placeholder?: string;
  suggestions?: boolean;
}[] = [
  { key: "actor", label: "Actor name", placeholder: "Part of a name" },
  { key: "action", label: "Action", placeholder: "For example payroll" },
  {
    key: "entityType",
    label: "Record type",
    placeholder: "Pick or type a record type",
    suggestions: true,
  },
  { key: "entityId", label: "Record ID", placeholder: "Exact ID" },
  { key: "from", label: "From (IST)", type: "date" },
  { key: "to", label: "To (IST)", type: "date" },
];

export function AuditFiltersBar({
  applied,
  onApply,
  onExport,
  exporting,
}: {
  applied: AuditFilters;
  onApply: (filters: AuditFilters) => void;
  onExport: () => void;
  exporting: boolean;
}) {
  const [draft, setDraft] = useState<AuditFilters>(applied);

  return (
    <form
      className="space-y-3 rounded-md border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(normalizeFilters(draft));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {FIELDS.map((f) => (
          <div key={f.key} className="space-y-1">
            <Label htmlFor={`audit-${f.key}`} className="text-xs">
              {f.label}
            </Label>
            <Input
              id={`audit-${f.key}`}
              type={f.type ?? "text"}
              value={draft[f.key]}
              placeholder={f.placeholder}
              list={f.suggestions ? "audit-entityType-options" : undefined}
              onChange={(e) =>
                setDraft((d) => ({ ...d, [f.key]: e.target.value }))
              }
            />
          </div>
        ))}
        <datalist id="audit-entityType-options">
          {ENTITY_TYPE_SUGGESTIONS.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm">
          Apply filters
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setDraft(EMPTY_AUDIT_FILTERS);
            onApply(EMPTY_AUDIT_FILTERS);
          }}
        >
          Clear
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          loading={exporting}
          onClick={onExport}
        >
          {exporting ? "Exporting" : "Export CSV"}
        </Button>
        <p className="self-center text-xs text-muted-foreground">
          Exports the current filters, newest first, up to 5,000 rows.
        </p>
      </div>
    </form>
  );
}
