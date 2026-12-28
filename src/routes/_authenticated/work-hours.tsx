import { createFileRoute } from "@tanstack/react-router";

import { HrWorkHoursDashboard } from "@/components/HrWorkHoursDashboard";

export const Route = createFileRoute("/_authenticated/work-hours")({
  head: () => ({
    meta: [
      { title: "Daily hours and breaks — CheckInDaily" },
      {
        name: "description",
        content:
          "HR dashboard showing each employee's daily hours, breaks and lunch, grouped by team and department.",
      },
    ],
  }),
  component: HrWorkHoursDashboard,
});
