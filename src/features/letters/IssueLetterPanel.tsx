import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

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
import { employeesQuery } from "@/lib/data";
import {
  LETTER_TYPES,
  LETTER_TYPE_INFO,
  letterEligibilityError,
  type LetterType,
} from "@/lib/letters";

import { useLetterActions } from "./useLetters";

/** Choose employee and letter type, preview the filled text, then issue it. */
export function IssueLetterPanel() {
  const employees = useQuery(employeesQuery);
  const actions = useLetterActions();
  const [employeeId, setEmployeeId] = useState("");
  const [type, setType] = useState<LetterType>("offer");
  const [designation, setDesignation] = useState("");
  const [previewText, setPreviewText] = useState<string | null>(null);

  const reset = () => setPreviewText(null);
  const request = { employeeId, type, designation };
  const chosenEmployee = employees.data?.find((e) => e.id === employeeId);
  const blockedReason = chosenEmployee
    ? letterEligibilityError(type, chosenEmployee.offboarding_status)
    : null;
  const ready =
    !!employeeId && designation.trim().length > 0 && blockedReason === null;

  return (
    <div className="space-y-4">
      <QueryState query={employees}>
        {(list) => {
          const chosen = list.find((e) => e.id === employeeId);
          const blocked = chosen ? blockedReason : null;
          return (
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="letter-employee">Employee</Label>
                <Select
                  value={employeeId}
                  onValueChange={(v) => {
                    setEmployeeId(v);
                    reset();
                  }}
                >
                  <SelectTrigger id="letter-employee">
                    <SelectValue placeholder="Choose an employee" />
                  </SelectTrigger>
                  <SelectContent>
                    {list.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="letter-type">Letter type</Label>
                <Select
                  value={type}
                  onValueChange={(v) => {
                    setType(v as LetterType);
                    reset();
                  }}
                >
                  <SelectTrigger
                    id="letter-type"
                    aria-invalid={!!blocked}
                    aria-describedby={blocked ? "letter-blocked" : undefined}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LETTER_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {LETTER_TYPE_INFO[t].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="letter-designation">Designation</Label>
                <Input
                  id="letter-designation"
                  value={designation}
                  maxLength={120}
                  onChange={(e) => {
                    setDesignation(e.target.value);
                    reset();
                  }}
                />
              </div>
              {blocked && (
                <p
                  id="letter-blocked"
                  className="text-sm text-destructive-text sm:col-span-3"
                  role="alert"
                >
                  {blocked}
                </p>
              )}
            </div>
          );
        }}
      </QueryState>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={!ready || actions.preview.isPending}
          onClick={() =>
            actions.preview.mutate(request, {
              onSuccess: (r) => setPreviewText(r.text),
              onError: () => setPreviewText(null),
            })
          }
        >
          {actions.preview.isPending ? "Preparing" : "Preview"}
        </Button>
        <Button
          disabled={!ready || previewText === null || actions.issue.isPending}
          onClick={() =>
            actions.issue.mutate(request, { onSuccess: () => reset() })
          }
        >
          {actions.issue.isPending ? "Issuing" : "Issue letter"}
        </Button>
      </div>

      {previewText !== null && (
        <section aria-label="Letter preview" className="space-y-2">
          <h2 className="text-sm font-semibold">Preview</h2>
          <pre className="whitespace-pre-wrap rounded-md border bg-muted/30 p-4 font-sans text-sm">
            {previewText}
          </pre>
          <p className="text-xs text-muted-foreground">
            The letter number is assigned when you issue it. The letter is filed
            under the employee&apos;s documents.
          </p>
        </section>
      )}
    </div>
  );
}
