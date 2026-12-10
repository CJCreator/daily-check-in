import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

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
import { Textarea } from "@/components/ui/textarea";
import { fileToBase64 } from "@/features/documents/hooks/useDocuments";
import {
  claimCategoriesQuery,
  useClaimMutations,
} from "@/features/reimbursements/hooks/useReimbursements";
import { validateDocumentFile } from "@/lib/documents";
import {
  BILL_NUMBER_MAX,
  claimFieldErrors,
  formatClaimAmount,
  MAX_RECEIPT_LABEL,
  receiptSizeError,
  type ClaimField,
  type ClaimFieldErrors,
} from "@/lib/reimbursements";
import type { ReimbursementCategoryRow } from "@/lib/reimbursements.functions";
import { getTodayInIst } from "@/lib/timezone";

function categoryHint(c: ReimbursementCategoryRow | undefined): string | null {
  if (!c) return null;
  const parts: string[] = [];
  if (c.cap_amount != null)
    parts.push(`Up to ${formatClaimAmount(c.cap_amount)} per claim.`);
  parts.push(
    c.taxable
      ? "Taxable: the amount is added to your taxable pay and TDS applies."
      : "Not taxed.",
  );
  return parts.join(" ");
}

/** The error line under a field, tied to it with aria-describedby. */
function FieldError({
  id,
  message,
}: {
  id: string;
  message?: string | undefined;
}) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-xs text-destructive-text">
      {message}
    </p>
  );
}

export function NewClaimForm() {
  const categories = useQuery(claimCategoriesQuery);
  const { submit } = useClaimMutations();
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState("");
  const [description, setDescription] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [vendorGstin, setVendorGstin] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [errors, setErrors] = useState<ClaimFieldErrors>({});
  // Set on the first click, before the receipt is read, so a double click can't file the claim twice.
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const today = getTodayInIst();

  const clearError = (field: ClaimField) =>
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });

  function release() {
    busyRef.current = false;
    setBusy(false);
  }

  async function onSubmit(
    e: React.FormEvent,
    items: ReimbursementCategoryRow[],
  ) {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);

    const category = items.find((c) => c.id === categoryId);
    const found = claimFieldErrors(
      {
        categoryId,
        amount: amount === "" ? Number.NaN : Number(amount),
        expenseDate,
        description,
        billNumber,
        vendorGstin,
      },
      today,
      category
        ? { label: category.label, capAmount: category.cap_amount }
        : null,
    );
    if (!file) found.receipt = "Attach the receipt.";
    else {
      const check = validateDocumentFile({
        contentType: file.type,
        size: file.size,
      });
      const tooBig = receiptSizeError(file.size);
      if (tooBig) found.receipt = tooBig;
      else if (!check.ok) found.receipt = check.error;
    }
    setErrors(found);
    if (Object.keys(found).length > 0 || !file) {
      release();
      const first = document.querySelector<HTMLElement>(
        "[data-claim-form] [aria-invalid='true']",
      );
      first?.focus();
      return;
    }

    let base64: string;
    try {
      base64 = await fileToBase64(file);
    } catch {
      setErrors({ receipt: "The receipt could not be read. Choose it again." });
      release();
      return;
    }
    submit.mutate(
      {
        data: {
          categoryId,
          amount: Number(amount),
          expenseDate,
          description,
          billNumber,
          vendorGstin,
          fileName: file.name,
          contentType: file.type,
          base64,
        },
      },
      {
        onSuccess: () => {
          setCategoryId("");
          setAmount("");
          setExpenseDate("");
          setDescription("");
          setBillNumber("");
          setVendorGstin("");
          setFile(null);
          setFileKey((k) => k + 1);
          setErrors({});
        },
        onSettled: release,
      },
    );
  }

  const invalid = (field: ClaimField) => (errors[field] ? true : undefined);
  const describedBy = (field: ClaimField, hintId?: string) =>
    [errors[field] ? `claim-${field}-error` : null, hintId ?? null]
      .filter(Boolean)
      .join(" ") || undefined;
  const pending = busy || submit.isPending;

  return (
    <QueryState query={categories}>
      {(items) => {
        const hint = categoryHint(items.find((c) => c.id === categoryId));
        return (
          <form
            data-claim-form
            noValidate
            onSubmit={(e) => void onSubmit(e, items)}
            className="grid gap-3 rounded-md border bg-card p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-3"
          >
            <div className="space-y-1.5">
              <Label htmlFor="claim-category">Category</Label>
              <Select
                value={categoryId}
                onValueChange={(v) => {
                  setCategoryId(v);
                  clearError("categoryId");
                  clearError("amount");
                }}
              >
                <SelectTrigger
                  id="claim-category"
                  aria-invalid={invalid("categoryId")}
                  aria-describedby={describedBy(
                    "categoryId",
                    hint ? "claim-category-hint" : undefined,
                  )}
                >
                  <SelectValue placeholder="Choose a category" />
                </SelectTrigger>
                <SelectContent>
                  {items.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError
                id="claim-categoryId-error"
                message={errors.categoryId}
              />
              {hint && (
                <p
                  id="claim-category-hint"
                  className="text-xs text-muted-foreground"
                >
                  {hint}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-amount">Amount (INR)</Label>
              <Input
                id="claim-amount"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={amount}
                aria-invalid={invalid("amount")}
                aria-describedby={describedBy("amount")}
                onChange={(e) => {
                  setAmount(e.target.value);
                  clearError("amount");
                }}
              />
              <FieldError id="claim-amount-error" message={errors.amount} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-date">Date of expense</Label>
              <Input
                id="claim-date"
                type="date"
                max={today}
                value={expenseDate}
                aria-invalid={invalid("expenseDate")}
                aria-describedby={describedBy("expenseDate")}
                onChange={(e) => {
                  setExpenseDate(e.target.value);
                  clearError("expenseDate");
                }}
              />
              <FieldError
                id="claim-expenseDate-error"
                message={errors.expenseDate}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="claim-description">Description</Label>
              <Textarea
                id="claim-description"
                rows={2}
                maxLength={500}
                value={description}
                aria-invalid={invalid("description")}
                aria-describedby={describedBy("description")}
                onChange={(e) => {
                  setDescription(e.target.value);
                  clearError("description");
                }}
              />
              <FieldError
                id="claim-description-error"
                message={errors.description}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-receipt">
                Receipt (PDF, PNG or JPEG, up to {MAX_RECEIPT_LABEL})
              </Label>
              <Input
                key={fileKey}
                id="claim-receipt"
                type="file"
                accept="application/pdf,image/png,image/jpeg"
                aria-invalid={invalid("receipt")}
                aria-describedby={describedBy("receipt")}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  clearError("receipt");
                }}
              />
              <FieldError id="claim-receipt-error" message={errors.receipt} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-bill-number">Bill number (optional)</Label>
              <Input
                id="claim-bill-number"
                maxLength={BILL_NUMBER_MAX}
                value={billNumber}
                aria-invalid={invalid("billNumber")}
                aria-describedby={describedBy("billNumber")}
                onChange={(e) => {
                  setBillNumber(e.target.value);
                  clearError("billNumber");
                }}
              />
              <FieldError
                id="claim-billNumber-error"
                message={errors.billNumber}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-gstin">Vendor GSTIN (optional)</Label>
              <Input
                id="claim-gstin"
                maxLength={20}
                autoCapitalize="characters"
                placeholder="29ABCDE1234F1Z5"
                value={vendorGstin}
                aria-invalid={invalid("vendorGstin")}
                aria-describedby={describedBy("vendorGstin")}
                onChange={(e) => {
                  setVendorGstin(e.target.value.toUpperCase());
                  clearError("vendorGstin");
                }}
              />
              <FieldError
                id="claim-vendorGstin-error"
                message={errors.vendorGstin}
              />
            </div>
            <div className="flex items-end sm:col-span-2 lg:col-span-3">
              <Button type="submit" disabled={pending} aria-busy={pending}>
                {pending ? "Submitting..." : "Submit claim"}
              </Button>
            </div>
          </form>
        );
      }}
    </QueryState>
  );
}
