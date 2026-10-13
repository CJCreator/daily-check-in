import { useEffect, useState, type ReactNode } from "react";
import {
  BarChart3,
  CalendarCheck,
  CalendarDays,
  Clock,
  Lock,
  MapPin,
  ScrollText,
  Users,
  EyeOff,
} from "lucide-react";
import { useCountUp, useReveal } from "./useReveal";

export function SectionHeading({
  eyebrow,
  title,
  body,
}: {
  eyebrow: string;
  title: string;
  body: string;
}) {
  const { ref, visible } = useReveal();
  return (
    <div
      ref={ref}
      className={`lp-reveal mx-auto max-w-2xl text-center ${visible ? "is-visible" : ""}`}
    >
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
        {eyebrow}
      </p>
      <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
        {title}
      </h2>
      <p className="mt-4 text-base text-muted-foreground">{body}</p>
    </div>
  );
}

function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const { ref, visible } = useReveal();
  return (
    <div
      ref={ref}
      className={`lp-reveal ${visible ? "is-visible" : ""} ${className}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}

/* ---------------- Trust ticker ---------------- */
const CAPABILITIES = [
  "Self-marking attendance",
  "Smart work clock",
  "Break deductions",
  "10-hour daily cap",
  "Work-from-home codes",
  "Holiday calendar",
  "Locked periods",
  "Team reports",
  "Role-based access",
  "Audit trail",
];

export function TrustTicker() {
  const items = [...CAPABILITIES, ...CAPABILITIES];
  return (
    <div className="relative overflow-hidden border-y bg-card/60 py-4">
      <div className="lp-ticker-track flex w-max gap-10">
        {items.map((s, i) => (
          <span
            key={i}
            className="flex items-center gap-2 whitespace-nowrap text-sm font-medium text-muted-foreground"
          >
            <span className="size-1 rounded-full bg-primary/60" />
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Features ---------------- */
const FEATURES = [
  {
    icon: CalendarCheck,
    title: "Self-marking attendance",
    body: "Employees mark their own day with approved codes. Locked periods stay locked.",
  },
  {
    icon: Clock,
    title: "Work clock",
    body: "Check in, take breaks, check out. Hours capped at 10 a day, breaks deducted automatically.",
  },
  {
    icon: MapPin,
    title: "Office or work from home",
    body: "Every day carries a clear mode — office, work from home or on the move — chosen when marking.",
  },
  {
    icon: BarChart3,
    title: "Colour-coded reports",
    body: "A month grid HR and team leads can read at a glance, with bulk edits that are always logged.",
  },
  {
    icon: CalendarDays,
    title: "Holidays & week-offs",
    body: "Company holidays and weekly offs are configured once and applied to everyone automatically.",
  },
  {
    icon: ScrollText,
    title: "Complete audit trail",
    body: "Manual edits, overrides and approvals are recorded with who, what and when.",
  },
];

export function FeatureGrid() {
  return (
    <section id="features" className="scroll-mt-20 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <SectionHeading
          eyebrow="Everything in one place"
          title="The full workday, from punch to report"
          body="Six connected modules that share one source of truth — no spreadsheets passed around, no hours re-typed."
        />
        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={i * 80}>
              <div className="lp-card-lift group h-full rounded-md border bg-card p-6">
                <div className="flex size-10 items-center justify-center rounded-md bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <f.icon className="size-5" />
                </div>
                <h3 className="mt-5 text-base font-semibold text-foreground">
                  {f.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {f.body}
                </p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- How it works ---------------- */
const STEPS = [
  { n: "01", title: "Punch", body: "Employees check in and mark the day." },
  {
    n: "02",
    title: "Track",
    body: "Breaks are deducted; hours cap at 10 a day.",
  },
  {
    n: "03",
    title: "Review",
    body: "Team leads and HR audit the colour-coded grid.",
  },
  { n: "04", title: "Lock", body: "Finalised periods are locked for good." },
];

export function HowItWorks() {
  const { ref, visible } = useReveal(0.3);
  return (
    <section id="workflow" className="scroll-mt-20 border-y bg-card/40 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <SectionHeading
          eyebrow="How it works"
          title="Four steps. Every day. No surprises."
          body="Each step feeds the next, so the record HR reviews is exactly what the team marked."
        />
        <div ref={ref} className="relative mt-16">
          <div
            className="absolute top-5 right-[12.5%] left-[12.5%] hidden h-px origin-left bg-primary/40 md:block"
            style={{
              transform: visible ? undefined : "scaleX(0)",
              animation: visible
                ? "lp-draw-line 1.4s cubic-bezier(0.22,1,0.36,1) forwards"
                : undefined,
            }}
          />
          <div className="grid gap-10 md:grid-cols-4">
            {STEPS.map((s, i) => (
              <div
                key={s.n}
                className={`lp-reveal relative text-center ${visible ? "is-visible" : ""}`}
                style={{ animationDelay: `${200 + i * 220}ms` }}
              >
                <div className="relative z-10 mx-auto flex size-10 items-center justify-center rounded-full border-2 border-primary bg-background text-xs font-bold tabular-nums text-primary">
                  {s.n}
                </div>
                <h3 className="mt-5 text-base font-semibold text-foreground">
                  {s.title}
                </h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- Work-hours highlight ---------------- */
function Stat({
  label,
  value,
  prefix = "",
  suffix = "",
  active,
}: {
  label: string;
  value: number;
  prefix?: string;
  suffix?: string;
  active: boolean;
}) {
  const v = useCountUp(value, active);
  return (
    <div>
      <p className="text-3xl font-semibold tabular-nums tracking-tight text-foreground">
        {prefix}
        {v.toLocaleString("en-IN")}
        {suffix}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{label}</p>
    </div>
  );
}

export function HoursHighlight() {
  const { ref, visible } = useReveal(0.3);
  return (
    <section id="hours" className="scroll-mt-20 py-24">
      <div
        ref={ref}
        className="mx-auto grid max-w-6xl items-center gap-14 px-6 lg:grid-cols-2"
      >
        <div className={`lp-reveal ${visible ? "is-visible" : ""}`}>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
            Work hours
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            Every hour accounted for, without the timesheet chase
          </h2>
          <p className="mt-4 text-base text-muted-foreground">
            Check-in and check-out times, break deductions and the 10-hour daily
            cap are recorded automatically. HR sees the same ledger the employee
            sees — no re-typing, no rounding disputes.
          </p>
          <div className="mt-10 grid grid-cols-3 gap-6">
            <Stat
              label="Daily hours cap"
              value={10}
              suffix="h"
              active={visible}
            />
            <Stat
              label="Lunch minutes deducted"
              value={45}
              suffix="m"
              active={visible}
            />
            <Stat
              label="Edits without an audit trail"
              value={0}
              active={visible}
            />
          </div>
        </div>

        <div
          className={`lp-reveal ${visible ? "is-visible" : ""}`}
          style={{ animationDelay: "200ms" }}
        >
          <div className="lp-card-lift rounded-md border bg-card p-6 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-foreground">
                Aarav Shah · Today
              </p>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                On time
              </span>
            </div>
            <dl className="mt-5 space-y-3 text-sm tabular-nums">
              <Line label="Checked in" value="09:28" />
              <Line label="Lunch break" value="12:45 – 13:30 (−45m)" />
              <Line label="Mode" value="Work from home" />
            </dl>
            <div className="mt-5 flex items-baseline justify-between border-t pt-4">
              <span className="text-sm font-medium text-muted-foreground">
                Net hours
              </span>
              <span className="text-2xl font-semibold tabular-nums text-primary">
                7h 52m
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground">{value}</dd>
    </div>
  );
}

/* ---------------- Security ---------------- */
const SECURITY = [
  {
    icon: Users,
    title: "Four clear roles",
    body: "Employee, Team Lead, Manager and HR Admin — each sees only what they need.",
  },
  {
    icon: Lock,
    title: "Row-level access",
    body: "Every record is protected in the database itself, not just hidden on screen.",
  },
  {
    icon: EyeOff,
    title: "Protected personal data",
    body: "Personal details are readable only by HR, with every view logged.",
  },
  {
    icon: ScrollText,
    title: "Complete audit trail",
    body: "Overrides, manual edits and approvals are recorded with who, what and when.",
  },
];

export function SecuritySection() {
  return (
    <section id="security" className="scroll-mt-20 border-t bg-card/40 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <SectionHeading
          eyebrow="Security & roles"
          title="Built for the data you can't afford to leak"
          body="Attendance data is personal. Access is denied by default and opened only where a role genuinely needs it."
        />
        <div className="mt-14 grid gap-4 sm:grid-cols-2">
          {SECURITY.map((s, i) => (
            <Reveal key={s.title} delay={i * 90}>
              <div className="lp-card-lift flex h-full gap-4 rounded-md border bg-card p-6">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <s.icon className="size-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-foreground">
                    {s.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {s.body}
                  </p>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- Health chip ---------------- */
export function SystemStatus() {
  const [state, setState] = useState<"checking" | "up" | "down">("checking");
  useEffect(() => {
    let alive = true;
    fetch("/api/public/health")
      .then((r) => (alive ? setState(r.ok ? "up" : "down") : undefined))
      .catch(() => alive && setState("down"));
    return () => {
      alive = false;
    };
  }, []);
  const label =
    state === "up"
      ? "All systems operational"
      : state === "down"
        ? "Service temporarily unavailable"
        : "Checking status…";
  return (
    <span className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground">
      <span className="relative flex size-2">
        {state === "up" && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
        )}
        <span
          className={`relative inline-flex size-2 rounded-full ${state === "down" ? "bg-destructive" : state === "up" ? "bg-primary" : "bg-muted-foreground"}`}
        />
      </span>
      {label}
    </span>
  );
}
