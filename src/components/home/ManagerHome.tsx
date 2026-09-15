import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { ApprovalInbox } from "@/components/home/ApprovalInbox";
import { ChainIssues } from "@/components/home/ChainIssues";
import { HomeHero } from "@/components/home/HomeHero";
import { TodayStatus } from "@/components/home/TodayStatus";
import { managedTeamsQuery, meQuery, teamsQuery } from "@/lib/data";

export function ManagerHome() {
  const { data: me } = useQuery(meQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: managed = [] } = useQuery(managedTeamsQuery(me?.employee?.id));
  const [team, setTeam] = useState("all");

  const myTeams = teams.filter((t) => managed.includes(t.id));
  const scope = team === "all" ? managed : [team];

  return (
    <div className="space-y-4">
      <HomeHero />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Teams I cover</span>
        <select
          value={team}
          onChange={(e) => setTeam(e.target.value)}
          className="h-8 rounded-md border bg-background px-2 text-sm"
        >
          <option value="all">All my teams</option>
          {myTeams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <div className="ml-auto flex gap-3 text-xs">
          <Link to="/employees" className="text-muted-foreground hover:text-foreground">
            Employees &amp; Teams
          </Link>
          <Link to="/report" className="text-muted-foreground hover:text-foreground">
            Report
          </Link>
        </div>
      </div>

      <ApprovalInbox />
      <TodayStatus teamIds={scope} title="Today across my teams" />
      <ChainIssues />
    </div>
  );
}
