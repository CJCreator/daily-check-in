import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { IssueLetterPanel } from "@/features/letters/IssueLetterPanel";
import { IssuedLettersList } from "@/features/letters/IssuedLettersList";
import { TemplateEditor } from "@/features/letters/TemplateEditor";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/letters")({
  head: () => ({
    meta: [
      { title: "HR letters — CheckInDaily" },
      {
        name: "description",
        content:
          "Issue offer, appointment, experience and relieving letters on the company letterhead.",
      },
    ],
  }),
  component: LettersPage,
});

function LettersPage() {
  const { data: me } = useQuery(meQuery);
  if (me && !holdsAtLeast(me.roles, "letters.issue", "org")) {
    return (
      <AppShell title="HR letters">
        <AccessDenied reason="Only HR can issue letters to employees." />
      </AppShell>
    );
  }
  return (
    <AppShell title="HR letters">
      <Tabs defaultValue="issue" className="space-y-4">
        <TabsList>
          <TabsTrigger value="issue">Issue a letter</TabsTrigger>
          <TabsTrigger value="issued">Issued letters</TabsTrigger>
          <TabsTrigger value="templates">Templates</TabsTrigger>
        </TabsList>
        <TabsContent value="issue">
          <IssueLetterPanel />
        </TabsContent>
        <TabsContent value="issued">
          <IssuedLettersList />
        </TabsContent>
        <TabsContent value="templates">
          <TemplateEditor />
        </TabsContent>
      </Tabs>
    </AppShell>
  );
}
