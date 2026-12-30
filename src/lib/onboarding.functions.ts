import { GENDERS } from "@/lib/bulk-employees";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sanitizeRedirectUrl } from "@/lib/security";

const ROLES = ["employee", "team_lead", "manager", "hr_admin"] as const;
type Role = (typeof ROLES)[number];

type OnboardInput = {
  name: string;
  email: string;
  role: Role;
  teamId: string | null;
  redirectTo: string;
  joinDate: string;
  phoneNumber?: string | null;
  employeeCode?: string | null;
  reportingManagerId?: string | null;
  skipLevelManagerId?: string | null;
  hrContactId?: string | null;
  locationId?: string | null;
  baseSalary?: number | null;
  salaryEffectiveDate?: string | null;
  taxRegime?: "new" | "old" | null;
  gender?: string | null;
};

function validate(input: OnboardInput): OnboardInput {
  const name = String(input?.name ?? "").trim();
  const email = String(input?.email ?? "")
    .trim()
    .toLowerCase();
  const role = input?.role;
  const teamId = input?.teamId ? String(input.teamId) : null;
  const redirectTo = sanitizeRedirectUrl(String(input?.redirectTo ?? ""));

  if (!name || name.length > 100) throw new Error("A name is required.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new Error("A valid email is required.");
  if (!ROLES.includes(role)) throw new Error("Pick a valid role.");

  // The join date is its own required field, never the salary date.
  const joinDate = String(input?.joinDate ?? "").trim();
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(joinDate) ||
    Number.isNaN(Date.parse(joinDate))
  ) {
    throw new Error("A join date is required (YYYY-MM-DD).");
  }

  let baseSalary: number | null = null;
  if (
    input?.baseSalary !== undefined &&
    input?.baseSalary !== null &&
    (input?.baseSalary as unknown) !== ""
  ) {
    const parsed = Number(input.baseSalary);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 1_000_000_000) {
      throw new Error("Base salary must be a valid positive amount.");
    }
    baseSalary = parsed;
  }

  let salaryEffectiveDate: string | null = null;
  if (input?.salaryEffectiveDate) {
    const trimmed = String(input.salaryEffectiveDate).trim();
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(trimmed) ||
      Number.isNaN(Date.parse(trimmed))
    ) {
      throw new Error("Salary effective date must be in YYYY-MM-DD format.");
    }
    salaryEffectiveDate = trimmed;
  }

  let taxRegime: "new" | "old" | null = null;
  if (input?.taxRegime) {
    const tr = String(input.taxRegime).trim().toLowerCase();
    if (tr !== "new" && tr !== "old") {
      throw new Error("Tax regime must be either 'new' or 'old'.");
    }
    taxRegime = tr as "new" | "old";
  }

  const gender = String(input?.gender ?? "").toLowerCase() || null;
  if (gender && !(GENDERS as readonly string[]).includes(gender))
    throw new Error("Pick a gender from the list, or leave it blank.");

  return {
    gender,
    name,
    email,
    role,
    teamId,
    redirectTo,
    joinDate,
    phoneNumber: input?.phoneNumber ? String(input.phoneNumber).trim() : null,
    employeeCode: input?.employeeCode
      ? String(input.employeeCode).trim()
      : null,
    reportingManagerId: input?.reportingManagerId ?? null,
    skipLevelManagerId: input?.skipLevelManagerId ?? null,
    hrContactId: input?.hrContactId ?? null,
    locationId: input?.locationId ? String(input.locationId) : null,
    baseSalary,
    salaryEffectiveDate,
    taxRegime,
  };
}

export const onboardUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(validate)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const {
      loadScope,
      assertAllowed,
      sanitizeChainForScope,
      sanitizeCompensationForScope,
      createPendingAccountWithChecklist,
    } = await import("@/lib/onboarding.server");

    const scope = await loadScope(supabase, userId);
    assertAllowed(scope, data.role, data.teamId);
    const chain = sanitizeChainForScope(scope, data);
    const comp = sanitizeCompensationForScope(scope, data);

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const { employeeId, checklist } = await createPendingAccountWithChecklist(
      supabaseAdmin,
      {
        ...data,
        ...chain,
        ...comp,
        // Only HR places a new hire in a location; anyone else gets the default office.
        locationId: scope.isHr ? (data.locationId ?? null) : null,
        actorUserId: userId,
      },
    );

    return {
      ok: true as const,
      employeeId,
      checklistWarning: checklist.warning ?? null,
    };
  });
