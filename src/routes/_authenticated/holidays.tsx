import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, MoreHorizontal, Plus, Trash2, Upload } from "lucide-react";
import { useState, useRef } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  assertUploadSize,
  downloadWorkbook,
  fileToBase64,
} from "@/lib/bulk-upload";
import { parseHolidayUploadFile } from "@/lib/bulk-upload.functions";
import { holdsAtLeast } from "@/lib/permissions";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HolidayDialogs } from "@/features/holidays/HolidayDialogs";
import { OptionalHolidayCodeSetting } from "@/features/holidays/OptionalHolidayCodeSetting";
import { describeLeaveOnHoliday, type Draft } from "@/features/holidays/types";
import { LocationSelect } from "@/features/locations/LocationSelect";
import { meQuery } from "@/lib/data";
import { formatDayShortIst } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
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
      { title: "Company holidays — CheckInDaily" },
      {
        name: "description",
        content:
          "Manage company holidays and optional holidays for the organization.",
      },
      { property: "og:title", content: "Company holidays" },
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

  const {
    data: claimsData,
    isPending: claimsLoading,
    isError: claimsFailed,
  } = useQuery({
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
      toast.success("Sent for approval", {
        description:
          "Your optional holiday request is pending. You will be told when it is decided.",
      });
    },
    onError: (e: unknown) => toastError(e),
  });

  const saveMutation = useMutation({
    mutationFn: async (d: Draft) => {
      return saveHolidayFn({ data: d });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({
        queryKey: ["company-holidays", selectedYear],
      });
      setDraft(null);
      const leaveWarning = describeLeaveOnHoliday(
        (
          res as
            | { leaveOnThatDate?: Parameters<typeof describeLeaveOnHoliday>[0] }
            | undefined
        )?.leaveOnThatDate,
      );
      if (leaveWarning) toast.warning(leaveWarning, { duration: 15_000 });
      else toast.success("Holiday saved");
    },
    onError: (e: unknown) => toastError(e),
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
      toast.success(`Imported ${res.count} holidays`);
    },
    onError: (e: unknown) => toastError(e),
  });

  const visibleHolidays = (rows: CompanyHoliday[]) =>
    locationFilter ? holidaysForEmployee(rows, locationFilter) : rows;

  const pickFile = () => fileInputRef.current?.click();
  const startAdd = () =>
    setDraft({
      holiday_date: `${selectedYear}-01-01`,
      name: "",
      is_optional: false,
      location_id: locationFilter || null,
    });
  // A wider range of years, and always the year being viewed.
  const yearOptions = Array.from(
    new Set([
      ...Array.from({ length: 6 }, (_, i) => currentYear - 2 + i),
      selectedYear,
    ]),
  ).sort((a, b) => a - b);
  const canClaim = !!me?.employee;
  const quotaLeft = claimsData?.remainingQuota ?? 0;
  const quotaTotal = quotaLeft + (claimsData?.claimedDates.length ?? 0);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      assertUploadSize(file);
    } catch (err) {
      toastError(err, "This file could not be used.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    // REM-017: the file is parsed on the server (exceljs, size and row caps).
    // Dates arrive as the cell's own yyyy-mm-dd, so no timezone shift (F20).
    void (async () => {
      try {
        const rawJson = await parseHolidayUploadFile({
          data: { contentBase64: await fileToBase64(file) },
        });

        if (rawJson.length === 0) {
          toast.error("The spreadsheet has no rows to import.");
          return;
        }

        const parsed: ParsedHolidayRow[] = [];
        for (const row of rawJson) {
          const holiday = parseHolidayImportRow(row);
          if (holiday) parsed.push(holiday);
        }

        if (parsed.length === 0) {
          toast.error(
            "No valid holidays found. The sheet needs Date and Name columns.",
          );
          return;
        }

        setImportPreview(parsed);
      } catch (err) {
        toastError(err, "We could not read that file.");
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    })();
  };

  const downloadSample = async () => {
    try {
      const { downloadHolidaySampleXlsxFn } =
        await import("@/lib/exportReportXlsx.functions");
      const res = await downloadHolidaySampleXlsxFn({
        data: { year: selectedYear },
      });
      await downloadWorkbook(res.base64, res.filename);
    } catch (err) {
      toastError(err, "We could not download the template.");
    }
  };

  return (
    <AppShell
      title="Company holidays"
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
                {yearOptions.map((y) => (
                  <SelectItem key={y} value={String(y)} className="text-xs">
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {isHr && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv"
                className="hidden"
                aria-label="Choose a holiday spreadsheet"
                onChange={handleFileUpload}
              />
              <div className="hidden items-center gap-2 md:flex">
                <Button size="sm" variant="outline" onClick={downloadSample}>
                  <Download className="mr-1.5 size-4" /> Template
                </Button>
                <Button size="sm" variant="outline" onClick={pickFile}>
                  <Upload className="mr-1.5 size-4" /> Import from spreadsheet
                </Button>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    className="md:hidden"
                    aria-label="More holiday actions"
                  >
                    <MoreHorizontal className="size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => void downloadSample()}>
                    <Download className="mr-2 size-4" aria-hidden="true" />
                    Download template
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={pickFile}>
                    <Upload className="mr-2 size-4" aria-hidden="true" />
                    Import from spreadsheet
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button size="sm" onClick={startAdd}>
                <Plus className="mr-1.5 size-4" /> Add holiday
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="rounded-md border bg-card p-3.5 mb-4 text-card-foreground flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Company holidays are counted as paid days in payroll, so they do not
          reduce anyone's payable days. Optional holidays are only paid when an
          employee claims one and it is approved.
        </p>
        {canClaim && claimsLoading && (
          <div
            role="status"
            aria-label="Loading your optional holiday count"
            className="h-6 w-40 animate-pulse rounded bg-muted"
          />
        )}
        {canClaim && !claimsLoading && !claimsFailed && claimsData && (
          <div className="text-xs font-medium px-2.5 py-1 rounded bg-muted/60 whitespace-nowrap">
            Optional holidays left:{" "}
            <span className="text-foreground font-semibold">
              {quotaLeft} of {quotaTotal}
            </span>
          </div>
        )}
      </div>

      {isHr && (
        <div className="mb-4">
          <OptionalHolidayCodeSetting />
        </div>
      )}

      <QueryState
        query={holidaysQuery}
        isEmpty={(rows) => visibleHolidays(rows).length === 0}
        empty={{
          heading: `No company holidays for ${selectedYear}`,
          subtext: isHr
            ? 'Use "Add holiday" to add official dates.'
            : "Your HR team has not added any holidays for this year yet.",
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
                  const isClaimed = claimsData?.claimedDates.includes(
                    holiday.holiday_date,
                  );
                  return (
                    <tr
                      key={holiday.id}
                      className="border-t hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-3 py-2 text-xs tabular-nums text-foreground">
                        {formatDayShortIst(holiday.holiday_date)}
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
                              <StatusChip
                                tone="info"
                                label="Requested"
                                title="You asked for this holiday. It may still be waiting for approval."
                              />
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={
                                  claimMutation.isPending ||
                                  claimsLoading ||
                                  quotaLeft <= 0
                                }
                                onClick={() => claimMutation.mutate(holiday.id)}
                                title={
                                  quotaLeft <= 0
                                    ? "You have used all your optional holidays for this year"
                                    : "Ask for this optional holiday. It needs approval."
                                }
                              >
                                Request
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
