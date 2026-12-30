import type { CompanyProfile } from "@/lib/company.functions";

export type ProfileTab = "profile" | "payslip" | "aliases";

export const PROFILE_TAB_FIELDS: Record<
  ProfileTab,
  readonly (keyof CompanyProfile)[]
> = {
  profile: [
    "legal_name",
    "brand_name",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "pincode",
    "cin",
    "gstin",
    "pan",
    "tan",
    "signatory_name",
    "signatory_designation",
  ],
  payslip: [
    "payslip_title",
    "other_deductions_label",
    "payslip_disclaimer",
    "show_late_arrivals",
    "show_comp_off",
    "optional_holiday_quota",
    "tax_verification_cutoff_date",
  ],
  aliases: ["display_aliases"],
};

export const PROFILE_TAB_LABEL: Record<
  ProfileTab,
  { name: string; save: string; success: string }
> = {
  profile: {
    name: "Company profile",
    save: "Save Company Profile",
    success: "Company profile saved",
  },
  payslip: {
    name: "Payslip template",
    save: "Save Payslip Template",
    success: "Payslip template saved",
  },
  aliases: {
    name: "Display aliases",
    save: "Save Display Aliases",
    success: "Display aliases saved",
  },
};

export function isProfileTabDirty(
  tab: ProfileTab,
  saved: CompanyProfile | undefined,
  draft: CompanyProfile | null,
): boolean {
  if (!saved || !draft) return false;
  return PROFILE_TAB_FIELDS[tab].some(
    (key) => JSON.stringify(saved[key]) !== JSON.stringify(draft[key]),
  );
}
