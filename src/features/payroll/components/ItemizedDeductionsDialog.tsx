import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import {
  formatMoney,
  requestedDeductions,
  type CustomDeductionItem,
  type PayrollRun,
  type Payslip,
} from "@/lib/payroll";

interface Props {
  editingPayslip: Payslip | null;
  setEditingPayslip: (p: Payslip | null) => void;
  customItems: CustomDeductionItem[];
  setCustomItems: (items: CustomDeductionItem[]) => void;
  selected: PayrollRun | null;
  saveDeduction: {
    isPending: boolean;
    mutateAsync: (vars: {
      payslipId: string;
      itemizedDeductions: CustomDeductionItem[];
    }) => Promise<unknown>;
  };
}

export function ItemizedDeductionsDialog({
  editingPayslip,
  setEditingPayslip,
  customItems,
  setCustomItems,
  selected,
  saveDeduction,
}: Props) {
  return (
    <Dialog
      open={!!editingPayslip}
      onOpenChange={(open) => {
        if (!open) setEditingPayslip(null);
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Itemized deductions</DialogTitle>
          <DialogDescription>
            {editingPayslip?.employee_name} — Gross pay:{" "}
            {formatMoney(editingPayslip?.gross_pay ?? 0)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="rounded-md border bg-muted/30 p-2.5 text-xs space-y-1">
            <span className="font-semibold text-muted-foreground block mb-1">
              Statutory deductions
            </span>
            <div className="grid grid-cols-2 gap-1 tabular-nums">
              <div>PF: {formatMoney(editingPayslip?.deduction_pf ?? 0)}</div>
              <div>ESI: {formatMoney(editingPayslip?.deduction_esi ?? 0)}</div>
              <div>PT: {formatMoney(editingPayslip?.deduction_pt ?? 0)}</div>
              <div>TDS: {formatMoney(editingPayslip?.deduction_tds ?? 0)}</div>
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-semibold">Other deductions</Label>
            {customItems.length === 0 ? (
              <p className="text-xs text-muted-foreground italic py-1">
                No other deductions added.
              </p>
            ) : (
              customItems.map((item, idx) => (
                <div key={item.id || idx} className="flex items-center gap-2">
                  <Input
                    aria-label={`Deduction name ${idx + 1}`}
                    placeholder="Deduction name (e.g. Loan, Advance)"
                    value={item.name}
                    disabled={selected?.status !== "draft"}
                    onChange={(e) => {
                      const updated = [...customItems];
                      updated[idx] = { ...item, name: e.target.value };
                      setCustomItems(updated);
                    }}
                    className="h-8 flex-1 text-xs"
                  />
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    aria-label={`Amount for ${item.name.trim() || `deduction ${idx + 1}`}`}
                    placeholder="Amount"
                    value={item.amount || ""}
                    disabled={selected?.status !== "draft"}
                    onChange={(e) => {
                      const updated = [...customItems];
                      updated[idx] = {
                        ...item,
                        amount: Math.max(0, Number(e.target.value) || 0),
                      };
                      setCustomItems(updated);
                    }}
                    className="h-8 w-24 text-right text-xs tabular-nums"
                  />
                  {selected?.status === "draft" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${item.name.trim() || "deduction"}`}
                      className="text-muted-foreground hover:text-destructive-text"
                      onClick={() => {
                        setCustomItems(customItems.filter((_, i) => i !== idx));
                      }}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              ))
            )}

            {selected?.status === "draft" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 text-xs"
                onClick={() => {
                  setCustomItems([
                    ...customItems,
                    {
                      id: Math.random().toString(36).slice(2),
                      name: "",
                      amount: 0,
                    },
                  ]);
                }}
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add deduction
              </Button>
            )}
          </div>

          <div className="mt-4 rounded-md bg-muted/50 p-2.5 text-xs space-y-1">
            <div className="flex justify-between">
              <span>Itemized subtotal</span>
              <span className="font-medium tabular-nums">
                {formatMoney(
                  customItems.reduce(
                    (s, it) => s + (Number(it.amount) || 0),
                    0,
                  ),
                )}
              </span>
            </div>
            <div className="flex justify-between font-semibold border-t pt-1">
              <span>Total deductions</span>
              <span className="tabular-nums">
                {formatMoney(
                  Number(editingPayslip?.deduction_pf ?? 0) +
                    Number(editingPayslip?.deduction_esi ?? 0) +
                    Number(editingPayslip?.deduction_pt ?? 0) +
                    Number(editingPayslip?.deduction_tds ?? 0) +
                    customItems.reduce(
                      (s, it) => s + (Number(it.amount) || 0),
                      0,
                    ),
                )}
              </span>
            </div>
            {editingPayslip &&
              (requestedDeductions(editingPayslip).other ?? 0) >
                Number(editingPayslip.deduction_other ?? 0) && (
                <p className="text-muted-foreground">
                  This month&apos;s pay only covers{" "}
                  {formatMoney(editingPayslip.deduction_other ?? 0)} of the
                  other deductions.
                </p>
              )}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setEditingPayslip(null)}
          >
            Cancel
          </Button>
          {selected?.status === "draft" && (
            <Button
              size="sm"
              disabled={saveDeduction.isPending}
              onClick={async () => {
                if (!editingPayslip) return;
                for (const it of customItems) {
                  if (!it.name.trim()) {
                    toast.error("Every deduction item requires a name.");
                    return;
                  }
                }
                try {
                  await saveDeduction.mutateAsync({
                    payslipId: editingPayslip.id,
                    itemizedDeductions: customItems,
                  });
                } catch {
                  // The save hook already showed the error; keep the dialog open.
                  return;
                }
                setEditingPayslip(null);
                toast.success("Deductions updated");
              }}
            >
              Save deductions
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
