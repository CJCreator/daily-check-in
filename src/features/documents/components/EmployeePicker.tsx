import { useMemo, useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export type PickableEmployee = {
  id: string;
  name: string;
  employee_code: string | null;
  active: boolean;
};

/** Case-insensitive match on name or employee ID. Exported for tests. */
export function filterEmployees<T extends PickableEmployee>(
  list: T[],
  term: string,
): T[] {
  const q = term.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (e) =>
      e.name.toLowerCase().includes(q) ||
      (e.employee_code ?? "").toLowerCase().includes(q),
  );
}

/** Type to search by name or employee ID, then pick one person from the list. */
export function EmployeePicker({
  employees,
  value,
  onChange,
}: {
  employees: PickableEmployee[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  const [term, setTerm] = useState("");
  const shown = useMemo(
    () => filterEmployees(employees, term),
    [employees, term],
  );
  return (
    <div className="max-w-sm space-y-1.5">
      <Label htmlFor="doc-employee-search">Find an employee</Label>
      <Input
        id="doc-employee-search"
        type="search"
        value={term}
        placeholder="Search by name or employee ID"
        autoComplete="off"
        aria-describedby="doc-employee-count"
        onChange={(e) => setTerm(e.target.value)}
      />
      <p
        id="doc-employee-count"
        className="text-xs text-muted-foreground"
        aria-live="polite"
      >
        {shown.length === 0
          ? "No one matches that search."
          : `${shown.length} of ${employees.length} shown`}
      </p>
      <ul
        aria-label="Employees"
        className="max-h-56 divide-y overflow-y-auto rounded-md border bg-card"
      >
        {shown.map((e) => {
          const selected = e.id === value;
          return (
            <li key={e.id}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(e.id)}
                className={cn(
                  "flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none",
                  selected && "bg-muted font-medium",
                )}
              >
                <span>{e.name}</span>
                <span className="text-xs text-muted-foreground">
                  {e.active ? (e.employee_code ?? "") : "Former employee"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
