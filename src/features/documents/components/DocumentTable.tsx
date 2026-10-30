import { Download } from "lucide-react";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { ExpiryChip } from "@/features/documents/components/ExpiryChip";
import { formatSize } from "@/lib/documents";
import type { EmployeeDocumentRow } from "@/lib/documents.functions";

export function DocumentTable({
  documents,
  today,
  showEmployee = false,
  onOpen,
  renderActions,
}: {
  documents: EmployeeDocumentRow[];
  today: string;
  showEmployee?: boolean;
  onOpen: (id: string) => void;
  renderActions?: (doc: EmployeeDocumentRow) => React.ReactNode;
}) {
  return (
    <DataTableFrame className="rounded-md border bg-card text-card-foreground shadow-xs">
      <table className="w-full text-xs">
        <thead className="bg-muted/50">
          <tr>
            {showEmployee && (
              <th className="px-4 py-2.5 text-left font-medium">Employee</th>
            )}
            <th className="px-4 py-2.5 text-left font-medium">Document</th>
            <th className="px-4 py-2.5 text-left font-medium">Type</th>
            <th className="px-4 py-2.5 text-left font-medium">Issued</th>
            <th className="px-4 py-2.5 text-left font-medium">Expires</th>
            <th className="px-4 py-2.5 text-left font-medium">Status</th>
            <th className="px-4 py-2.5 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {documents.map((doc) => (
            <tr key={doc.id} className="hover:bg-muted/30">
              {showEmployee && (
                <td className="px-4 py-3">
                  <div className="font-medium">{doc.employee?.name ?? ""}</div>
                  <div className="text-muted-foreground">
                    {doc.employee?.employee_code ?? ""}
                  </div>
                </td>
              )}
              <td className="px-4 py-3">
                <div className="font-medium text-foreground">{doc.title}</div>
                <div className="text-muted-foreground">
                  {doc.file_name} ({formatSize(doc.size_bytes)})
                </div>
              </td>
              <td className="px-4 py-3">{doc.type?.label ?? ""}</td>
              <td className="px-4 py-3 tabular-nums">{doc.issued_on ?? ""}</td>
              <td className="px-4 py-3 tabular-nums">{doc.expires_on ?? ""}</td>
              <td className="px-4 py-3">
                {doc.archived_at ? (
                  <StatusChip variant="neutral" label="Archived" />
                ) : (
                  <ExpiryChip expiresOn={doc.expires_on} today={today} />
                )}
              </td>
              <td className="px-4 py-3">
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    onClick={() => onOpen(doc.id)}
                  >
                    <Download className="size-3" />
                    Open
                  </Button>
                  {renderActions?.(doc)}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </DataTableFrame>
  );
}
