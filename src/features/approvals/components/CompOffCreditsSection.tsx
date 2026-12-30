import { formatDayShortIst, getTodayInIst } from "@/lib/format";
import { Inbox } from "lucide-react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { compOffExpired, compOffLastDay } from "@/lib/leave-balance-summary";

import type { ApprovalsActions } from "../hooks/useApprovalsActions";
import type { ApprovalsData } from "../hooks/useApprovalsData";

interface CompOffCreditsSectionProps {
  creditsQuery: ApprovalsData["creditsQuery"];
  nameById: Map<string, string>;
  approveCreditAct: ApprovalsActions["approveCreditAct"];
}

export function CompOffCreditsSection({
  creditsQuery,
  nameById,
  approveCreditAct,
}: CompOffCreditsSectionProps) {
  // Today in India time (IST), for the comp-off expiry check.
  const todayIso = getTodayInIst();

  return (
    <>
      <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
        Comp-off credits
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Days worked on a week-off or holiday. The leave balance changes only
        after you approve the credit.
      </p>
      <QueryState
        query={creditsQuery}
        empty={{
          icon: Inbox,
          heading: "No comp-off credits to approve",
          subtext:
            "Credits raised for work on a week-off or holiday will appear here.",
        }}
        className="rounded-md border border-dashed py-8"
      >
        {(pendingCredits) => (
          <div className="space-y-2.5">
            {pendingCredits.map((credit) => {
              const expired = compOffExpired(
                credit.date,
                credit.expires_on,
                todayIso,
              );
              return (
                <div
                  key={credit.id}
                  className="surface p-3.5 text-card-foreground"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">
                      {nameById.get(credit.employee_id) ?? "Employee"}
                    </span>
                    <span className="tabular-nums text-xs text-muted-foreground">
                      {formatDayShortIst(credit.date)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {credit.worked_minutes ?? 0} min worked
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Expires{" "}
                      {compOffLastDay(credit.date, credit.expires_on) ??
                        "not set"}
                      {expired ? " (expired)" : ""}
                    </span>
                    <div className="ml-auto flex gap-1.5">
                      <Button
                        size="sm"
                        disabled={expired || approveCreditAct.isPending}
                        onClick={() => approveCreditAct.mutate(credit.id)}
                      >
                        Approve
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </QueryState>
    </>
  );
}
