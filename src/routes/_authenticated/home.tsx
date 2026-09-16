import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { EmployeeHome } from "@/components/home/EmployeeHome";
import { HrHome } from "@/components/home/HrHome";
import { ManagerHome } from "@/components/home/ManagerHome";
import { TeamLeadHome } from "@/components/home/TeamLeadHome";
import { meQuery } from "@/lib/data";
import { getHomeForRole } from "@/lib/nav";

export const Route = createFileRoute("/_authenticated/home")({
  head: () => ({
    meta: [
      { title: "Home — Attendance Tracker" },
      {
        name: "description",
        content:
          "Your day at a glance: attendance, leave requests, approvals and payroll, shaped by your role.",
      },
      { property: "og:title", content: "Home — Attendance Tracker" },
      {
        property: "og:description",
        content: "A role-specific home for attendance, approvals and payroll.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HomePage,
});

const TITLE: Record<string, string> = {
  employee: "My Day",
  team_lead: "Team Overview",
  manager: "Management Overview",
  hr_admin: "Operations Overview",
};

function HomePage() {
  const { data: me } = useQuery(meQuery);
  const kind = getHomeForRole(me?.roles ?? []);

  return (
    <AppShell wide={kind !== "employee"} title={TITLE[kind] ?? "Home"}>
      {kind === "hr_admin" && <HrHome />}
      {kind === "manager" && <ManagerHome />}
      {kind === "team_lead" && <TeamLeadHome />}
      {kind === "employee" && <EmployeeHome />}
    </AppShell>
  );
}
