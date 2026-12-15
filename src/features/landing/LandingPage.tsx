import logoMark from "@/assets/logo-mark-cropped.png";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Check, Mail } from "lucide-react";
import { LazyMotion, MotionConfig, domAnimation, m } from "motion/react";
import { useEffect, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

import {
  AUDIENCE_PATHS,
  CTA,
  DEMO_EMAIL,
  DEMO_MAILTO,
  FEATURES,
  HERO,
  TESTIMONIALS,
} from "./landing-content";

// Scroll reveal: content fades up once when it enters the viewport.
// MotionConfig(reducedMotion="user") below turns off the movement for people who ask for less motion.
function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <m.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.5, ease: "easeOut", delay }}
      className={className}
    >
      {children}
    </m.div>
  );
}

function Header() {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2 rounded-md">
          <img
            src={logoMark}
            alt=""
            width={32}
            height={32}
            className="h-8 w-8"
          />
          <span className="text-base font-semibold tracking-tight text-foreground">
            CheckInDaily
          </span>
        </Link>
        <nav aria-label="Main" className="flex items-center gap-2">
          <Button asChild size="sm">
            <Link to="/auth">Sign in</Link>
          </Button>
        </nav>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section
      aria-labelledby="hero-heading"
      className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 md:py-24 lg:grid-cols-2"
    >
      <m.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
      >
        <p className="text-meta uppercase tracking-wider text-muted-foreground">
          {HERO.eyebrow}
        </p>
        <h1
          id="hero-heading"
          className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl lg:text-5xl"
        >
          {HERO.headline}
        </h1>
        <p className="mt-5 max-w-xl text-base text-muted-foreground">
          {HERO.body}
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to="/auth">
              Sign in
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <a href={DEMO_MAILTO}>
              <Mail aria-hidden="true" className="h-4 w-4" />
              Request a demo
            </a>
          </Button>
        </div>
        <p className="mt-3 text-meta text-muted-foreground">
          Demo requests go to a placeholder address until it is set.
          {/* PLACEHOLDER: remove this note once DEMO_EMAIL is real. */}
        </p>
      </m.div>

      <m.figure
        aria-hidden="true"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: [0, -6, 0] }}
        transition={{
          opacity: { duration: 0.7, ease: "easeOut" },
          y: { duration: 6, repeat: Infinity, ease: "easeInOut" },
        }}
        className="rounded-lg border border-border bg-card p-5 shadow-sm"
      >
        <div className="flex items-center justify-between">
          <span className="text-meta text-muted-foreground">Today</span>
          <span className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-meta text-success-text">
            Checked in
          </span>
        </div>
        <p className="mt-4 text-3xl font-semibold tabular-nums text-foreground">
          09:14
        </p>
        <ul className="mt-6 space-y-3 text-sm">
          <li className="flex items-center justify-between border-t border-border pt-3">
            <span className="text-foreground">Leave request</span>
            <span className="text-meta text-info-text">
              Waiting for manager
            </span>
          </li>
          <li className="flex items-center justify-between border-t border-border pt-3">
            <span className="text-foreground">Payslip, this month</span>
            <span className="text-meta text-success-text">Ready</span>
          </li>
        </ul>
        <p className="mt-6 text-meta text-muted-foreground">
          Illustration with sample data.
        </p>
      </m.figure>
    </section>
  );
}

function Audiences() {
  return (
    <section
      aria-labelledby="audiences-heading"
      className="border-y border-border bg-card"
    >
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <Reveal>
          <h2
            id="audiences-heading"
            className="text-2xl font-semibold tracking-tight text-foreground"
          >
            One system, two views
          </h2>
        </Reveal>
        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {AUDIENCE_PATHS.map((path, i) => (
            <Reveal key={path.id} delay={i * 0.08}>
              <article className="h-full rounded-lg border border-border bg-background p-6">
                <h3 className="text-section text-foreground">{path.heading}</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  {path.body}
                </p>
                <ul className="mt-5 space-y-3">
                  {path.points.map((point) => (
                    <li
                      key={point}
                      className="flex gap-3 text-sm text-foreground"
                    >
                      <Check
                        aria-hidden="true"
                        className="mt-0.5 h-4 w-4 shrink-0 text-success-text"
                      />
                      {point}
                    </li>
                  ))}
                </ul>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function Features() {
  return (
    <section
      aria-labelledby="features-heading"
      className="mx-auto max-w-6xl px-4 py-16 sm:px-6"
    >
      <Reveal>
        <h2
          id="features-heading"
          className="text-2xl font-semibold tracking-tight text-foreground"
        >
          Everything HR runs, in one system
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Attendance, leave, payroll and exits share the same people records, so
          nothing is typed twice.
        </p>
      </Reveal>
      <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((feature, i) => {
          const Icon = feature.icon;
          return (
            <li key={feature.title}>
              <Reveal delay={(i % 3) * 0.06} className="h-full">
                <div className="group h-full rounded-lg border border-border bg-card p-5 transition-colors duration-150 hover:border-primary/40 focus-within:border-primary/40">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Icon aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 text-section text-foreground">
                    {feature.title}
                  </h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {feature.body}
                  </p>
                </div>
              </Reveal>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Proof() {
  return (
    <section
      aria-labelledby="proof-heading"
      className="border-t border-border bg-card"
    >
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <Reveal>
          <h2
            id="proof-heading"
            className="text-2xl font-semibold tracking-tight text-foreground"
          >
            What teams say
          </h2>
        </Reveal>
        <ul className="mt-10 grid gap-4 md:grid-cols-2">
          {TESTIMONIALS.map((t, i) => (
            <li key={i}>
              <Reveal delay={i * 0.08} className="h-full">
                <figure className="h-full rounded-lg border border-dashed border-input bg-background p-6">
                  <blockquote className="text-sm text-foreground">
                    <p>{t.quote}</p>
                  </blockquote>
                  <figcaption className="mt-4 text-meta text-muted-foreground">
                    {t.name}, {t.role}
                  </figcaption>
                </figure>
              </Reveal>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section
      aria-labelledby="cta-heading"
      className="mx-auto max-w-6xl px-4 py-16 sm:px-6"
    >
      <Reveal>
        <div className="flex flex-col items-start justify-between gap-6 rounded-lg border border-border bg-card p-8 md:flex-row md:items-center">
          <div>
            <h2
              id="cta-heading"
              className="text-2xl font-semibold tracking-tight text-foreground"
            >
              {CTA.headline}
            </h2>
            <p className="mt-2 max-w-xl text-sm text-muted-foreground">
              {CTA.body}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/auth">Sign in</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href={DEMO_MAILTO}>Request a demo</a>
            </Button>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-meta text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>© {new Date().getFullYear()} CheckInDaily</p>
        <nav aria-label="Footer" className="flex flex-wrap gap-4">
          <Link
            to="/auth"
            className="rounded-sm underline-offset-4 hover:text-foreground hover:underline"
          >
            Sign in
          </Link>
          <a
            href={DEMO_MAILTO}
            className="rounded-sm underline-offset-4 hover:text-foreground hover:underline"
          >
            Contact {DEMO_EMAIL}
          </a>
        </nav>
      </div>
    </footer>
  );
}

// Sessions live in the browser, so the server cannot know who is signed in.
// Signed-in people go to /home once the browser has checked. If the check fails, they stay on the landing page.
function useSignedInRedirect() {
  const navigate = useNavigate();
  useEffect(() => {
    let cancelled = false;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!cancelled && data.session) {
          navigate({ to: "/home", replace: true });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [navigate]);
}

export function LandingPage() {
  useSignedInRedirect();
  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <div className="min-h-screen bg-background text-foreground">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:shadow"
          >
            Skip to content
          </a>
          <Header />
          <main id="main">
            <Hero />
            <Audiences />
            <Features />
            <Proof />
            <FinalCta />
          </main>
          <Footer />
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}
