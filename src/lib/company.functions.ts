import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

async function requireHr(context: any) {
  const { supabase, userId } = context;
  const { data: roleRows, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  if (!roles.includes("hr_admin"))
    throw new Error("Only HR / Admin can configure company profile.");
}

export type CompanyProfile = {
  id: number;
  legal_name: string;
  brand_name: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  cin: string | null;
  gstin: string | null;
  pan: string | null;
  signatory_name: string | null;
  signatory_designation: string | null;
  logo_url: string | null;
  payslip_title: string;
  other_deductions_label: string;
  payslip_disclaimer: string | null;
  show_late_arrivals: boolean;
  show_comp_off: boolean;
  display_aliases: Record<string, string>;
  // F40 (decision D5): configurable optional-holiday claim quota, default 2.
  optional_holiday_quota: number;
  updated_at: string;
};

export const getCompanyProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // F3: this returns CIN/GSTIN/PAN and the full legal profile — HR-only.
    // (Previously any signed-in employee could read the company's tax IDs
    // through this endpoint; migration 0033's column revoke only protected
    // direct table reads, not this service-role-backed server function.)
    await requireHr(context);
    const db = await admin();
    const { data, error } = await db
      .from("company_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      // Seed fallback default
      return {
        id: 1,
        legal_name: "Acme Corporation",
        brand_name: null,
        address_line1: null,
        address_line2: null,
        city: null,
        state: null,
        pincode: null,
        cin: null,
        gstin: null,
        pan: null,
        signatory_name: null,
        signatory_designation: null,
        logo_url: null,
        payslip_title: "PAYSLIP",
        other_deductions_label: "Other deductions",
        payslip_disclaimer:
          "This is a computer-generated document and does not require a physical signature.",
        show_late_arrivals: true,
        show_comp_off: true,
        display_aliases: {},
        optional_holiday_quota: 2,
        updated_at: new Date().toISOString(),
      } as CompanyProfile;
    }
    return {
      ...data,
      display_aliases: (data.display_aliases as Record<string, string>) ?? {},
    } as CompanyProfile;
  });

export const saveCompanyProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Partial<CompanyProfile>) => {
    const legalName = String(input?.legal_name ?? "").trim();
    if (!legalName) throw new Error("Company Legal Name is required.");
    return {
      legal_name: legalName,
      brand_name: input.brand_name ? String(input.brand_name).trim() : null,
      address_line1: input.address_line1
        ? String(input.address_line1).trim()
        : null,
      address_line2: input.address_line2
        ? String(input.address_line2).trim()
        : null,
      city: input.city ? String(input.city).trim() : null,
      state: input.state ? String(input.state).trim() : null,
      pincode: input.pincode ? String(input.pincode).trim() : null,
      cin: input.cin ? String(input.cin).trim() : null,
      gstin: input.gstin ? String(input.gstin).trim() : null,
      pan: input.pan ? String(input.pan).trim() : null,
      signatory_name: input.signatory_name
        ? String(input.signatory_name).trim()
        : null,
      signatory_designation: input.signatory_designation
        ? String(input.signatory_designation).trim()
        : null,
      logo_url: input.logo_url ? String(input.logo_url).trim() : null,
      payslip_title: String(input.payslip_title || "PAYSLIP").trim(),
      other_deductions_label: String(
        input.other_deductions_label || "Other deductions",
      ).trim(),
      payslip_disclaimer: input.payslip_disclaimer
        ? String(input.payslip_disclaimer).trim()
        : null,
      show_late_arrivals: input.show_late_arrivals !== false,
      show_comp_off: input.show_comp_off !== false,
      display_aliases: input.display_aliases ?? {},
      optional_holiday_quota:
        input.optional_holiday_quota !== undefined &&
        input.optional_holiday_quota !== null
          ? Math.max(0, Math.round(Number(input.optional_holiday_quota)))
          : 2,
    };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const { error } = await db
      .from("company_profile")
      .upsert({ id: 1, ...data, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
