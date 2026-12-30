import { useRef, useState } from "react";
import { toast } from "sonner";
import { Download, Upload } from "lucide-react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import {
  assertUploadSize,
  downloadCsvTemplate,
  downloadTemplate,
  dropExampleRow,
  fileToBase64,
  type BulkRowResult,
  type BulkSpec,
} from "@/lib/bulk-upload";
import { parseBulkUploadFile } from "@/lib/bulk-upload.functions";
import { plural } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { dateAsRead } from "@/lib/bulk-dates";
import { toUserMessage } from "@/lib/user-message";
import { cn } from "@/lib/utils";
import { StatusChip } from "@/components/StatusChip";

/** A checked row. Salary uploads also carry the person's current salary. */
export type FlowRow = BulkRowResult & { currentSalary?: number | null };

/** What to show in the "are you sure" step before applying changes. */
export type CommitConfirm = {
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  irreversible?: boolean;
  body?: React.ReactNode;
};

type Props = {
  spec: BulkSpec;
  notes?: string[];
  /** Server-side validation; returns the batch id and a result per row. */
  onValidate: (args: {
    filename: string;
    batchId: string | null;
    rows: Record<string, string>[];
  }) => Promise<{ batchId: string; rows: FlowRow[] }>;
  /** Commits the chosen rows; returns what was created and what failed. */
  onCommit: (args: { batchId: string; rowNumbers: number[] }) => Promise<{
    created: {
      row_number: number;
      employeeId: string;
      name: string;
      /** Set when the person was added but their onboarding checklist could not be set up. */
      checklistWarning?: string | null;
    }[];
    failed: { row_number: number; error: string }[];
  }>;
  onCommitted?: (created: { employeeId: string; name: string }[]) => void;
  /** Optional per-row fix-it control, e.g. "create this team". */
  renderRowAction?: (row: BulkRowResult) => React.ReactNode;
  /** Extra column showing what changes for a row, e.g. "Current → New". */
  changeLabel?: string;
  renderChange?: (row: FlowRow) => React.ReactNode;
  /** When set, applying rows first opens a confirm step built from the ready rows. */
  confirmCommit?: (readyRows: FlowRow[]) => CommitConfirm;
  /** Wording for the commit button and its success toast. */
  commitLabel?: (count: number) => string;
  committedLabel?: (count: number) => string;
};

export function BulkUploadFlow({
  spec,
  notes = [],
  onValidate,
  onCommit,
  onCommitted,
  renderRowAction,
  changeLabel,
  renderChange,
  confirmCommit,
  commitLabel = (n) => `Add ${plural(n, "person", "people")}`,
  committedLabel = (n) => `${plural(n, "account")} created`,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [filename, setFilename] = useState("");
  const [batchId, setBatchId] = useState<string | null>(null);
  const [rows, setRows] = useState<FlowRow[]>([]);
  const [committed, setCommitted] = useState<Set<number>>(new Set());
  const [failed, setFailed] = useState<Map<number, string>>(new Map());
  const [commitError, setCommitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Rows that failed on save stay out of the count until they are edited.
  const readyRows = rows.filter(
    (r) =>
      r.status === "valid" &&
      !committed.has(r.row_number) &&
      !failed.has(r.row_number),
  );
  const validCount = readyRows.length;
  const invalidCount = rows.filter((r) => r.status === "invalid").length;

  async function runValidate(
    next: Record<string, string>[],
    name: string,
    existingBatch: string | null,
  ) {
    setBusy(true);
    try {
      const result = await onValidate({
        filename: name,
        batchId: existingBatch,
        rows: next,
      });
      setBatchId(result.batchId);
      setRows(result.rows);
      setFailed(new Map());
      setCommitError(null);
      setDirty(false);
      const bad = result.rows.filter((r) => r.status === "invalid").length;
      toast.success(
        bad
          ? `${result.rows.length - bad} rows ready, ${bad} need fixing`
          : `All ${result.rows.length} rows look good`,
      );
    } catch (e) {
      toastError(e, "Could not check the rows. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onFile(file: File) {
    try {
      assertUploadSize(file);
      const parsed = dropExampleRow(
        spec,
        await parseBulkUploadFile({
          data: { contentBase64: await fileToBase64(file), specKey: spec.key },
        }),
      );
      setFilename(file.name);
      setCommitted(new Set());
      await runValidate(parsed, file.name, null);
    } catch (e) {
      toastError(e, "Could not read that file. Check that it is the template.");
    }
  }

  function patch(rowNumber: number, key: string, value: string) {
    setRows((prev) =>
      prev.map((r) =>
        r.row_number === rowNumber
          ? { ...r, data: { ...r.data, [key]: value } }
          : r,
      ),
    );
    // An edited row gets a fresh chance: it counts again after the next re-check.
    setFailed((prev) => {
      if (!prev.has(rowNumber)) return prev;
      const next = new Map(prev);
      next.delete(rowNumber);
      return next;
    });
    setDirty(true);
  }

  async function commit() {
    if (!batchId) return;
    setBusy(true);
    try {
      setCommitError(null);
      const rowNumbers = readyRows.map((r) => r.row_number);
      const result = await onCommit({ batchId, rowNumbers });
      setCommitted(
        (prev) =>
          new Set([...prev, ...result.created.map((c) => c.row_number)]),
      );
      if (result.created.length)
        toast.success(committedLabel(result.created.length));
      if (result.failed.length) {
        setFailed((prev) => {
          const next = new Map(prev);
          result.failed.forEach((f) => next.set(f.row_number, f.error));
          return next;
        });
        toast.error(
          `${plural(result.failed.length, "row")} could not be saved. The reasons are shown in the table.`,
        );
      }
      result.created
        .filter((c) => c.checklistWarning)
        .forEach((c) => toast.warning(`${c.name}: ${c.checklistWarning}`));
      onCommitted?.(
        result.created.map((c) => ({ employeeId: c.employeeId, name: c.name })),
      );
    } catch (e) {
      const message = toUserMessage(e, "Could not save the rows. Try again.");
      setCommitError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  const confirm =
    confirmOpen && confirmCommit ? confirmCommit(readyRows) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 surface p-4">
        <Button variant="outline" onClick={() => downloadTemplate(spec, notes)}>
          <Download className="mr-1.5 size-4" /> Download template
        </Button>
        <Button variant="ghost" onClick={() => downloadCsvTemplate(spec)}>
          <Download className="mr-1.5 size-4" /> CSV version
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.csv"
          className="hidden"
          aria-label="Choose a filled file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void onFile(file);
            e.target.value = "";
          }}
        />
        <Button onClick={() => fileRef.current?.click()} disabled={busy}>
          <Upload className="mr-1.5 size-4" /> Upload filled file
        </Button>
        {filename && (
          <span className="text-sm font-mono text-muted-foreground">
            {filename}
          </span>
        )}
      </div>

      {notes.length > 0 && rows.length === 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="tabular-nums text-muted-foreground">
              <strong className="text-foreground">{validCount}</strong> ready
            </span>
            <span className="text-muted-foreground">/</span>
            <span className="tabular-nums text-muted-foreground">
              <strong className="text-foreground">{invalidCount}</strong> need
              fixing
            </span>
            <span className="text-muted-foreground">/</span>
            <span className="tabular-nums text-muted-foreground">
              <strong className="text-foreground">{failed.size}</strong> failed
            </span>
            <span className="text-muted-foreground">/</span>
            <span className="tabular-nums text-muted-foreground">
              <strong className="text-foreground">{committed.size}</strong> done
            </span>
            <div className="ml-auto flex gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  runValidate(
                    rows.map((r) => r.data),
                    filename,
                    batchId,
                  )
                }
              >
                Re-check rows
              </Button>
              <Button
                onClick={() =>
                  confirmCommit ? setConfirmOpen(true) : commit()
                }
                disabled={busy || dirty || validCount === 0}
              >
                {dirty ? "Re-check first" : commitLabel(validCount)}
              </Button>
            </div>
          </div>

          {(failed.size > 0 || commitError) && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive-text"
            >
              {commitError ??
                `${plural(failed.size, "row")} could not be saved and ${failed.size === 1 ? "was" : "were"} not counted. Change the row, then re-check to try again.`}
            </div>
          )}

          <div className="overflow-auto surface">
            <table className="w-full border-separate border-spacing-0 text-xs">
              <thead className="bg-muted/60">
                <tr>
                  <th
                    scope="col"
                    className="sticky left-0 z-10 border-b bg-muted/60 px-2.5 py-2 text-left font-medium"
                  >
                    #
                  </th>
                  {spec.columns.map((column) => (
                    <th
                      key={column.key}
                      scope="col"
                      className="whitespace-nowrap border-b px-2.5 py-2 text-left font-medium"
                    >
                      {column.label}
                      {column.required && (
                        <span className="text-destructive-text"> *</span>
                      )}
                    </th>
                  ))}
                  {renderChange && (
                    <th
                      scope="col"
                      className="whitespace-nowrap border-b px-2.5 py-2 text-left font-medium"
                    >
                      {changeLabel ?? "Change"}
                    </th>
                  )}
                  <th
                    scope="col"
                    className="border-b px-2.5 py-2 text-left font-medium"
                  >
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const done = committed.has(row.row_number);
                  const failReason = failed.get(row.row_number);
                  return (
                    <tr
                      key={row.row_number}
                      className={cn(
                        "hover:bg-muted/30 transition-colors",
                        done && "opacity-60",
                      )}
                    >
                      <th
                        scope="row"
                        className="sticky left-0 z-10 border-b bg-card px-2.5 py-1.5 text-left font-normal tabular-nums text-muted-foreground"
                      >
                        {row.row_number}
                      </th>
                      {spec.columns.map((column) => {
                        const error = row.errors[column.key];
                        const errorId = `bulk-err-${row.row_number}-${column.key}`;
                        const readAs = dateAsRead(
                          column.key,
                          row.data[column.key] ?? "",
                        );
                        return (
                          <td
                            key={column.key}
                            className="border-b p-0 align-top"
                          >
                            <input
                              value={row.data[column.key] ?? ""}
                              disabled={done}
                              onChange={(e) =>
                                patch(
                                  row.row_number,
                                  column.key,
                                  e.target.value,
                                )
                              }
                              aria-label={`${column.label}, row ${row.row_number}`}
                              aria-invalid={error ? true : undefined}
                              aria-describedby={error ? errorId : undefined}
                              className={cn(
                                "h-8 w-full min-w-28 bg-transparent px-2.5 outline-none focus:bg-accent/40 font-mono text-xs",
                                error &&
                                  "bg-destructive/10 text-destructive-text",
                              )}
                            />
                            {readAs && (
                              <div className="whitespace-nowrap px-2.5 pb-1 text-xs text-muted-foreground">
                                Read as {readAs}
                              </div>
                            )}
                            {error && (
                              <div
                                id={errorId}
                                className="px-2.5 pb-1 text-xs text-destructive-text"
                              >
                                {error}
                              </div>
                            )}
                          </td>
                        );
                      })}
                      {renderChange && (
                        <td className="whitespace-nowrap border-b px-2.5 py-1.5 tabular-nums">
                          {renderChange(row)}
                        </td>
                      )}
                      <td className="border-b px-2.5 py-1.5">
                        {done ? (
                          <StatusChip tone="neutral" label="Done" />
                        ) : failReason ? (
                          <div className="space-y-1">
                            <StatusChip tone="destructive" label="Failed" />
                            <div className="max-w-56 whitespace-normal text-xs text-destructive-text">
                              {failReason}
                            </div>
                          </div>
                        ) : row.status === "valid" ? (
                          <StatusChip tone="success" label="Ready" />
                        ) : (
                          <div className="flex items-center gap-2 whitespace-nowrap">
                            <StatusChip
                              tone="destructive"
                              label="Needs fixing"
                            />
                            {renderRowAction?.(row)}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {confirm && (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel}
          irreversible={confirm.irreversible}
          onConfirm={commit}
        >
          {confirm.body}
        </ConfirmDialog>
      )}
    </div>
  );
}
