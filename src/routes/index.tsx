import { createFileRoute } from "@tanstack/react-router";

import { LandingPage } from "@/features/landing/LandingPage";

// The public landing page is server-rendered so search engines and link previews see it.
// The root layout sets noindex site-wide; this route overrides it for `/` only.
// Head strings stay inline here, and the signed-in redirect lives in LandingPage (a lazy chunk),
// so the entry bundle stays within its budget.
const SITE_TITLE = "CheckInDaily: attendance, leave and payroll";
const SITE_DESCRIPTION =
  "CheckInDaily brings daily check-ins, leave approvals and statutory payroll for Indian companies into one system.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: SITE_TITLE },
      { name: "description", content: SITE_DESCRIPTION },
      { name: "robots", content: "index,follow" },
      { property: "og:title", content: SITE_TITLE },
      { property: "og:description", content: SITE_DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LandingPage,
});
