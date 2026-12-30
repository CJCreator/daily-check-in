import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  decideLeaveCancellation,
  decideLeaveRequest,
  listSoleHrRequests,
} from "@/lib/approvals.functions";
import { formatDayShortIst } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";

const SLOT_LABEL: Record<string, string> = {
  first_half: " (first half)",
  second_half: " (second half)",
};

/** `hideWhenEmpty`: for an Admin who has their own queue too, show nothing unless HR is waiting. */
export function SoleHrRequests({
  hideWhenEmpty = false,
}: {
  hideWhenEmpty?: boolean;
}) {
  const queryClient = useQueryClient();
  const list = useServerFn(listSoleHrRequests);
  const decide = useServerFn(decideLeaveRequest);
  const decideCancellation = useServerFn(decideLeaveCancellation);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [toLop, setToLop] = useState<Record<string, boolean>>({});

  const query = useQuery({
    queryKey: ["requests", "sole-hr"],
    queryFn: () => list(),
  });

  const act = useMutation({
    mutationFn: async (input: {
      id: string;
      kind: "leave" | "cancellation" | "correction";
      action: "approve" | "reject";
    }) => {
      const data = {
        requestId: input.id,
        action: input.action,
        comment: reasons[input.id]?.trim() || null,
      };
      if (input.kind === "cancellation") await decideCancellation({ data });
      else await decide({ data: { ...data, convertToLwp: !!toLop[input.id] } });
    },
    onSuccess: () => {
      toast.success("Decision saved.");
      queryClient.invalidateQueries({ queryKey: ["requests"] });
    },
    onError: (err) => toastError(err, "Couldn't save the decision."),
  });

  if (
    hideWhenEmpty &&
    (query.isPending ||
      (query.data &&
        !query.data.needsUpdate &&
        query.data.requests.length === 0))
  ) {
    return null;
  }

  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold tracking-tight text-foreground">
        HR's own requests
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        You can decide these only while there is no other active HR person.
      </p>
      {query.data?.needsUpdate && (
        <p className="mb-2 text-sm text-muted-foreground">
          Ask your admin to apply update {query.data.needsUpdate} to decide all
          of HR's requests here.
        </p>
      )}
      {query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-destructive-text">
          Couldn't load the requests.{" "}
          <Button variant="link" onClick={() => query.refetch()}>
            Try again
          </Button>
        </p>
      ) : query.data.requests.length === 0 && !query.data.needsUpdate ? (
        <p className="text-sm text-muted-foreground">
          No requests are waiting for you.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {query.data.requests.map((r) => {
            const reason = reasons[r.id]?.trim();
            return (
              <li key={r.id} className="surface p-3.5 text-card-foreground">
                <p className="font-medium text-foreground">
                  {r.employeeName}: {r.codeLabel}, {formatDayShortIst(r.date)}
                  {SLOT_LABEL[r.slot] ?? ""}
                  {r.kind === "cancellation" ? " (asks to cancel)" : ""}
                  {r.kind === "correction" ? " (attendance correction)" : ""}
                </p>
                {r.note && (
                  <p className="text-xs text-muted-foreground">{r.note}</p>
                )}
                <Input
                  className="mt-2"
                  aria-label="Comment (needed to reject)"
                  placeholder="Comment (needed to reject)"
                  value={reasons[r.id] ?? ""}
                  onChange={(e) =>
                    setReasons({ ...reasons, [r.id]: e.target.value })
                  }
                />
                {r.kind === "leave" && (
                  <label className="mt-2 flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={!!toLop[r.id]}
                      onChange={(e) =>
                        setToLop({ ...toLop, [r.id]: e.target.checked })
                      }
                    />
                    Convert any balance shortfall to Loss of Pay
                  </label>
                )}
                <div className="mt-2 flex gap-2">
                  <Button
                    size="sm"
                    disabled={act.isPending}
                    onClick={() =>
                      act.mutate({ id: r.id, kind: r.kind, action: "approve" })
                    }
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={act.isPending || !reason}
                    onClick={() =>
                      act.mutate({ id: r.id, kind: r.kind, action: "reject" })
                    }
                  >
                    Reject
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
