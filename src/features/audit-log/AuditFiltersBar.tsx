import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  EMPTY_AUDIT_FILTERS,
  normalizeFilters,
  type AuditFilters,
} from "@/lib/audit-log";

const FIELDS: {
  key: keyof AuditFilters;
  label: string;
  type?: "date";
  placeholder?: string;
}[] = [
  { key: "actor", label: "Actor name", placeholder: "Part of a name" },
  { key: "action", label: "Action", placeholder: "For example payroll" },
  { key: "entityType", label: "Entity type", placeholder: "payroll_runs" },
  { key: "entityId", label: "Entity id", placeholder: "Exact id" },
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
              onChange={(e) =>
                setDraft((d) => ({ ...d, [f.key]: e.target.value }))
              }
            />
          </div>
        ))}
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
          disabled={exporting}
          onClick={onExport}
        >
          {exporting ? "Exporting" : "Export CSV (up to 5,000 rows)"}
        </Button>
      </div>
    </form>
  );
}
