import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Attendance Tracker — Daily attendance and monthly reports" },
      {
        name: "description",
        content:
          "Mark daily attendance, track leaves and see a live spreadsheet-style monthly report for every team.",
      },
      { property: "og:title", content: "Attendance Tracker" },
      {
        property: "og:description",
        content:
          "Mark daily attendance and review colour-coded monthly reports across teams.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  beforeLoad: () => {
    throw redirect({ to: "/home" });
  },

  component: () => null,
});
