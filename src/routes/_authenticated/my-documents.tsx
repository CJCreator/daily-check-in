import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import {
  ListCard,
  ListCardRow,
  ResponsiveList,
} from "@/components/ui/responsive-list";
import { ExpiryChip } from "@/features/documents/components/ExpiryChip";
import { formatDateIst } from "@/lib/format";
import { formatSize } from "@/lib/documents";
import { DocumentTable } from "@/features/documents/components/DocumentTable";
import {
  myDocumentsQuery,
  useOpenDocument,
} from "@/features/documents/hooks/useDocuments";
import { getTodayInIst } from "@/lib/timezone";

export const Route = createFileRoute("/_authenticated/my-documents")({
  head: () => ({
    meta: [
      { title: "My Documents — CheckInDaily" },
      {
        name: "description",
        content:
          "Your letters and certificates filed by HR, with expiry dates.",
      },
    ],
  }),
  component: MyDocumentsPage,
});

function MyDocumentsPage() {
  const query = useQuery(myDocumentsQuery);
  const open = useOpenDocument();
  const today = getTodayInIst();

  return (
    <AppShell title="My Documents">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Documents HR has filed for you. Contact HR to add or correct one.
        </p>
        <QueryState
          query={query}
          empty={{
            heading: "No documents yet.",
            subtext: "Letters and certificates filed by HR will appear here.",
          }}
        >
          {(documents) => (
            <ResponsiveList
              cards={documents.map((doc) => (
                <ListCard key={doc.id}>
                  <div className="text-sm font-medium text-foreground">
                    {doc.title}
                  </div>
                  <div className="mb-2 text-xs text-muted-foreground">
                    {doc.file_name} ({formatSize(doc.size_bytes)})
                  </div>
                  <div className="space-y-1">
                    <ListCardRow label="Type">
                      {doc.type?.label ?? ""}
                    </ListCardRow>
                    <ListCardRow label="Issued">
                      {doc.issued_on ? formatDateIst(doc.issued_on) : ""}
                    </ListCardRow>
                    <ListCardRow label="Expires">
                      {doc.expires_on ? formatDateIst(doc.expires_on) : ""}
                    </ListCardRow>
                    <ListCardRow label="Status">
                      <ExpiryChip expiresOn={doc.expires_on} today={today} />
                    </ListCardRow>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3 min-h-[44px] w-full"
                    onClick={() => void open(doc.id)}
                  >
                    Open
                  </Button>
                </ListCard>
              ))}
              table={
                <DocumentTable
                  documents={documents}
                  today={today}
                  onOpen={(id) => void open(id)}
                />
              }
            />
          )}
        </QueryState>
      </div>
    </AppShell>
  );
}
