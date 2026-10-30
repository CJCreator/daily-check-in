import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { ArchiveButton } from "@/features/documents/components/ArchiveButton";
import { DocumentTable } from "@/features/documents/components/DocumentTable";
import { ReplaceButton } from "@/features/documents/components/ReplaceButton";
import { UploadDocumentForm } from "@/features/documents/components/UploadDocumentForm";
import {
  documentTypesQuery,
  employeeDocumentsQuery,
  expiringDocumentsQuery,
  useOpenDocument,
} from "@/features/documents/hooks/useDocuments";
import { employeesQuery, meQuery } from "@/lib/data";
import { EXPIRY_SOON_DAYS } from "@/lib/documents";
import { holdsAtLeast } from "@/lib/permissions";
import { getTodayInIst } from "@/lib/timezone";

export const Route = createFileRoute("/_authenticated/documents")({
  head: () => ({
    meta: [
      { title: "Employee Documents — CheckInDaily" },
      {
        name: "description",
        content:
          "File, replace and archive employee documents and track expiry dates.",
      },
    ],
  }),
  component: DocumentsPage,
});

function DocumentsPage() {
  const { data: me } = useQuery(meQuery);
  if (me && !holdsAtLeast(me.roles, "documents.manage", "org")) {
    return (
      <AppShell title="Employee Documents">
        <p className="text-sm text-muted-foreground">
          You do not have access to employee documents.
        </p>
      </AppShell>
    );
  }
  return (
    <AppShell title="Employee Documents">
      <DocumentsView />
    </AppShell>
  );
}

function DocumentsView() {
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const employees = useQuery(employeesQuery);
  const types = useQuery(documentTypesQuery);
  const docs = useQuery(employeeDocumentsQuery(employeeId));
  const expiring = useQuery(expiringDocumentsQuery);
  const open = useOpenDocument();
  const today = getTodayInIst();

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">
          {`Expiring in the next ${EXPIRY_SOON_DAYS} days`}
        </h2>
        <QueryState
          query={expiring}
          empty={{
            heading: "Nothing is expiring soon.",
            subtext: `No current document expires within ${EXPIRY_SOON_DAYS} days.`,
          }}
        >
          {(rows) => (
            <DocumentTable
              documents={rows}
              today={today}
              showEmployee
              onOpen={(id) => void open(id)}
            />
          )}
        </QueryState>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Documents by employee</h2>
        <QueryState query={employees}>
          {(list) => (
            <div className="max-w-sm space-y-1.5">
              <Label htmlFor="doc-employee">Employee</Label>
              <Select
                value={employeeId ?? ""}
                onValueChange={(v) => setEmployeeId(v)}
              >
                <SelectTrigger id="doc-employee">
                  <SelectValue placeholder="Choose an employee" />
                </SelectTrigger>
                <SelectContent>
                  {list.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </QueryState>

        {employeeId && (
          <>
            <QueryState query={types}>
              {(typeRows) => (
                <UploadDocumentForm employeeId={employeeId} types={typeRows} />
              )}
            </QueryState>
            <QueryState
              query={docs}
              empty={{
                heading: "No documents filed for this employee.",
                subtext: "Use the form above to upload the first one.",
              }}
            >
              {(rows) => (
                <DocumentTable
                  documents={rows}
                  today={today}
                  onOpen={(id) => void open(id)}
                  renderActions={(doc) =>
                    doc.archived_at ? null : (
                      <>
                        <ReplaceButton doc={doc} />
                        <ArchiveButton documentId={doc.id} title={doc.title} />
                      </>
                    )
                  }
                />
              )}
            </QueryState>
          </>
        )}
      </section>
    </div>
  );
}
