import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AllClaimsPanel } from "@/features/reimbursements/components/AllClaimsPanel";
import { ClaimsTable } from "@/features/reimbursements/components/ClaimsTable";
import { NewClaimForm } from "@/features/reimbursements/components/NewClaimForm";
import {
  myClaimsQuery,
  useClaimMutations,
  useOpenReceipt,
} from "@/features/reimbursements/hooks/useReimbursements";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/reimbursements")({
  head: () => ({
    meta: [
      { title: "Reimbursements — CheckInDaily" },
      {
        name: "description",
        content:
          "File an expense claim with a receipt and follow it until it is paid in payroll.",
      },
    ],
  }),
  component: ReimbursementsPage,
});

function MyClaims() {
  const query = useQuery(myClaimsQuery);
  const openReceipt = useOpenReceipt();
  const { withdraw } = useClaimMutations();
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="text-sm font-semibold tracking-tight">New claim</h2>
        <p className="text-xs text-muted-foreground">
          Attach the receipt. An approver decides the claim, and approved claims
          are paid with the next payroll run. Reimbursements are not taxed.
        </p>
        <NewClaimForm />
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold tracking-tight">My claims</h2>
        <QueryState
          query={query}
          empty={{
            heading: "No claims yet.",
            subtext: "Claims you file will appear here with their status.",
          }}
        >
          {(claims) => (
            <ClaimsTable
              claims={claims}
              onOpenReceipt={(id) => void openReceipt(id)}
              onWithdraw={(id) => withdraw.mutate({ data: { claimId: id } })}
              withdrawing={withdraw.isPending}
            />
          )}
        </QueryState>
      </section>
    </div>
  );
}

function ReimbursementsPage() {
  const { data: me } = useQuery(meQuery);
  const roles = me?.roles ?? [];
  const isHr =
    holdsAtLeast(roles, "payroll.run", "org") ||
    holdsAtLeast(roles, "reports.hr", "org");

  return (
    <AppShell title="Reimbursements">
      {isHr ? (
        <Tabs defaultValue="mine" className="space-y-4">
          <TabsList>
            <TabsTrigger value="mine">My claims</TabsTrigger>
            <TabsTrigger value="all">All claims</TabsTrigger>
          </TabsList>
          <TabsContent value="mine">
            <MyClaims />
          </TabsContent>
          <TabsContent value="all">
            <AllClaimsPanel />
          </TabsContent>
        </Tabs>
      ) : (
        <MyClaims />
      )}
    </AppShell>
  );
}
