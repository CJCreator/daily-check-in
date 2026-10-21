import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";

import {
  DemoSection,
  FactStrip,
  Faq,
  LandingFooter,
  ProductBento,
  RolePaths,
  Rollout,
  SecurityLedger,
} from "@/components/landing/LandingSections";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { TodayPanel } from "@/components/landing/TodayPanel";
import { LANDING_FAQS } from "@/components/landing/faqs";
import { useSignedIn } from "@/components/landing/useSignedIn";
import { absoluteUrl, getSiteUrl } from "@/lib/site";

const PAGE_DESCRIPTION =
  "CheckInDaily keeps attendance, leave, approvals, and payroll inputs on one daily record for Indian teams. See the daily flow before you commit.";

export const Route = createFileRoute("/")({
  head: () => {
    const siteUrl = getSiteUrl();
    const ogImage = absoluteUrl("/og-image.png");
    const links = siteUrl ? [{ rel: "canonical", href: `${siteUrl}/` }] : [];

    return {
      meta: [
        { title: "CheckInDaily — Attendance, leave and payroll" },
        { name: "description", content: PAGE_DESCRIPTION },
        { property: "og:title", content: "CheckInDaily" },
        { property: "og:description", content: PAGE_DESCRIPTION },
        { property: "og:type", content: "website" },
        { property: "og:image", content: ogImage },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        {
          property: "og:image:alt",
          content:
            "CheckInDaily — attendance, leave and payroll in one daily record.",
        },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: "CheckInDaily" },
        { name: "twitter:description", content: PAGE_DESCRIPTION },
        { name: "twitter:image", content: ogImage },
      ],
      links,
    };
  },
  component: LandingPage,
});

function LandingPage() {
  const signedIn = useSignedIn();
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "CheckInDaily",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        inLanguage: "en-IN",
        description:
          "Attendance, leave, approvals, and payroll inputs on one daily record for Indian teams.",
        featureList: [
          "Daily attendance and breaks",
          "Leave requests and approvals",
          "Attendance and payroll reports",
          "Payroll inputs and published-month locking",
          "Role-based access and audit trails",
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: LANDING_FAQS.map((faq) => ({
          "@type": "Question",
          name: faq.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: faq.answer,
          },
        })),
      },
    ],
  }).replace(/</g, "\\u003c");

  return (
    <div
      id="top"
      className="min-h-screen scroll-smooth bg-background text-foreground"
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        Skip to content
      </a>

      <LandingHeader />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd }}
        />

        <section className="border-b">
          <div className="mx-auto grid max-w-[1180px] items-center gap-12 px-4 py-20 sm:px-6 sm:py-24 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:py-28">
            <div>
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-primary">
                Daily attendance and payroll operations
              </p>
              <h1 className="mt-5 max-w-[14ch] text-4xl font-semibold leading-[0.98] tracking-[-0.045em] text-balance sm:text-5xl lg:text-[4.25rem]">
                Every day accounted for. Every payroll ready.
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                CheckInDaily keeps attendance, leave, approvals, and payroll
                inputs on one daily record — so month-end starts with facts, not
                a reconstruction.
              </p>

              <div className="mt-8 flex flex-col gap-2 sm:flex-row sm:items-center">
                {signedIn ? (
                  <Link
                    to="/home"
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    Open workspace
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                ) : (
                  <a
                    href="#demo"
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    Request a demo
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </a>
                )}
                <Link
                  to="/auth"
                  className="inline-flex min-h-[48px] items-center justify-center rounded-md border px-5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                >
                  {signedIn ? "Sign in to another workspace" : "Sign in"}
                </Link>
              </div>

              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground">
                {[
                  "No biometrics",
                  "RLS on every table",
                  "Published payroll stays locked",
                ].map((item) => (
                  <li key={item} className="flex items-center gap-1.5">
                    <Check
                      className="size-3.5 text-primary"
                      aria-hidden="true"
                    />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <TodayPanel />
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                A representative view of the daily record.
              </p>
            </div>
          </div>
        </section>

        <FactStrip />
        <ProductBento />
        <Rollout />
        <RolePaths />
        <SecurityLedger />
        <Faq />
        <DemoSection />
      </main>

      <LandingFooter />
    </div>
  );
}
