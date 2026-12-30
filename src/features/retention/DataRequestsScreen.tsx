import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { plural } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import {
  anonymiseFormerEmployees,
  createDataRequest,
  getDataRequestsOverview,
  removeKeptTaxProofs,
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
  TAX_PROOF_MIN_YEARS,
  dataRequestDueDate,
  formatIstDate,
  isDataRequestOverdue,
  todayIst,
  type AnonymisationCandidate,
  type DataRequest,
  type DataRequestStatus,
  type DataRequestType,
  type KeptProofCandidate,
} from "./pii-retention";

const queryKey = ["privacy", "data-requests"] as const;
const NO_EMPLOYEE = "none";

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
    onError: (err: unknown) => toastError(err),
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
        <Select
          value={employeeId || NO_EMPLOYEE}
          onValueChange={(v) => {
            const id = v === NO_EMPLOYEE ? "" : v;
            setEmployeeId(id);
            const picked = employees.find((x) => x.id === id);
            if (picked && !name) setName(picked.name);
          }}
        >
          <SelectTrigger id="dr-employee">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_EMPLOYEE}>
              Not linked to an employee
            </SelectItem>
            {employees.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name}
                {e.employee_code ? ` (${e.employee_code})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
        <Select
          value={type}
          onValueChange={(v) => setType(v as DataRequestType)}
        >
          <SelectTrigger id="dr-type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DATA_REQUEST_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {DATA_REQUEST_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
    onError: (err: unknown) => toastError(err),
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
            aria-label={`Answer by for ${request.requester_name}`}
            className="min-w-36"
            type="date"
            min={request.received_on}
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        )}
        {overdue ? (
          <div className="mt-1 font-medium text-destructive-text">Overdue</div>
        ) : null}
      </TableCell>
      <TableCell className="text-xs">
        {closed ? (
          DATA_REQUEST_STATUS_LABELS[request.status]
        ) : (
          <Select
            value={status}
            onValueChange={(v) => setStatus(v as DataRequestStatus)}
          >
            <SelectTrigger
              aria-label={`Status for ${request.requester_name}`}
              className="min-w-36"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DATA_REQUEST_STATUSES.map((st) => (
                <SelectItem key={st} value={st}>
                  {DATA_REQUEST_STATUS_LABELS[st]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </TableCell>
      <TableCell className="text-xs">
        {closed ? (
          <span className="whitespace-pre-wrap">{request.outcome}</span>
        ) : (
          <Textarea
            aria-label={`What was done for ${request.requester_name}`}
            className="min-h-20 min-w-56"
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
            aria-label={`Save changes for ${request.requester_name}`}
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

function RetentionYearsForm({
  years,
  dueNow,
}: {
  years: number;
  dueNow: number;
}) {
  const refresh = useRefresh();
  const update = useServerFn(updateRetentionYears);
  const [value, setValue] = useState(String(years));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const newYears = Number(value);
  const save = useMutation({
    mutationFn: () => update({ data: { years: newYears } }),
    onSuccess: () => {
      toast.success("Retention period saved.");
      return refresh();
    },
    onError: (err: unknown) => toastError(err),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending) setConfirmOpen(true);
      }}
    >
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Change retention to ${plural(newYears, "year")}?`}
        description={`Former employees' personal data will be kept for ${plural(newYears, "year")} after exit instead of ${plural(years, "year")}. ${
          newYears < years
            ? `Shortening this can make more people due for anonymisation. ${plural(dueNow, "person", "people")} ${dueNow === 1 ? "is" : "are"} due now. `
            : ""
        }Nothing is anonymised until you confirm it below.`}
        confirmLabel="Change retention period"
        onConfirm={async () => {
          await save.mutateAsync();
        }}
      />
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
        disabled={save.isPending || newYears === years}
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
  const [confirmOpen, setConfirmOpen] = useState(false);

  const run = useMutation({
    mutationFn: () =>
      anonymise({
        data: {
          employeeIds: [...picked],
          confirmation: ANONYMISE_CONFIRMATION_WORD,
        },
      }),
    onSuccess: (result) => {
      if (result.done.length > 0) {
        toast.success(
          `${plural(result.done.length, "person", "people")} anonymised.`,
        );
      }
      for (const f of result.failed) {
        const who =
          candidates.find((c) => c.employee_id === f.employeeId)?.name ??
          "One person";
        toast.error(`${who}: ${f.reason}`);
      }
      setPicked(new Set());
      return refresh();
    },
    onError: (err: unknown) => toastError(err),
  });

  if (candidates.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Nobody is due. A former employee appears here only once the retention
        period after their exit has ended.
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
      <Button
        size="sm"
        variant="destructive"
        disabled={run.isPending || picked.size === 0}
        onClick={() => setConfirmOpen(true)}
      >
        Anonymise {plural(picked.size, "person", "people")}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Anonymise ${plural(picked.size, "former employee")}?`}
        description={
          <>
            Their personal data (PAN, bank details, addresses, documents,
            letters, the landlord's PAN and personal details in audit entries)
            will be removed, and their sign-in closed, for good. Tax proofs are
            removed only for those who left more than {TAX_PROOF_MIN_YEARS}{" "}
            years ago:{" "}
            {candidates
              .filter((c) => picked.has(c.employee_id))
              .map((c) => c.name)
              .join(", ")}
            .
          </>
        }
        tone="destructive"
        irreversible
        typedWord={ANONYMISE_CONFIRMATION_WORD}
        confirmLabel="Anonymise"
        onConfirm={async () => {
          await run.mutateAsync();
        }}
      />
    </div>
  );
}

function KeptProofsSection({
  people,
  years,
}: {
  people: KeptProofCandidate[];
  years: number;
}) {
  const refresh = useRefresh();
  const remove = useServerFn(removeKeptTaxProofs);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);

  const run = useMutation({
    mutationFn: () =>
      remove({
        data: {
          employeeIds: [...picked],
          confirmation: ANONYMISE_CONFIRMATION_WORD,
        },
      }),
    onSuccess: (result) => {
      if (result.done.length > 0) {
        toast.success(
          `Tax proofs removed for ${plural(result.done.length, "person", "people")}.`,
        );
      }
      for (const f of result.failed) {
        const who =
          people.find((p) => p.employee_id === f.employeeId)?.name ??
          "One person";
        toast.error(`${who}: ${f.reason}`);
      }
      setPicked(new Set());
      return refresh();
    },
    onError: (err: unknown) => toastError(err),
  });

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-medium">
        Tax proofs past {years} years (nothing happens until you confirm)
      </h3>
      <ul className="space-y-1 text-xs">
        {people.map((p) => (
          <li key={p.employee_id}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={picked.has(p.employee_id)}
                onChange={() => toggle(p.employee_id)}
              />
              {p.name}
              {p.employee_code ? ` (${p.employee_code})` : ""}, left{" "}
              {formatIstDate(p.exit_date)}, {plural(p.files, "file")}
            </label>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        variant="destructive"
        disabled={run.isPending || picked.size === 0}
        onClick={() => setConfirmOpen(true)}
      >
        Remove tax proofs
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Remove tax proofs for ${plural(picked.size, "former employee")}?`}
        description="Their tax proof files and the list of proofs will be removed for good."
        tone="destructive"
        irreversible
        typedWord={ANONYMISE_CONFIRMATION_WORD}
        confirmLabel="Remove"
        onConfirm={async () => {
          await run.mutateAsync();
        }}
      />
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
          or erase their personal data. The answer-by date defaults to{" "}
          {DATA_REQUEST_DEFAULT_DUE_DAYS} days after it was received. Logging or
          closing an erase request does not erase anything by itself: personal
          data still needed for statutory records is kept until the retention
          period below ends.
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
          Former employee personal data
        </h2>
        <p className="text-xs text-muted-foreground">
          After someone leaves, their PAN, bank details, address, date of birth,
          phone numbers, stored documents, stored payslip PDFs, the names and
          numbers printed on payslips, F&F nominee details, the filled-in
          details of their letters, the landlord's PAN and personal details in
          audit entries are kept for {data.retentionYears} years after their
          exit date, then anonymised and their sign-in is closed for good. Wage,
          attendance, leave and payroll amounts are kept as they are, linked
          only to an anonymous record. Current employees are never listed. Tax
          proofs are kept for at least {TAX_PROOF_MIN_YEARS} years after the
          exit date, even if the period here is shorter.{" "}
          {data.retentionYears === 8
            ? "8 years is a working figure. Confirm it with your company accountant."
            : ""}
        </p>
        <RetentionYearsForm
          key={data.retentionYears}
          years={data.retentionYears}
          dueNow={data.candidates.length}
        />
        <h3 className="text-xs font-medium">
          Due for anonymisation (nothing happens until you confirm)
        </h3>
        <CandidatesSection candidates={data.candidates} />
        {data.keptProofs.length > 0 && (
          <KeptProofsSection
            people={data.keptProofs}
            years={Math.max(TAX_PROOF_MIN_YEARS, data.retentionYears)}
          />
        )}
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
            Data requests and retention are not switched on yet. Contact
            support.
          </div>
        )
      }
    </QueryState>
  );
}
