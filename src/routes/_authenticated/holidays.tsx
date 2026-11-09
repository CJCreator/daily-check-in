import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, Plus, Trash2, Upload } from "lucide-react";
import { useState, useRef } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { assertUploadSize } from "@/lib/bulk-upload";
import { holdsAtLeast } from "@/lib/permissions";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HolidayDialogs } from "@/features/holidays/HolidayDialogs";
import type { Draft } from "@/features/holidays/types";
import { LocationSelect } from "@/features/locations/LocationSelect";
import { meQuery } from "@/lib/data";
import { holidaysForEmployee } from "@/lib/holidays";
import { locationsQuery } from "@/lib/locations.queries";
import {
  parseHolidayImportRow,
  type ParsedHolidayRow,
} from "@/lib/holidays-import";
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
      { title: "Company Holidays — CheckInDaily" },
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

function HolidaysPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const isHr = holdsAtLeast(me?.roles ?? [], "policies.manage", "org");

  const currentYear = getCurrentYearInIst();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [draft, setDraft] = useState<Draft | null>(null);
  // "" = every location; otherwise show the holidays that apply to that office.
  const [locationFilter, setLocationFilter] = useState("");
  const [importLocationId, setImportLocationId] = useState("");
  const { data: locations = [] } = useQuery(locationsQuery);
  const locationNameById = new Map(locations.map((l) => [l.id, l.name]));
  const myLocationId = me?.employee?.location_id ?? null;
  const [importPreview, setImportPreview] = useState<Array<{
    holiday_date: string;
    name: string;
    is_optional: boolean;
  }> | null>(null);
  const [holidayToDelete, setHolidayToDelete] = useState<CompanyHoliday | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadHolidaysFn = useServerFn(listCompanyHolidays);
  const saveHolidayFn = useServerFn(saveCompanyHoliday);
  const deleteHolidayFn = useServerFn(deleteCompanyHoliday);
  const bulkImportFn = useServerFn(bulkImportCompanyHolidays);
  const claimHolidayFn = useServerFn(claimOptionalHoliday);
  const getClaimsFn = useServerFn(getMyOptionalHolidayClaims);

  const holidaysQuery = useQuery({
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
      return bulkImportFn({
        data: {
          holidays: items.map((i) => ({
            ...i,
            location_id: importLocationId || null,
          })),
        },
      });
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

  const visibleHolidays = (rows: CompanyHoliday[]) =>
    locationFilter ? holidaysForEmployee(rows, locationFilter) : rows;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      assertUploadSize(file);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "File rejected");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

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
        // F20: without raw/dateNF, a date cell comes back as a JS Date at
        // 23:59:50 the previous day in IST (2026-01-26 imports as
        // 2026-01-25). Matches bulk-upload.ts's parser, which already gets
        // this right: dateNF formats the cell's own calendar date as a
        // string, with no timezone conversion at all.
        const rawJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(
          worksheet,
          { raw: false, dateNF: "yyyy-mm-dd" },
        );

        if (rawJson.length === 0) {
          toast.error("Spreadsheet has no data rows");
          return;
        }

        const parsed: ParsedHolidayRow[] = [];
        for (const row of rawJson) {
          const holiday = parseHolidayImportRow(row);
          if (holiday) parsed.push(holiday);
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
            <span className="text-xs text-muted-foreground">Location:</span>
            <LocationSelect
              id="holiday-location-filter"
              ariaLabel="Filter holidays by location"
              value={locationFilter}
              onChange={setLocationFilter}
              locations={locations}
              allLabel="All locations"
              includeInactive
              className="h-8 rounded-md border bg-background px-2 text-xs font-medium"
            />
          </div>
          <div className="flex items-center gap-1.5 mr-2">
            <span className="text-xs text-muted-foreground">Year:</span>
            <Select
              value={String(selectedYear)}
              onValueChange={(val) => setSelectedYear(Number(val))}
            >
              <SelectTrigger
                aria-label="Holiday year"
                className="h-8 w-24 text-xs font-medium"
              >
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
                    location_id: locationFilter || null,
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

      <QueryState
        query={holidaysQuery}
        isEmpty={(rows) => visibleHolidays(rows).length === 0}
        empty={{
          heading: `No company holidays configured for ${selectedYear}`,
          subtext: 'Use "Add holiday" to register official dates.',
        }}
      >
        {(allHolidays) => (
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
                  <th className="px-3 py-2 text-left font-medium text-foreground">
                    Applies to
                  </th>
                  <th className="px-3 py-2 text-right font-medium text-foreground">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleHolidays(allHolidays).map((holiday) => {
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
                          status={
                            holiday.is_optional ? "optional" : "mandatory"
                          }
                          label={
                            holiday.is_optional
                              ? "Optional holiday"
                              : "Company holiday"
                          }
                        />
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {holiday.location_id
                          ? (locationNameById.get(holiday.location_id) ??
                            "One location")
                          : "All locations"}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {holiday.is_optional &&
                            (!holiday.location_id ||
                              holiday.location_id === myLocationId) &&
                            (isClaimed ? (
                              <span className="text-xs text-emerald-800 font-medium px-2 py-0.5 bg-emerald-50 dark:bg-emerald-950/40 rounded">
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
                                    location_id: holiday.location_id,
                                  })
                                }
                              >
                                Edit
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Delete holiday: ${holiday.name}`}
                                className="text-destructive-text hover:bg-destructive/10 hover:text-destructive-text cursor-pointer"
                                onClick={() => setHolidayToDelete(holiday)}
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
                })}
              </tbody>
            </table>
          </DataTableFrame>
        )}
      </QueryState>

      <HolidayDialogs
        selectedYear={selectedYear}
        draft={draft}
        setDraft={setDraft}
        saveMutation={saveMutation}
        importPreview={importPreview}
        setImportPreview={setImportPreview}
        bulkMutation={bulkMutation}
        holidayToDelete={holidayToDelete}
        setHolidayToDelete={setHolidayToDelete}
        deleteMutation={deleteMutation}
        locations={locations}
        importLocationId={importLocationId}
        setImportLocationId={setImportLocationId}
      />
    </AppShell>
  );
}
