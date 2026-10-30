import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CompanyProfile } from "@/lib/company.functions";

export function DisplayAliasesTab({
  profileDraft,
  setProfileDraft,
}: {
  profileDraft: CompanyProfile;
  setProfileDraft: (next: CompanyProfile) => void;
}) {
  return (
    <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
      <div className="border-b pb-3">
        <h2 className="text-sm font-semibold text-foreground">
          Role &amp; Team Terminology
        </h2>
        <p className="text-xs text-muted-foreground">
          Customize the display labels for roles and organizational units across
          UI cards and tables.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="alias-lead">Team Lead Display Label</Label>
          <Input
            id="alias-lead"
            value={profileDraft.display_aliases?.["team_lead"] ?? ""}
            placeholder="Team Lead (e.g. Lead Engineer, Shift Supervisor)"
            onChange={(e) =>
              setProfileDraft({
                ...profileDraft,
                display_aliases: {
                  ...profileDraft.display_aliases,
                  team_lead: e.target.value,
                },
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="alias-mgr">Manager Display Label</Label>
          <Input
            id="alias-mgr"
            value={profileDraft.display_aliases?.["manager"] ?? ""}
            placeholder="Manager (e.g. Reporting Manager, Department Head)"
            onChange={(e) =>
              setProfileDraft({
                ...profileDraft,
                display_aliases: {
                  ...profileDraft.display_aliases,
                  manager: e.target.value,
                },
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="alias-hr">HR / Admin Display Label</Label>
          <Input
            id="alias-hr"
            value={profileDraft.display_aliases?.["hr_admin"] ?? ""}
            placeholder="HR / Admin (e.g. People Operations)"
            onChange={(e) =>
              setProfileDraft({
                ...profileDraft,
                display_aliases: {
                  ...profileDraft.display_aliases,
                  hr_admin: e.target.value,
                },
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="alias-team">Team Display Label</Label>
          <Input
            id="alias-team"
            value={profileDraft.display_aliases?.["team"] ?? ""}
            placeholder="Team (e.g. Department, Division, Unit)"
            onChange={(e) =>
              setProfileDraft({
                ...profileDraft,
                display_aliases: {
                  ...profileDraft.display_aliases,
                  team: e.target.value,
                },
              })
            }
          />
        </div>
      </div>
    </div>
  );
}
