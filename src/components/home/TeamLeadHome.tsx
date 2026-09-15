import { useQuery } from "@tanstack/react-query";

import { ApprovalInbox } from "@/components/home/ApprovalInbox";
import { HomeHero } from "@/components/home/HomeHero";
import { TodayStatus } from "@/components/home/TodayStatus";
import { meQuery, teamsQuery } from "@/lib/data";

export function TeamLeadHome() {
  const { data: me } = useQuery(meQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const myTeams = teams.filter((t) => t.lead_employee_id === me?.employee?.id).map((t) => t.id);

  return (
    <div className="space-y-4">
      <HomeHero />
      <ApprovalInbox />
      <TodayStatus teamIds={myTeams} title="My team today" />
    </div>
  );
}
