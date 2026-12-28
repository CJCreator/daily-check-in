import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Building2, FileText, Mail, Shield, Sliders } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CompanyProfileTab } from "@/features/settings/CompanyProfileTab";
import { DisplayAliasesTab } from "@/features/settings/DisplayAliasesTab";
import { EmailTemplatesTab } from "@/features/settings/EmailTemplatesTab";
import { PayslipTemplateTab } from "@/features/settings/PayslipTemplateTab";
import {
  isProfileTabDirty,
  PROFILE_TAB_FIELDS,
  PROFILE_TAB_LABEL,
  type ProfileTab,
} from "@/features/settings/profile-tabs";
import { TabSaveBar } from "@/features/settings/TabSaveBar";
import { useCompanyLogo } from "@/features/settings/useCompanyLogo";
import {
  getCompanyProfile,
  saveCompanyProfile,
  type CompanyProfile,
} from "@/lib/company.functions";
import { useUnsavedChangesWarning } from "@/hooks/useUnsavedChangesWarning";
import { toastError } from "@/lib/friendly-error";
import { isHrAdmin, meQuery } from "@/lib/data";
import { queryKeys } from "@/lib/queryKeys";

export const Route = createFileRoute("/_authenticated/settings_/organization")({
  head: () => ({
    meta: [
      { title: "Organization settings — CheckInDaily" },
      {
        name: "description",
        content:
          "Configure company profile, letterhead, payslip options, display aliases and notification templates.",
      },
      { property: "og:title", content: "Organization settings" },
      {
        property: "og:description",
        content:
          "Maintain legal entity details, payslip formatting, and organization policies.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: OrganizationSettingsPage,
});

function OrganizationSettingsPage() {
  const queryClient = useQueryClient();
  const { data: me, isPending: meLoading } = useQuery(meQuery);
  const isHr = isHrAdmin(me?.roles ?? []);

  // Server functions
  const fetchProfile = useServerFn(getCompanyProfile);
  const mutateProfile = useServerFn(saveCompanyProfile);

  // Queries
  const profileQ = useQuery({
    queryKey: ["company-profile"],
    queryFn: () => fetchProfile(),
  });
  const profile = profileQ.data;

  // Profile Draft state
  const [profileDraft, setProfileDraft] = useState<CompanyProfile | null>(null);

  useEffect(() => {
    if (profile) {
      if (!profileDraft) {
        setProfileDraft(profile);
      } else if (
        profile.logo_url !== profileDraft.logo_url ||
        profile.logo_pdf_url !== profileDraft.logo_pdf_url
      ) {
        setProfileDraft((prev) =>
          prev
            ? {
                ...prev,
                logo_url: profile.logo_url,
                logo_pdf_url: profile.logo_pdf_url,
              }
            : null,
        );
      }
    }
  }, [profile, profileDraft]);

  const logo = useCompanyLogo(setProfileDraft);

  // Warn before leaving with any tab unsaved; clears once saved (draft matches saved).
  const anyDirty = (
    ["profile", "payslip", "aliases"] as const satisfies readonly ProfileTab[]
  ).some((tab) => isProfileTabDirty(tab, profile, profileDraft));
  useUnsavedChangesWarning(anyDirty);

  // Each tab saves only its own fields, merged onto the last saved profile.
  const saveProfileMutation = useMutation({
    mutationFn: async (tab: ProfileTab) => {
      if (!profile || !profileDraft) return tab;
      const merged = { ...profile } as Record<string, unknown>;
      for (const key of PROFILE_TAB_FIELDS[tab]) {
        merged[key] = profileDraft[key];
      }
      await mutateProfile({ data: merged as CompanyProfile });
      return tab;
    },
    onSuccess: (tab) => {
      queryClient.invalidateQueries({ queryKey: ["company-profile"] });
      // FE-13: the header reads the canonical company profile key.
      queryClient.invalidateQueries({ queryKey: queryKeys.companyProfile() });
      toast.success(PROFILE_TAB_LABEL[tab].success);
    },
    onError: (e: unknown, tab) =>
      toastError(e, `${PROFILE_TAB_LABEL[tab].name} could not be saved.`),
  });

  if (meLoading) {
    return (
      <AppShell title="Organization settings">
        <p className="text-sm text-muted-foreground" role="status">
          Loading...
        </p>
      </AppShell>
    );
  }

  if (!isHr) {
    return (
      <AppShell title="Organization settings">
        <p className="text-sm text-muted-foreground">
          Only HR / Admin can configure organization settings.
        </p>
      </AppShell>
    );
  }

  const tabSaveBar = (tab: ProfileTab) => (
    <TabSaveBar
      tab={tab}
      dirty={isProfileTabDirty(tab, profile, profileDraft)}
      pending={saveProfileMutation.isPending}
      onSave={() => saveProfileMutation.mutate(tab)}
    />
  );

  return (
    <AppShell title="Organization settings">
      <QueryState
        query={profileQ}
        loadingMessage="Loading organization profile..."
      >
        {() =>
          !profileDraft ? (
            <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
              Loading organization profile...
            </div>
          ) : (
            <div className="space-y-6">
              <Tabs defaultValue="profile" className="space-y-6">
                <div className="sticky top-(--header-height) z-20 bg-background/95 backdrop-blur py-1">
                  <TabsList className="grid w-full grid-cols-2 md:grid-cols-4 h-auto p-1 bg-muted/60">
                    <TabsTrigger
                      value="profile"
                      className="text-xs py-2 gap-1.5"
                    >
                      <Building2 className="size-3.5" />
                      Company Profile
                    </TabsTrigger>
                    <TabsTrigger
                      value="payslip"
                      className="text-xs py-2 gap-1.5"
                    >
                      <FileText className="size-3.5" />
                      Payslip Template
                    </TabsTrigger>
                    <TabsTrigger
                      value="aliases"
                      className="text-xs py-2 gap-1.5"
                    >
                      <Sliders className="size-3.5" />
                      Display Aliases
                    </TabsTrigger>
                    <TabsTrigger
                      value="templates"
                      className="text-xs py-2 gap-1.5"
                    >
                      <Mail className="size-3.5" />
                      Email Templates
                    </TabsTrigger>
                  </TabsList>
                </div>

                <TabsContent value="profile" className="space-y-6">
                  <CompanyProfileTab
                    profileDraft={profileDraft}
                    setProfileDraft={setProfileDraft}
                    isHr={isHr}
                    logo={logo}
                  />
                  {tabSaveBar("profile")}
                </TabsContent>

                <TabsContent value="payslip" className="space-y-6">
                  <PayslipTemplateTab
                    profileDraft={profileDraft}
                    setProfileDraft={setProfileDraft}
                  />
                  {tabSaveBar("payslip")}
                </TabsContent>

                <TabsContent value="aliases" className="space-y-6">
                  <DisplayAliasesTab
                    profileDraft={profileDraft}
                    setProfileDraft={setProfileDraft}
                  />
                  {tabSaveBar("aliases")}
                </TabsContent>

                <TabsContent value="templates" className="space-y-6">
                  <EmailTemplatesTab />
                </TabsContent>
              </Tabs>

              {/* Global Compliance & Financial Standard Banner */}
              <div className="rounded-md border border-border/80 bg-muted/40 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Shield className="size-4 text-success-text shrink-0" />
                  <span>
                    <strong>Fixed Domestic Currency:</strong> Indian Rupee (INR
                    ₹) • <strong>Operational Timezone:</strong> Asia/Kolkata
                    (IST)
                  </span>
                </div>
                <div className="text-xs">
                  Supports PF, ESI and PT calculations.
                </div>
              </div>
            </div>
          )
        }
      </QueryState>
    </AppShell>
  );
}
