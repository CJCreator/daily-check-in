import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Badge } from "@/components/ui/badge";
import { MyAssetsSection } from "@/features/assets/MyAssetsSection";
import { MyOnboardingSection } from "@/features/onboarding/components/MyOnboardingSection";
import { myProfile, type MyProfile } from "@/lib/profile.functions";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({
    meta: [
      { title: "My Profile — CheckInDaily" },
      {
        name: "description",
        content:
          "Your employment details, account status and the people you report to — reporting manager, skip-level manager and HR contact.",
      },
      { property: "og:title", content: "My Profile" },
      {
        property: "og:description",
        content: "Your employment details and reporting line.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ProfilePage,
});

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 border-b px-4 py-3 last:border-b-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-right text-sm font-medium">{value || "—"}</span>
    </div>
  );
}

function ProfilePage() {
  const fetchProfile = useServerFn(myProfile);
  const query = useQuery<MyProfile | null>({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
  });

  return (
    <AppShell title="My Profile">
      <QueryState
        query={query}
        isEmpty={(d) => !d}
        empty={{
          heading: "No employee record linked",
          subtext:
            "Your sign-in isn't linked to an employee record yet. Ask HR to check your account.",
        }}
      >
        {(data) =>
          data && (
            <div className="grid gap-4 md:grid-cols-2">
              <section className="rounded-md border bg-card text-card-foreground">
                <header className="flex items-center justify-between border-b px-4 py-3">
                  <h2 className="text-sm font-semibold">Employment</h2>
                  <Badge
                    variant={
                      data.status === "pending" ? "outline" : "secondary"
                    }
                  >
                    {!data.active
                      ? "Offboarded"
                      : data.status === "pending"
                        ? "Pending first login"
                        : "Active"}
                  </Badge>
                </header>
                <Row label="Name" value={data.name} />
                <Row label="Email" value={data.email} />
                <Row label="Employee ID" value={data.employee_code} />
                <Row label="Phone" value={data.phone_number} />
                <Row label="Team" value={data.team_name} />
                <Row label="Joined" value={data.join_date} />
                {data.exit_date && (
                  <Row label="Exit date" value={data.exit_date} />
                )}
              </section>

              <section className="rounded-md border bg-card text-card-foreground">
                <header className="border-b px-4 py-3">
                  <h2 className="text-sm font-semibold">Who you report to</h2>
                </header>
                <Row label="Reporting manager" value={data.reporting_manager} />
                <Row
                  label="Skip-level manager"
                  value={data.skip_level_manager}
                />
                <Row label="HR contact" value={data.hr_contact} />
                <p className="px-4 py-3 text-xs text-muted-foreground">
                  These are the people who can approve your requests or step in
                  on your behalf. Ask HR to update them if anything looks wrong.
                </p>
              </section>
              <MyAssetsSection />
              <MyOnboardingSection />
            </div>
          )
        }
      </QueryState>
    </AppShell>
  );
}
