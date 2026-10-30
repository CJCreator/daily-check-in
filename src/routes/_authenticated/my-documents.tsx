import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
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
            <DocumentTable
              documents={documents}
              today={today}
              onOpen={(id) => void open(id)}
            />
          )}
        </QueryState>
      </div>
    </AppShell>
  );
}
