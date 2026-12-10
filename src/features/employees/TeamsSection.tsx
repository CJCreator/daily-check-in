import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Employee, Team } from "@/lib/data";

export function TeamsSection({
  teams,
  employees,
  teamName,
  setTeamName,
  teamDepartment,
  setTeamDepartment,
  updateTeamDepartment,
  setTeamLead,
  addTeam,
}: {
  teams: Team[];
  employees: Employee[];
  teamName: string;
  setTeamName: (s: string) => void;
  teamDepartment: string;
  setTeamDepartment: (s: string) => void;
  updateTeamDepartment: {
    mutate: (v: { teamId: string; department: string | null }) => void;
  };
  setTeamLead: {
    mutate: (v: { teamId: string; employeeId: string | null }) => void;
  };
  addTeam: {
    mutate: (v: { name: string; department?: string | null }) => void;
  };
}) {
  return (
    <>
      <h2 className="mt-8 text-base font-semibold tracking-tight">Teams</h2>
      <div className="mt-3 overflow-hidden rounded-md border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Team</th>
              <th className="px-3 py-2 text-left font-medium">Department</th>
              <th className="px-3 py-2 text-left font-medium">Lead</th>
            </tr>
          </thead>
          <tbody>
            {teams.map((team) => (
              <tr key={team.id} className="border-t">
                <td className="px-3 py-2 font-medium">{team.name}</td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`Department for ${team.name}`}
                    value={team.department ?? ""}
                    onChange={(e) =>
                      updateTeamDepartment.mutate({
                        teamId: team.id,
                        department: e.target.value || null,
                      })
                    }
                    className="h-8 rounded-md border bg-background px-2 text-xs max-md:h-11"
                  >
                    <option value="">Unassigned</option>
                    <option value="Engineering">Engineering</option>
                    <option value="Product & Design">Product & Design</option>
                    <option value="Human Resources">Human Resources</option>
                    <option value="Executive & Leadership">
                      Executive & Leadership
                    </option>
                    <option value="Operations & Administration">
                      Operations & Administration
                    </option>
                    <option value="General">General</option>
                  </select>
                </td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`Team lead for ${team.name}`}
                    value={team.lead_employee_id ?? ""}
                    onChange={(e) =>
                      setTeamLead.mutate({
                        teamId: team.id,
                        employeeId: e.target.value || null,
                      })
                    }
                    className="h-8 rounded-md border bg-background px-2 text-xs max-md:h-11"
                  >
                    <option value="">No lead</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Input
          value={teamName}
          onChange={(e) => setTeamName(e.target.value)}
          placeholder="New team name"
          aria-label="New team name"
          className="h-9 w-56"
          maxLength={60}
        />
        <select
          aria-label="Department for new team"
          value={teamDepartment}
          onChange={(e) => setTeamDepartment(e.target.value)}
          className="h-9 rounded-md border bg-background px-2 text-xs max-md:h-11"
        >
          <option value="">Select department (optional)</option>
          <option value="Engineering">Engineering</option>
          <option value="Product & Design">Product & Design</option>
          <option value="Human Resources">Human Resources</option>
          <option value="Executive & Leadership">Executive & Leadership</option>
          <option value="Operations & Administration">
            Operations & Administration
          </option>
          <option value="General">General</option>
        </select>
        <Button
          variant="outline"
          onClick={() =>
            addTeam.mutate({ name: teamName, department: teamDepartment })
          }
        >
          Add team
        </Button>
      </div>
    </>
  );
}
