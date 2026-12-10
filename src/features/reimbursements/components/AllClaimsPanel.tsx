import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ClaimsTable } from "@/features/reimbursements/components/ClaimsTable";
import {
  allClaimsQuery,
  useOpenReceipt,
} from "@/features/reimbursements/hooks/useReimbursements";
import { CLAIM_STATUS_LABEL, CLAIM_STATUSES } from "@/lib/reimbursements";

const ALL = "all";

/** HR view: every claim, filtered by status and employee name. */
export function AllClaimsPanel() {
  const [status, setStatus] = useState(ALL);
  const [search, setSearch] = useState("");
  const query = useQuery(
    allClaimsQuery({
      status: status === ALL ? null : status,
      employeeId: null,
    }),
  );
  const openReceipt = useOpenReceipt();

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = query.data ?? [];
    if (!term) return rows;
    return rows.filter((c) =>
      `${c.employee?.name ?? ""} ${c.employee?.employee_code ?? ""}`
        .toLowerCase()
        .includes(term),
    );
  }, [query.data, search]);

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        This list is read-only. To approve or reject pending claims, open{" "}
        <Link to="/approvals" className="underline underline-offset-2">
          Approvals
        </Link>
        .
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="claims-status">Status</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="claims-status" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {CLAIM_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {CLAIM_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="claims-employee">Employee</Label>
          <Input
            id="claims-employee"
            className="w-56"
            placeholder="Name or code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      <QueryState
        query={{ ...query, data: filtered }}
        empty={{
          heading: "No claims match.",
          subtext: "Change the filters to see other claims.",
        }}
      >
        {(claims) => (
          <ClaimsTable
            claims={claims}
            showEmployee
            onOpenReceipt={(id) => void openReceipt(id)}
          />
        )}
      </QueryState>
    </div>
  );
}
