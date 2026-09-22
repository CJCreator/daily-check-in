import { createFileRoute } from "@tanstack/react-router";

import { HrWorkHoursDashboard } from "@/components/HrWorkHoursDashboard";

export const Route = createFileRoute("/_authenticated/work-hours")({
  head: () => ({
    meta: [
      { title: "Daily Hours & Breaks Dashboard — Attendance Tracker" },
      {
        name: "description",
        content:
          "HR dashboard showing each employee's daily hours, breaks and lunch, grouped by team and department.",
      },
      { property: "og:title", content: "Daily Hours & Breaks Dashboard" },
      {
        property: "og:description",
        content:
          "Track daily hours, breaks and lunch grouped by department and team.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HrWorkHoursDashboard,
});
