/**
 * Break-Glass Admin Recovery Script
 * Usage: bun scripts/grant-admin.ts <user-email>
 */

import { createClient } from "@supabase/supabase-js";

const email = process.argv[2]?.trim().toLowerCase();

if (!email || !email.includes("@")) {
  console.error("Usage: bun scripts/grant-admin.ts <email>");
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error(
    "Error: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.",
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function main() {
  console.log(`[Admin Recovery] Searching for user: ${email}...`);

  const { data: userData, error: userError } =
    await supabase.auth.admin.listUsers({
      perPage: 1000,
    });

  if (userError) {
    console.error(
      "Error fetching users from Supabase Auth:",
      userError.message,
    );
    process.exit(1);
  }

  const user = userData.users.find((u) => u.email?.toLowerCase() === email);

  if (!user) {
    console.error(
      `Error: No auth user found with email "${email}". Please onboard or sign up first.`,
    );
    process.exit(1);
  }

  console.log(`[Admin Recovery] Found user: ${user.id} (${user.email})`);

  // Check existing roles
  const { data: existingRoles, error: roleFetchError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);

  if (roleFetchError) {
    console.error("Error checking user roles:", roleFetchError.message);
    process.exit(1);
  }

  const hasHr = (existingRoles ?? []).some((r: any) => r.role === "hr_admin");

  if (hasHr) {
    console.log(
      `[Admin Recovery] User "${email}" already has the "hr_admin" role.`,
    );
  } else {
    // Delete any existing role and grant hr_admin
    await supabase.from("user_roles").delete().eq("user_id", user.id);
    const { error: insertError } = await supabase
      .from("user_roles")
      .insert({ user_id: user.id, role: "hr_admin" });

    if (insertError) {
      console.error("Error assigning hr_admin role:", insertError.message);
      process.exit(1);
    }
    console.log(`[Admin Recovery] Granted "hr_admin" role to ${email}.`);
  }

  // Ensure linked employee record is active
  const { data: employee, error: empError } = await supabase
    .from("employees")
    .select("id, active, name")
    .eq("user_id", user.id)
    .maybeSingle();

  if (empError) {
    console.warn("Warning fetching employee profile:", empError.message);
  } else if (employee) {
    if (!employee.active) {
      console.log(
        `[Admin Recovery] Reactivating employee record for ${employee.name}...`,
      );
      await supabase
        .from("employees")
        .update({ active: true, exit_date: null })
        .eq("id", employee.id);
      console.log(`[Admin Recovery] Employee record reactivated.`);
    } else {
      console.log(
        `[Admin Recovery] Employee record is active (${employee.name}).`,
      );
    }
  }

  console.log("\n SUCCESS: Admin access restored successfully.");
  console.log(`Log in as "${email}" to access HR Admin capabilities.`);
}

main().catch((err) => {
  console.error("Unexpected error:", err);
  process.exit(1);
});
