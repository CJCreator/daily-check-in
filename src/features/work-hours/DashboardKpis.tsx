import {
  Building2,
  CheckCircle2,
  Clock,
  Coffee,
  Users,
  Utensils,
} from "lucide-react";

import type { OrgDailyDashboard } from "@/lib/departments";
import { formatMinutes } from "@/lib/worktime";

/** Executive KPI Metric Banners */
export function DashboardKpis({ dashboard }: { dashboard: OrgDailyDashboard }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Headcount</span>
          <Users className="size-4 text-primary" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {dashboard.totalEmployees}
        </div>
        <p className="text-[11px] text-muted-foreground">Active in system</p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Checked In</span>
          <CheckCircle2 className="size-4 text-emerald-800 dark:text-emerald-400" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {dashboard.checkedInCount}
          <span className="text-xs font-normal text-muted-foreground ml-1.5">
            (
            {dashboard.totalEmployees > 0
              ? Math.round(
                  (dashboard.checkedInCount / dashboard.totalEmployees) * 100,
                )
              : 0}
            %)
          </span>
        </div>
        <p className="text-[11px] text-emerald-800 dark:text-emerald-400">
          {dashboard.workingCount} currently working
        </p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Productive Hours</span>
          <Clock className="size-4 text-blue-600 dark:text-blue-400" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {formatMinutes(dashboard.totalWorkedMinutes)}
        </div>
        <p className="text-[11px] text-muted-foreground">Net worked time</p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Total Breaks</span>
          <Coffee className="size-4 text-amber-800 dark:text-amber-400" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {formatMinutes(dashboard.totalBreakMinutes)}
        </div>
        <p className="text-[11px] text-amber-800 dark:text-amber-400">
          {dashboard.onBreakCount} on break now
        </p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Total Lunch</span>
          <Utensils className="size-4 text-purple-600 dark:text-purple-400" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {formatMinutes(dashboard.totalLunchMinutes)}
        </div>
        <p className="text-[11px] text-purple-600 dark:text-purple-400">
          {dashboard.onLunchCount} at lunch now
        </p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Attendance Gap</span>
          <Building2 className="size-4 text-slate-500" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {dashboard.notCheckedInCount}
        </div>
        <p className="text-[11px] text-muted-foreground">Not yet logged in</p>
      </div>
    </div>
  );
}
