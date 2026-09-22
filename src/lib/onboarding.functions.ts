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
  phoneNumber?: string | null;
  employeeCode?: string | null;
  reportingManagerId?: string | null;
  skipLevelManagerId?: string | null;
  hrContactId?: string | null;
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

  return {
    name,
    email,
    role,
    teamId,
    redirectTo,
    phoneNumber: input?.phoneNumber ? String(input.phoneNumber).trim() : null,
    employeeCode: input?.employeeCode
      ? String(input.employeeCode).trim()
      : null,
    reportingManagerId: input?.reportingManagerId ?? null,
    skipLevelManagerId: input?.skipLevelManagerId ?? null,
    hrContactId: input?.hrContactId ?? null,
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
      createPendingAccount,
    } = await import("@/lib/onboarding.server");

    const scope = await loadScope(supabase, userId);
    assertAllowed(scope, data.role, data.teamId);
    const chain = sanitizeChainForScope(scope, data);

    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const employeeId = await createPendingAccount(supabaseAdmin, {
      ...data,
      ...chain,
    });

    return { ok: true as const, employeeId };
  });
