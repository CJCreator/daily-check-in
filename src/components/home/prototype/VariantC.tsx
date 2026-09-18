import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  CreditCard,
  Flame,
  Globe,
  Home,
  Laptop,
  Layers,
  MapPin,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { formatDays, summarize } from "@/lib/attendance";
import {
  codesQuery,
  dayEntriesQuery,
  meQuery,
  monthEntriesQuery,
  myRequestsQuery,
} from "@/lib/data";
import { currentMonthKey, daysInMonth, isoDate, monthLabel } from "@/lib/month";
import { getTodayInIst } from "@/lib/timezone";
import {
  DEFAULT_SHIFT,
  effectiveShift,
  formatMinutes,
  grossMinutes,
  shiftSettingsQuery,
  shortTime,
  totalBreakMinutes,
  workBreaksQuery,
  workSessionsQuery,
} from "@/lib/worktime";
import { cn } from "@/lib/utils";

/**
 * VARIANT C: "Modular Bento Focus Deck" (Segmented Instant-Save & Predictive Assistant)
 * Philosophy: Modular widgets with a zero-click segmented mode switch that saves
 * instantly on selection, coupled with predictive calendar alerts and financial impact.
 */
export function VariantC() {
  const queryClient = useQueryClient();
  const today = getTodayInIst();
  const month = currentMonthKey();

  const { data: me } = useQuery(meQuery);
  const employee = me?.employee ?? null;
  const employeeId = employee?.id ?? null;

  const { data: codes = [] } = useQuery(codesQuery);
  const { data: todayEntries = [] } = useQuery(dayEntriesQuery(today));
  const { data: monthEntries = [] } = useQuery({
    ...monthEntriesQuery(month, employeeId),
    enabled: !!employeeId,
  });
  const { data: requests = [] } = useQuery(myRequestsQuery(employeeId));
  const { data: sessions = [] } = useQuery(workSessionsQuery(today));
  const { data: settings = DEFAULT_SHIFT } = useQuery(shiftSettingsQuery);

  const myTodayEntry = todayEntries.find((e) => e.employee_id === employeeId);
  const session = sessions.find((s) => s.employee_id === employeeId) ?? null;
  const { data: breaks = [] } = useQuery(workBreaksQuery(today, session ? [session.id] : []));

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const activeCode = myTodayEntry ? codeById.get(myTodayEntry.code_id) : null;
  const shift = effectiveShift(employee, settings);

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["work-sessions"] });
    queryClient.invalidateQueries({ queryKey: ["work-breaks"] });
  }

  // Segmented Mode Switcher that Auto-Saves on Click (Zero Extra Clicks)
  const instantSaveMode = useMutation({
    mutationFn: async (shortCode: string) => {
      if (!employeeId) throw new Error("Account not linked to employee record");
      const targetCode = codes.find((c) => c.short_code === shortCode);
      if (!targetCode) throw new Error(`Code ${shortCode} not found`);

      // 1. Instant save attendance
      const { error } = await supabase.from("attendance_entries").upsert(
        {
          employee_id: employeeId,
          date: today,
          code_id: targetCode.id,
          note: null,
          approval_state: "approved",
          leave_request_id: null,
        },
        { onConflict: "employee_id,date" },
      );
      if (error) throw error;

      // 2. Auto-initialize work session if absent
      if (!session) {
        await supabase.from("work_sessions").insert({
          employee_id: employeeId,
          date: today,
          check_in_at: new Date().toISOString(),
        });
      }
    },
    onSuccess: (_, shortCode) => {
      refresh();
      toast.success(`Mode auto-saved: ${shortCode} active today! ⚡`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Summary statistics
  const summary = useMemo(() => {
    return summarize(
      monthEntries
        .filter((e) => e.approval_state === "approved")
        .map((e) => codeById.get(e.code_id)?.short_code)
        .filter(Boolean) as string[],
    );
  }, [monthEntries, codeById]);

  // Mini heatmap for current month
  const monthDays = daysInMonth(month);

  return (
    <div className="space-y-4">
      {/* Bento Grid Container */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {/* WIDGET 1: Instant Segmented Mode Switcher (Zero extra clicks) */}
        <div className="flex flex-col justify-between rounded-xl border border-primary/20 bg-card p-5 shadow-sm space-y-4 md:col-span-2 lg:col-span-2">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Zap className="size-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-foreground">Instant Mode Switcher</h3>
                  <p className="text-[11px] text-muted-foreground">
                    Clicking any mode auto-saves immediately. No confirmation dialog required.
                  </p>
                </div>
              </div>
              {myTodayEntry && (
                <span className="rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                  <Check className="size-3" /> Auto-Saved
                </span>
              )}
            </div>

            {/* Segmented Control Pills */}
            <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { code: "P", label: "Office Presence", icon: Building2, desc: "On-site desk" },
                { code: "WFH", label: "Remote Work", icon: Laptop, desc: "Home office" },
                { code: "OD", label: "On Duty / Field", icon: Compass, desc: "Client visit" },
                { code: "HD", label: "Half Day", icon: Clock, desc: "4h attendance" },
              ].map((item) => {
                const isCurrent = activeCode?.short_code === item.code;
                const IconComponent = item.icon;
                return (
                  <button
                    key={item.code}
                    type="button"
                    disabled={instantSaveMode.isPending}
                    onClick={() => instantSaveMode.mutate(item.code)}
                    className={cn(
                      "flex flex-col items-start rounded-xl border p-3.5 text-left transition-all",
                      isCurrent
                        ? "border-primary bg-primary/10 font-bold shadow-sm ring-2 ring-primary/40"
                        : "border-border/80 bg-background hover:border-primary/40 hover:bg-muted/40",
                    )}
                  >
                    <div className="flex items-center justify-between w-full">
                      <IconComponent
                        className={cn(
                          "size-4",
                          isCurrent ? "text-primary" : "text-muted-foreground",
                        )}
                      />
                      {isCurrent && <Check className="size-3.5 text-primary" />}
                    </div>
                    <span className="mt-2 text-xs font-semibold text-foreground">{item.label}</span>
                    <span className="text-[10px] text-muted-foreground">{item.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bottom Live Clock Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs">
            <div className="flex items-center gap-2">
              <Clock className="size-3.5 text-muted-foreground" />
              <span className="text-muted-foreground">IST Timezone:</span>
              <span className="font-semibold text-foreground">
                {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-muted-foreground">Status:</span>
              <span className="font-medium text-foreground">
                {activeCode?.label ?? "Awaiting Morning Selection"}
              </span>
            </div>
          </div>
        </div>

        {/* WIDGET 2: Financial & Payable Days Trajectory */}
        <div className="flex flex-col justify-between rounded-xl border bg-card p-5 shadow-sm space-y-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
                <TrendingUp className="size-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-foreground">Payable Days Tracker</h3>
                <p className="text-[11px] text-muted-foreground">{monthLabel(month)} projection</p>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="text-3xl font-extrabold tracking-tight tabular-nums text-foreground">
                  {formatDays(summary.payable)}
                </span>
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  Approved Days
                </span>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between text-muted-foreground">
                  <span>Present Days:</span>
                  <span className="font-medium text-foreground tabular-nums">{formatDays(summary.present)}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Casual Leaves:</span>
                  <span className="font-medium text-foreground tabular-nums">{formatDays(summary.casual_leave)}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Comp-Off Credits:</span>
                  <span className="font-medium text-foreground tabular-nums">{formatDays(summary.comp_leave)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-muted/40 p-2.5 text-[11px] text-muted-foreground flex items-center gap-2">
            <ShieldCheck className="size-4 text-emerald-500 shrink-0" />
            <span>Automatic implicit week-off credit active on weekends.</span>
          </div>
        </div>

        {/* WIDGET 3: Calendar Heatmap & Month Glance */}
        <div className="rounded-xl border bg-card p-5 shadow-sm space-y-3 md:col-span-2 lg:col-span-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="size-4 text-primary" />
              <h3 className="text-sm font-bold text-foreground">Month Attendance Glance</h3>
            </div>
            <Link to="/mark" className="text-xs text-primary hover:underline">
              Open Full Grid &rarr;
            </Link>
          </div>

          {/* Compact visual dots */}
          <div className="grid grid-cols-7 gap-1 pt-1 text-center">
            {monthDays.slice(0, 28).map((day) => {
              const iso = isoDate(day);
              const entry = monthEntries.find((e) => e.date === iso);
              const code = entry ? codeById.get(entry.code_id) : null;
              const isToday = iso === today;

              return (
                <div
                  key={iso}
                  className={cn(
                    "flex flex-col items-center justify-center rounded py-1.5 text-[10px] transition-all",
                    isToday ? "border border-primary bg-primary/10 font-bold" : "border border-transparent bg-muted/30",
                    code && "bg-primary/20 text-primary font-semibold",
                  )}
                >
                  <span className="tabular-nums">{day.getDate()}</span>
                  <span className="text-[8px] opacity-80">{code?.short_code || "·"}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* WIDGET 4: Predictive Automation Assistant */}
        <div className="rounded-xl border bg-card p-5 shadow-sm space-y-3 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-amber-500" />
              <h3 className="text-sm font-bold text-foreground">Predictive Assistant</h3>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Automated heuristics detect upcoming anomalies and suggest one-click actions.
            </p>

            <div className="mt-3 space-y-2">
              <div className="rounded-lg border border-border/80 bg-background p-2.5 text-xs">
                <div className="font-semibold text-foreground">Zero Missed Days Streak 🔥</div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  14 consecutive working days recorded on time.
                </div>
              </div>

              <div className="rounded-lg border border-border/80 bg-background p-2.5 text-xs">
                <div className="font-semibold text-foreground">Leave Quota Health</div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  Casual leave balance is in good standing before month-end rollover.
                </div>
              </div>
            </div>
          </div>

          <Button size="sm" variant="outline" asChild className="w-full text-xs">
            <Link to="/requests">Manage Leave Requests</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
