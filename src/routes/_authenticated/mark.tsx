import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { contrastText, formatDays, summarize, SUMMARY_COLUMNS } from "@/lib/attendance";
import { codesQuery, meQuery, monthEntriesQuery } from "@/lib/data";
import { currentMonthKey, daysInMonth, isoDate, monthLabel, monthStart, shiftMonth } from "@/lib/month";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/mark")({
  head: () => ({
    meta: [
      { title: "Mark Attendance — Attendance Tracker" },
      { name: "description", content: "Mark your daily attendance status and review your month so far." },
      { property: "og:title", content: "Mark Attendance" },
      { property: "og:description", content: "Mark your daily attendance status for the month." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MarkPage,
});

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function MarkPage() {
  const [month, setMonth] = useState(currentMonthKey());
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const employeeId = me?.employee?.id;
  const { data: entries = [] } = useQuery({
    ...monthEntriesQuery(month, employeeId),
    enabled: !!employeeId,
  });

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const entryByDate = useMemo(() => new Map(entries.map((e) => [e.date, e])), [entries]);
  const activeCodes = codes.filter((c) => !c.archived);
  const today = isoDate(new Date());

  const summary = useMemo(
    () =>
      summarize(
        entries.map((e) => codeById.get(e.code_id)?.short_code).filter((c): c is string => !!c),
      ),
    [entries, codeById],
  );

  const save = useMutation({
    mutationFn: async ({ date, codeId }: { date: string; codeId: string }) => {
      console.log("DEBUG save", { employeeId, me });
      if (!employeeId) throw new Error("No employee record linked to your account");
      const { error } = await supabase.from("attendance_entries").upsert(
        { employee_id: employeeId, date, code_id: codeId, note: note.trim() || null },
        { onConflict: "employee_id,date" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      setSelectedDay(null);
      setNote("");
      toast.success("Attendance saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const clear = useMutation({
    mutationFn: async (date: string) => {
      if (!employeeId) throw new Error("No employee record linked to your account");
      const { error } = await supabase
        .from("attendance_entries")
        .delete()
        .eq("employee_id", employeeId)
        .eq("date", date);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      setSelectedDay(null);
      setNote("");
      toast.success("Entry cleared");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const days = daysInMonth(month);
  const firstWeekday = (monthStart(month).getDay() + 6) % 7; // Monday-first

  function openDay(date: string) {
    if (date > today) return;
    setSelectedDay(date);
    setNote(entryByDate.get(date)?.note ?? "");
  }

  const selectedEntry = selectedDay ? entryByDate.get(selectedDay) : undefined;

  return (
    <AppShell
      title="Mark Attendance"
      actions={
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <span className="min-w-36 text-center text-sm font-medium">{monthLabel(month)}</span>
          <Button
            variant="outline"
            size="icon"
            disabled={month >= currentMonthKey()}
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      }
    >
      {me && !employeeId && (
        <p className="mb-4 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Your account isn't linked to an employee record yet. Ask HR to add you.
        </p>
      )}

      <div className="rounded-lg border bg-card p-3">
        <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[11px] font-medium text-muted-foreground">
          {WEEKDAYS.map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: firstWeekday }).map((_, i) => (
            <div key={`pad-${i}`} />
          ))}
          {days.map((day) => {
            const date = isoDate(day);
            const entry = entryByDate.get(date);
            const code = entry ? codeById.get(entry.code_id) : undefined;
            const future = date > today;
            return (
              <button
                key={date}
                type="button"
                disabled={future}
                onClick={() => openDay(date)}
                style={
                  code ? { backgroundColor: code.color, color: contrastText(code.color) } : undefined
                }
                className={cn(
                  "flex aspect-square flex-col items-center justify-center rounded-md border text-xs transition-colors",
                  !code && "bg-background hover:bg-accent",
                  future && "opacity-35",
                  date === today && !code && "border-foreground/40",
                )}
              >
                <span className="text-[11px] font-medium">{day.getDate()}</span>
                {code && <span className="mt-0.5 text-[10px] font-semibold">{code.short_code}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {SUMMARY_COLUMNS.map((col) => (
          <div key={col.key} className="rounded-md border bg-card px-3 py-2">
            <div className="text-[11px] text-muted-foreground">{col.label}</div>
            <div className="text-base font-semibold tabular-nums">{formatDays(summary[col.key])}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {activeCodes.map((c) => (
          <span key={c.id} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="size-3 rounded-sm" style={{ backgroundColor: c.color }} />
            {c.short_code} · {c.label}
          </span>
        ))}
      </div>

      <Dialog open={!!selectedDay} onOpenChange={(open) => !open && setSelectedDay(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{selectedDay}</DialogTitle>
            <DialogDescription>Pick a status for this day.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-2">
            {activeCodes.map((c) => {
              const active = selectedEntry?.code_id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => selectedDay && save.mutate({ date: selectedDay, codeId: c.id })}
                  style={{ borderColor: c.color, backgroundColor: active ? c.color : undefined, color: active ? contrastText(c.color) : undefined }}
                  className="rounded-md border-2 px-2 py-2 text-xs font-medium transition-colors hover:bg-accent"
                >
                  <div className="font-semibold">{c.short_code}</div>
                  <div className="text-[10px] opacity-80">{c.label}</div>
                </button>
              );
            })}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="note">Note (optional)</Label>
            <Input
              id="note"
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Short note"
            />
          </div>
          {selectedEntry && (
            <Button
              variant="outline"
              onClick={() => selectedDay && clear.mutate(selectedDay)}
              disabled={clear.isPending}
            >
              Clear entry
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
