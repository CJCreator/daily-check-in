import { useRef, useState } from "react";
import { toast } from "sonner";
import { Download, Upload } from "lucide-react";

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
import { cn } from "@/lib/utils";
import { StatusChip } from "@/components/StatusChip";

type Props = {
  spec: BulkSpec;
  notes?: string[];
  /** Server-side validation; returns the batch id and a result per row. */
  onValidate: (args: {
    filename: string;
    batchId: string | null;
    rows: Record<string, string>[];
  }) => Promise<{ batchId: string; rows: BulkRowResult[] }>;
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
  commitLabel = (n) => `Add ${n} ${n === 1 ? "person" : "people"}`,
  committedLabel = (n) => `${n} accounts created`,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [filename, setFilename] = useState("");
  const [batchId, setBatchId] = useState<string | null>(null);
  const [rows, setRows] = useState<BulkRowResult[]>([]);
  const [committed, setCommitted] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const validCount = rows.filter(
    (r) => r.status === "valid" && !committed.has(r.row_number),
  ).length;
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
      setDirty(false);
      const bad = result.rows.filter((r) => r.status === "invalid").length;
      toast.success(
        bad
          ? `${result.rows.length - bad} rows ready, ${bad} need fixing`
          : `All ${result.rows.length} rows look good`,
      );
    } catch (e) {
      toast.error((e as Error).message);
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
      toast.error((e as Error).message);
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
    setDirty(true);
  }

  async function commit() {
    if (!batchId) return;
    setBusy(true);
    try {
      const rowNumbers = rows
        .filter((r) => r.status === "valid" && !committed.has(r.row_number))
        .map((r) => r.row_number);
      const result = await onCommit({ batchId, rowNumbers });
      setCommitted(
        (prev) =>
          new Set([...prev, ...result.created.map((c) => c.row_number)]),
      );
      if (result.created.length)
        toast.success(committedLabel(result.created.length));
      result.failed.forEach((f) =>
        toast.error(`Row ${f.row_number}: ${f.error}`),
      );
      result.created
        .filter((c) => c.checklistWarning)
        .forEach((c) => toast.warning(`${c.name}: ${c.checklistWarning}`));
      onCommitted?.(
        result.created.map((c) => ({ employeeId: c.employeeId, name: c.name })),
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-4">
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
              <strong className="text-foreground">{committed.size}</strong>{" "}
              added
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
                onClick={commit}
                disabled={busy || dirty || validCount === 0}
              >
                {dirty ? "Re-check first" : commitLabel(validCount)}
              </Button>
            </div>
          </div>

          <div className="overflow-auto rounded-md border bg-card">
            <table className="w-full border-separate border-spacing-0 text-xs">
              <thead className="bg-muted/60">
                <tr>
                  <th className="sticky left-0 z-10 border-b bg-muted/60 px-2.5 py-2 text-left font-medium">
                    #
                  </th>
                  {spec.columns.map((column) => (
                    <th
                      key={column.key}
                      className="whitespace-nowrap border-b px-2.5 py-2 text-left font-medium"
                    >
                      {column.label}
                      {column.required && (
                        <span className="text-destructive-text"> *</span>
                      )}
                    </th>
                  ))}
                  <th className="border-b px-2.5 py-2 text-left font-medium">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const done = committed.has(row.row_number);
                  return (
                    <tr
                      key={row.row_number}
                      className={cn(
                        "hover:bg-muted/30 transition-colors",
                        done && "opacity-60",
                      )}
                    >
                      <td className="sticky left-0 z-10 border-b bg-card px-2.5 py-1.5 tabular-nums text-muted-foreground">
                        {row.row_number}
                      </td>
                      {spec.columns.map((column) => {
                        const error = row.errors[column.key];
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
                              title={error ?? undefined}
                              className={cn(
                                "h-8 w-full min-w-28 bg-transparent px-2.5 outline-none focus:bg-accent/40 font-mono text-xs",
                                error &&
                                  "bg-destructive/10 text-destructive-text",
                              )}
                            />
                            {error && (
                              <div className="px-2.5 pb-1 text-[11px] text-destructive-text">
                                {error}
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className="whitespace-nowrap border-b px-2.5 py-1.5">
                        {done ? (
                          <StatusChip variant="neutral" label="Added" />
                        ) : row.status === "valid" ? (
                          <StatusChip variant="success" label="Ready" />
                        ) : (
                          <div className="flex items-center gap-2">
                            <StatusChip variant="danger" label="Needs fixing" />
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
    </div>
  );
}
