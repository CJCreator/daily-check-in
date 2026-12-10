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
        <p className="text-xs text-muted-foreground">Active employees</p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Checked in</span>
          <CheckCircle2 className="size-4 text-success-text" />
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
        <p className="text-xs text-success-text">
          {dashboard.workingCount} currently working
        </p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Productive hours</span>
          <Clock className="size-4 text-info-text" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {formatMinutes(dashboard.totalWorkedMinutes)}
        </div>
        <p className="text-xs text-muted-foreground">Net worked time</p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Total breaks</span>
          <Coffee className="size-4 text-warning-text" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {formatMinutes(dashboard.totalBreakMinutes)}
        </div>
        <p className="text-xs text-warning-text">
          {dashboard.onBreakCount} on break now
        </p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Total lunch</span>
          <Utensils className="size-4 text-info-text" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {formatMinutes(dashboard.totalLunchMinutes)}
        </div>
        <p className="text-xs text-info-text">
          {dashboard.onLunchCount} at lunch now
        </p>
      </div>

      <div className="rounded-md border bg-card p-3 shadow-none">
        <div className="flex items-center justify-between text-muted-foreground">
          <span className="text-xs font-medium">Not checked in</span>
          <Building2 className="size-4 text-muted-foreground" />
        </div>
        <div className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {dashboard.notCheckedInCount}
        </div>
        <p className="text-xs text-muted-foreground">Not checked in yet</p>
      </div>
    </div>
  );
}
