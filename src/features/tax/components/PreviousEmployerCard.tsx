import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { toUserMessage } from "@/lib/user-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getPreviousEmployerIncome,
  savePreviousEmployerIncome,
  type PreviousEmployerView,
} from "@/lib/previous-employer.functions";

interface Props {
  employeeId: string;
  financialYear: string;
}

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

/**
 * HR only. Records what a mid-year joiner earned and had deducted as TDS at earlier employers
 * this financial year (Form 12B). Payroll counts it when working out the rest of the year's TDS.
 */
export function PreviousEmployerCard({ employeeId, financialYear }: Props) {
  const load = useServerFn(getPreviousEmployerIncome);
  const queryKey = ["previous-employer-income", employeeId, financialYear];
  const query = useQuery({
    queryKey,
    queryFn: () => load({ data: { employeeId, financialYear } }),
  });

  return (
    <section className="space-y-3 surface p-4">
      <div>
        <h2 className="text-sm font-semibold">
          Previous employer income (Form 12B)
        </h2>
        <p className="text-xs text-muted-foreground">
          For someone who joined during {financialYear}. Payroll adds this to
          their income for the year and counts the TDS already deducted, so tax
          is not taken twice. If the earlier employer exempted HRA, enter the
          gross after that exemption: payroll works out HRA only for the months
          paid here.
        </p>
      </div>
      {query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-destructive-text">
          {query.error instanceof Error
            ? query.error.message
            : "Could not load previous employer income."}
        </p>
      ) : (
        <PreviousEmployerFields
          key={`${query.data.employeeId}:${query.data.financialYear}:${query.data.record.updatedAt ?? "new"}`}
          view={query.data}
          queryKey={queryKey}
        />
      )}
    </section>
  );
}

function PreviousEmployerFields({
  view,
  queryKey,
}: {
  view: PreviousEmployerView;
  queryKey: unknown[];
}) {
  const queryClient = useQueryClient();
  const save = useServerFn(savePreviousEmployerIncome);
  const [gross, setGross] = useState(
    view.recorded ? String(view.record.previousGross) : "",
  );
  const [tds, setTds] = useState(
    view.recorded ? String(view.record.previousTds) : "",
  );
  const [name, setName] = useState(view.record.employerName ?? "");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      save({
        data: {
          employeeId: view.employeeId,
          financialYear: view.financialYear,
          previousGross: gross.trim() === "" ? Number.NaN : Number(gross),
          previousTds: tds.trim() === "" ? Number.NaN : Number(tds),
          employerName: name.trim() || null,
        },
      }),
    onSuccess: () => {
      setError(null);
      toast.success("Previous employer income saved");
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (e) =>
      setError(toUserMessage(e, "Could not save previous employer income.")),
  });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        mutation.mutate();
      }}
    >
      {!view.available && (
        <p role="alert" className="text-sm text-warning-text">
          Saving is not available yet. An update is still pending first. Ask
          your administrator.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {view.recorded
          ? `Saved: ${inr.format(view.record.previousGross)} gross, ${inr.format(view.record.previousTds)} TDS.`
          : `Nothing recorded for ${view.employeeName} yet.`}
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor="prev-gross" className="text-xs font-medium">
            Gross salary from earlier employers (INR)
          </label>
          <Input
            id="prev-gross"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={gross}
            onChange={(e) => setGross(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="prev-tds" className="text-xs font-medium">
            TDS already deducted (INR)
          </label>
          <Input
            id="prev-tds"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={tds}
            onChange={(e) => setTds(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="prev-name" className="text-xs font-medium">
            Earlier employer (optional)
          </label>
          <Input
            id="prev-name"
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      <Button
        type="submit"
        size="sm"
        disabled={mutation.isPending || !view.available}
        className="cursor-pointer"
      >
        {mutation.isPending ? "Saving..." : "Save"}
      </Button>
    </form>
  );
}
