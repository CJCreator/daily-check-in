import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { AppShell } from "@/components/AppShell";
import { EmployeeProfileDetails } from "@/components/EmployeeProfileDetails";
import { QueryState } from "@/components/QueryState";
import { MyAssetsSection } from "@/features/assets/MyAssetsSection";
import { MyOnboardingSection } from "@/features/onboarding/components/MyOnboardingSection";
import { myProfile, type MyProfile } from "@/lib/profile.functions";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({
    meta: [
      { title: "My profile — CheckInDaily" },
      {
        name: "description",
        content:
          "Your employment details, account status and the people you report to — reporting manager, skip-level manager and HR contact.",
      },
      { property: "og:title", content: "My profile" },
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

function ProfilePage() {
  const fetchProfile = useServerFn(myProfile);
  const query = useQuery<MyProfile | null>({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
  });

  return (
    <AppShell title="My profile">
      <QueryState
        query={query}
        isEmpty={(d) => !d}
        empty={{
          heading: "No employee record linked",
          subtext:
            "Your sign-in isn't linked to an employee record yet. Ask your HR admin to check your account.",
        }}
      >
        {(data) =>
          data && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <EmployeeProfileDetails
                  showAskHr
                  data={{
                    name: data.name,
                    email: data.email,
                    employeeCode: data.employee_code,
                    phone: data.phone_number,
                    team: data.team_name,
                    joinDate: data.join_date,
                    exitDate: data.exit_date,
                    status: data.status,
                    active: data.active,
                    reportingManager: data.reporting_manager
                      ? { name: data.reporting_manager }
                      : null,
                    skipLevelManager: data.skip_level_manager
                      ? { name: data.skip_level_manager }
                      : null,
                    hrContact: data.hr_contact
                      ? { name: data.hr_contact }
                      : null,
                  }}
                />
              </div>
              <MyAssetsSection />
              <MyOnboardingSection />
            </div>
          )
        }
      </QueryState>
    </AppShell>
  );
}
