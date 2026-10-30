import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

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
import { claimInputError } from "@/lib/reimbursements";
import { getTodayInIst } from "@/lib/timezone";

export function NewClaimForm() {
  const categories = useQuery(claimCategoriesQuery);
  const { submit } = useClaimMutations();
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const today = getTodayInIst();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const problem = claimInputError(
      { categoryId, amount: Number(amount), expenseDate, description },
      today,
    );
    if (problem) {
      toast.error(problem);
      return;
    }
    if (!file) {
      toast.error("Attach the receipt.");
      return;
    }
    const check = validateDocumentFile({
      contentType: file.type,
      size: file.size,
    });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    submit.mutate(
      {
        data: {
          categoryId,
          amount: Number(amount),
          expenseDate,
          description,
          fileName: file.name,
          contentType: file.type,
          base64: await fileToBase64(file),
        },
      },
      {
        onSuccess: () => {
          setCategoryId("");
          setAmount("");
          setExpenseDate("");
          setDescription("");
          setFile(null);
          setFileKey((k) => k + 1);
        },
      },
    );
  }

  return (
    <QueryState query={categories}>
      {(items) => (
        <form
          onSubmit={onSubmit}
          className="grid gap-3 rounded-md border bg-card p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-3"
        >
          <div className="space-y-1.5">
            <Label htmlFor="claim-category">Category</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger id="claim-category">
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
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="claim-date">Date of expense</Label>
            <Input
              id="claim-date"
              type="date"
              max={today}
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="claim-description">Description</Label>
            <Textarea
              id="claim-description"
              rows={2}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="claim-receipt">
              Receipt (PDF, PNG or JPEG, up to 10 MB)
            </Label>
            <Input
              key={fileKey}
              id="claim-receipt"
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="flex items-end sm:col-span-2 lg:col-span-3">
            <Button type="submit" disabled={submit.isPending}>
              {submit.isPending ? "Submitting..." : "Submit claim"}
            </Button>
          </div>
        </form>
      )}
    </QueryState>
  );
}
