import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, ShieldCheck } from "lucide-react";

import logo from "@/assets/logo.png";
import logoMark from "@/assets/logo-mark.png";
import { supabase } from "@/integrations/supabase/client";
import { HeroVisual } from "@/components/landing/HeroVisual";
import {
  FeatureGrid,
  HowItWorks,
  PayrollHighlight,
  SecuritySection,
  SystemStatus,
  TrustTicker,
} from "@/components/landing/Sections";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "CheckInDaily — Attendance, leave & payroll in one workspace" },
      {
        name: "description",
        content:
          "Self-marked attendance, leave approval chains and statutory Indian payroll with private payslips — one calm workspace for your whole team.",
      },
      { property: "og:title", content: "CheckInDaily — Attendance to payslip" },
      {
        property: "og:description",
        content:
          "Attendance, leave approvals and statutory payroll (PF, ESI, PT, TDS) in one secure workspace.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LandingPage,
});

const NAV = [
  { href: "#features", label: "Features" },
  { href: "#workflow", label: "Workflow" },
  { href: "#payroll", label: "Payroll" },
  { href: "#security", label: "Security" },
];

function useSignedIn() {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) =>
      setSignedIn(!!s),
    );
    return () => data.subscription.unsubscribe();
  }, []);
  return signedIn;
}

function LandingPage() {
  const signedIn = useSignedIn();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  const primaryTo = signedIn ? "/home" : "/auth";
  const primaryLabel = signedIn ? "Launch workspace" : "Get started";

  return (
    <div className="min-h-screen scroll-smooth bg-background text-foreground">
      {/* Header */}
      <header
        className={`sticky top-0 z-50 border-b transition-all duration-300 ${scrolled ? "border-border bg-background/80 backdrop-blur-lg" : "border-transparent bg-transparent"}`}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <a href="#top" className="flex items-center" aria-label="CheckInDaily home">
            <img
              src={logo}
              alt="CheckInDaily"
              width={1152}
              height={576}
              className="h-11 w-auto dark:brightness-0 dark:invert"
            />
          </a>
          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((n) => (
              <a
                key={n.href}
                href={n.href}
                className="rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {n.label}
              </a>
            ))}
          </nav>
          <Link
            to={primaryTo}
            className="inline-flex h-9 items-center rounded-md border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary"
          >
            {signedIn ? "Open app" : "Sign in"}
          </Link>
        </div>
      </header>

      {/* Hero */}
      <section id="top" className="relative overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.5]"
          style={{
            backgroundImage:
              "radial-gradient(circle at 1px 1px, color-mix(in oklab, var(--foreground) 9%, transparent) 1px, transparent 0)",
            backgroundSize: "24px 24px",
            maskImage:
              "radial-gradient(ellipse 70% 60% at 50% 30%, black, transparent)",
          }}
        />
        <div className="relative mx-auto grid max-w-6xl items-center gap-16 px-6 pt-16 pb-28 lg:grid-cols-[1.05fr_1fr] lg:pt-24">
          <div>
            <span
              className="lp-hero-in inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/5 px-3 py-1 text-xs font-medium text-primary"
              style={{ animationDelay: "0ms" }}
            >
              <ShieldCheck className="size-3.5" />
              FY 2025-26 statutory-ready
            </span>
            <h1
              className="lp-hero-in mt-6 text-4xl font-semibold leading-[1.05] tracking-tight text-foreground sm:text-5xl lg:text-6xl"
              style={{ animationDelay: "90ms" }}
            >
              Attendance, leave and payroll —{" "}
              <span className="text-primary">one calm workspace.</span>
            </h1>
            <p
              className="lp-hero-in mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground"
              style={{ animationDelay: "180ms" }}
            >
              Your team marks the day, leave moves through clear approvals, and
              payroll turns it all into accurate, private payslips. No
              spreadsheets. No double payments.
            </p>
            <div
              className="lp-hero-in mt-9 flex flex-wrap gap-3"
              style={{ animationDelay: "270ms" }}
            >
              <Link
                to={primaryTo}
                className="group inline-flex h-11 items-center gap-2 rounded-md bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 transition-all hover:-translate-y-0.5 hover:shadow-xl hover:shadow-primary/30 active:translate-y-0"
              >
                {primaryLabel}
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
              </Link>
              <a
                href="#workflow"
                className="inline-flex h-11 items-center rounded-md border bg-card px-6 text-sm font-semibold text-foreground transition-colors hover:border-primary/40"
              >
                See how it works
              </a>
            </div>
            <dl
              className="lp-hero-in mt-12 grid max-w-md grid-cols-3 gap-6 border-t pt-6"
              style={{ animationDelay: "360ms" }}
            >
              {[
                ["4", "Role-based views"],
                ["10h", "Daily hours cap"],
                ["0", "Double payments"],
              ].map(([v, l]) => (
                <div key={l}>
                  <dt className="text-2xl font-semibold tabular-nums text-foreground">
                    {v}
                  </dt>
                  <dd className="mt-0.5 text-xs text-muted-foreground">{l}</dd>
                </div>
              ))}
            </dl>
          </div>
          <HeroVisual />
        </div>
      </section>

      <TrustTicker />
      <FeatureGrid />
      <HowItWorks />
      <PayrollHighlight />
      <SecuritySection />

      {/* CTA band */}
      <section className="py-24">
        <div className="mx-auto max-w-6xl px-6">
          <div className="relative overflow-hidden rounded-2xl bg-primary px-8 py-16 text-center text-primary-foreground sm:px-16">
            <div
              className="pointer-events-none absolute inset-0 opacity-20"
              style={{
                backgroundImage:
                  "radial-gradient(circle at 20% 20%, var(--primary-foreground), transparent 40%), radial-gradient(circle at 80% 80%, var(--primary-foreground), transparent 35%)",
              }}
            />
            <img
              src={logoMark}
              alt=""
              width={816}
              height={816}
              loading="lazy"
              className="lp-float relative mx-auto size-14 brightness-0 invert"
            />
            <h2 className="relative mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">
              Ready for a calmer month-end?
            </h2>
            <p className="relative mx-auto mt-4 max-w-xl text-base opacity-85">
              Sign in to mark today's attendance, approve pending leave or run
              this month's payroll.
            </p>
            <Link
              to={primaryTo}
              className="group relative mt-8 inline-flex h-11 items-center gap-2 rounded-md bg-background px-6 text-sm font-semibold text-foreground transition-transform hover:-translate-y-0.5"
            >
              {primaryLabel}
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 py-8 sm:flex-row">
          <div className="flex items-center gap-3">
            <img
              src={logoMark}
              alt=""
              width={816}
              height={816}
              loading="lazy"
              className="size-6"
            />
            <span className="text-sm text-muted-foreground">
              © {new Date().getFullYear()} CheckInDaily · Internal workspace
            </span>
          </div>
          <SystemStatus />
        </div>
      </footer>
    </div>
  );
}
