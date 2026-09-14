export type Role = "employee" | "team_lead" | "manager" | "hr_admin";

export const ROLE_LABEL: Record<Role, string> = {
  employee: "Employee",
  team_lead: "Team Lead",
  manager: "Manager",
  hr_admin: "HR / Admin",
};

export const ALL_ROLES: Role[] = ["employee", "team_lead", "manager", "hr_admin"];
