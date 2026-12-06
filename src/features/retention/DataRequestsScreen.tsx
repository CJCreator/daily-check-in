import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  anonymiseFormerEmployees,
  createDataRequest,
  getDataRequestsOverview,
  updateDataRequest,
  updateRetentionYears,
  type DataRequestsOverview,
} from "@/lib/data-request.functions";
import {
  ANONYMISE_CONFIRMATION_WORD,
  DATA_REQUEST_DEFAULT_DUE_DAYS,
  DATA_REQUEST_STATUSES,
  DATA_REQUEST_STATUS_LABELS,
  DATA_REQUEST_TYPES,
  DATA_REQUEST_TYPE_LABELS,
  MAX_RETENTION_YEARS,
  MIN_RETENTION_YEARS,
  dataRequestDueDate,
  formatIstDate,
  isDataRequestOverdue,
  todayIst,
  type AnonymisationCandidate,
  type DataRequest,
  type DataRequestStatus,
  type DataRequestType,
} from "./pii-retention";

const queryKey = ["privacy", "data-requests"] as const;
const selectClass =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm";

function useOverviewQuery() {
  const load = useServerFn(getDataRequestsOverview);
  return useQuery(queryOptions({ queryKey, queryFn: () => load() }));
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey });
}

function NewRequestForm({
  employees,
}: {
  employees: { id: string; name: string; employee_code: string | null }[];
}) {
  const refresh = useRefresh();
  const create = useServerFn(createDataRequest);
  const today = todayIst(new Date());
  const [employeeId, setEmployeeId] = useState("");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [type, setType] = useState<DataRequestType>("see");
  const [details, setDetails] = useState("");
  const [receivedOn, setReceivedOn] = useState(today);
  const [dueOn, setDueOn] = useState(dataRequestDueDate(today));

  const save = useMutation({
    mutationFn: () =>
      create({
        data: {
          employeeId: employeeId || null,
          requesterName: name,
          requesterContact: contact || null,
          requestType: type,
          details,
          receivedOn,
          dueOn,
        },
      }),
    onSuccess: () => {
      toast.success("Data request logged.");
      setEmployeeId("");
      setName("");
      setContact("");
      setDetails("");
      return refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <form
      className="grid gap-3 rounded-md border p-3 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="dr-employee">Employee (if they are one)</Label>
        <select
          id="dr-employee"
          className={selectClass}
          value={employeeId}
          onChange={(e) => {
            setEmployeeId(e.target.value);
            const picked = employees.find((x) => x.id === e.target.value);
            if (picked && !name) setName(picked.name);
          }}
        >
          <option value="">Not linked to an employee</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
              {e.employee_code ? ` (${e.employee_code})` : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="dr-name">Who asked</Label>
        <Input
          id="dr-name"
          required
          maxLength={200}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="dr-contact">How to reach them</Label>
        <Input
          id="dr-contact"
          maxLength={200}
          value={contact}
          onChange={(e) => setContact(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="dr-type">They want to</Label>
        <select
          id="dr-type"
          className={selectClass}
          value={type}
          onChange={(e) => setType(e.target.value as DataRequestType)}
        >
          {DATA_REQUEST_TYPES.map((t) => (
            <option key={t} value={t}>
              {DATA_REQUEST_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="dr-received">Received on</Label>
        <Input
          id="dr-received"
          type="date"
          required
          value={receivedOn}
          onChange={(e) => {
            setReceivedOn(e.target.value);
            if (e.target.value) setDueOn(dataRequestDueDate(e.target.value));
          }}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="dr-due">Answer by</Label>
        <Input
          id="dr-due"
          type="date"
          required
          min={receivedOn}
          value={dueOn}
          onChange={(e) => setDueOn(e.target.value)}
        />
      </div>
      <div className="space-y-1 md:col-span-2">
        <Label htmlFor="dr-details">What they asked for</Label>
        <Textarea
          id="dr-details"
          maxLength={4000}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </div>
      <div className="md:col-span-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          Log request
        </Button>
      </div>
    </form>
  );
}

function RequestRow({ request }: { request: DataRequest }) {
  const refresh = useRefresh();
  const update = useServerFn(updateDataRequest);
  const closed = request.status === "completed" || request.status === "refused";
  const [status, setStatus] = useState<DataRequestStatus>(request.status);
  const [dueOn, setDueOn] = useState(request.due_on);
  const [outcome, setOutcome] = useState(request.outcome ?? "");
  const overdue = isDataRequestOverdue(request, new Date());

  const save = useMutation({
    mutationFn: () =>
      update({ data: { id: request.id, status, dueOn, outcome } }),
    onSuccess: () => {
      toast.success("Data request updated.");
      return refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <TableRow>
      <TableCell className="text-xs">
        <div className="font-medium">{request.requester_name}</div>
        <div className="text-muted-foreground">
          {DATA_REQUEST_TYPE_LABELS[request.request_type]}
        </div>
        {request.details ? (
          <div className="mt-1 whitespace-pre-wrap text-muted-foreground">
            {request.details}
          </div>
        ) : null}
      </TableCell>
      <TableCell className="text-xs">
        {formatIstDate(request.received_on)}
      </TableCell>
      <TableCell className="text-xs">
        {closed ? (
          formatIstDate(request.due_on)
        ) : (
          <Input
            aria-label="Answer by"
            type="date"
            min={request.received_on}
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        )}
        {overdue ? (
          <div className="mt-1 font-medium text-destructive">Overdue</div>
        ) : null}
      </TableCell>
      <TableCell className="text-xs">
        {closed ? (
          DATA_REQUEST_STATUS_LABELS[request.status]
        ) : (
          <select
            aria-label="Status"
            className={selectClass}
            value={status}
            onChange={(e) => setStatus(e.target.value as DataRequestStatus)}
          >
            {DATA_REQUEST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {DATA_REQUEST_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        )}
      </TableCell>
      <TableCell className="text-xs">
        {closed ? (
          <span className="whitespace-pre-wrap">{request.outcome}</span>
        ) : (
          <Textarea
            aria-label="What was done"
            maxLength={4000}
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
          />
        )}
      </TableCell>
      <TableCell>
        {closed ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

function RetentionYearsForm({ years }: { years: number }) {
  const refresh = useRefresh();
  const update = useServerFn(updateRetentionYears);
  const [value, setValue] = useState(String(years));
  const save = useMutation({
    mutationFn: () => update({ data: { years: Number(value) } }),
    onSuccess: () => {
      toast.success("Retention period saved.");
      return refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="retention-years">Keep for (years after exit)</Label>
        <Input
          id="retention-years"
          type="number"
          min={MIN_RETENTION_YEARS}
          max={MAX_RETENTION_YEARS}
          step={1}
          className="w-28"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={save.isPending || Number(value) === years}
      >
        Save
      </Button>
    </form>
  );
}

function CandidatesSection({
  candidates,
}: {
  candidates: AnonymisationCandidate[];
}) {
  const refresh = useRefresh();
  const anonymise = useServerFn(anonymiseFormerEmployees);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmation, setConfirmation] = useState("");

  const run = useMutation({
    mutationFn: () =>
      anonymise({
        data: { employeeIds: [...picked], confirmation },
      }),
    onSuccess: (result) => {
      if (result.done.length > 0) {
        toast.success(`${result.done.length} people anonymised.`);
      }
      for (const f of result.failed) {
        const who =
          candidates.find((c) => c.employee_id === f.employeeId)?.name ??
          "One person";
        toast.error(`${who}: ${f.reason}`);
      }
      setPicked(new Set());
      setConfirmation("");
      return refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (candidates.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Nobody is due. Former employees appear here only once their retention
        period after exit has ended.
      </p>
    );
  }

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>
              <span className="sr-only">Choose</span>
            </TableHead>
            <TableHead>Former employee</TableHead>
            <TableHead>Exit date</TableHead>
            <TableHead>Due since</TableHead>
            <TableHead>Files to remove</TableHead>
            <TableHead>Payslip PDFs to delete</TableHead>
            <TableHead>Claim receipts kept</TableHead>
            <TableHead>Letters to clear</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {candidates.map((c) => (
            <TableRow key={c.employee_id}>
              <TableCell>
                <input
                  type="checkbox"
                  aria-label={`Choose ${c.name}`}
                  checked={picked.has(c.employee_id)}
                  onChange={() => toggle(c.employee_id)}
                />
              </TableCell>
              <TableCell className="text-xs">
                {c.name}
                {c.employee_code ? ` (${c.employee_code})` : ""}
              </TableCell>
              <TableCell className="text-xs">
                {formatIstDate(c.exit_date)}
              </TableCell>
              <TableCell className="text-xs">
                {formatIstDate(c.eligible_from)}
              </TableCell>
              <TableCell className="text-xs">{c.documents_to_remove}</TableCell>
              <TableCell className="text-xs">{c.payslip_pdfs ?? 0}</TableCell>
              <TableCell className="text-xs">{c.receipts_kept}</TableCell>
              <TableCell className="text-xs">{c.letters}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!run.isPending) run.mutate();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="anonymise-confirm">
            Type {ANONYMISE_CONFIRMATION_WORD} to confirm. This cannot be
            undone.
          </Label>
          <Input
            id="anonymise-confirm"
            className="w-48"
            autoComplete="off"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          size="sm"
          variant="destructive"
          disabled={
            run.isPending ||
            picked.size === 0 ||
            confirmation !== ANONYMISE_CONFIRMATION_WORD
          }
        >
          Anonymise {picked.size || ""} chosen
        </Button>
      </form>
    </div>
  );
}

function Overview({
  data,
}: {
  data: Extract<DataRequestsOverview, { available: true }>;
}) {
  const openCount = data.requests.filter(
    (r) => r.status === "open" || r.status === "in_progress",
  ).length;
  return (
    <div className="mx-auto max-w-6xl space-y-8 p-4 md:p-6">
      <section aria-labelledby="dr-log" className="space-y-3">
        <h2 id="dr-log" className="text-sm font-medium">
          Data requests ({openCount} open)
        </h2>
        <p className="text-xs text-muted-foreground">
          Log every request from an employee or former employee to see, correct
          or erase their personal data (DPDP Act 2023). The answer-by date
          defaults to {DATA_REQUEST_DEFAULT_DUE_DAYS} days after it was
          received. Logging or closing an erase request does not erase anything
          by itself: personal data still needed for statutory records is kept
          until the retention period below ends.
        </p>
        <NewRequestForm employees={data.employees} />
        {data.requests.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Request</TableHead>
                <TableHead>Received</TableHead>
                <TableHead>Answer by</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>What was done</TableHead>
                <TableHead>
                  <span className="sr-only">Save</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.requests.map((r) => (
                <RequestRow key={`${r.id}-${r.updated_at}`} request={r} />
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-xs text-muted-foreground">
            No requests logged yet.
          </p>
        )}
      </section>

      <section aria-labelledby="pii-retention" className="space-y-3">
        <h2 id="pii-retention" className="text-sm font-medium">
          Former employees' personal data
        </h2>
        <p className="text-xs text-muted-foreground">
          After someone leaves, their PAN, bank details, address, date of birth,
          phone numbers, stored documents, stored payslip PDFs, the names and
          numbers printed on payslips, F&F nominee details and the filled-in
          details of their letters are kept for {data.retentionYears} years
          after their exit date, then anonymised. Wage, attendance, leave and
          payroll amounts are kept as they are, linked only to an anonymous
          record. Current employees are never listed.{" "}
          {data.retentionYears === 8
            ? "8 years is a working assumption until the company's CA confirms the Statutory Retention Period."
            : ""}
        </p>
        <RetentionYearsForm
          key={data.retentionYears}
          years={data.retentionYears}
        />
        <h3 className="text-xs font-medium">
          Due for anonymisation (nothing happens until you confirm)
        </h3>
        <CandidatesSection candidates={data.candidates} />
      </section>
    </div>
  );
}

export function DataRequestsScreen() {
  const query = useOverviewQuery();
  return (
    <QueryState query={query} loadingMessage="Loading data requests">
      {(data) =>
        data.available ? (
          <Overview data={data} />
        ) : (
          <div className="mx-auto max-w-lg py-12 text-center text-xs text-muted-foreground">
            Data requests and retention aren't switched on yet. Ask the admin to
            apply the database update (0137).
          </div>
        )
      }
    </QueryState>
  );
}
