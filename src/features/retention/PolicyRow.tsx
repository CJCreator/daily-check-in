import { useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

function recordsPastPeriod(count: number): string {
  return `${count} ${count === 1 ? "record is" : "records are"} past their period in the latest dry run.`;
}

export function PolicyRow({
  policy,
  saving,
  onSave,
  pendingCount,
}: {
  policy: RetentionPolicy;
  saving: boolean;
  /** Must reject on failure so the confirm dialog can show the error. */
  onSave: (input: SaveInput) => Promise<unknown>;
  /** Records of this type past their period in the latest dry run, if there is one. */
  pendingCount?: number | undefined;
}) {
  const [days, setDays] = useState(String(policy.retention_days));
  const [action, setAction] = useState<RetentionAction>(policy.action);
  const [enabled, setEnabled] = useState(policy.enabled);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const id = policy.record_type;

  const parsed = Number(days);
  const error = validateRetentionDays(parsed, policy.statutory_minimum_days);
  const dirty =
    parsed !== policy.retention_days ||
    action !== policy.action ||
    enabled !== policy.enabled;
  const switchesToPurge = action === "purge" && policy.action !== "purge";
  const input: SaveInput = {
    recordType: policy.record_type,
    retentionDays: parsed,
    action,
    enabled,
  };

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
        <label className="sr-only" htmlFor={`days-${id}`}>
          Keep {policy.label} for (days)
        </label>
        <Input
          id={`days-${id}`}
          type="number"
          min={policy.statutory_minimum_days || 1}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="w-24 text-xs"
          aria-invalid={error ? true : undefined}
          aria-describedby={`days-note-${id}`}
        />
        {error ? (
          <FieldError id={`days-note-${id}`} className="mt-1">
            {error}
          </FieldError>
        ) : (
          <div
            id={`days-note-${id}`}
            className="mt-1 text-xs text-muted-foreground"
          >
            {formatRetentionPeriod(parsed)}
          </div>
        )}
      </TableCell>
      <TableCell className="align-top">
        <label className="sr-only" htmlFor={`action-${id}`}>
          Action for {policy.label}
        </label>
        <Select
          value={action}
          onValueChange={(v) => setAction(v as RetentionAction)}
        >
          <SelectTrigger
            id={`action-${id}`}
            className="w-28 text-xs"
            aria-describedby={switchesToPurge ? `action-warn-${id}` : undefined}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="archive">Archive</SelectItem>
            <SelectItem value="purge">Purge</SelectItem>
          </SelectContent>
        </Select>
        {switchesToPurge && (
          <p
            id={`action-warn-${id}`}
            className="mt-1 max-w-48 text-xs text-warning-text"
          >
            Purge deletes records for good. Archive keeps a copy.
            {pendingCount !== undefined &&
              ` ${recordsPastPeriod(pendingCount)}`}
          </p>
        )}
      </TableCell>
      <TableCell className="align-top">
        <Switch
          checked={enabled}
          disabled={!policy.implemented}
          onCheckedChange={setEnabled}
          aria-label={`Include ${policy.label} in retention runs`}
          aria-describedby={
            policy.implemented ? undefined : `switch-reason-${id}`
          }
        />
        {!policy.implemented && (
          <div
            id={`switch-reason-${id}`}
            className="mt-1 max-w-32 text-xs text-muted-foreground"
          >
            Not available for this record type yet.
          </div>
        )}
      </TableCell>
      <TableCell className="align-top">
        <Button
          size="sm"
          disabled={!dirty || !!error || saving}
          onClick={() => {
            if (switchesToPurge) setConfirmOpen(true);
            else void onSave(input).catch(() => undefined);
          }}
        >
          Save
        </Button>
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={`Switch ${policy.label} to purge?`}
          description={`After ${formatRetentionPeriod(parsed)}, ${policy.label} will be deleted for good instead of archived.${
            pendingCount !== undefined
              ? ` ${recordsPastPeriod(pendingCount)}`
              : ""
          }`}
          tone="destructive"
          irreversible
          confirmLabel="Switch to purge"
          onConfirm={async () => {
            await onSave(input);
          }}
        />
      </TableCell>
    </TableRow>
  );
}
