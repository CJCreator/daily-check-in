import {
  ArrowRight,
  Check,
  Clock3,
  LockKeyhole,
  MessageSquareText,
} from "lucide-react";

const rows = [
  {
    name: "Neha Kulkarni",
    detail: "Casual leave · 1 day",
    state: "Approved",
    tone: "text-emerald-700",
    icon: Check,
  },
  {
    name: "Arjun Mehta",
    detail: "Attendance override · 09:14",
    state: "Reason noted",
    tone: "text-amber-800",
    icon: MessageSquareText,
  },
];

export function TodayPanel() {
  return (
    <div
      className="border border-slate-300/80 bg-[#fbfaf7] text-slate-900 shadow-[0_1px_0_rgba(15,23,42,0.04)]"
      aria-label="Product illustration showing today's attendance, leave and payroll status"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate-500">
            Workspace
          </p>
          <p className="text-sm font-semibold">Acme Systems</p>
        </div>
        <span className="inline-flex min-h-6 items-center gap-1.5 border border-emerald-200 bg-emerald-50 px-2 font-mono text-[11px] uppercase tracking-wider text-emerald-800">
          <span className="size-1.5 rounded-full bg-emerald-600" />
          Live
        </span>
      </div>

      <div className="p-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate-500">
              Today
            </p>
            <p className="mt-1 text-sm font-semibold">Check-in progress</p>
          </div>
          <div className="text-right">
            <p className="font-mono text-lg font-semibold tabular-nums">
              07:42
            </p>
            <p className="text-[11px] text-slate-500">until 18:30</p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="border border-slate-200 bg-white p-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-slate-500">
              Present
            </p>
            <p className="mt-1 text-xl font-semibold tabular-nums">38 / 42</p>
            <p className="mt-1 text-[11px] text-slate-500">4 not checked in</p>
          </div>
          <div className="border border-slate-200 bg-white p-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-slate-500">
              Leave today
            </p>
            <p className="mt-1 text-xl font-semibold tabular-nums">3</p>
            <p className="mt-1 text-[11px] text-slate-500">
              1 pending approval
            </p>
          </div>
        </div>

        <div className="mt-3 border border-slate-200 bg-white">
          {rows.map((row) => {
            const Icon = row.icon;
            return (
              <div
                key={row.name}
                className="flex items-start gap-3 border-b border-slate-100 px-3 py-2.5 last:border-b-0"
              >
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center border border-slate-200 bg-slate-50 text-slate-600">
                  <Icon className="size-3" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">{row.name}</p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500">
                    {row.detail}
                  </p>
                </div>
                <span
                  className={`shrink-0 font-mono text-[11px] uppercase tracking-wider ${row.tone}`}
                >
                  {row.state}
                </span>
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 border border-slate-200 bg-white px-3 py-3">
          <div className="flex items-center gap-2 text-slate-600">
            <Clock3 className="size-3.5" aria-hidden="true" />
            <span className="text-[11px] font-medium">October payroll</span>
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-slate-500">
            <LockKeyhole className="size-3" aria-hidden="true" />
            Draft
          </span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 bg-slate-900 px-3 py-2.5 text-white">
          <p className="text-[11px] font-medium">
            Payroll ready for review
            <span className="ml-2 font-mono text-[11px] text-slate-400">
              42 employees
            </span>
          </p>
          <ArrowRight className="size-3.5 text-slate-300" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
