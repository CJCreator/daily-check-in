import { useState } from "react";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatIstTimestamp,
  humanizeAction,
  redactMetadata,
  summarizeMetadata,
  type AuditRow,
} from "@/lib/audit-log";

function AuditRowView({ row }: { row: AuditRow }) {
  const [open, setOpen] = useState(false);
  const detailsId = `audit-details-${row.id}`;
  return (
    <>
      <TableRow>
        <TableCell className="whitespace-nowrap text-xs">
          {formatIstTimestamp(row.createdAt)}
        </TableCell>
        <TableCell className="text-xs">
          {row.actorName ?? (
            <span className="text-muted-foreground" title={row.actorUserId}>
              Unknown user
            </span>
          )}
        </TableCell>
        <TableCell className="text-xs">
          <div>{humanizeAction(row.action)}</div>
          <div className="font-mono text-xs text-muted-foreground">
            {row.action}
          </div>
        </TableCell>
        <TableCell className="text-xs">
          <div>{row.entityType}</div>
          {row.entityId ? (
            <div className="break-all font-mono text-xs text-muted-foreground">
              {row.entityId}
            </div>
          ) : null}
        </TableCell>
        <TableCell className="max-w-xs text-xs">
          <div className="break-words">{summarizeMetadata(row.metadata)}</div>
          <button
            type="button"
            className="mt-1 text-xs underline"
            aria-label={`${open ? "Hide" : "Show"} details for ${humanizeAction(row.action)} at ${formatIstTimestamp(row.createdAt)}`}
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Hide details" : "Show details"}
          </button>
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow>
          <TableCell colSpan={5} id={detailsId}>
            <pre className="max-h-72 overflow-auto rounded bg-muted/40 p-2 text-xs">
              {JSON.stringify(redactMetadata(row.metadata) ?? {}, null, 2)}
            </pre>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}

export function AuditLogTable({ rows }: { rows: AuditRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Time (IST)</TableHead>
          <TableHead>Actor</TableHead>
          <TableHead>Action</TableHead>
          <TableHead>Entity</TableHead>
          <TableHead>Summary</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <AuditRowView key={row.id} row={row} />
        ))}
      </TableBody>
    </Table>
  );
}
