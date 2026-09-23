import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Calendar, Download, Plus, Trash2, Upload } from "lucide-react";
import { useState, useRef } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Switch } from "@/components/ui/switch";
import { meQuery } from "@/lib/data";
import { getCurrentYearInIst } from "@/lib/timezone";
import {
  listCompanyHolidays,
  saveCompanyHoliday,
  deleteCompanyHoliday,
  bulkImportCompanyHolidays,
  claimOptionalHoliday,
  getMyOptionalHolidayClaims,
  type CompanyHoliday,
} from "@/lib/holidays.functions";

export const Route = createFileRoute("/_authenticated/holidays")({
  head: () => ({
    meta: [
      { title: "Company Holidays — Attendance Tracker" },
      {
        name: "description",
        content:
          "Manage company holidays and optional holidays for the organization.",
      },
      { property: "og:title", content: "Company Holidays" },
    ],
  }),
  component: HolidaysPage,
});

type Draft = {
  id?: string;
  holiday_date: string;
  name: string;
  is_optional: boolean;
};

function HolidaysPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const isHr = me?.roles.includes("hr_admin") ?? false;

  const currentYear = getCurrentYearInIst();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [importPreview, setImportPreview] = useState<Array<{
    holiday_date: string;
    name: string;
    is_optional: boolean;
  }> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadHolidaysFn = useServerFn(listCompanyHolidays);
  const saveHolidayFn = useServerFn(saveCompanyHoliday);
  const deleteHolidayFn = useServerFn(deleteCompanyHoliday);
  const bulkImportFn = useServerFn(bulkImportCompanyHolidays);
  const claimHolidayFn = useServerFn(claimOptionalHoliday);
  const getClaimsFn = useServerFn(getMyOptionalHolidayClaims);

  const { data: holidays = [], isLoading } = useQuery({
    queryKey: ["company-holidays", selectedYear],
    queryFn: () => loadHolidaysFn({ data: { year: selectedYear } }),
  });

  const { data: claimsData } = useQuery({
    queryKey: ["my-optional-holiday-claims", selectedYear],
    queryFn: () => getClaimsFn({ data: { year: selectedYear } }),
  });

  const claimMutation = useMutation({
    mutationFn: async (holidayId: string) => {
      return claimHolidayFn({ data: { holidayId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["my-optional-holiday-claims", selectedYear],
      });
      toast.success("Optional holiday claimed successfully");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveMutation = useMutation({
    mutationFn: async (d: Draft) => {
      return saveHolidayFn({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["company-holidays", selectedYear],
      });
      setDraft(null);
      toast.success("Holiday saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return deleteHolidayFn({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["company-holidays", selectedYear],
      });
      toast.success("Holiday removed");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const bulkMutation = useMutation({
    mutationFn: async (
      items: Array<{
        holiday_date: string;
        name: string;
        is_optional: boolean;
      }>,
    ) => {
      return bulkImportFn({ data: { holidays: items } });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({
        queryKey: ["company-holidays", selectedYear],
      });
      setImportPreview(null);
      toast.success(`Successfully imported ${res.count} holidays`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const XLSX = await import("xlsx");
        const buffer = evt.target?.result;
        const workbook = XLSX.read(buffer, { type: "binary", cellDates: true });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) {
          toast.error("Spreadsheet contains no sheets");
          return;
        }
        const worksheet = workbook.Sheets[firstSheetName];
        if (!worksheet) {
          toast.error("Could not read sheet content");
          return;
        }
        const rawJson =
          XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet);

        if (rawJson.length === 0) {
          toast.error("Spreadsheet has no data rows");
          return;
        }

        const parsed: Array<{
          holiday_date: string;
          name: string;
          is_optional: boolean;
        }> = [];

        for (const row of rawJson) {
          // Flexible key mapping
          const dateVal = (row["Date"] ??
            row["date"] ??
            row["Holiday Date"] ??
            row["holiday_date"]) as string | Date | undefined;
          const nameVal = (row["Name"] ??
            row["name"] ??
            row["Holiday Name"] ??
            row["holiday_name"] ??
            row["Title"]) as string | undefined;
          const optVal = (row["Optional"] ??
            row["optional"] ??
            row["Is Optional"] ??
            row["is_optional"]) as string | boolean | undefined;

          if (!nameVal || !dateVal) continue;

          // F67: a spreadsheet library hands back Date objects at local
          // midnight for the calendar date it read. Reading those back with
          // .toISOString() (UTC) can shift the date by one day depending on
          // the browser's local timezone. Use the local calendar fields
          // instead so the imported date matches what's in the file.
          const formatLocalDate = (d: Date) =>
            `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
              d.getDate(),
            ).padStart(2, "0")}`;

          let formattedDate = "";
          if (dateVal instanceof Date) {
            formattedDate = formatLocalDate(dateVal);
          } else if (typeof dateVal === "string") {
            const trimmed = dateVal.trim();
            if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
              formattedDate = trimmed;
            } else {
              const d = new Date(trimmed);
              if (!isNaN(d.getTime())) {
                formattedDate = formatLocalDate(d);
              }
            }
          }

          if (formattedDate) {
            parsed.push({
              holiday_date: formattedDate,
              name: String(nameVal).trim(),
              is_optional:
                String(optVal).toLowerCase() === "true" ||
                String(optVal).toLowerCase() === "yes",
            });
          }
        }

        if (parsed.length === 0) {
          toast.error(
            "Could not parse any valid holidays with Date and Name columns.",
          );
          return;
        }

        setImportPreview(parsed);
      } catch (err) {
        toast.error(
          `Failed to read file: ${err instanceof Error ? err.message : "Unknown error"}`,
        );
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    };
    reader.readAsBinaryString(file);
  };

  const downloadSample = async () => {
    const XLSX = await import("xlsx");
    const sampleData = [
      { Date: `${selectedYear}-01-26`, Name: "Republic Day", Optional: "No" },
      {
        Date: `${selectedYear}-08-15`,
        Name: "Independence Day",
        Optional: "No",
      },
      { Date: `${selectedYear}-10-02`, Name: "Gandhi Jayanti", Optional: "No" },
      {
        Date: `${selectedYear}-11-01`,
        Name: "Optional Festival",
        Optional: "Yes",
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Holidays");
    XLSX.writeFile(wb, `holidays_${selectedYear}_template.xlsx`);
  };

  return (
    <AppShell
      title="Company Holidays"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 mr-2">
            <span className="text-xs text-muted-foreground">Year:</span>
            <Select
              value={String(selectedYear)}
              onValueChange={(val) => setSelectedYear(Number(val))}
            >
              <SelectTrigger className="h-8 w-24 text-xs font-medium">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
                  <SelectItem key={y} value={String(y)} className="text-xs">
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {isHr && (
            <>
              <Button size="sm" variant="outline" onClick={downloadSample}>
                <Download className="mr-1.5 size-4" /> Template
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={handleFileUpload}
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="mr-1.5 size-4" /> Bulk Import
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  setDraft({
                    holiday_date: `${selectedYear}-01-01`,
                    name: "",
                    is_optional: false,
                  })
                }
              >
                <Plus className="mr-1.5 size-4" /> Add Holiday
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="rounded-md border bg-card p-3.5 mb-4 text-card-foreground flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Mandatory company holidays are automatically recognized by the payroll
          engine. Employees on regular working days during a mandatory holiday
          are credited as Paid Holiday without penalizing payable days.
        </p>
        <div className="text-xs font-medium px-2.5 py-1 rounded bg-muted/60 whitespace-nowrap">
          Optional Holiday Quota:{" "}
          <span className="text-foreground font-semibold">
            {claimsData?.remainingQuota ?? 0} /{" "}
            {(claimsData?.remainingQuota ?? 0) +
              (claimsData?.claimedDates.length ?? 0)}{" "}
            remaining
          </span>
        </div>
      </div>

      <DataTableFrame className="rounded-md border bg-card text-card-foreground">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Date
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Day
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Holiday name
              </th>
              <th className="px-3 py-2 text-left font-medium text-foreground">
                Designation
              </th>
              <th className="px-3 py-2 text-right font-medium text-foreground">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-3 py-8 text-center text-xs text-muted-foreground"
                >
                  Loading holidays…
                </td>
              </tr>
            ) : holidays.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-3 py-8 text-center text-xs text-muted-foreground"
                >
                  No company holidays configured for {selectedYear}. Use "Add
                  Holiday" to register official dates.
                </td>
              </tr>
            ) : (
              holidays.map((holiday) => {
                const dateObj = new Date(`${holiday.holiday_date}T00:00:00`);
                const dayName = dateObj.toLocaleDateString("en-US", {
                  weekday: "short",
                });
                const isClaimed = claimsData?.claimedDates.includes(
                  holiday.holiday_date,
                );
                return (
                  <tr
                    key={holiday.id}
                    className="border-t hover:bg-muted/30 transition-colors"
                  >
                    <td className="px-3 py-2 text-xs tabular-nums text-foreground">
                      {holiday.holiday_date}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground text-xs">
                      {dayName}
                    </td>
                    <td className="px-3 py-2 font-medium text-foreground">
                      {holiday.name}
                    </td>
                    <td className="px-3 py-2">
                      <StatusChip
                        status={holiday.is_optional ? "optional" : "mandatory"}
                        label={
                          holiday.is_optional
                            ? "Optional holiday"
                            : "Company holiday"
                        }
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {holiday.is_optional &&
                          (isClaimed ? (
                            <span className="text-xs text-emerald-600 font-medium px-2 py-0.5 bg-emerald-50 dark:bg-emerald-950/40 rounded">
                              Claimed
                            </span>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={
                                claimMutation.isPending ||
                                (claimsData?.remainingQuota ?? 0) <= 0
                              }
                              onClick={() => claimMutation.mutate(holiday.id)}
                              title={
                                (claimsData?.remainingQuota ?? 0) <= 0
                                  ? "Annual quota of optional holidays reached"
                                  : "Claim this optional holiday (subject to approval)"
                              }
                            >
                              Claim
                            </Button>
                          ))}
                        {isHr && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Edit holiday: ${holiday.name}`}
                              onClick={() =>
                                setDraft({
                                  id: holiday.id,
                                  holiday_date: holiday.holiday_date,
                                  name: holiday.name,
                                  is_optional: holiday.is_optional,
                                })
                              }
                            >
                              Edit
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Delete holiday: ${holiday.name}`}
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => deleteMutation.mutate(holiday.id)}
                              disabled={deleteMutation.isPending}
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </DataTableFrame>

      {/* Edit / Add Dialog */}
      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? "Edit Holiday" : "New Holiday"}
            </DialogTitle>
            <DialogDescription>
              Configure an official company holiday for {selectedYear}.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="hdate">Holiday Date</Label>
                <Input
                  id="hdate"
                  type="date"
                  value={draft.holiday_date}
                  onChange={(e) =>
                    setDraft({ ...draft, holiday_date: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hname">Holiday Name</Label>
                <Input
                  id="hname"
                  value={draft.name}
                  placeholder="e.g. Diwali, Independence Day"
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="flex items-center justify-between rounded-md border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="hopt" className="text-sm font-medium">
                    Optional / Restricted Holiday
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Optional holidays are not auto-credited unless individually
                    opted.
                  </p>
                </div>
                <Switch
                  id="hopt"
                  checked={draft.is_optional}
                  onCheckedChange={(checked) =>
                    setDraft({ ...draft, is_optional: checked })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => draft && saveMutation.mutate(draft)}
              disabled={saveMutation.isPending}
            >
              Save Holiday
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Import Preview Dialog */}
      <Dialog
        open={!!importPreview}
        onOpenChange={(open) => !open && setImportPreview(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Import Holidays Preview</DialogTitle>
            <DialogDescription>
              Found {importPreview?.length ?? 0} holidays in spreadsheet. Review
              and confirm import.
            </DialogDescription>
          </DialogHeader>
          {importPreview && (
            <div className="max-h-60 overflow-y-auto rounded border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 sticky top-0">
                  <tr>
                    <th className="p-2 text-left">Date</th>
                    <th className="p-2 text-left">Name</th>
                    <th className="p-2 text-left">Type</th>
                  </tr>
                </thead>
                <tbody>
                  {importPreview.map((h, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-2 tabular-nums">{h.holiday_date}</td>
                      <td className="p-2 font-medium">{h.name}</td>
                      <td className="p-2">
                        {h.is_optional ? "Optional" : "Mandatory"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportPreview(null)}>
              Cancel
            </Button>
            <Button
              disabled={bulkMutation.isPending}
              onClick={() =>
                importPreview && bulkMutation.mutate(importPreview)
              }
            >
              Confirm Import ({importPreview?.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
