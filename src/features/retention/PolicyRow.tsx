import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  formatRetentionPeriod,
  validateRetentionDays,
  type RetentionAction,
  type RetentionPolicy,
} from "@/lib/retention";

type SaveInput = {
  recordType: string;
  retentionDays: number;
  action: RetentionAction;
  enabled: boolean;
};

export function PolicyRow({
  policy,
  saving,
  onSave,
}: {
  policy: RetentionPolicy;
  saving: boolean;
  onSave: (input: SaveInput) => void;
}) {
  const [days, setDays] = useState(String(policy.retention_days));
  const [action, setAction] = useState<RetentionAction>(policy.action);
  const [enabled, setEnabled] = useState(policy.enabled);

  const parsed = Number(days);
  const error = validateRetentionDays(parsed, policy.statutory_minimum_days);
  const dirty =
    parsed !== policy.retention_days ||
    action !== policy.action ||
    enabled !== policy.enabled;

  return (
    <TableRow>
      <TableCell className="align-top">
        <div className="text-xs font-medium">{policy.label}</div>
        <div className="text-xs text-muted-foreground">
          {policy.description}
        </div>
        {!policy.implemented && (
          <div className="mt-1 text-xs text-muted-foreground">
            Period recorded. Automatic removal is not available for this record
            type yet, so it is never archived or purged.
          </div>
        )}
      </TableCell>
      <TableCell className="align-top text-xs">
        {policy.statutory_minimum_days > 0
          ? formatRetentionPeriod(policy.statutory_minimum_days)
          : "None"}
      </TableCell>
      <TableCell className="align-top">
        <label className="sr-only" htmlFor={`days-${policy.record_type}`}>
          Keep {policy.label} for (days)
        </label>
        <Input
          id={`days-${policy.record_type}`}
          type="number"
          min={policy.statutory_minimum_days || 1}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="h-8 w-24 text-xs"
          aria-invalid={error ? true : undefined}
        />
        <div className="mt-1 text-xs text-muted-foreground">
          {error ? (
            <span className="text-destructive-text">{error}</span>
          ) : (
            formatRetentionPeriod(parsed)
          )}
        </div>
      </TableCell>
      <TableCell className="align-top">
        <label className="sr-only" htmlFor={`action-${policy.record_type}`}>
          Action for {policy.label}
        </label>
        <select
          id={`action-${policy.record_type}`}
          value={action}
          onChange={(e) => setAction(e.target.value as RetentionAction)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
        >
          <option value="archive">Archive</option>
          <option value="purge">Purge</option>
        </select>
      </TableCell>
      <TableCell className="align-top">
        <Switch
          checked={enabled}
          disabled={!policy.implemented}
          onCheckedChange={setEnabled}
          aria-label={`Include ${policy.label} in retention runs`}
        />
      </TableCell>
      <TableCell className="align-top">
        <Button
          size="sm"
          disabled={!dirty || !!error || saving}
          onClick={() =>
            onSave({
              recordType: policy.record_type,
              retentionDays: parsed,
              action,
              enabled,
            })
          }
        >
          Save
        </Button>
      </TableCell>
    </TableRow>
  );
}
