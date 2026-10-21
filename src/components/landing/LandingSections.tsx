import { Link } from "@tanstack/react-router";
import {
  Check,
  LockKeyhole,
  Plus,
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";

import logoLockup from "@/assets/logo-lockup.png";
import { DemoRequestForm } from "@/components/landing/DemoRequestForm";
import { LANDING_FAQS } from "@/components/landing/faqs";
import { cn } from "@/lib/utils";

const facts = [
  { value: "10h", label: "Daily cap, with configurable breaks" },
  { value: "1", label: "Daily record from check-in to payroll" },
  { value: "5", label: "Roles from employee to admin" },
  { value: "0", label: "Biometric devices required" },
];

const rollout = [
  {
    title: "Set the policy",
    body: "Working day, breaks, weekly offs, holidays, and leave policy are configured once.",
  },
  {
    title: "Record the day",
    body: "Employees check in, take breaks, and raise a correction when the day does not match.",
  },
  {
    title: "Approve exceptions",
    body: "Managers clear a focused queue. Every manual override keeps its reason.",
  },
  {
    title: "Run the month",
    body: "Review attendance, leave, overtime, and adjustments. Publish payroll and lock the record.",
  },
];

const roles = [
  {
    icon: UserRound,
    title: "Employees",
    body: "Mark the day, request leave, see balances, and download payslips without chasing a spreadsheet.",
  },
  {
    icon: Users,
    title: "Managers",
    body: "Approve leave, review attendance exceptions, and see the team's day before it becomes a month-end problem.",
  },
  {
    icon: ShieldCheck,
    title: "Admins",
    body: "Control policy, run payroll, correct records with an audit trail, and keep access scoped by role.",
  },
];

const securityRows = [
  { label: "Access", value: "RLS on every table", state: "Enforced" },
  { label: "Payroll", value: "Immutable after publish", state: "Locked" },
  { label: "Changes", value: "Manual edits keep a reason", state: "Recorded" },
  { label: "Payslips", value: "Private file storage", state: "Restricted" },
];

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-primary">
      {children}
    </p>
  );
}

function SectionHeading({
  eyebrow,
  title,
  body,
}: {
  eyebrow: string;
  title: string;
  body?: string;
}) {
  return (
    <div>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className="mt-3 max-w-3xl text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl">
        {title}
      </h2>
      {body ? (
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {body}
        </p>
      ) : null}
    </div>
  );
}

function BentoCard({
  label,
  title,
  body,
  visual,
  className,
}: {
  label: string;
  title: string;
  body: string;
  visual: ReactNode;
  className?: string;
}) {
  return (
    <article className={cn("border bg-card p-5 sm:p-6", className)}>
      <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
        {label}
      </p>
      <h3 className="mt-2 text-lg font-semibold tracking-[-0.02em]">{title}</h3>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
        {body}
      </p>
      {visual}
    </article>
  );
}

export function FactStrip() {
  return (
    <section aria-label="Product facts" className="border-y bg-card">
      <div className="mx-auto grid max-w-[1180px] grid-cols-1 divide-y border-x sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
        {facts.map((fact) => (
          <div key={fact.label} className="px-5 py-5 sm:px-6">
            <p className="font-mono text-2xl font-semibold tracking-[-0.04em] tabular-nums">
              {fact.value}
            </p>
            <p className="mt-1 max-w-[24ch] text-xs leading-relaxed text-muted-foreground">
              {fact.label}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ProductBento() {
  return (
    <section id="product" className="scroll-mt-20 border-t">
      <div className="mx-auto max-w-[1180px] px-4 py-20 sm:px-6 sm:py-24">
        <SectionHeading
          eyebrow="Product"
          title="One operating record for attendance, leave, and payroll."
          body="Most teams do not lose payroll time in the calculation. They lose it reconstructing what actually happened. CheckInDaily keeps the day, the approval, and the payroll input on the same record."
        />

        <div className="mt-10 grid gap-4 lg:grid-cols-12">
          <BentoCard
            className="lg:col-span-7"
            label="01 / Mark"
            title="The day starts with one honest action."
            body="Check in, take breaks, and correct exceptions from the same place. The record is ready for review without a second spreadsheet."
            visual={
              <div
                aria-hidden="true"
                className="mt-6 border border-border bg-background p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                    Today
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    09:00–18:30
                  </span>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  {[
                    ["Check-in", "09:02"],
                    ["Break", "01:00"],
                    ["Status", "Present"],
                  ].map(([label, value]) => (
                    <div key={label} className="border bg-card px-2.5 py-2">
                      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                        {label}
                      </p>
                      <p className="mt-1 text-xs font-semibold tabular-nums">
                        {value}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-2 border-t pt-3 text-[11px] text-muted-foreground">
                  <Check className="size-3.5 text-primary" />
                  Saved to the daily record
                </div>
              </div>
            }
          />

          <BentoCard
            className="lg:col-span-5"
            label="02 / Approve"
            title="Approvals with a memory."
            body="Leave and corrections arrive in one queue. The reason travels with the decision."
            visual={
              <div
                aria-hidden="true"
                className="mt-6 divide-y border border-border bg-background"
              >
                {[
                  ["Neha K.", "Casual leave — 1 day", "Approved"],
                  ["Rahul S.", "Late check-in — 09:14", "Review"],
                ].map(([name, detail, state]) => (
                  <div
                    key={name}
                    className="flex items-center justify-between gap-3 px-3 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{name}</p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {detail}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                      {state}
                    </span>
                  </div>
                ))}
              </div>
            }
          />

          <BentoCard
            className="lg:col-span-5"
            label="03 / Report"
            title="See the month while it is still fixable."
            body="Attendance, leave, and exceptions are visible by team and period — not reconstructed after payroll closes."
            visual={
              <div
                aria-hidden="true"
                className="mt-6 space-y-3 border border-border bg-background p-4"
              >
                {[
                  ["Present", "38 / 42", "90%"],
                  ["On leave", "3", "7%"],
                  ["Not checked in", "1", "2%"],
                ].map(([label, value, width]) => (
                  <div key={label}>
                    <div className="flex items-center justify-between gap-3 text-[11px]">
                      <span className="text-muted-foreground">{label}</span>
                      <span className="font-mono tabular-nums">{value}</span>
                    </div>
                    <div className="mt-1.5 h-1 bg-muted">
                      <div className="h-full bg-primary" style={{ width }} />
                    </div>
                  </div>
                ))}
              </div>
            }
          />

          <BentoCard
            className="lg:col-span-7"
            label="04 / Pay"
            title="Payroll starts from a record you can defend."
            body="Review inputs, make adjustments explicit, and publish a month that stays fixed. Corrections later remain visible instead of quietly changing history."
            visual={
              <div
                aria-hidden="true"
                className="mt-6 border border-border bg-background"
              >
                <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
                  <div>
                    <p className="text-xs font-semibold">October payroll</p>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      42 employees — draft
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 border bg-card px-2 py-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                    <LockKeyhole className="size-3" />
                    Publish to lock
                  </span>
                </div>
                <div className="grid grid-cols-3 divide-x">
                  {[
                    ["Gross", "Inputs"],
                    ["Deductions", "Verified"],
                    ["Net pay", "Ready"],
                  ].map(([label, state]) => (
                    <div key={label} className="px-3 py-3">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                        {label}
                      </p>
                      <p className="mt-1 text-[11px] font-medium">{state}</p>
                    </div>
                  ))}
                </div>
              </div>
            }
          />
        </div>
      </div>
    </section>
  );
}

export function Rollout() {
  return (
    <section id="how-it-works" className="scroll-mt-20 border-t bg-card">
      <div className="mx-auto max-w-[1180px] px-4 py-20 sm:px-6 sm:py-24">
        <SectionHeading
          eyebrow="How it works"
          title="A month-end that starts on day one."
          body="No historical import. No parallel register. Start with the current cycle and keep every later month on the same path."
        />

        <ol className="mt-10 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {rollout.map((step, index) => (
            <li key={step.title} className="border-t pt-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                {String(index + 1).padStart(2, "0")}
              </p>
              <h3 className="mt-2 text-base font-semibold">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {step.body}
              </p>
            </li>
          ))}
        </ol>

        <p className="mt-8 border-l-2 border-primary pl-4 text-sm leading-relaxed text-muted-foreground">
          The first payroll month is built from live records, not from a
          migration of old spreadsheets.
        </p>
      </div>
    </section>
  );
}

export function RolePaths() {
  return (
    <section className="border-t">
      <div className="mx-auto max-w-[1180px] px-4 py-20 sm:px-6 sm:py-24">
        <SectionHeading
          eyebrow="Roles"
          title="The right view for each person in the day."
          body="Everyone works from the same record. What they can see and change depends on their role."
        />

        <div className="mt-10 grid gap-px border bg-border sm:grid-cols-3">
          {roles.map((role) => {
            const Icon = role.icon;
            return (
              <div key={role.title} className="bg-card p-6">
                <Icon className="size-5 text-primary" aria-hidden="true" />
                <h3 className="mt-4 text-base font-semibold">{role.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {role.body}
                </p>
              </div>
            );
          })}
        </div>

        <p className="mt-6 text-sm text-muted-foreground">
          Already using CheckInDaily?{" "}
          <Link
            to="/auth"
            className="font-medium text-foreground underline-offset-2 hover:underline"
          >
            Sign in
          </Link>
          .
        </p>
      </div>
    </section>
  );
}

export function SecurityLedger() {
  return (
    <section id="security" className="scroll-mt-20 border-t bg-card">
      <div className="mx-auto grid max-w-[1180px] gap-10 px-4 py-20 sm:px-6 sm:py-24 lg:grid-cols-[1fr_0.9fr] lg:items-start">
        <div>
          <SectionHeading
            eyebrow="Security"
            title="Controls that survive an audit."
            body="Payroll data is sensitive by default. Access, changes, and published records are designed to be explainable — not just restricted."
          />
          <ul className="mt-8 space-y-3">
            {[
              "Row-level security on every table.",
              "Role and path guards for employees, managers, and admins.",
              "Published payroll is immutable; later corrections are explicit.",
              "Manual edits and overrides keep a reason and an audit trail.",
              "Payslip files stay in private storage.",
            ].map((item) => (
              <li key={item} className="flex items-start gap-3 text-sm">
                <Check
                  className="mt-0.5 size-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span className="leading-relaxed text-muted-foreground">
                  {item}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="border bg-background">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
              Control ledger
            </p>
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
          </div>
          <div className="divide-y">
            {securityRows.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-[0.7fr_1.3fr_auto] items-center gap-3 px-5 py-4"
              >
                <span className="text-xs font-medium">{row.label}</span>
                <span className="text-xs text-muted-foreground">
                  {row.value}
                </span>
                <span className="font-mono text-[11px] uppercase tracking-wider text-primary">
                  {row.state}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function Faq() {
  return (
    <section id="faq" className="scroll-mt-20 border-t">
      <div className="mx-auto grid max-w-[1180px] gap-10 px-4 py-20 sm:px-6 sm:py-24 lg:grid-cols-[0.8fr_1.2fr]">
        <div>
          <SectionHeading
            eyebrow="Buyer questions"
            title="The details that decide the rollout."
            body="Clear answers before a demo, not after a procurement cycle."
          />
          <p className="mt-6 text-sm text-muted-foreground">
            Still deciding?{" "}
            <a
              href="#demo"
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              Request a demo
            </a>
            .
          </p>
        </div>

        <div className="divide-y border-y">
          {LANDING_FAQS.map((faq) => (
            <details key={faq.question} className="group">
              <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 py-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
                {faq.question}
                <Plus
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-45"
                  aria-hidden="true"
                />
              </summary>
              <p className="max-w-2xl pb-5 text-sm leading-relaxed text-muted-foreground">
                {faq.answer}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function DemoSection() {
  return (
    <section id="demo" className="scroll-mt-20 border-t bg-secondary/40">
      <div className="mx-auto grid max-w-[1180px] gap-10 px-4 py-20 sm:px-6 sm:py-24 lg:grid-cols-[0.9fr_1.1fr] lg:items-start">
        <div>
          <SectionHeading
            eyebrow="Request a demo"
            title="See the daily record before you commit."
            body="Tell us what payroll and attendance look like today. We will walk through the daily flow and the month-end path with your setup in mind."
          />
          <ul className="mt-8 space-y-3">
            {[
              "A working walkthrough, not a slide deck.",
              "Questions on leave policy, payroll inputs, and access.",
              "A clear next step if CheckInDaily is not the right fit.",
            ].map((item) => (
              <li key={item} className="flex items-start gap-3 text-sm">
                <Check
                  className="mt-0.5 size-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span className="leading-relaxed text-muted-foreground">
                  {item}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="border bg-card p-4 sm:p-6">
          <DemoRequestForm />
        </div>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto max-w-[1180px] px-4 py-12 sm:px-6">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr]">
          <div>
            <img
              src={logoLockup}
              alt="CheckInDaily"
              width={1002}
              height={246}
              className="h-8 w-auto select-none dark:brightness-0 dark:invert"
            />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted-foreground">
              Attendance, leave, approvals, and payroll for Indian teams that
              want the day to hold together.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-6 sm:grid-cols-3">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                Product
              </p>
              <div className="mt-3 flex flex-col gap-1">
                <a
                  href="#product"
                  className="inline-flex min-h-[44px] items-center text-sm text-muted-foreground hover:text-foreground"
                >
                  Overview
                </a>
                <a
                  href="#how-it-works"
                  className="inline-flex min-h-[44px] items-center text-sm text-muted-foreground hover:text-foreground"
                >
                  How it works
                </a>
                <a
                  href="#demo"
                  className="inline-flex min-h-[44px] items-center text-sm text-muted-foreground hover:text-foreground"
                >
                  Request a demo
                </a>
              </div>
            </div>
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                Trust
              </p>
              <div className="mt-3 flex flex-col gap-1">
                <a
                  href="#security"
                  className="inline-flex min-h-[44px] items-center text-sm text-muted-foreground hover:text-foreground"
                >
                  Security
                </a>
                <a
                  href="#faq"
                  className="inline-flex min-h-[44px] items-center text-sm text-muted-foreground hover:text-foreground"
                >
                  FAQ
                </a>
              </div>
            </div>
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                Account
              </p>
              <div className="mt-3 flex flex-col gap-1">
                <Link
                  to="/auth"
                  className="inline-flex min-h-[44px] items-center text-sm text-muted-foreground hover:text-foreground"
                >
                  Sign in
                </Link>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-2 border-t pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>Built for Indian teams.</p>
          <p className="font-mono uppercase tracking-[0.14em]">CheckInDaily</p>
        </div>
      </div>
    </footer>
  );
}
