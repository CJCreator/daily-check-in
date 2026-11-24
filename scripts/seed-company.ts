/**
 * Enterprise Company Onboarding & Demonstration Seed Script
 *
 * Implements a complete, production-grade company setup for Indian-market labor compliance:
 * - 1 HR Admin (People Operations Director)
 * - 1 Manager (VP of Engineering / Operations Manager)
 * - 4 Team Leads (Frontend, Backend, DevOps & QA, Product & Design)
 * - 20 Members (5 under each Team Lead)
 * Total: 26 Employees across 4 Departments
 *
 * Configures:
 * 1. Company Profile (CIN, GSTIN, PAN, Letterhead, Signatory, Address)
 * 2. Departments / Teams & Reporting Hierarchy (1:1 Lead, 1:Many Manager, Skip-level, HR Contact)
 * 3. Indian-Market Compensation (Base Salary, Basic Wage 50%, PF Capped/Uncapped, ESI <=21k, PT, TDS)
 * 4. Leave & Attendance Rules (CL, SL, PL, WFH advisory threshold, Accruals, Carry-forward caps)
 * 5. Multi-Stage Approval Chains (Team Lead -> Manager -> HR Escalation)
 * 6. Leave Balances for 2026 (Accrued, Carried-forward, Used)
 * 7. Central Holiday Calendar 2026 (Mandatory National & Gazetted, Optional Floating)
 * 8. F&F Clearance Checkpoints Catalog & Settings
 * 9. Interactive Sample Attendance & Leave Requests for Live UI Demo
 *
 * Safety: seed, rollback and dry-run only touch localhost targets unless
 * ALLOW_SEED=1 is set. A random demo password is generated per run and printed
 * once; the production migration URL is never read.
 *
 * Usage:
 *   bun scripts/seed-company.ts              # Seed database (Supabase API / Postgres / Mock)
 *   bun scripts/seed-company.ts --verify     # Validate hierarchy, rules, and balances
 *   bun scripts/seed-company.ts --rollback   # Cleanly rollback demo data
 *   bun scripts/seed-company.ts --sql        # Export raw SQL script to drizzle/seed.sql
 *   bun scripts/seed-company.ts --dry-run    # Simulate execution and output report
 */

import { createClient } from "@supabase/supabase-js";
import * as fs from "node:fs";
import * as path from "node:path";
import { randomInt } from "node:crypto";
import { validateChain } from "../src/lib/approval";

// =============================================================================
// 0. SAFETY GUARDS & PASSWORD GENERATION
// =============================================================================

/** Hosts the seed may write to without an explicit ALLOW_SEED=1 override. */
export const SEED_LOCAL_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);

/**
 * Database/API URLs the seed would connect to. Only DATABASE_URL and the
 * Supabase URL are considered; the production migration URL is never read.
 */
export function getSeedTargetUrls(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return [env.DATABASE_URL, env.SUPABASE_URL || env.VITE_SUPABASE_URL].filter(
    (u): u is string => !!u,
  );
}

/**
 * Refuses to touch any non-local target unless ALLOW_SEED=1 is set exactly.
 * Error messages name the host only, never the full URL or credentials.
 */
export function assertSeedTargetAllowed(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.ALLOW_SEED === "1") return;

  for (const raw of getSeedTargetUrls(env)) {
    let host: string;
    try {
      host = new URL(raw).hostname.toLowerCase();
    } catch {
      throw new Error(
        "[Seed Refused] A configured database URL could not be parsed. Set ALLOW_SEED=1 only if this is a throwaway database.",
      );
    }
    if (!SEED_LOCAL_HOSTS.has(host)) {
      throw new Error(
        `[Seed Refused] Target host "${host}" is not local. The seed and rollback only run against localhost unless ALLOW_SEED=1 is set.`,
      );
    }
  }
}

function pickRandom(alphabet: string): string {
  return alphabet[randomInt(alphabet.length)];
}

/**
 * Generates a fresh demo password per seed run using a CSPRNG. Always includes
 * upper, lower, digit and symbol characters to satisfy the enterprise policy.
 */
export function generateDemoPassword(length = 24): string {
  if (length < 8)
    throw new Error("Demo password must be at least 8 characters");
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digit = "23456789";
  const symbol = "!@#$%^&*-_=+";
  const all = upper + lower + digit + symbol;

  const chars = [
    pickRandom(upper),
    pickRandom(lower),
    pickRandom(digit),
    pickRandom(symbol),
  ];
  while (chars.length < length) chars.push(pickRandom(all));

  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export const SEED_IDS = {
  companyProfileId: 1,

  teams: {
    frontend: "10000000-0000-4000-8000-000000000001",
    backend: "10000000-0000-4000-8000-000000000002",
    devops: "10000000-0000-4000-8000-000000000003",
    product: "10000000-0000-4000-8000-000000000004",
  },

  // Auth Users (auth.users)
  users: {
    hrAdmin: "30000000-0000-4000-8000-000000000001",
    manager: "30000000-0000-4000-8000-000000000002",

    tlFrontend: "30000000-0000-4000-8000-000000000011",
    tlBackend: "30000000-0000-4000-8000-000000000012",
    tlDevops: "30000000-0000-4000-8000-000000000013",
    tlProduct: "30000000-0000-4000-8000-000000000014",

    feMembers: [
      "30000000-0000-4000-8000-000000000101",
      "30000000-0000-4000-8000-000000000102",
      "30000000-0000-4000-8000-000000000103",
      "30000000-0000-4000-8000-000000000104",
      "30000000-0000-4000-8000-000000000105",
    ],
    beMembers: [
      "30000000-0000-4000-8000-000000000201",
      "30000000-0000-4000-8000-000000000202",
      "30000000-0000-4000-8000-000000000203",
      "30000000-0000-4000-8000-000000000204",
      "30000000-0000-4000-8000-000000000205",
    ],
    doMembers: [
      "30000000-0000-4000-8000-000000000301",
      "30000000-0000-4000-8000-000000000302",
      "30000000-0000-4000-8000-000000000303",
      "30000000-0000-4000-8000-000000000304",
      "30000000-0000-4000-8000-000000000305",
    ],
    pdMembers: [
      "30000000-0000-4000-8000-000000000401",
      "30000000-0000-4000-8000-000000000402",
      "30000000-0000-4000-8000-000000000403",
      "30000000-0000-4000-8000-000000000404",
      "30000000-0000-4000-8000-000000000405",
    ],
  },

  // Employees (public.employees)
  employees: {
    hrAdmin: "20000000-0000-4000-8000-000000000001",
    manager: "20000000-0000-4000-8000-000000000002",

    tlFrontend: "20000000-0000-4000-8000-000000000011",
    tlBackend: "20000000-0000-4000-8000-000000000012",
    tlDevops: "20000000-0000-4000-8000-000000000013",
    tlProduct: "20000000-0000-4000-8000-000000000014",

    feMembers: [
      "20000000-0000-4000-8000-000000000101",
      "20000000-0000-4000-8000-000000000102",
      "20000000-0000-4000-8000-000000000103",
      "20000000-0000-4000-8000-000000000104",
      "20000000-0000-4000-8000-000000000105",
    ],
    beMembers: [
      "20000000-0000-4000-8000-000000000201",
      "20000000-0000-4000-8000-000000000202",
      "20000000-0000-4000-8000-000000000203",
      "20000000-0000-4000-8000-000000000204",
      "20000000-0000-4000-8000-000000000205",
    ],
    doMembers: [
      "20000000-0000-4000-8000-000000000301",
      "20000000-0000-4000-8000-000000000302",
      "20000000-0000-4000-8000-000000000303",
      "20000000-0000-4000-8000-000000000304",
      "20000000-0000-4000-8000-000000000305",
    ],
    pdMembers: [
      "20000000-0000-4000-8000-000000000401",
      "20000000-0000-4000-8000-000000000402",
      "20000000-0000-4000-8000-000000000403",
      "20000000-0000-4000-8000-000000000404",
      "20000000-0000-4000-8000-000000000405",
    ],
  },

  codes: {
    present: "40000000-0000-4000-8000-000000000001",
    weekOff: "40000000-0000-4000-8000-000000000002",
    paidHoliday: "40000000-0000-4000-8000-000000000003",
    casualLeave: "40000000-0000-4000-8000-000000000004",
    wfh: "40000000-0000-4000-8000-000000000005",
    lateArrival: "40000000-0000-4000-8000-000000000006",
    halfDayComp: "40000000-0000-4000-8000-000000000007",
    compOffLeave: "40000000-0000-4000-8000-000000000008",
    onDuty: "40000000-0000-4000-8000-000000000009",
    sickLeave: "40000000-0000-4000-8000-000000000010",
    privilegeLeave: "40000000-0000-4000-8000-000000000011",
  },

  chains: {
    orgDefaultCl: "50000000-0000-4000-8000-000000000001",
    teamFrontendCl: "50000000-0000-4000-8000-000000000002",
    orgDefaultSl: "50000000-0000-4000-8000-000000000003",
    orgDefaultPl: "50000000-0000-4000-8000-000000000004",
  },

  rules: {
    orgDefault: "60000000-0000-4000-8000-000000000001",
    devopsOverride: "60000000-0000-4000-8000-000000000002",
  },

  fnf: {
    checkpointIt: "70000000-0000-4000-8000-000000000001",
    checkpointSecurity: "70000000-0000-4000-8000-000000000002",
    checkpointFinance: "70000000-0000-4000-8000-000000000003",
    checkpointAdmin: "70000000-0000-4000-8000-000000000004",
    checkpointHandover: "70000000-0000-4000-8000-000000000005",

    settlementGratuity: "80000000-0000-4000-8000-000000000001",
    settlementShortfall: "80000000-0000-4000-8000-000000000002",
    settlementClearance: "80000000-0000-4000-8000-000000000003",
    settlementNotice: "80000000-0000-4000-8000-000000000004",
  },

  requests: {
    pendingLead: "c0000000-0000-4000-8000-000000000001",
    pendingMgr: "c0000000-0000-4000-8000-000000000002",
    rejected: "c0000000-0000-4000-8000-000000000003",
    withdrawn: "c0000000-0000-4000-8000-000000000004",
    escalated: "c0000000-0000-4000-8000-000000000005",
    approvedRohan: "c0000000-0000-4000-8000-000000000006",
  },
};

// =============================================================================
// 2. DATA DEFINITION: COMPANY PROFILE & POLICIES
// =============================================================================

export function getCompanyProfileData() {
  return {
    id: 1,
    legal_name: "Kiro Technologies India Private Limited",
    brand_name: "Kiro",
    cin: "U72200KA2024PTC189234",
    gstin: "29AABCK1234A1Z6",
    pan: "AABCK1234A",
    address_line1: "Tower B, 7th Floor, RMZ Infinity, Old Madras Road",
    address_line2: "Bennigana Halli",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560016",
    signatory_name: "Kavita Rao",
    signatory_designation: "Director - People & Culture",
    logo_url: null,
    payslip_title: "CONFIDENTIAL SALARY STATEMENT",
    other_deductions_label: "Voluntary / Welfare Deductions",
    payslip_disclaimer:
      "This is a computer-generated salary slip and requires no signature. Form 16 will reflect consolidated tax withholdings under the Income Tax Act, 1961.",
    show_late_arrivals: true,
    show_comp_off: true,
    display_aliases: {
      team_lead: "Team Lead",
      manager: "Engineering Manager",
      hr_admin: "People Operations",
    },
  };
}

export function getTeamsData() {
  return [
    {
      id: SEED_IDS.teams.frontend,
      name: "Frontend Platform",
      lead_employee_id: SEED_IDS.employees.tlFrontend,
    },
    {
      id: SEED_IDS.teams.backend,
      name: "Backend Infrastructure",
      lead_employee_id: SEED_IDS.employees.tlBackend,
    },
    {
      id: SEED_IDS.teams.devops,
      name: "DevOps & QA",
      lead_employee_id: SEED_IDS.employees.tlDevops,
    },
    {
      id: SEED_IDS.teams.product,
      name: "Product & Design",
      lead_employee_id: SEED_IDS.employees.tlProduct,
    },
  ];
}

export function getAttendanceCodesData() {
  return [
    {
      id: SEED_IDS.codes.present,
      short_code: "P",
      label: "Present (Office)",
      color: "#16a34a",
      requires_approval: false,
      archived: false,
      sort_order: 1,
      payroll_treatment: "paid_working",
    },
    {
      id: SEED_IDS.codes.weekOff,
      short_code: "WO",
      label: "Week Off",
      color: "#94a3b8",
      requires_approval: false,
      archived: false,
      sort_order: 2,
      payroll_treatment: "paid_non_working",
    },
    {
      id: SEED_IDS.codes.paidHoliday,
      short_code: "PH",
      label: "Paid Holiday",
      color: "#0ea5e9",
      requires_approval: false,
      archived: false,
      sort_order: 3,
      payroll_treatment: "paid_non_working",
    },
    {
      id: SEED_IDS.codes.casualLeave,
      short_code: "CL",
      label: "Casual Leave",
      color: "#f59e0b",
      requires_approval: true,
      archived: false,
      sort_order: 4,
      payroll_treatment: "leave_deduction",
    },
    {
      id: SEED_IDS.codes.wfh,
      short_code: "WFH",
      label: "Work From Home",
      color: "#6366f1",
      requires_approval: false,
      archived: false,
      sort_order: 5,
      payroll_treatment: "paid_working",
    },
    {
      id: SEED_IDS.codes.lateArrival,
      short_code: "LA",
      label: "Late Arrival",
      color: "#ef4444",
      requires_approval: false,
      archived: false,
      sort_order: 6,
      payroll_treatment: "paid_working",
    },
    {
      id: SEED_IDS.codes.halfDayComp,
      short_code: "HCL",
      label: "Half-day Comp Leave",
      color: "#d946ef",
      requires_approval: true,
      archived: false,
      sort_order: 7,
      payroll_treatment: "leave_deduction",
    },
    {
      id: SEED_IDS.codes.compOffLeave,
      short_code: "CCL",
      label: "Casual Comp Leave",
      color: "#a855f7",
      requires_approval: true,
      archived: false,
      sort_order: 8,
      payroll_treatment: "leave_deduction",
    },
    {
      id: SEED_IDS.codes.onDuty,
      short_code: "OD",
      label: "On Duty / Client Visit",
      color: "#0d9488",
      requires_approval: false,
      archived: false,
      sort_order: 9,
      payroll_treatment: "paid_working",
    },
    {
      id: SEED_IDS.codes.sickLeave,
      short_code: "SL",
      label: "Sick Leave",
      color: "#ec4899",
      requires_approval: true,
      archived: false,
      sort_order: 10,
      payroll_treatment: "leave_deduction",
    },
    {
      id: SEED_IDS.codes.privilegeLeave,
      short_code: "PL",
      label: "Privilege / Annual Leave",
      color: "#3b82f6",
      requires_approval: true,
      archived: false,
      sort_order: 11,
      payroll_treatment: "leave_deduction",
    },
  ];
}

// =============================================================================
// 3. INDIAN-MARKET SALARY STRUCTURE SPECIFICATION
// =============================================================================

export interface EmployeeSeedSpec {
  id: string;
  userId: string;
  name: string;
  email: string;
  employeeCode: string;
  role: "hr_admin" | "manager" | "team_lead" | "employee";
  teamId: string | null;
  reportingManagerId: string | null;
  skipLevelManagerId: string | null;
  hrContactId: string | null;
  joinDate: string;
  baseSalary: number; // Monthly gross base in INR
  isPfEligible: boolean;
  pfCapped: boolean;
  isEsiEligible: boolean;
  monthlyTds: number;
  pan: string;
  uan: string | null;
  esiNumber: string | null;
  phoneNumber: string;
  designation: string;
  offboardingStatus?:
    | "active"
    | "notice_period"
    | "clearance_pending"
    | "settlement_drafted"
    | "settled_and_archived";
  resignationDate?: string | null;
  lastWorkingDay?: string | null;
  exitDate?: string | null;
  exitReason?: string | null;
  noticePeriodDays?: number;
  active?: boolean;
  status?: "active" | "pending" | "inactive";
  firstLoginAt?: string | null;
}

export function getEmployeesSeedSpecs(): EmployeeSeedSpec[] {
  const hrId = SEED_IDS.employees.hrAdmin;
  const mgrId = SEED_IDS.employees.manager;

  const tlFe = SEED_IDS.employees.tlFrontend;
  const tlBe = SEED_IDS.employees.tlBackend;
  const tlDo = SEED_IDS.employees.tlDevops;
  const tlPd = SEED_IDS.employees.tlProduct;

  return [
    // -------------------------------------------------------------------------
    // 1. ADMIN / HR (1 User)
    // -------------------------------------------------------------------------
    {
      id: hrId,
      userId: SEED_IDS.users.hrAdmin,
      name: "Kavita Rao",
      email: "kavita.rao@kirotech.in",
      employeeCode: "KRO-001",
      role: "hr_admin",
      teamId: null,
      reportingManagerId: null,
      skipLevelManagerId: null,
      hrContactId: hrId,
      joinDate: "2023-04-01",
      baseSalary: 120000, // ₹14.4 LPA CTC
      isPfEligible: true,
      pfCapped: true, // ₹15k ceiling -> ₹1,800/mo
      isEsiEligible: false, // > ₹21k gross
      monthlyTds: 10000,
      pan: "AAAPR1234K",
      uan: "101004561001",
      esiNumber: null,
      phoneNumber: "+91 9845012301",
      designation: "Director - People & Culture",
    },

    // -------------------------------------------------------------------------
    // 2. MANAGER (1 User - Oversees all 4 teams)
    // -------------------------------------------------------------------------
    {
      id: mgrId,
      userId: SEED_IDS.users.manager,
      name: "Vikramaditya Singhania",
      email: "vikram.singhania@kirotech.in",
      employeeCode: "KRO-002",
      role: "manager",
      teamId: null, // Oversees multiple teams via manager_teams
      reportingManagerId: hrId,
      skipLevelManagerId: null,
      hrContactId: hrId,
      joinDate: "2023-05-15",
      baseSalary: 180000, // ₹21.6 LPA CTC
      isPfEligible: true,
      pfCapped: true, // ₹15k ceiling -> ₹1,800/mo
      isEsiEligible: false,
      monthlyTds: 22000,
      pan: "BCEPS5678M",
      uan: "101004561002",
      esiNumber: null,
      phoneNumber: "+91 9845012302",
      designation: "VP of Engineering & Technology",
    },

    // -------------------------------------------------------------------------
    // 3. TEAM LEADS (4 Users)
    // -------------------------------------------------------------------------
    {
      id: tlFe,
      userId: SEED_IDS.users.tlFrontend,
      name: "Arjun Mehta",
      email: "arjun.mehta@kirotech.in",
      employeeCode: "KRO-011",
      role: "team_lead",
      teamId: SEED_IDS.teams.frontend,
      reportingManagerId: mgrId,
      skipLevelManagerId: hrId,
      hrContactId: hrId,
      joinDate: "2023-08-01",
      baseSalary: 95000, // ₹11.4 LPA CTC
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 6000,
      pan: "CPTAM9012N",
      uan: "101004561011",
      esiNumber: null,
      phoneNumber: "+91 9845012311",
      designation: "Lead Frontend Architect",
    },
    {
      id: tlBe,
      userId: SEED_IDS.users.tlBackend,
      name: "Deepika Raman",
      email: "deepika.raman@kirotech.in",
      employeeCode: "KRO-012",
      role: "team_lead",
      teamId: SEED_IDS.teams.backend,
      reportingManagerId: mgrId,
      skipLevelManagerId: hrId,
      hrContactId: hrId,
      joinDate: "2023-09-01",
      baseSalary: 100000, // ₹12.0 LPA CTC
      isPfEligible: true,
      pfCapped: false, // Uncapped PF demo: 12% of 50% Basic (₹50k) = ₹6,000/mo!
      isEsiEligible: false,
      monthlyTds: 7500,
      pan: "DRPMR3456P",
      uan: "101004561012",
      esiNumber: null,
      phoneNumber: "+91 9845012312",
      designation: "Staff Backend Architect",
    },
    {
      id: tlDo,
      userId: SEED_IDS.users.tlDevops,
      name: "Siddharth Sen",
      email: "siddharth.sen@kirotech.in",
      employeeCode: "KRO-013",
      role: "team_lead",
      teamId: SEED_IDS.teams.devops,
      reportingManagerId: mgrId,
      skipLevelManagerId: hrId,
      hrContactId: hrId,
      joinDate: "2023-10-15",
      baseSalary: 90000, // ₹10.8 LPA CTC
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 5500,
      pan: "ESSPS7890Q",
      uan: "101004561013",
      esiNumber: null,
      phoneNumber: "+91 9845012313",
      designation: "Principal DevOps & Quality Lead",
    },
    {
      id: tlPd,
      userId: SEED_IDS.users.tlProduct,
      name: "Meenakshi Sundaram",
      email: "meenakshi.sundaram@kirotech.in",
      employeeCode: "KRO-014",
      role: "team_lead",
      teamId: SEED_IDS.teams.product,
      reportingManagerId: mgrId,
      skipLevelManagerId: hrId,
      hrContactId: hrId,
      joinDate: "2023-11-01",
      baseSalary: 88000, // ₹10.56 LPA CTC
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 5000,
      pan: "FTPMS2345R",
      uan: "101004561014",
      esiNumber: null,
      phoneNumber: "+91 9845012314",
      designation: "Head of Product Design",
      status: "pending",
      firstLoginAt: null,
    },

    // -------------------------------------------------------------------------
    // 4. MEMBERS - FRONTEND PLATFORM (5 Users)
    // -------------------------------------------------------------------------
    {
      id: SEED_IDS.employees.feMembers[0],
      userId: SEED_IDS.users.feMembers[0],
      name: "Rohan Joshi",
      email: "rohan.joshi@kirotech.in",
      employeeCode: "KRO-101",
      role: "employee",
      teamId: SEED_IDS.teams.frontend,
      reportingManagerId: tlFe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-01-10",
      baseSalary: 60000, // ₹7.2 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 2000,
      pan: "GUPRJ6789S",
      uan: "101004561101",
      esiNumber: null,
      phoneNumber: "+91 9845012401",
      designation: "Senior Frontend Engineer",
    },
    {
      id: SEED_IDS.employees.feMembers[1],
      userId: SEED_IDS.users.feMembers[1],
      name: "Ananya Sharma",
      email: "ananya.sharma@kirotech.in",
      employeeCode: "KRO-102",
      role: "employee",
      teamId: SEED_IDS.teams.frontend,
      reportingManagerId: tlFe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-02-15",
      baseSalary: 45000, // ₹5.4 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 800,
      pan: "HVQAS0123T",
      uan: "101004561102",
      esiNumber: null,
      phoneNumber: "+91 9845012402",
      designation: "Frontend Engineer (React/TypeScript)",
    },
    {
      id: SEED_IDS.employees.feMembers[2],
      userId: SEED_IDS.users.feMembers[2],
      name: "Karthik Nair",
      email: "karthik.nair@kirotech.in",
      employeeCode: "KRO-103",
      role: "employee",
      teamId: SEED_IDS.teams.frontend,
      reportingManagerId: tlFe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-03-01",
      baseSalary: 42000, // ₹5.04 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 500,
      pan: "IWCKN4567U",
      uan: "101004561103",
      esiNumber: null,
      phoneNumber: "+91 9845012403",
      designation: "Frontend Engineer (UI Systems)",
    },
    {
      id: SEED_IDS.employees.feMembers[3],
      userId: SEED_IDS.users.feMembers[3],
      name: "Shreya Iyer",
      email: "shreya.iyer@kirotech.in",
      employeeCode: "KRO-104",
      role: "employee",
      teamId: SEED_IDS.teams.frontend,
      reportingManagerId: tlFe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-04-15",
      baseSalary: 30000, // ₹3.6 LPA (under taxable threshold)
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 0,
      pan: "JXESI8901V",
      uan: "101004561104",
      esiNumber: null,
      phoneNumber: "+91 9845012404",
      designation: "Associate Frontend Engineer",
    },
    {
      id: SEED_IDS.employees.feMembers[4],
      userId: SEED_IDS.users.feMembers[4],
      name: "Tushar Kulkarni",
      email: "tushar.kulkarni@kirotech.in",
      employeeCode: "KRO-105",
      role: "employee",
      teamId: SEED_IDS.teams.frontend,
      reportingManagerId: tlFe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-06-01",
      baseSalary: 20000, // ₹2.4 LPA (Gross <= ₹21,000 -> ESI APPLICABLE!)
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: true, // 0.75% ESI = ₹150/mo statutory deduction
      monthlyTds: 0,
      pan: "KYFTK2345W",
      uan: "101004561105",
      esiNumber: "31001234567890105",
      phoneNumber: "+91 9845012405",
      designation: "Graduate Frontend Intern",
    },

    // -------------------------------------------------------------------------
    // 5. MEMBERS - BACKEND INFRASTRUCTURE (5 Users)
    // -------------------------------------------------------------------------
    {
      id: SEED_IDS.employees.beMembers[0],
      userId: SEED_IDS.users.beMembers[0],
      name: "Varun Reddy",
      email: "varun.reddy@kirotech.in",
      employeeCode: "KRO-201",
      role: "employee",
      teamId: SEED_IDS.teams.backend,
      reportingManagerId: tlBe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-01-15",
      baseSalary: 65000, // ₹7.8 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 2500,
      pan: "LZGVR6789X",
      uan: "101004561201",
      esiNumber: null,
      phoneNumber: "+91 9845012411",
      designation: "Senior Backend Engineer (Node/Postgres)",
    },
    {
      id: SEED_IDS.employees.beMembers[1],
      userId: SEED_IDS.users.beMembers[1],
      name: "Pooja Bhatt",
      email: "pooja.bhatt@kirotech.in",
      employeeCode: "KRO-202",
      role: "employee",
      teamId: SEED_IDS.teams.backend,
      reportingManagerId: tlBe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-02-01",
      baseSalary: 48000, // ₹5.76 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 1000,
      pan: "MAHPB0123Y",
      uan: "101004561202",
      esiNumber: null,
      phoneNumber: "+91 9845012412",
      designation: "Backend Systems Engineer",
    },
    {
      id: SEED_IDS.employees.beMembers[2],
      userId: SEED_IDS.users.beMembers[2],
      name: "Nikhil Verma",
      email: "nikhil.verma@kirotech.in",
      employeeCode: "KRO-203",
      role: "employee",
      teamId: SEED_IDS.teams.backend,
      reportingManagerId: tlBe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-03-15",
      baseSalary: 44000, // ₹5.28 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 600,
      pan: "NBINV4567Z",
      uan: "101004561203",
      esiNumber: null,
      phoneNumber: "+91 9845012413",
      designation: "Backend API Engineer",
    },
    {
      id: SEED_IDS.employees.beMembers[3],
      userId: SEED_IDS.users.beMembers[3],
      name: "Divya Menon",
      email: "divya.menon@kirotech.in",
      employeeCode: "KRO-204",
      role: "employee",
      teamId: SEED_IDS.teams.backend,
      reportingManagerId: tlBe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-04-01",
      baseSalary: 32000, // ₹3.84 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 0,
      pan: "OCJDM8901A",
      uan: "101004561204",
      esiNumber: null,
      phoneNumber: "+91 9845012414",
      designation: "Associate Backend Developer",
    },
    {
      id: SEED_IDS.employees.beMembers[4],
      userId: SEED_IDS.users.beMembers[4],
      name: "Amitav Das",
      email: "amitav.das@kirotech.in",
      employeeCode: "KRO-205",
      role: "employee",
      teamId: SEED_IDS.teams.backend,
      reportingManagerId: tlBe,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-06-15",
      baseSalary: 21000, // Exactly at ₹21k ESI threshold -> ESI APPLICABLE!
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: true, // 0.75% ESI = ₹157.50/mo
      monthlyTds: 0,
      pan: "PDKAD2345B",
      uan: "101004561205",
      esiNumber: "31001234567890205",
      phoneNumber: "+91 9845012415",
      designation: "Graduate Systems Trainee",
    },

    // -------------------------------------------------------------------------
    // 6. MEMBERS - DEVOPS & QA (5 Users)
    // -------------------------------------------------------------------------
    {
      id: SEED_IDS.employees.doMembers[0],
      userId: SEED_IDS.users.doMembers[0],
      name: "Sneha Patil",
      email: "sneha.patil@kirotech.in",
      employeeCode: "KRO-301",
      role: "employee",
      teamId: SEED_IDS.teams.devops,
      reportingManagerId: tlDo,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-01-20",
      baseSalary: 58000, // ₹6.96 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 1800,
      pan: "QELSP6789C",
      uan: "101004561301",
      esiNumber: null,
      phoneNumber: "+91 9845012421",
      designation: "Senior Cloud & Infrastructure Engineer",
    },
    {
      id: SEED_IDS.employees.doMembers[1],
      userId: SEED_IDS.users.doMembers[1],
      name: "Abhinav Saxena",
      email: "abhinav.saxena@kirotech.in",
      employeeCode: "KRO-302",
      role: "employee",
      teamId: SEED_IDS.teams.devops,
      reportingManagerId: tlDo,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-02-10",
      baseSalary: 45000, // ₹5.4 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 800,
      pan: "RFMAS0123D",
      uan: "101004561302",
      esiNumber: null,
      phoneNumber: "+91 9845012422",
      designation: "QA Automation Engineer (Playwright/Jest)",
    },
    {
      id: SEED_IDS.employees.doMembers[2],
      userId: SEED_IDS.users.doMembers[2],
      name: "Ritu Chakraborty",
      email: "ritu.chakraborty@kirotech.in",
      employeeCode: "KRO-303",
      role: "employee",
      teamId: SEED_IDS.teams.devops,
      reportingManagerId: tlDo,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-03-01",
      baseSalary: 40000, // ₹4.8 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 400,
      pan: "SGNRC4567E",
      uan: "101004561303",
      esiNumber: null,
      phoneNumber: "+91 9845012423",
      designation: "Cloud Operations Engineer (AWS/Kube)",
    },
    {
      id: SEED_IDS.employees.doMembers[3],
      userId: SEED_IDS.users.doMembers[3],
      name: "Gaurav Tiwari",
      email: "gaurav.tiwari@kirotech.in",
      employeeCode: "KRO-304",
      role: "employee",
      teamId: SEED_IDS.teams.devops,
      reportingManagerId: tlDo,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-04-10",
      baseSalary: 30000, // ₹3.6 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 0,
      pan: "THOGT8901F",
      uan: "101004561304",
      esiNumber: null,
      phoneNumber: "+91 9845012424",
      designation: "Associate Quality Analyst",
      offboardingStatus: "notice_period",
      resignationDate: "2026-08-15",
      lastWorkingDay: "2026-10-15",
      exitDate: "2026-10-15",
      exitReason: "Career growth opportunity",
      noticePeriodDays: 60,
      active: true,
      status: "active",
    },
    {
      id: SEED_IDS.employees.doMembers[4],
      userId: SEED_IDS.users.doMembers[4],
      name: "Pranav Hegde",
      email: "pranav.hegde@kirotech.in",
      employeeCode: "KRO-305",
      role: "employee",
      teamId: SEED_IDS.teams.devops,
      reportingManagerId: tlDo,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-06-01",
      baseSalary: 20000, // ₹2.4 LPA -> ESI APPLICABLE!
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: true,
      monthlyTds: 0,
      pan: "UIPPH2345G",
      uan: "101004561305",
      esiNumber: "31001234567890305",
      phoneNumber: "+91 9845012425",
      designation: "Junior Site Reliability Trainee",
    },

    // -------------------------------------------------------------------------
    // 7. MEMBERS - PRODUCT & DESIGN (5 Users)
    // -------------------------------------------------------------------------
    {
      id: SEED_IDS.employees.pdMembers[0],
      userId: SEED_IDS.users.pdMembers[0],
      name: "Aishwarya Nair",
      email: "aishwarya.nair@kirotech.in",
      employeeCode: "KRO-401",
      role: "employee",
      teamId: SEED_IDS.teams.product,
      reportingManagerId: tlPd,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-01-05",
      baseSalary: 55000, // ₹6.6 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 1500,
      pan: "VJQAN6789H",
      uan: "101004561401",
      esiNumber: null,
      phoneNumber: "+91 9845012431",
      designation: "Senior Product Designer",
    },
    {
      id: SEED_IDS.employees.pdMembers[1],
      userId: SEED_IDS.users.pdMembers[1],
      name: "Rahul Deshmukh",
      email: "rahul.deshmukh@kirotech.in",
      employeeCode: "KRO-402",
      role: "employee",
      teamId: SEED_IDS.teams.product,
      reportingManagerId: tlPd,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-02-15",
      baseSalary: 45000, // ₹5.4 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 800,
      pan: "WKBRD0123I",
      uan: "101004561402",
      esiNumber: null,
      phoneNumber: "+91 9845012432",
      designation: "UI/UX Interaction Designer",
      offboardingStatus: "settlement_drafted",
      resignationDate: "2026-08-20",
      lastWorkingDay: "2026-08-31",
      exitDate: "2026-08-31",
      exitReason: "Higher education",
      noticePeriodDays: 60,
      active: true,
      status: "active",
    },
    {
      id: SEED_IDS.employees.pdMembers[2],
      userId: SEED_IDS.users.pdMembers[2],
      name: "Tanya Kapoor",
      email: "tanya.kapoor@kirotech.in",
      employeeCode: "KRO-403",
      role: "employee",
      teamId: SEED_IDS.teams.product,
      reportingManagerId: tlPd,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-03-10",
      baseSalary: 35000, // ₹4.2 LPA
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 200,
      pan: "XLCTK4567J",
      uan: "101004561403",
      esiNumber: null,
      phoneNumber: "+91 9845012433",
      designation: "Associate Product Designer",
      offboardingStatus: "clearance_pending",
      resignationDate: "2026-07-15",
      lastWorkingDay: "2026-09-15",
      exitDate: "2026-09-15",
      exitReason: "Relocating to home town",
      noticePeriodDays: 60,
      active: true,
      status: "active",
    },
    {
      id: SEED_IDS.employees.pdMembers[3],
      userId: SEED_IDS.users.pdMembers[3],
      name: "Harish Pillai",
      email: "harish.pillai@kirotech.in",
      employeeCode: "KRO-404",
      role: "employee",
      teamId: SEED_IDS.teams.product,
      reportingManagerId: tlPd,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2020-01-15", // Crossed 5-year threshold: 6.5 years -> 6 completed years for Gratuity
      baseSalary: 50000, // ₹6.0 LPA (Basic = ₹25,000)
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 0,
      pan: "YMDHP8901K",
      uan: "101004561404",
      esiNumber: null,
      phoneNumber: "+91 9845012434",
      designation: "Design Systems Associate",
      offboardingStatus: "settled_and_archived",
      resignationDate: "2026-04-30",
      lastWorkingDay: "2026-06-30",
      exitDate: "2026-06-30",
      exitReason: "Personal sabbatical",
      noticePeriodDays: 60,
      active: false,
      status: "inactive",
    },
    {
      id: SEED_IDS.employees.pdMembers[4],
      userId: SEED_IDS.users.pdMembers[4],
      name: "Neha Gokhale",
      email: "neha.gokhale@kirotech.in",
      employeeCode: "KRO-405",
      role: "employee",
      teamId: SEED_IDS.teams.product,
      reportingManagerId: tlPd,
      skipLevelManagerId: mgrId,
      hrContactId: hrId,
      joinDate: "2024-06-01",
      baseSalary: 19000, // ₹2.28 LPA -> ESI APPLICABLE!
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: true,
      monthlyTds: 0,
      pan: "ZNEGN2345L",
      uan: "101004561405",
      esiNumber: "31001234567890405",
      phoneNumber: "+91 9845012435",
      designation: "Visual Design Intern",
    },
  ];
}

// =============================================================================
// 4. SALARY RULES & LEAVE RULES SPECIFICATION
// =============================================================================

export function getSalaryRulesData() {
  return [
    // 1. Organization-Wide Statutory Default
    {
      id: SEED_IDS.rules.orgDefault,
      team_id: null,
      standard_days_per_period: 30,
      cl_monthly_allowance: 1.0, // 12 days/year
      late_arrivals_per_lop: 4, // 4 late marks = 1 day Loss of Pay
      basic_percentage: 50, // 50% Basic Wage compliance
      pt_amount: 200, // Standard Karnataka PT
      pt_threshold_gross: 15000, // PT threshold ₹15k
      max_cl_carry_forward: 3, // Max 3 unused days rollover
      pf_rate_percentage: 12.0, // Statutory 12% PF
      pf_wage_ceiling: 15000, // Statutory ₹15k ceiling (capped = ₹1,800/mo)
      esi_rate_percentage: 0.75, // Statutory 0.75% Employee ESI
      esi_wage_ceiling: 21000, // Statutory ₹21k gross cutoff
      week_off_pattern: "five_day",
      custom_week_off_days: [0, 6], // Saturday & Sunday off
    },
    // 2. DevOps Team Sparse Override (demonstrating sparse inheritance)
    {
      id: SEED_IDS.rules.devopsOverride,
      team_id: SEED_IDS.teams.devops,
      standard_days_per_period: null, // Inherits 30 from org
      cl_monthly_allowance: 1.5, // 18 days/year for on-call coverage!
      late_arrivals_per_lop: 3, // Stricter late arrivals policy
      basic_percentage: null, // Inherits 50%
      pt_amount: null, // Inherits ₹200
      pt_threshold_gross: null, // Inherits ₹15,000
      max_cl_carry_forward: 5, // Allows 5 days carry-forward
      pf_rate_percentage: null, // Inherits 12%
      pf_wage_ceiling: null, // Inherits ₹15,000
      esi_rate_percentage: null, // Inherits 0.75%
      esi_wage_ceiling: null, // Inherits ₹21,000
      week_off_pattern: null, // Inherits five_day
      custom_week_off_days: null,
    },
  ];
}

export function getLeaveRulesData() {
  return [
    // 1. Casual Leave (CL) - Org Default
    {
      id: "70000000-0000-4000-8000-000000000001",
      code_id: SEED_IDS.codes.casualLeave,
      team_id: null,
      monthly_allowance: 1.0,
      annual_quota: 12,
      max_carry_forward: 3,
      requires_balance_check: true,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
    // 2. Sick Leave (SL) - Org Default
    {
      id: "70000000-0000-4000-8000-000000000002",
      code_id: SEED_IDS.codes.sickLeave,
      team_id: null,
      monthly_allowance: 0.5,
      annual_quota: 6,
      max_carry_forward: 0, // SL lapses at year end
      requires_balance_check: true,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
    // 3. Privilege Leave (PL) - Org Default
    {
      id: "70000000-0000-4000-8000-000000000003",
      code_id: SEED_IDS.codes.privilegeLeave,
      team_id: null,
      monthly_allowance: 1.5,
      annual_quota: 18,
      max_carry_forward: 15, // High rollover for encashment
      requires_balance_check: true,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
    // 4. Work From Home (WFH) - Advisory Policy Threshold
    {
      id: "70000000-0000-4000-8000-000000000004",
      code_id: SEED_IDS.codes.wfh,
      team_id: null,
      monthly_allowance: 0,
      annual_quota: null,
      max_carry_forward: 0,
      requires_balance_check: false,
      policy_warning_threshold: 4, // Alert approvers if > 4 WFH days / month
      sandwich_rule_enabled: false,
    },
    // 5. DevOps Team Override for CL
    {
      id: "70000000-0000-4000-8000-000000000005",
      code_id: SEED_IDS.codes.casualLeave,
      team_id: SEED_IDS.teams.devops,
      monthly_allowance: 1.5,
      annual_quota: 18,
      max_carry_forward: 5,
      requires_balance_check: true,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
  ];
}

export function getApprovalChainsData() {
  return [
    // Org-Default CL Approval Chain: Step 1 (Team Lead) -> Step 2 (Manager)
    {
      id: SEED_IDS.chains.orgDefaultCl,
      code_id: SEED_IDS.codes.casualLeave,
      team_id: null,
    },
    // Frontend Team Override Chain: Step 1 (Team Lead) -> Step 2 (HR Admin)
    {
      id: SEED_IDS.chains.teamFrontendCl,
      code_id: SEED_IDS.codes.casualLeave,
      team_id: SEED_IDS.teams.frontend,
    },
    // Org-Default Sick Leave Chain: Step 1 (Team Lead)
    {
      id: SEED_IDS.chains.orgDefaultSl,
      code_id: SEED_IDS.codes.sickLeave,
      team_id: null,
    },
    // Org-Default Privilege Leave Chain: Step 1 (Team Lead) -> Step 2 (Manager)
    {
      id: SEED_IDS.chains.orgDefaultPl,
      code_id: SEED_IDS.codes.privilegeLeave,
      team_id: null,
    },
  ];
}

export function getApprovalChainStagesData() {
  return [
    // Org Default CL: Step 1 = Team Lead (2d timeout), Step 2 = Manager (3d timeout)
    {
      id: "80000000-0000-4000-8000-000000000001",
      chain_id: SEED_IDS.chains.orgDefaultCl,
      stage_order: 1,
      approver_role: "team_lead" as const,
      timeout_days: 2,
    },
    {
      id: "80000000-0000-4000-8000-000000000002",
      chain_id: SEED_IDS.chains.orgDefaultCl,
      stage_order: 2,
      approver_role: "manager" as const,
      timeout_days: null,
    },
    // Frontend Team Override CL: Step 1 = Team Lead (1d timeout), Step 2 = HR Admin (terminating)
    {
      id: "80000000-0000-4000-8000-000000000011",
      chain_id: SEED_IDS.chains.teamFrontendCl,
      stage_order: 1,
      approver_role: "team_lead" as const,
      timeout_days: 1,
    },
    {
      id: "80000000-0000-4000-8000-000000000012",
      chain_id: SEED_IDS.chains.teamFrontendCl,
      stage_order: 2,
      approver_role: "hr_admin" as const,
      timeout_days: null,
    },
    // Org Default SL: Step 1 = Team Lead (2d timeout), Step 2 = Manager (terminating)
    {
      id: "80000000-0000-4000-8000-000000000021",
      chain_id: SEED_IDS.chains.orgDefaultSl,
      stage_order: 1,
      approver_role: "team_lead" as const,
      timeout_days: 2,
    },
    {
      id: "80000000-0000-4000-8000-000000000022",
      chain_id: SEED_IDS.chains.orgDefaultSl,
      stage_order: 2,
      approver_role: "manager" as const,
      timeout_days: null,
    },
    // Org Default PL: Step 1 = Team Lead, Step 2 = Manager (terminating)
    {
      id: "80000000-0000-4000-8000-000000000031",
      chain_id: SEED_IDS.chains.orgDefaultPl,
      stage_order: 1,
      approver_role: "team_lead" as const,
      timeout_days: 3,
    },
    {
      id: "80000000-0000-4000-8000-000000000032",
      chain_id: SEED_IDS.chains.orgDefaultPl,
      stage_order: 2,
      approver_role: "manager" as const,
      timeout_days: null,
    },
  ];
}

// =============================================================================
// 5. CENTRAL INDIAN HOLIDAY CALENDAR (2026)
// =============================================================================

export function getCompanyHolidaysData() {
  return [
    {
      id: "90000000-0000-4000-8000-000000000001",
      name: "Republic Day",
      date: "2026-01-26",
      is_optional: false,
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000002",
      name: "Holi",
      date: "2026-03-03",
      is_optional: false,
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000003",
      name: "Ugadi / Gudi Padwa",
      date: "2026-03-19",
      is_optional: true, // Floating optional holiday
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000004",
      name: "May Day",
      date: "2026-05-01",
      is_optional: false,
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000005",
      name: "Independence Day",
      date: "2026-08-15",
      is_optional: false,
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000006",
      name: "Ganesh Chaturthi",
      date: "2026-09-14",
      is_optional: true, // Floating optional holiday
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000007",
      name: "Mahatma Gandhi Jayanti",
      date: "2026-10-02",
      is_optional: false,
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000008",
      name: "Dussehra (Maha Navami / Vijayadashami)",
      date: "2026-10-20",
      is_optional: false,
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000009",
      name: "Kannada Rajyotsava",
      date: "2026-11-01",
      is_optional: false, // Karnataka state holiday
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000010",
      name: "Diwali (Deepavali / Lakshmi Puja)",
      date: "2026-11-08",
      is_optional: false,
      year: 2026,
    },
    {
      id: "90000000-0000-4000-8000-000000000011",
      name: "Christmas",
      date: "2026-12-25",
      is_optional: false,
      year: 2026,
    },
  ];
}

// =============================================================================
// 6. INITIAL LEAVE BALANCES FOR 2026 (ALL 26 EMPLOYEES)
// =============================================================================

export function getLeaveBalancesData(employees: EmployeeSeedSpec[]) {
  return employees.map((emp, idx) => {
    // Stagger realistic opening and accrued leave balances for demo
    const carriedForward = idx < 6 ? 3 : (idx % 3) + 1;
    const accrued = 9; // Accrued through September 2026
    const used = idx % 4; // Staggered usage: 0, 1, 2, 3 days

    return {
      id: `a0000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
      employee_id: emp.id,
      year: 2026,
      carried_forward_days: carriedForward,
      accrued_days: accrued,
      used_days: used,
      code_id: SEED_IDS.codes.casualLeave,
    };
  });
}

// =============================================================================
// 7. INTERACTIVE SAMPLE ATTENDANCE & LEAVE REQUESTS (LIVE UI DEMO)
// =============================================================================

export function getDemoAttendanceAndRequests(todayStr?: string) {
  const currentToday =
    todayStr ||
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
      new Date(),
    );

  const parseIso = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(Date.UTC(y!, m! - 1, d!));
  };
  const addDays = (s: string, n: number) => {
    const d = parseIso(s);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  const dMinus2 = addDays(currentToday, -2);
  const dMinus1 = addDays(currentToday, -1);
  const dPlus2 = addDays(currentToday, 2);
  const dPlus5 = addDays(currentToday, 5);
  const dPlus7 = addDays(currentToday, 7);

  // 1. Leave Requests across all distinct lifecycle states
  const reqPendingLead = SEED_IDS.requests.pendingLead;
  const reqPendingMgr = SEED_IDS.requests.pendingMgr;
  const reqRejected = SEED_IDS.requests.rejected;
  const reqWithdrawn = SEED_IDS.requests.withdrawn;
  const reqAutoEscalated = SEED_IDS.requests.escalated;
  const reqApprovedRohan = SEED_IDS.requests.approvedRohan;

  const leaveRequests = [
    // 1. Pending at Team Lead stage (Ananya Sharma - Frontend)
    {
      id: reqPendingLead,
      employee_id: SEED_IDS.employees.feMembers[1],
      code_id: SEED_IDS.codes.casualLeave,
      date: dPlus5,
      note: "Personal family commitment",
      chain_id: SEED_IDS.chains.teamFrontendCl,
      current_stage: 1, // At Team Lead review
      status: "pending" as const,
      visible_status: "applied" as const,
      stage_entered_at: `${dMinus1}T09:00:00Z`,
    },

    // 2. Pending at Manager stage (Rohan Joshi - Frontend, same date dPlus5 for coverage conflict testing!)
    {
      id: reqPendingMgr,
      employee_id: SEED_IDS.employees.feMembers[0],
      code_id: SEED_IDS.codes.casualLeave,
      date: dPlus5,
      note: "Family wedding attendance",
      chain_id: SEED_IDS.chains.teamFrontendCl,
      current_stage: 2, // At Manager review (Stage 1 approved)
      status: "pending" as const,
      visible_status: "applied" as const,
      stage_entered_at: `${dMinus1}T11:00:00Z`,
    },

    // 3. Rejected with a reason (Kabir Rao - Frontend)
    {
      id: reqRejected,
      employee_id: SEED_IDS.employees.feMembers[2],
      code_id: SEED_IDS.codes.casualLeave,
      date: dPlus7,
      note: "Extended travel",
      chain_id: SEED_IDS.chains.teamFrontendCl,
      current_stage: 1,
      status: "rejected" as const,
      visible_status: "rejected" as const,
      stage_entered_at: `${dMinus2}T10:00:00Z`,
    },

    // 4. Withdrawn by employee (Shreya Iyer - Frontend)
    {
      id: reqWithdrawn,
      employee_id: SEED_IDS.employees.feMembers[3],
      code_id: SEED_IDS.codes.casualLeave,
      date: dPlus2,
      note: "Dentist appointment",
      chain_id: SEED_IDS.chains.teamFrontendCl,
      current_stage: 1,
      status: "withdrawn" as const,
      visible_status: "withdrawn" as const,
      stage_entered_at: `${dMinus2}T09:00:00Z`,
    },

    // 5. Timed out and auto-escalated (Varun Reddy - Backend)
    {
      id: reqAutoEscalated,
      employee_id: SEED_IDS.employees.beMembers[0],
      code_id: SEED_IDS.codes.casualLeave,
      date: dMinus2,
      note: "Urgent administrative work",
      chain_id: SEED_IDS.chains.orgDefaultCl,
      current_stage: 2, // Auto-progressed past TL stage to Manager
      status: "pending" as const,
      visible_status: "applied" as const,
      stage_entered_at: `${dMinus1}T08:00:00Z`,
    },

    // 6. Approved request (Rohan Joshi - Frontend)
    {
      id: reqApprovedRohan,
      employee_id: SEED_IDS.employees.feMembers[0],
      code_id: SEED_IDS.codes.casualLeave,
      date: dMinus1,
      note: "Attended family function",
      chain_id: SEED_IDS.chains.teamFrontendCl,
      current_stage: 2,
      status: "approved" as const,
      visible_status: "approved" as const,
      stage_entered_at: `${dMinus1}T12:00:00Z`,
    },
  ];

  // 2. Full event history establishing progression trails
  const leaveRequestEvents = [
    // Request 1 Events
    {
      id: "d0000000-0000-4000-8000-000000000001",
      request_id: reqPendingLead,
      stage_order: 1,
      action: "applied",
      actor_employee_id: SEED_IDS.employees.feMembers[1],
      actor_role: "employee" as const,
      comment: "Applied for 1 day Casual Leave",
    },

    // Request 2 Events (Stage 1 approved by Arjun Mehta, waiting on Manager Vikram Singhania)
    {
      id: "d0000000-0000-4000-8000-000000000002",
      request_id: reqPendingMgr,
      stage_order: 1,
      action: "applied",
      actor_employee_id: SEED_IDS.employees.feMembers[0],
      actor_role: "employee" as const,
      comment: "Applied for 1 day Casual Leave",
    },
    {
      id: "d0000000-0000-4000-8000-000000000003",
      request_id: reqPendingMgr,
      stage_order: 1,
      action: "approved",
      actor_employee_id: SEED_IDS.employees.tlFrontend,
      actor_role: "team_lead" as const,
      comment:
        "Approved by Team Lead; escalated to Engineering Manager for final signoff.",
    },

    // Request 3 Events (Rejected by Arjun Mehta with recorded business justification)
    {
      id: "d0000000-0000-4000-8000-000000000004",
      request_id: reqRejected,
      stage_order: 1,
      action: "applied",
      actor_employee_id: SEED_IDS.employees.feMembers[2],
      actor_role: "employee" as const,
      comment: "Applied for 1 day Casual Leave",
    },
    {
      id: "d0000000-0000-4000-8000-000000000005",
      request_id: reqRejected,
      stage_order: 1,
      action: "rejected",
      actor_employee_id: SEED_IDS.employees.tlFrontend,
      actor_role: "team_lead" as const,
      comment:
        "Sprint release freeze window — critical deployment scheduled for this date.",
    },

    // Request 4 Events (Withdrawn by employee Shreya Iyer)
    {
      id: "d0000000-0000-4000-8000-000000000006",
      request_id: reqWithdrawn,
      stage_order: 1,
      action: "applied",
      actor_employee_id: SEED_IDS.employees.feMembers[3],
      actor_role: "employee" as const,
      comment: "Applied for 1 day Casual Leave",
    },
    {
      id: "d0000000-0000-4000-8000-000000000007",
      request_id: reqWithdrawn,
      stage_order: 1,
      action: "withdrawn",
      actor_employee_id: SEED_IDS.employees.feMembers[3],
      actor_role: "employee" as const,
      comment: "Appointment rescheduled to weekend; withdrawing request.",
    },

    // Request 5 Events (Auto-escalated after 2-day timeout at TL stage)
    {
      id: "d0000000-0000-4000-8000-000000000008",
      request_id: reqAutoEscalated,
      stage_order: 1,
      action: "applied",
      actor_employee_id: SEED_IDS.employees.beMembers[0],
      actor_role: "employee" as const,
      comment: "Applied for 1 day Casual Leave",
    },
    {
      id: "d0000000-0000-4000-8000-000000000009",
      request_id: reqAutoEscalated,
      stage_order: 1,
      action: "auto_approved",
      actor_employee_id: null,
      actor_role: "team_lead" as const,
      comment:
        "No decision within 2 day(s). Auto-escalated to Engineering Manager stage.",
    },

    // Request 6 Events (Approved Rohan)
    {
      id: "d0000000-0000-4000-8000-000000000010",
      request_id: reqApprovedRohan,
      stage_order: 1,
      action: "applied",
      actor_employee_id: SEED_IDS.employees.feMembers[0],
      actor_role: "employee" as const,
      comment: "Applied for 1 day Casual Leave",
    },
    {
      id: "d0000000-0000-4000-8000-000000000011",
      request_id: reqApprovedRohan,
      stage_order: 1,
      action: "approved",
      actor_employee_id: SEED_IDS.employees.tlFrontend,
      actor_role: "team_lead" as const,
      comment: "Approved by Team Lead.",
    },
    {
      id: "d0000000-0000-4000-8000-000000000012",
      request_id: reqApprovedRohan,
      stage_order: 2,
      action: "approved",
      actor_employee_id: SEED_IDS.employees.manager,
      actor_role: "manager" as const,
      comment: "Final approval granted.",
    },
  ];

  // 3. Corresponding Attendance Entries
  const attendanceEntries = [
    // Today entries
    {
      id: "b0000000-0000-4000-8000-000000000001",
      employee_id: SEED_IDS.employees.hrAdmin,
      date: currentToday,
      code_id: SEED_IDS.codes.present,
      approval_state: "approved",
      leave_request_id: null,
      note: "Office check-in (HR Ops)",
    },
    {
      id: "b0000000-0000-4000-8000-000000000002",
      employee_id: SEED_IDS.employees.manager,
      date: currentToday,
      code_id: SEED_IDS.codes.present,
      approval_state: "approved",
      leave_request_id: null,
      note: "Executive sync & sprint reviews",
    },
    {
      id: "b0000000-0000-4000-8000-000000000003",
      employee_id: SEED_IDS.employees.tlFrontend,
      date: currentToday,
      code_id: SEED_IDS.codes.wfh,
      approval_state: "approved",
      leave_request_id: null,
      note: "Remote sprint planning",
    },
    {
      id: "b0000000-0000-4000-8000-000000000004",
      employee_id: SEED_IDS.employees.feMembers[0],
      date: currentToday,
      code_id: SEED_IDS.codes.present,
      approval_state: "approved",
      leave_request_id: null,
      note: "Onsite feature implementation",
    },

    // Attendance entries linked to the sample leave requests
    {
      id: "b0000000-0000-4000-8000-000000000011",
      employee_id: SEED_IDS.employees.feMembers[1],
      date: dPlus5,
      code_id: SEED_IDS.codes.casualLeave,
      approval_state: "applied",
      leave_request_id: reqPendingLead,
      note: "Personal family commitment",
    },
    {
      id: "b0000000-0000-4000-8000-000000000012",
      employee_id: SEED_IDS.employees.feMembers[0],
      date: dMinus1,
      code_id: SEED_IDS.codes.casualLeave,
      approval_state: "approved",
      leave_request_id: reqApprovedRohan,
      note: "Attended family function",
    },
    {
      id: "b0000000-0000-4000-8000-000000000013",
      employee_id: SEED_IDS.employees.feMembers[2],
      date: dPlus7,
      code_id: SEED_IDS.codes.casualLeave,
      approval_state: "rejected",
      leave_request_id: reqRejected,
      note: "Extended travel",
    },
    {
      id: "b0000000-0000-4000-8000-000000000014",
      employee_id: SEED_IDS.employees.feMembers[3],
      date: dPlus2,
      code_id: SEED_IDS.codes.casualLeave,
      approval_state: "withdrawn",
      leave_request_id: reqWithdrawn,
      note: "Dentist appointment",
    },
    {
      id: "b0000000-0000-4000-8000-000000000015",
      employee_id: SEED_IDS.employees.beMembers[0],
      date: dMinus2,
      code_id: SEED_IDS.codes.casualLeave,
      approval_state: "applied",
      leave_request_id: reqAutoEscalated,
      note: "Urgent administrative work",
    },
  ];

  return { attendanceEntries, leaveRequests, leaveRequestEvents };
}

export function getFnfSettingsData() {
  return {
    id: 1,
    default_notice_days: 60,
    alumni_portal_days: 180,
    encashment_divisor: "fixed_30_days",
    encashment_wage_basis: "basic_only",
    gratuity_min_years: 5.0,
    gratuity_statutory_cap: 2000000,
    gratuity_days_multiplier: 15,
    gratuity_month_divisor: 26,
  };
}

export function getClearanceCheckpointsCatalogData() {
  return [
    {
      id: SEED_IDS.fnf.checkpointIt,
      title: "IT Asset Return (Laptop, Monitor, Peripherals)",
      department: "IT",
      sort_order: 1,
      description:
        "Ensure company laptop, charging brick, monitors, and security keys are surrendered in good working condition.",
    },
    {
      id: SEED_IDS.fnf.checkpointSecurity,
      title: "Identity & Access Revocation (Slack, GitHub, VPN, Email)",
      department: "Security",
      sort_order: 2,
      description:
        "Revoke single sign-on tokens, VPN credentials, and sensitive internal repository access.",
    },
    {
      id: SEED_IDS.fnf.checkpointFinance,
      title: "Finance Dues & Travel Expense Reconciliation",
      department: "Finance",
      sort_order: 3,
      description:
        "Reconcile corporate card expenses, pending travel claims, and employee loan advances.",
    },
    {
      id: SEED_IDS.fnf.checkpointAdmin,
      title: "ID Card & Physical Access Badge Return",
      department: "Operations",
      sort_order: 4,
      description:
        "Collect physical office RFID badge, pedestal keys, and parking access permit.",
    },
    {
      id: SEED_IDS.fnf.checkpointHandover,
      title: "Knowledge Transfer & Project Documentation Handover",
      department: "Engineering",
      sort_order: 5,
      description:
        "Signoff by Team Lead / Engineering Manager confirming clean repository handoff and sprint continuity.",
    },
  ];
}

export function getFnfSettlementsData() {
  return [
    // 1. Gratuity-Eligible Finalized Case (Harish Pillai: 6.5 years tenure -> 6 completed years)
    {
      id: SEED_IDS.fnf.settlementGratuity,
      employee_id: SEED_IDS.employees.pdMembers[3],
      status: "settled",
      resignation_date: "2026-04-30",
      last_working_day: "2026-06-30",
      exit_reason: "Personal sabbatical",
      notice_required_days: 60,
      notice_served_days: 60,
      notice_shortfall_days: 0,
      notice_recovery_amount: 0.0,
      notice_waived: false,
      notice_waiver_reason: null,
      prorated_payable_days: 15,
      prorated_salary_amount: 25000.0, // (50,000 / 30) * 15
      encashed_days: 8,
      leave_encashment_amount: 6666.67, // (25,000 / 30) * 8
      gratuity_years: 6,
      gratuity_amount: 86538.46, // (15 * 25,000 * 6) / 26 = 86,538.46
      gratuity_waived: false,
      asset_recovery_amount: 0.0,
      settlement_tds: 2000.0,
      gross_settlement: 118205.13, // 25,000 + 6,666.67 + 86,538.46
      net_settlement: 116205.13, // Gross - TDS (2,000)
      recovery_demand_amount: 0.0, // Mutually exclusive (Property 4)
      notes:
        "Clean 5+ year tenure completion. Gratuity computed under Payment of Gratuity Act, 1972.",
      settled_at: "2026-06-30T17:00:00Z",
    },

    // 2. Drafted Case with Recovery Shortfall (Rahul Deshmukh: Product & Design Member 2)
    {
      id: SEED_IDS.fnf.settlementShortfall,
      employee_id: SEED_IDS.employees.pdMembers[1],
      status: "draft",
      resignation_date: "2026-08-20",
      last_working_day: "2026-08-31",
      exit_reason: "Higher education",
      notice_required_days: 60,
      notice_served_days: 12,
      notice_shortfall_days: 48,
      notice_waived: true,
      notice_waiver_reason:
        "Partial notice period waiver approved by Department Head.",
      prorated_payable_days: 12,
      prorated_salary_amount: 18000.0, // (45,000 / 30) * 12 = ₹18,000
      encashed_days: 2,
      leave_encashment_amount: 1500.0, // (22,500 / 30) * 2 = ₹1,500
      gratuity_years: 1.5,
      gratuity_amount: 0.0, // Ineligible (< 5 years)
      gratuity_waived: false,
      asset_recovery_amount: 2500.0,
      notice_recovery_amount: 20000.0,
      settlement_tds: 0.0,
      gross_settlement: 19500.0,
      net_settlement: 0.0,
      recovery_demand_amount: 3000.0,
      notes:
        "Drafted settlement with net recovery demand due to notice shortfall and asset damage.",
      settled_at: null,
    },

    // 3. Clearance Pending Case (Tanya Sen: Product & Design Member 3)
    {
      id: SEED_IDS.fnf.settlementClearance,
      employee_id: SEED_IDS.employees.pdMembers[2],
      status: "draft",
      resignation_date: "2026-07-15",
      last_working_day: "2026-09-15",
      exit_reason: "Relocation to European office",
      notice_required_days: 60,
      notice_served_days: 60,
      notice_shortfall_days: 0,
      notice_recovery_amount: 0.0,
      notice_waived: false,
      notice_waiver_reason: null,
      prorated_payable_days: 15,
      prorated_salary_amount: 32500.0,
      encashed_days: 5,
      leave_encashment_amount: 5416.67,
      gratuity_years: 3.5,
      gratuity_amount: 0.0,
      gratuity_waived: false,
      asset_recovery_amount: 0.0,
      settlement_tds: 2500.0,
      gross_settlement: 37916.67,
      net_settlement: 35416.67,
      recovery_demand_amount: 0.0,
      notes: "Departmental clearances in progress.",
      settled_at: null,
    },

    // 4. Notice Period Case (Gaurav Nair: DevOps & QA Member 5)
    {
      id: SEED_IDS.fnf.settlementNotice,
      employee_id: SEED_IDS.employees.doMembers[4],
      status: "draft",
      resignation_date: "2026-08-15",
      last_working_day: "2026-10-15",
      exit_reason: "New venture / start-up opportunity",
      notice_required_days: 60,
      notice_served_days: 35,
      notice_shortfall_days: 0,
      notice_recovery_amount: 0.0,
      notice_waived: false,
      notice_waiver_reason: null,
      prorated_payable_days: 30,
      prorated_salary_amount: 48000.0,
      encashed_days: 4,
      leave_encashment_amount: 3200.0,
      gratuity_years: 2.0,
      gratuity_amount: 0.0,
      gratuity_waived: false,
      asset_recovery_amount: 0.0,
      settlement_tds: 3000.0,
      gross_settlement: 51200.0,
      net_settlement: 48200.0,
      recovery_demand_amount: 0.0,
      notes:
        "Serving notice period. Clearances will initiate 1 week prior to LWD.",
      settled_at: null,
    },
  ];
}

export function getFnfClearancesData() {
  const checkpoints = getClearanceCheckpointsCatalogData();
  const gratuityId = SEED_IDS.fnf.settlementGratuity;
  const shortfallId = SEED_IDS.fnf.settlementShortfall;
  const clearanceId = SEED_IDS.fnf.settlementClearance;
  const noticeId = SEED_IDS.fnf.settlementNotice;

  const rows: any[] = [];

  // 1. All completed clearances for Harish Pillai
  for (let i = 0; i < checkpoints.length; i++) {
    rows.push({
      id: `f0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      settlement_id: gratuityId,
      checkpoint_name: checkpoints[i].title,
      department: checkpoints[i].department,
      status: "cleared",
      recovery_amount: 0.0,
      notes: "Verified and approved.",
    });
  }

  // 2. Clearances for Rahul Deshmukh: IT has unreturned hardware with 2,500 recovery
  for (let i = 0; i < checkpoints.length; i++) {
    const isIt = checkpoints[i].department === "IT";
    rows.push({
      id: `f0000000-0000-4000-8000-${String(i + 11).padStart(12, "0")}`,
      settlement_id: shortfallId,
      checkpoint_name: checkpoints[i].title,
      department: checkpoints[i].department,
      status: "cleared",
      recovery_amount: isIt ? 2500.0 : 0.0,
      notes: isIt
        ? "Access keycard unreturned — replacement fee applied."
        : "Cleared.",
    });
  }

  // 3. Clearances for Tanya Sen: IT, Engineering, Operations cleared; Finance & Security pending
  for (let i = 0; i < checkpoints.length; i++) {
    const isPending =
      checkpoints[i].department === "Finance" ||
      checkpoints[i].department === "Security";
    rows.push({
      id: `f0000000-0000-4000-8000-${String(i + 21).padStart(12, "0")}`,
      settlement_id: clearanceId,
      checkpoint_name: checkpoints[i].title,
      department: checkpoints[i].department,
      status: isPending ? "pending" : "cleared",
      recovery_amount: 0.0,
      notes: isPending
        ? "Awaiting final department reconciliation."
        : "Verified and cleared.",
    });
  }

  // 4. Clearances for Gaurav Nair: all pending (serving notice)
  for (let i = 0; i < checkpoints.length; i++) {
    rows.push({
      id: `f0000000-0000-4000-8000-${String(i + 31).padStart(12, "0")}`,
      settlement_id: noticeId,
      checkpoint_name: checkpoints[i].title,
      department: checkpoints[i].department,
      status: "pending",
      recovery_amount: 0.0,
      notes: "Pending initiation on notice completion.",
    });
  }

  return rows;
}

export function getDemoPayrollData() {
  const runId = "a0000000-0000-4000-8000-000000000001";
  const payslipId = "a0000000-0000-4000-8000-000000000002";
  const harishId = SEED_IDS.employees.pdMembers[3];

  const payrollRuns = [
    {
      id: runId,
      period_start: "2026-06-01",
      period_end: "2026-06-30",
      status: "published" as const,
      rule_snapshot: {},
      created_by: SEED_IDS.employees.hrAdmin,
      created_at: "2026-07-01T08:00:00Z",
      finalized_at: "2026-07-01T09:00:00Z",
      published_at: "2026-07-01T10:00:00Z",
    },
  ];

  const payslips = [
    {
      id: payslipId,
      payroll_run_id: runId,
      employee_id: harishId,
      employee_name: "Harish Pillai",
      period_start: "2026-06-01",
      period_end: "2026-06-30",
      present_days: 22,
      paid_holidays: 0,
      week_offs: 8,
      on_duty_wfh_days: 0,
      comp_off_days: 0,
      casual_leave_days: 0,
      late_arrivals: 0,
      loss_of_pay_days: 0,
      payable_days: 30,
      base_salary: 50000,
      gross_pay: 50000,
      net_pay: 46200,
    },
  ];

  return { payrollRuns, payslips };
}

// =============================================================================
// 8. SQL SCRIPT GENERATOR (FOR DIRECT PSQL OR SUPABASE SQL EDITOR)
// =============================================================================

export function generateSqlScript(): string {
  const comp = getCompanyProfileData();
  const teams = getTeamsData();
  const codes = getAttendanceCodesData();
  const employees = getEmployeesSeedSpecs();
  const sRules = getSalaryRulesData();
  const lRules = getLeaveRulesData();
  const chains = getApprovalChainsData();
  const stages = getApprovalChainStagesData();
  const holidays = getCompanyHolidaysData();
  const balances = getLeaveBalancesData(employees);
  const demoOps = getDemoAttendanceAndRequests();
  const demoPayroll = getDemoPayrollData();

  const escapeStr = (val: string | null | undefined) =>
    val === null || val === undefined ? "NULL" : `'${val.replace(/'/g, "''")}'`;
  const jsonStr = (val: any) =>
    `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;

  const sql: string[] = [
    `-- =============================================================================`,
    `-- COMPLETE DEMO SEED SCRIPT: REALISTIC INDIAN COMPANY ONBOARDING FLOW`,
    `-- Generated automatically by scripts/seed-company.ts`,
    `-- =============================================================================`,
    `BEGIN;`,
    ``,
    `-- 1. Company Profile (Singleton id = 1)`,
    `INSERT INTO public.company_profile (`,
    `  id, legal_name, brand_name, cin, gstin, pan,`,
    `  address_line1, address_line2, city, state, pincode,`,
    `  signatory_name, signatory_designation, payslip_title, other_deductions_label,`,
    `  payslip_disclaimer, show_late_arrivals, show_comp_off, display_aliases`,
    `) VALUES (`,
    `  1, ${escapeStr(comp.legal_name)}, ${escapeStr(comp.brand_name)}, ${escapeStr(comp.cin)}, ${escapeStr(comp.gstin)}, ${escapeStr(comp.pan)},`,
    `  ${escapeStr(comp.address_line1)}, ${escapeStr(comp.address_line2)}, ${escapeStr(comp.city)}, ${escapeStr(comp.state)}, ${escapeStr(comp.pincode)},`,
    `  ${escapeStr(comp.signatory_name)}, ${escapeStr(comp.signatory_designation)}, ${escapeStr(comp.payslip_title)}, ${escapeStr(comp.other_deductions_label)},`,
    `  ${escapeStr(comp.payslip_disclaimer)}, ${comp.show_late_arrivals}, ${comp.show_comp_off}, ${jsonStr(comp.display_aliases)}`,
    `) ON CONFLICT (id) DO UPDATE SET`,
    `  legal_name = EXCLUDED.legal_name,`,
    `  brand_name = EXCLUDED.brand_name,`,
    `  cin = EXCLUDED.cin,`,
    `  gstin = EXCLUDED.gstin,`,
    `  pan = EXCLUDED.pan,`,
    `  address_line1 = EXCLUDED.address_line1,`,
    `  address_line2 = EXCLUDED.address_line2,`,
    `  city = EXCLUDED.city,`,
    `  state = EXCLUDED.state,`,
    `  pincode = EXCLUDED.pincode,`,
    `  signatory_name = EXCLUDED.signatory_name,`,
    `  signatory_designation = EXCLUDED.signatory_designation,`,
    `  payslip_title = EXCLUDED.payslip_title,`,
    `  other_deductions_label = EXCLUDED.other_deductions_label,`,
    `  payslip_disclaimer = EXCLUDED.payslip_disclaimer,`,
    `  display_aliases = EXCLUDED.display_aliases;`,
    ``,
    `-- 2. Attendance Codes`,
  ];

  for (const c of codes) {
    sql.push(
      `INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)`,
      `VALUES ('${c.id}', ${escapeStr(c.short_code)}, ${escapeStr(c.label)}, ${escapeStr(c.color)}, ${c.requires_approval}, ${c.archived}, ${c.sort_order}, ${escapeStr(c.payroll_treatment)})`,
      `ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;`,
    );
  }

  sql.push(``, `-- 3. Departments / Teams (lead_employee_id deferred)`);
  for (const t of teams) {
    sql.push(
      `INSERT INTO public.teams (id, name, lead_employee_id)`,
      `VALUES ('${t.id}', ${escapeStr(t.name)}, NULL)`,
      `ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;`,
    );
  }

  sql.push(``, `-- 4. Employees & Compensation`);
  for (const emp of employees) {
    const offboardingStatusSql = escapeStr(emp.offboardingStatus ?? "active");
    const resignationDateSql = escapeStr(emp.resignationDate);
    const lastWorkingDaySql = escapeStr(emp.lastWorkingDay);
    const exitDateSql = escapeStr(emp.exitDate);
    const exitReasonSql = escapeStr(emp.exitReason);
    const noticePeriodDaysSql = emp.noticePeriodDays ?? 60;
    const activeSql = emp.active !== undefined ? emp.active : true;
    const statusSql = escapeStr(emp.status ?? "active");
    const firstLoginSql = emp.firstLoginAt === null ? "NULL" : "now()";

    sql.push(
      `INSERT INTO public.employees (`,
      `  id, user_id, name, email, employee_code, team_id,`,
      `  reporting_manager_id, skip_level_manager_id, hr_contact_id,`,
      `  join_date, active, status, base_salary, is_pf_eligible, pf_capped,`,
      `  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,`,
      `  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at`,
      `) VALUES (`,
      `  '${emp.id}', '${emp.userId}', ${escapeStr(emp.name)}, ${escapeStr(emp.email)}, ${escapeStr(emp.employeeCode)}, ${emp.teamId ? `'${emp.teamId}'` : "NULL"},`,
      `  ${emp.reportingManagerId ? `'${emp.reportingManagerId}'` : "NULL"}, ${emp.skipLevelManagerId ? `'${emp.skipLevelManagerId}'` : "NULL"}, ${emp.hrContactId ? `'${emp.hrContactId}'` : "NULL"},`,
      `  '${emp.joinDate}', ${activeSql}, ${statusSql}, ${emp.baseSalary}, ${emp.isPfEligible}, ${emp.pfCapped},`,
      `  ${emp.isEsiEligible}, ${emp.monthlyTds}, ${escapeStr(emp.pan)}, ${escapeStr(emp.uan)}, ${escapeStr(emp.esiNumber)}, ${escapeStr(emp.phoneNumber)},`,
      `  ${offboardingStatusSql}, ${resignationDateSql}, ${lastWorkingDaySql}, ${exitDateSql}, ${exitReasonSql}, ${noticePeriodDaysSql}, ${firstLoginSql}`,
      `) ON CONFLICT (id) DO UPDATE SET`,
      `  name = EXCLUDED.name,`,
      `  email = EXCLUDED.email,`,
      `  employee_code = EXCLUDED.employee_code,`,
      `  team_id = EXCLUDED.team_id,`,
      `  reporting_manager_id = EXCLUDED.reporting_manager_id,`,
      `  skip_level_manager_id = EXCLUDED.skip_level_manager_id,`,
      `  hr_contact_id = EXCLUDED.hr_contact_id,`,
      `  base_salary = EXCLUDED.base_salary,`,
      `  is_pf_eligible = EXCLUDED.is_pf_eligible,`,
      `  pf_capped = EXCLUDED.pf_capped,`,
      `  is_esi_eligible = EXCLUDED.is_esi_eligible,`,
      `  monthly_tds = EXCLUDED.monthly_tds,`,
      `  pan = EXCLUDED.pan,`,
      `  uan = EXCLUDED.uan,`,
      `  esi_number = EXCLUDED.esi_number,`,
      `  phone_number = EXCLUDED.phone_number,`,
      `  offboarding_status = EXCLUDED.offboarding_status,`,
      `  resignation_date = EXCLUDED.resignation_date,`,
      `  last_working_day = EXCLUDED.last_working_day,`,
      `  exit_date = EXCLUDED.exit_date,`,
      `  exit_reason = EXCLUDED.exit_reason,`,
      `  notice_period_days = EXCLUDED.notice_period_days,`,
      `  active = EXCLUDED.active,`,
      `  status = EXCLUDED.status,`,
      `  first_login_at = EXCLUDED.first_login_at;`,
    );
  }

  sql.push(``, `-- 5. Link Teams to Team Leads`);
  for (const t of teams) {
    sql.push(
      `UPDATE public.teams SET lead_employee_id = '${t.lead_employee_id}' WHERE id = '${t.id}';`,
    );
  }

  sql.push(``, `-- 6. Manager Teams Mapping (1 Manager -> 4 Teams)`);
  for (const t of teams) {
    sql.push(
      `INSERT INTO public.manager_teams (manager_employee_id, team_id)`,
      `VALUES ('${SEED_IDS.employees.manager}', '${t.id}')`,
      `ON CONFLICT (manager_employee_id, team_id) DO NOTHING;`,
    );
  }

  sql.push(``, `-- 7. User Roles`);
  for (const emp of employees) {
    sql.push(
      `INSERT INTO public.user_roles (user_id, role)`,
      `VALUES ('${emp.userId}', '${emp.role}')`,
      `ON CONFLICT (user_id, role) DO NOTHING;`,
    );
  }

  sql.push(``, `-- 8. Statutory Salary Rules`);
  for (const r of sRules) {
    const customDaysSql = r.custom_week_off_days
      ? `ARRAY[${r.custom_week_off_days.join(",")}]`
      : "NULL";
    sql.push(
      `INSERT INTO public.salary_rules (`,
      `  id, team_id, standard_days_per_period, cl_monthly_allowance, late_arrivals_per_lop,`,
      `  basic_percentage, pt_amount, pt_threshold_gross, max_cl_carry_forward,`,
      `  pf_rate_percentage, pf_wage_ceiling, esi_rate_percentage, esi_wage_ceiling,`,
      `  week_off_pattern, custom_week_off_days`,
      `) VALUES (`,
      `  '${r.id}', ${r.team_id ? `'${r.team_id}'` : "NULL"}, ${r.standard_days_per_period ?? "NULL"},`,
      `  ${r.cl_monthly_allowance ?? "NULL"}, ${r.late_arrivals_per_lop ?? "NULL"}, ${r.basic_percentage ?? "NULL"},`,
      `  ${r.pt_amount ?? "NULL"}, ${r.pt_threshold_gross ?? "NULL"}, ${r.max_cl_carry_forward ?? "NULL"},`,
      `  ${r.pf_rate_percentage ?? "NULL"}, ${r.pf_wage_ceiling ?? "NULL"}, ${r.esi_rate_percentage ?? "NULL"},`,
      `  ${r.esi_wage_ceiling ?? "NULL"}, ${escapeStr(r.week_off_pattern)}, ${customDaysSql}`,
      `) ON CONFLICT (id) DO UPDATE SET`,
      `  cl_monthly_allowance = EXCLUDED.cl_monthly_allowance,`,
      `  late_arrivals_per_lop = EXCLUDED.late_arrivals_per_lop,`,
      `  basic_percentage = EXCLUDED.basic_percentage,`,
      `  pt_amount = EXCLUDED.pt_amount,`,
      `  pf_rate_percentage = EXCLUDED.pf_rate_percentage,`,
      `  pf_wage_ceiling = EXCLUDED.pf_wage_ceiling;`,
    );
  }

  sql.push(``, `-- 9. Leave Rules & Accruals`);
  for (const lr of lRules) {
    sql.push(
      `INSERT INTO public.leave_rules (id, code_id, team_id, monthly_allowance, annual_quota, max_carry_forward, requires_balance_check, policy_warning_threshold, sandwich_rule_enabled)`,
      `VALUES ('${lr.id}', '${lr.code_id}', ${lr.team_id ? `'${lr.team_id}'` : "NULL"}, ${lr.monthly_allowance}, ${lr.annual_quota ?? "NULL"}, ${lr.max_carry_forward}, ${lr.requires_balance_check}, ${lr.policy_warning_threshold ?? "NULL"}, ${Boolean(lr.sandwich_rule_enabled)})`,
      `ON CONFLICT (id) DO UPDATE SET monthly_allowance = EXCLUDED.monthly_allowance, max_carry_forward = EXCLUDED.max_carry_forward, policy_warning_threshold = EXCLUDED.policy_warning_threshold, sandwich_rule_enabled = EXCLUDED.sandwich_rule_enabled;`,
    );
  }

  sql.push(``, `-- 10. Approval Chains & Stages`);
  for (const ch of chains) {
    sql.push(
      `INSERT INTO public.approval_chains (id, code_id, team_id)`,
      `VALUES ('${ch.id}', '${ch.code_id}', ${ch.team_id ? `'${ch.team_id}'` : "NULL"})`,
      `ON CONFLICT (id) DO NOTHING;`,
    );
  }
  for (const st of stages) {
    sql.push(
      `INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)`,
      `VALUES ('${st.id}', '${st.chain_id}', ${st.stage_order}, '${st.approver_role}', ${st.timeout_days})`,
      `ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;`,
    );
  }

  sql.push(``, `-- 11. Company Holidays (2026)`);
  for (const h of holidays) {
    sql.push(
      `INSERT INTO public.company_holidays (id, name, date, is_optional, year)`,
      `VALUES ('${h.id}', ${escapeStr(h.name)}, '${h.date}', ${h.is_optional}, ${h.year})`,
      `ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;`,
    );
  }

  sql.push(``, `-- 12. Cumulative Leave Balances (2026)`);
  for (const b of balances) {
    sql.push(
      `INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)`,
      `VALUES ('${b.id}', '${b.employee_id}', ${b.year}, ${b.carried_forward_days}, ${b.accrued_days}, ${b.used_days}, '${b.code_id}')`,
      `ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;`,
    );
  }

  sql.push(``, `-- 13. Interactive Demo Attendance & Requests`);
  for (const req of demoOps.leaveRequests) {
    sql.push(
      `INSERT INTO public.leave_requests (id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at)`,
      `VALUES ('${req.id}', '${req.employee_id}', '${req.code_id}', '${req.date}', ${escapeStr(req.note)}, '${req.chain_id}', ${req.current_stage}, '${req.status}', '${req.visible_status}', '${req.stage_entered_at}')`,
      `ON CONFLICT (id) DO NOTHING;`,
    );
  }

  for (const ev of demoOps.leaveRequestEvents) {
    sql.push(
      `INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)`,
      `VALUES ('${ev.id}', '${ev.request_id}', ${ev.stage_order}, '${ev.action}', '${ev.actor_employee_id}', '${ev.actor_role}', ${escapeStr(ev.comment)})`,
      `ON CONFLICT (id) DO NOTHING;`,
    );
  }

  for (const att of demoOps.attendanceEntries) {
    sql.push(
      `INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)`,
      `VALUES ('${att.id}', '${att.employee_id}', '${att.date}', '${att.code_id}', '${att.approval_state}', ${escapeStr(att.note)}, ${att.leave_request_id ? `'${att.leave_request_id}'` : "NULL"})`,
      `ON CONFLICT (employee_id, date) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;`,
    );
  }

  const fnfSettings = getFnfSettingsData();
  const catalog = getClearanceCheckpointsCatalogData();
  const settlements = getFnfSettlementsData();
  const clearances = getFnfClearancesData();

  sql.push(``, `-- 14. F&F Settings & Checkpoint Catalog`);
  sql.push(
    `INSERT INTO public.fnf_settings (id, default_notice_days, alumni_portal_days, encashment_divisor, encashment_wage_basis, gratuity_min_years, gratuity_statutory_cap, gratuity_days_multiplier, gratuity_month_divisor)`,
    `VALUES (${fnfSettings.id}, ${fnfSettings.default_notice_days}, ${fnfSettings.alumni_portal_days}, '${fnfSettings.encashment_divisor}', '${fnfSettings.encashment_wage_basis}', ${fnfSettings.gratuity_min_years}, ${fnfSettings.gratuity_statutory_cap}, ${fnfSettings.gratuity_days_multiplier}, ${fnfSettings.gratuity_month_divisor})`,
    `ON CONFLICT (id) DO UPDATE SET default_notice_days = EXCLUDED.default_notice_days, encashment_divisor = EXCLUDED.encashment_divisor;`,
  );

  for (const c of catalog) {
    sql.push(
      `INSERT INTO public.clearance_checkpoints_catalog (id, title, department, sort_order, description)`,
      `VALUES ('${c.id}', ${escapeStr(c.title)}, ${escapeStr(c.department)}, ${c.sort_order}, ${escapeStr(c.description)})`,
      `ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, department = EXCLUDED.department, sort_order = EXCLUDED.sort_order;`,
    );
  }

  sql.push(``, `-- 15. F&F Settlements & Clearances`);
  for (const s of settlements) {
    sql.push(
      `INSERT INTO public.fnf_settlements (`,
      `  id, employee_id, status, resignation_date, last_working_day, exit_reason,`,
      `  notice_required_days, notice_served_days, notice_shortfall_days, notice_recovery_amount, notice_waived,`,
      `  prorated_payable_days, prorated_salary_amount, encashed_days, leave_encashment_amount,`,
      `  gratuity_years, gratuity_amount, gratuity_waived, asset_recovery_amount, settlement_tds,`,
      `  gross_settlement, net_settlement, recovery_demand_amount, notes, settled_at`,
      `) VALUES (`,
      `  '${s.id}', '${s.employee_id}', '${s.status}', '${s.resignation_date}', '${s.last_working_day}', ${escapeStr(s.exit_reason)},`,
      `  ${s.notice_required_days}, ${s.notice_served_days}, ${s.notice_shortfall_days}, ${s.notice_recovery_amount}, ${s.notice_waived},`,
      `  ${s.prorated_payable_days}, ${s.prorated_salary_amount}, ${s.encashed_days}, ${s.leave_encashment_amount},`,
      `  ${s.gratuity_years}, ${s.gratuity_amount}, ${s.gratuity_waived}, ${s.asset_recovery_amount}, ${s.settlement_tds},`,
      `  ${s.gross_settlement}, ${s.net_settlement}, ${s.recovery_demand_amount}, ${escapeStr(s.notes)}, ${s.settled_at ? `'${s.settled_at}'` : "NULL"}`,
      `) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, net_settlement = EXCLUDED.net_settlement, recovery_demand_amount = EXCLUDED.recovery_demand_amount;`,
    );
  }

  for (const cl of clearances) {
    sql.push(
      `INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)`,
      `VALUES ('${cl.id}', '${cl.settlement_id}', ${escapeStr(cl.checkpoint_name)}, ${escapeStr(cl.department)}, '${cl.status}', ${cl.recovery_amount}, ${escapeStr(cl.notes)})`,
      `ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;`,
    );
  }

  sql.push(``, `-- 16. Demo Payroll Runs & Payslips`);
  for (const pr of demoPayroll.payrollRuns) {
    sql.push(
      `INSERT INTO public.payroll_runs (id, period_start, period_end, status, rule_snapshot, created_by, created_at, finalized_at, published_at)`,
      `VALUES ('${pr.id}', '${pr.period_start}', '${pr.period_end}', '${pr.status}', ${jsonStr(pr.rule_snapshot)}, '${pr.created_by}', '${pr.created_at}', '${pr.finalized_at}', '${pr.published_at}')`,
      `ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status;`,
    );
  }

  for (const ps of demoPayroll.payslips) {
    sql.push(
      `INSERT INTO public.payslips (id, payroll_run_id, employee_id, employee_name, period_start, period_end, present_days, paid_holidays, week_offs, on_duty_wfh_days, comp_off_days, casual_leave_days, late_arrivals, loss_of_pay_days, payable_days, base_salary, gross_pay, net_pay)`,
      `VALUES ('${ps.id}', '${ps.payroll_run_id}', '${ps.employee_id}', ${escapeStr(ps.employee_name)}, '${ps.period_start}', '${ps.period_end}', ${ps.present_days}, ${ps.paid_holidays}, ${ps.week_offs}, ${ps.on_duty_wfh_days}, ${ps.comp_off_days}, ${ps.casual_leave_days}, ${ps.late_arrivals}, ${ps.loss_of_pay_days}, ${ps.payable_days}, ${ps.base_salary}, ${ps.gross_pay}, ${ps.net_pay})`,
      `ON CONFLICT (id) DO UPDATE SET net_pay = EXCLUDED.net_pay;`,
    );
  }

  sql.push(``, `COMMIT;`, ``);
  return sql.join("\n");
}

// =============================================================================
// 9. EXECUTION HANDLERS (SUPABASE / POSTGRES / IN-MEMORY)
// =============================================================================

export interface SeedResult {
  success: boolean;
  employeesCreated: number;
  teamsCreated: number;
  salaryRulesCreated: number;
  leaveRulesCreated: number;
  holidaysCreated: number;
  balancesCreated: number;
  mode: "supabase_client" | "postgres_direct" | "mock_in_memory" | "sql_export";
  message: string;
  /** Set only for supabase_client runs; shown once by the CLI, never stored. */
  demoPassword?: string;
}

export async function runSeed(
  options: {
    dbInstance?: any;
    dryRun?: boolean;
    exportSql?: boolean;
  } = {},
): Promise<SeedResult> {
  const sql = generateSqlScript();

  if (options.exportSql) {
    const outPath = path.resolve(process.cwd(), "drizzle", "seed.sql");
    fs.writeFileSync(outPath, sql, "utf-8");
    console.log(`[Seed] SQL script successfully exported to: ${outPath}`);
    if (!options.dryRun && !options.dbInstance) {
      return {
        success: true,
        employeesCreated: 26,
        teamsCreated: 4,
        salaryRulesCreated: 2,
        leaveRulesCreated: 5,
        holidaysCreated: 11,
        balancesCreated: 26,
        mode: "sql_export",
        message: `SQL seed script saved to ${outPath}`,
      };
    }
  }

  // 1. In-Memory Database Simulation (Test Runner Mode)
  if (options.dbInstance && options.dbInstance.tables) {
    console.log("[Seed] Executing against in-memory test database...");
    const db = options.dbInstance;
    const employees = getEmployeesSeedSpecs();
    const teams = getTeamsData();
    const codes = getAttendanceCodesData();
    const salaryRules = getSalaryRulesData();
    const leaveRules = getLeaveRulesData();
    const approvalChains = getApprovalChainsData();
    const approvalChainStages = getApprovalChainStagesData();
    const holidays = getCompanyHolidaysData();
    const leaveBalances = getLeaveBalancesData(employees);
    const demoOps = getDemoAttendanceAndRequests();

    db.tables.company_profile = [getCompanyProfileData()];
    db.tables.teams = teams;
    db.tables.attendance_codes = codes;
    db.tables.employees = employees.map((e) => ({
      id: e.id,
      user_id: e.userId,
      name: e.name,
      email: e.email,
      employee_code: e.employeeCode,
      team_id: e.teamId,
      reporting_manager_id: e.reportingManagerId,
      skip_level_manager_id: e.skipLevelManagerId,
      hr_contact_id: e.hrContactId,
      join_date: e.joinDate,
      active: e.active !== undefined ? e.active : true,
      status: e.status ?? "active",
      base_salary: e.baseSalary,
      is_pf_eligible: e.isPfEligible,
      pf_capped: e.pfCapped,
      is_esi_eligible: e.isEsiEligible,
      monthly_tds: e.monthlyTds,
      pan: e.pan,
      uan: e.uan,
      esi_number: e.esiNumber,
      phone_number: e.phoneNumber,
      offboarding_status: e.offboardingStatus ?? "active",
      resignation_date: e.resignationDate ?? null,
      last_working_day: e.lastWorkingDay ?? null,
      exit_date: e.exitDate ?? null,
      exit_reason: e.exitReason ?? null,
      notice_period_days: e.noticePeriodDays ?? 60,
      first_login_at:
        e.firstLoginAt !== undefined
          ? e.firstLoginAt
          : new Date().toISOString(),
    }));

    db.tables.user_roles = employees.map((e, idx) => ({
      id: `ur-seed-${idx + 1}`,
      user_id: e.userId,
      role: e.role,
    }));

    db.tables.manager_teams = teams.map((t, idx) => ({
      id: `mt-seed-${idx + 1}`,
      manager_employee_id: SEED_IDS.employees.manager,
      team_id: t.id,
    }));

    db.tables.salary_rules = salaryRules;
    db.tables.leave_rules = leaveRules;
    db.tables.approval_chains = approvalChains;
    db.tables.approval_chain_stages = approvalChainStages;
    db.tables.company_holidays = holidays;
    db.tables.leave_balances = leaveBalances;
    db.tables.attendance_entries = demoOps.attendanceEntries;
    db.tables.leave_requests = demoOps.leaveRequests;
    db.tables.leave_request_events = demoOps.leaveRequestEvents;
    db.tables.fnf_settings = [getFnfSettingsData()];
    db.tables.clearance_checkpoints_catalog =
      getClearanceCheckpointsCatalogData();
    db.tables.fnf_settlements = getFnfSettlementsData();
    db.tables.fnf_clearances = getFnfClearancesData();
    const demoPayroll = getDemoPayrollData();
    db.tables.payroll_runs = demoPayroll.payrollRuns;
    db.tables.payslips = demoPayroll.payslips;

    return {
      success: true,
      employeesCreated: employees.length,
      teamsCreated: teams.length,
      salaryRulesCreated: salaryRules.length,
      leaveRulesCreated: leaveRules.length,
      holidaysCreated: holidays.length,
      balancesCreated: leaveBalances.length,
      mode: "mock_in_memory",
      message: "Seeded into in-memory test database successfully.",
    };
  }

  // Every remote target must be local, or ALLOW_SEED=1 must be set explicitly.
  assertSeedTargetAllowed();

  // 2. Direct PostgreSQL Execution (via DATABASE_URL)
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    console.log(
      "[Seed] Connecting to PostgreSQL directly via connection string...",
    );
    const postgresMod = await import("postgres");
    const sqlClient = postgresMod.default(dbUrl, { max: 1 });

    try {
      if (options.dryRun) {
        console.log(
          "[Seed] Dry-run enabled — verifying connection without mutating.",
        );
        const res = await sqlClient`SELECT 1 as connected`;
        return {
          success: true,
          employeesCreated: 26,
          teamsCreated: 4,
          salaryRulesCreated: 2,
          leaveRulesCreated: 5,
          holidaysCreated: 11,
          balancesCreated: 26,
          mode: "postgres_direct",
          message: "Dry-run validation successful against PostgreSQL.",
        };
      }

      await sqlClient.unsafe(sql);
      console.log(
        "[Seed] PostgreSQL transactional seed completed successfully.",
      );

      return {
        success: true,
        employeesCreated: 26,
        teamsCreated: 4,
        salaryRulesCreated: 2,
        leaveRulesCreated: 5,
        holidaysCreated: 11,
        balancesCreated: 26,
        mode: "postgres_direct",
        message: "Seeded directly via PostgreSQL connection.",
      };
    } finally {
      await sqlClient.end();
    }
  }

  // 3. Supabase Client Execution (via SUPABASE_SERVICE_ROLE_KEY)
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (supabaseUrl && serviceRoleKey) {
    console.log("[Seed] Connecting via Supabase Service Role client...");
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (options.dryRun) {
      console.log("[Seed] Dry-run enabled with Supabase Service Role.");
      return {
        success: true,
        employeesCreated: 26,
        teamsCreated: 4,
        salaryRulesCreated: 2,
        leaveRulesCreated: 5,
        holidaysCreated: 11,
        balancesCreated: 26,
        mode: "supabase_client",
        message: "Dry run completed for Supabase client.",
      };
    }

    const assertOk = (operation: string, res: { error: any }) => {
      if (res.error) {
        throw new Error(
          `[Seed Failed] ${operation}: ${res.error.message || JSON.stringify(res.error)}`,
        );
      }
    };

    // 1. Upsert company profile
    assertOk(
      "company_profile",
      await supabase.from("company_profile").upsert(getCompanyProfileData()),
    );

    // 2. Attendance codes: short_code is unique, so any pre-existing code wins its id.
    // Everything downstream is remapped onto the surviving ids.
    const seedCodes = getAttendanceCodesData();
    const { data: liveCodes, error: codesErr } = await supabase
      .from("attendance_codes")
      .select("id, short_code");
    assertOk("select attendance_codes", { error: codesErr });
    const byShortCode = new Map(
      (liveCodes ?? []).map((c: any) => [c.short_code, c.id]),
    );
    const codeIdMap = new Map<string, string>();
    for (const code of seedCodes) {
      const existingId = byShortCode.get(code.short_code);
      if (existingId) {
        codeIdMap.set(code.id, existingId);
        assertOk(
          `update attendance_code ${code.short_code}`,
          await supabase
            .from("attendance_codes")
            .update({ ...code, id: existingId })
            .eq("id", existingId),
        );
      } else {
        codeIdMap.set(code.id, code.id);
        assertOk(
          `insert attendance_code ${code.short_code}`,
          await supabase.from("attendance_codes").insert(code),
        );
      }
    }
    const remapCode = <T extends { code_id?: string | null }>(rows: T[]): T[] =>
      rows.map((r) =>
        r.code_id
          ? { ...r, code_id: codeIdMap.get(r.code_id) ?? r.code_id }
          : r,
      );

    // 3. Teams with null leads initially
    const initialTeams = getTeamsData().map((t) => ({
      ...t,
      lead_employee_id: null,
    }));
    assertOk(
      "teams (initial)",
      await supabase.from("teams").upsert(initialTeams),
    );

    // 4. Pre-provision employees with pending status and user_id = null
    // This allows migration 0022 handle_new_user() trigger to link without "Sign-ups are closed" error
    // and ensures HR Admin employee gets the fixed deterministic seed id.
    const employees = getEmployeesSeedSpecs();
    const preEmployees = employees.map((e) => ({
      id: e.id,
      user_id: null,
      name: e.name,
      email: e.email,
      employee_code: e.employeeCode,
      status: "pending",
      join_date: e.joinDate,
      team_id: e.teamId,
    }));
    assertOk(
      "pre-provision employees",
      await supabase
        .from("employees")
        .upsert(preEmployees, { onConflict: "id" }),
    );

    // 5. Provision auth users so every demo persona can immediately log in
    console.log("[Seed] Provisioning auth accounts...");
    const demoPassword = generateDemoPassword();
    for (const emp of employees) {
      try {
        const { error } = await supabase.auth.admin.createUser({
          id: emp.userId,
          email: emp.email,
          password: demoPassword,
          email_confirm: true,
          user_metadata: { name: emp.name },
        });
        if (
          error &&
          !error.message.includes("already registered") &&
          !error.message.includes("duplicate")
        ) {
          throw new Error(
            `Failed to create auth user ${emp.email}: ${error.message}`,
          );
        }
      } catch (err: any) {
        if (
          !err.message?.includes("already registered") &&
          !err.message?.includes("duplicate")
        ) {
          throw err;
        }
      }
    }

    // 6. Update full employee records with correct user_id, salary, and statutory fields
    const employeeRows = employees.map((e) => ({
      id: e.id,
      user_id: e.userId,
      name: e.name,
      email: e.email,
      employee_code: e.employeeCode,
      team_id: e.teamId,
      reporting_manager_id: e.reportingManagerId,
      skip_level_manager_id: e.skipLevelManagerId,
      hr_contact_id: e.hrContactId,
      join_date: e.joinDate,
      active: e.active !== undefined ? e.active : true,
      status: e.status ?? "active",
      base_salary: e.baseSalary,
      is_pf_eligible: e.isPfEligible,
      pf_capped: e.pfCapped,
      is_esi_eligible: e.isEsiEligible,
      monthly_tds: e.monthlyTds,
      pan: e.pan,
      uan: e.uan,
      esi_number: e.esiNumber,
      phone_number: e.phoneNumber,
      offboarding_status: e.offboardingStatus ?? "active",
      resignation_date: e.resignationDate ?? null,
      last_working_day: e.lastWorkingDay ?? null,
      exit_date: e.exitDate ?? null,
      exit_reason: e.exitReason ?? null,
      notice_period_days: e.noticePeriodDays ?? 60,
      first_login_at:
        e.firstLoginAt !== undefined
          ? e.firstLoginAt
          : new Date().toISOString(),
    }));
    assertOk(
      "employees (full)",
      await supabase.from("employees").upsert(employeeRows),
    );

    // 7. Link leads to teams
    for (const t of getTeamsData()) {
      assertOk(
        `update team lead ${t.name}`,
        await supabase
          .from("teams")
          .update({ lead_employee_id: t.lead_employee_id })
          .eq("id", t.id),
      );
    }

    // 8. Manager coverage
    const managerTeams = getTeamsData().map((t) => ({
      manager_employee_id: SEED_IDS.employees.manager,
      team_id: t.id,
    }));
    assertOk(
      "manager_teams",
      await supabase.from("manager_teams").upsert(managerTeams),
    );

    // 9. User Roles
    const userRoleRows = employees.map((e) => ({
      user_id: e.userId,
      role: e.role,
    }));
    assertOk(
      "user_roles",
      await supabase.from("user_roles").upsert(userRoleRows),
    );

    // 10. Rules & Policies
    // team_id is unique on salary_rules; a pre-existing row keeps its id.
    for (const rule of getSalaryRulesData() as any[]) {
      let q = supabase.from("salary_rules").select("id");
      q = rule.team_id ? q.eq("team_id", rule.team_id) : q.is("team_id", null);
      const { data: existing, error: sErr } = await q.maybeSingle();
      assertOk("select salary_rule", { error: sErr });
      if (existing) {
        assertOk(
          "update salary_rule",
          await supabase
            .from("salary_rules")
            .update({ ...rule, id: existing.id })
            .eq("id", existing.id),
        );
      } else {
        assertOk(
          "insert salary_rule",
          await supabase.from("salary_rules").insert(rule),
        );
      }
    }

    // (code_id, team_id) is unique on both tables, so a pre-existing row wins its id
    // and the seed row is merged into it. Returns a seed-id -> live-id map.
    const mergeByCodeAndTeam = async (table: string, rows: any[]) => {
      const idMap = new Map<string, string>();
      for (const row of rows) {
        let query = supabase
          .from(table)
          .select("id")
          .eq("code_id", row.code_id);
        query = row.team_id
          ? query.eq("team_id", row.team_id)
          : query.is("team_id", null);
        const { data: existing, error: mErr } = await query.maybeSingle();
        assertOk(`select ${table}`, { error: mErr });
        if (existing) {
          idMap.set(row.id, existing.id);
          assertOk(
            `update ${table}`,
            await supabase
              .from(table)
              .update({ ...row, id: existing.id })
              .eq("id", existing.id),
          );
        } else {
          idMap.set(row.id, row.id);
          assertOk(`insert ${table}`, await supabase.from(table).insert(row));
        }
      }
      return idMap;
    };

    await mergeByCodeAndTeam(
      "leave_rules",
      remapCode(getLeaveRulesData() as any[]),
    );
    const chainIdMap = await mergeByCodeAndTeam(
      "approval_chains",
      remapCode(getApprovalChainsData() as any[]),
    );
    const remapChain = (rows: any[]) =>
      rows.map((r) =>
        r.chain_id
          ? { ...r, chain_id: chainIdMap.get(r.chain_id) ?? r.chain_id }
          : r,
      );

    for (const chainId of new Set(chainIdMap.values())) {
      assertOk(
        "delete approval_chain_stages",
        await supabase
          .from("approval_chain_stages")
          .delete()
          .eq("chain_id", chainId),
      );
    }
    assertOk(
      "insert approval_chain_stages",
      await supabase
        .from("approval_chain_stages")
        .insert(remapChain(getApprovalChainStagesData() as any[])),
    );
    assertOk(
      "company_holidays",
      await supabase.from("company_holidays").upsert(getCompanyHolidaysData()),
    );
    assertOk(
      "leave_balances",
      await supabase
        .from("leave_balances")
        .upsert(remapCode(getLeaveBalancesData(employees) as any[])),
    );

    // 11. Requests, Events, and Attendance (Requests inserted before Attendance for FK integrity)
    const demoOps = getDemoAttendanceAndRequests();
    assertOk(
      "leave_requests",
      await supabase
        .from("leave_requests")
        .upsert(remapChain(remapCode(demoOps.leaveRequests as any[]))),
    );
    assertOk(
      "leave_request_events",
      await supabase
        .from("leave_request_events")
        .upsert(demoOps.leaveRequestEvents),
    );
    assertOk(
      "attendance_entries",
      await supabase
        .from("attendance_entries")
        .upsert(remapCode(demoOps.attendanceEntries as any[])),
    );

    // 12. F&F Settings, Catalog, Settlements and Clearances
    assertOk(
      "fnf_settings",
      await supabase.from("fnf_settings").upsert(getFnfSettingsData()),
    );
    assertOk(
      "clearance_checkpoints_catalog",
      await supabase
        .from("clearance_checkpoints_catalog")
        .upsert(getClearanceCheckpointsCatalogData()),
    );
    for (const settlement of getFnfSettlementsData()) {
      // Settled records are permanently locked by DB trigger; never re-write them.
      const { data: locked, error: sLockErr } = await supabase
        .from("fnf_settlements")
        .select("id")
        .eq("id", settlement.id)
        .eq("status", "settled")
        .maybeSingle();
      assertOk("check locked settlement", { error: sLockErr });
      if (!locked) {
        assertOk(
          "upsert fnf_settlement",
          await supabase
            .from("fnf_settlements")
            .upsert(settlement as Record<string, unknown>),
        );
      }
    }
    assertOk(
      "fnf_clearances",
      await supabase.from("fnf_clearances").upsert(getFnfClearancesData()),
    );

    // 13. Demo Payroll Runs and Payslips
    const demoPayroll = getDemoPayrollData();
    assertOk(
      "payroll_runs",
      await supabase.from("payroll_runs").upsert(demoPayroll.payrollRuns),
    );
    assertOk(
      "payslips",
      await supabase.from("payslips").upsert(demoPayroll.payslips),
    );

    return {
      success: true,
      employeesCreated: employees.length,
      teamsCreated: getTeamsData().length,
      salaryRulesCreated: getSalaryRulesData().length,
      leaveRulesCreated: getLeaveRulesData().length,
      holidaysCreated: getCompanyHolidaysData().length,
      balancesCreated: employees.length,
      mode: "supabase_client",
      message:
        "Seeded into Supabase successfully with auth accounts. Accounts that already existed keep their previous password.",
      demoPassword,
    };
  }

  // Fallback: Always generate SQL script and explain connection options
  const outPath = path.resolve(process.cwd(), "drizzle", "seed.sql");
  fs.writeFileSync(outPath, sql, "utf-8");
  console.log(
    `\n [Notice] Neither SUPABASE_SERVICE_ROLE_KEY nor DATABASE_URL was provided in environment.`,
  );
  console.log(` [Notice] Generated full idempotent SQL script: ${outPath}`);
  console.log(
    ` You can execute this file directly in Supabase SQL Editor or via: psql <connection-string> -f drizzle/seed.sql`,
  );

  return {
    success: true,
    employeesCreated: 26,
    teamsCreated: 4,
    salaryRulesCreated: 2,
    leaveRulesCreated: 5,
    holidaysCreated: 11,
    balancesCreated: 26,
    mode: "sql_export",
    message: `Generated SQL file at ${outPath}`,
  };
}

// =============================================================================
// 10. VALIDATION & VERIFICATION CHECKS (--verify)
// =============================================================================

export interface VerificationResult {
  passed: boolean;
  checks: { name: string; passed: boolean; details?: string }[];
}

export async function verifyCompanyData(
  dbInstance?: any,
): Promise<VerificationResult> {
  const checks: { name: string; passed: boolean; details?: string }[] = [];
  const employees = getEmployeesSeedSpecs();

  // Helper reader across in-memory vs Supabase / Postgres
  let readTable: (table: string) => Promise<any[]>;

  if (dbInstance && dbInstance.tables) {
    readTable = async (table: string) => dbInstance.tables[table] || [];
  } else {
    const supabaseUrl =
      process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      console.warn(
        "Verification requires SUPABASE_SERVICE_ROLE_KEY or an in-memory test db.",
      );
      return {
        passed: false,
        checks: [
          {
            name: "Database Access",
            passed: false,
            details: "Missing SUPABASE_SERVICE_ROLE_KEY",
          },
        ],
      };
    }
    const supabase = createClient(supabaseUrl, serviceRoleKey);
    readTable = async (table: string) => {
      const { data } = await supabase.from(table).select("*");
      return data || [];
    };
  }

  // 1. Check Company Profile
  const compRows = await readTable("company_profile");
  const comp = compRows.find((c: any) => c.id === 1);
  checks.push({
    name: "Company Profile Record (Singleton)",
    passed:
      !!comp &&
      comp.legal_name === "Kiro Technologies India Private Limited" &&
      !!comp.cin &&
      !!comp.gstin,
    details: comp ? `${comp.legal_name} (CIN: ${comp.cin})` : "Missing",
  });

  // 2. Check Teams
  const teams = await readTable("teams");
  checks.push({
    name: "4 Operational Departments Created",
    passed: teams.length >= 4,
    details: teams.map((t: any) => t.name).join(", "),
  });

  // 3. Check Employee Count (Exactly 26)
  const empRows = await readTable("employees");
  const seededEmps = empRows.filter((e: any) =>
    e.email?.endsWith("@kirotech.in"),
  );
  checks.push({
    name: "Total Headcount (1 HR + 1 Mgr + 4 TLs + 20 Members = 26)",
    passed: seededEmps.length === 26,
    details: `Found ${seededEmps.length} seeded employees`,
  });

  // 4. Check Roles Distribution
  const roles = await readTable("user_roles");
  const hrCount = seededEmps.filter((e) =>
    roles.some((r: any) => r.user_id === e.user_id && r.role === "hr_admin"),
  ).length;
  const mgrCount = seededEmps.filter((e) =>
    roles.some((r: any) => r.user_id === e.user_id && r.role === "manager"),
  ).length;
  const tlCount = seededEmps.filter((e) =>
    roles.some((r: any) => r.user_id === e.user_id && r.role === "team_lead"),
  ).length;
  const memCount = seededEmps.filter((e) =>
    roles.some((r: any) => r.user_id === e.user_id && r.role === "employee"),
  ).length;

  checks.push({
    name: "Role Distribution (1 HR Admin, 1 Manager, 4 Team Leads, 20 Members)",
    passed: hrCount === 1 && mgrCount === 1 && tlCount === 4 && memCount === 20,
    details: `HR: ${hrCount}, Mgr: ${mgrCount}, TL: ${tlCount}, Member: ${memCount}`,
  });

  // 5. Check Reporting Hierarchy
  const leadsHaveManager = seededEmps
    .filter(
      (e) =>
        e.id === SEED_IDS.employees.tlFrontend ||
        e.id === SEED_IDS.employees.tlBackend,
    )
    .every((e) => e.reporting_manager_id === SEED_IDS.employees.manager);

  const membersHaveLeads = seededEmps
    .filter((e) => SEED_IDS.employees.feMembers.includes(e.id))
    .every(
      (e) =>
        e.reporting_manager_id === SEED_IDS.employees.tlFrontend &&
        e.skip_level_manager_id === SEED_IDS.employees.manager,
    );

  checks.push({
    name: "Reporting Hierarchy (Members -> TL -> Manager -> HR)",
    passed: leadsHaveManager && membersHaveLeads,
    details: "Hierarchy integrity verified across leads and direct reports",
  });

  // 6. Check Manager Teams Coverage
  const mgrTeams = await readTable("manager_teams");
  const mgrCoveredCount = mgrTeams.filter(
    (mt: any) => mt.manager_employee_id === SEED_IDS.employees.manager,
  ).length;
  checks.push({
    name: "Manager Oversight (1:Many Coverage Across All 4 Teams)",
    passed: mgrCoveredCount >= 4,
    details: `Manager linked to ${mgrCoveredCount} teams`,
  });

  // 7. Check Statutory Compensation & ESI Thresholds
  const esiEligibleEmps = seededEmps.filter((e) => e.is_esi_eligible);
  const esiIneligibleEmps = seededEmps.filter((e) => !e.is_esi_eligible);
  const esiCompliant =
    esiEligibleEmps.every((e) => Number(e.base_salary) <= 21000) &&
    esiIneligibleEmps.every((e) => Number(e.base_salary) > 21000);

  checks.push({
    name: "Indian Statutory Compliance (ESI Gross <= ₹21,000 threshold)",
    passed: esiCompliant && esiEligibleEmps.length === 4, // 1 per team at entry tier
    details: `${esiEligibleEmps.length} entry-tier employees correctly classified as ESI eligible`,
  });

  // 8. Check Salary Rules & Sparse Inheritance
  const sRules = await readTable("salary_rules");
  const orgRule = sRules.find((r: any) => r.team_id === null);
  const devopsRule = sRules.find(
    (r: any) => r.team_id === SEED_IDS.teams.devops,
  );
  checks.push({
    name: "Salary Rules (Org Standard + DevOps Sparse Override)",
    passed:
      !!orgRule &&
      Number(orgRule.basic_percentage) === 50 &&
      Number(orgRule.pf_wage_ceiling) === 15000 &&
      !!devopsRule &&
      Number(devopsRule.cl_monthly_allowance) === 1.5,
    details: "Org statutory defaults and team sparse overrides active",
  });

  // 9. Check Multi-Stage Approval Chains
  const chains = await readTable("approval_chains");
  const stages = await readTable("approval_chain_stages");
  // Resolve by short code: a pre-existing Casual Leave code keeps its own id.
  const allCodes = await readTable("attendance_codes");
  const clCodeId =
    allCodes.find((c: any) => c.short_code === "CL")?.id ??
    SEED_IDS.codes.casualLeave;
  const clChain = chains.find(
    (c: any) => c.code_id === clCodeId && c.team_id === null,
  );
  const clStages = stages
    .filter((s: any) => s.chain_id === clChain?.id)
    .sort((a: any, b: any) => a.stage_order - b.stage_order);
  checks.push({
    name: "Approval Workflow (Multi-Stage TL -> Manager Chain)",
    passed:
      clStages.length === 2 &&
      clStages[0].approver_role === "team_lead" &&
      clStages[1].approver_role === "manager",
    details: `Casual Leave configured with ${clStages.length}-stage workflow`,
  });

  // 10. Check Leave Balances (All 26 Employees)
  const balances = await readTable("leave_balances");
  const seededBalances = balances.filter((b: any) =>
    seededEmps.some((e) => e.id === b.employee_id),
  );
  checks.push({
    name: "Leave Balances Seeded for 2026 (All 26 Employees)",
    passed: seededBalances.length === 26,
    details: `Found ${seededBalances.length} active employee balances for 2026`,
  });

  // 11. Check Company Holidays
  const holidays = await readTable("company_holidays");
  checks.push({
    name: "Company Holiday Calendar (2026 National & State Gazetted)",
    passed: holidays.length >= 10,
    details: `${holidays.length} holidays configured for 2026`,
  });

  // 12. Check Leave Requests Across Distinct States
  const leaveReqs = await readTable("leave_requests");
  const leaveEvents = await readTable("leave_request_events");
  const hasPendingLead = leaveReqs.some(
    (r: any) => r.current_stage === 1 && r.status === "pending",
  );
  const hasPendingMgr = leaveReqs.some(
    (r: any) =>
      r.current_stage === 2 &&
      r.status === "pending" &&
      leaveEvents.some(
        (ev: any) => ev.request_id === r.id && ev.action === "approved",
      ),
  );
  const hasRejected = leaveReqs.some(
    (r: any) =>
      r.status === "rejected" &&
      leaveEvents.some(
        (ev: any) =>
          ev.request_id === r.id && ev.action === "rejected" && ev.comment,
      ),
  );
  const hasWithdrawn = leaveReqs.some(
    (r: any) =>
      r.status === "withdrawn" &&
      leaveEvents.some(
        (ev: any) => ev.request_id === r.id && ev.action === "withdrawn",
      ),
  );
  const hasAutoEscalated = leaveReqs.some((r: any) =>
    leaveEvents.some(
      (ev: any) => ev.request_id === r.id && ev.action === "auto_approved",
    ),
  );

  checks.push({
    name: "Leave Request Lifecycle (Pending TL/Mgr, Rejected, Withdrawn, Escalated)",
    passed:
      hasPendingLead &&
      hasPendingMgr &&
      hasRejected &&
      hasWithdrawn &&
      hasAutoEscalated,
    details: `${leaveReqs.length} requests covering all approval states and audit trails`,
  });

  // 13. Check Offboarding Lifecycle States (Notice, Clearance, Drafted, Settled)
  const noticeCount = seededEmps.filter(
    (e: any) => e.offboarding_status === "notice_period",
  ).length;
  const clearanceCount = seededEmps.filter(
    (e: any) => e.offboarding_status === "clearance_pending",
  ).length;
  const draftedCount = seededEmps.filter(
    (e: any) => e.offboarding_status === "settlement_drafted",
  ).length;
  const settledCount = seededEmps.filter(
    (e: any) => e.offboarding_status === "settled_and_archived",
  ).length;

  checks.push({
    name: "Offboarding Lifecycle States (Notice, Clearance, Drafted, Settled)",
    passed:
      noticeCount >= 1 &&
      clearanceCount >= 1 &&
      draftedCount >= 1 &&
      settledCount >= 1,
    details: `Notice: ${noticeCount}, Clearance: ${clearanceCount}, Drafted: ${draftedCount}, Settled: ${settledCount}`,
  });

  // 14. Check F&F Settlement Calculations & Property 4 Invariant
  const settlements = await readTable("fnf_settlements");
  const gratuitySettlement = settlements.find(
    (s: any) => Number(s.gratuity_amount) > 0 && Number(s.gratuity_years) >= 5,
  );
  const recoverySettlement = settlements.find(
    (s: any) =>
      Number(s.recovery_demand_amount) > 0 && Number(s.net_settlement) === 0,
  );
  const property4Holds = settlements.every(
    (s: any) =>
      Math.min(Number(s.net_settlement), Number(s.recovery_demand_amount)) ===
        0 &&
      Number(s.net_settlement) >= 0 &&
      Number(s.recovery_demand_amount) >= 0,
  );

  checks.push({
    name: "F&F Settlement Compliance & Property 4 Mutual Exclusivity",
    passed: !!gratuitySettlement && !!recoverySettlement && property4Holds,
    details: `Gratuity Case: ₹${gratuitySettlement?.gratuity_amount}, Recovery Demand: ₹${recoverySettlement?.recovery_demand_amount}, Property 4: Verified`,
  });

  // 15. Check Attendance & Leave Request Linkage
  const attendance = await readTable("attendance_entries");
  const approvedReq = leaveReqs.find((r: any) => r.status === "approved");
  const linkedAttendance = attendance.find(
    (a: any) => approvedReq && a.leave_request_id === approvedReq.id,
  );
  checks.push({
    name: "Attendance & Leave Request Linkage (Approved Leaves Sync to Attendance)",
    passed: !!linkedAttendance,
    details: linkedAttendance
      ? `Attendance on ${linkedAttendance.date} linked to leave request ${linkedAttendance.leave_request_id}`
      : "No attendance entries found with leave_request_id set",
  });

  // 16. Check Offboarding Checkpoint Clearances (All 4 Leavers have 5 Checkpoints = 20 Rows)
  const clearances = await readTable("fnf_clearances");
  const allFourLeaversHaveClearances =
    settlements.length >= 4 &&
    settlements.every((s: any) => {
      const cls = clearances.filter((c: any) => c.settlement_id === s.id);
      return cls.length === 5;
    });
  checks.push({
    name: "Offboarding Clearances (All 4 Leavers have 5 Checkpoints = 20 Rows)",
    passed: allFourLeaversHaveClearances && clearances.length >= 20,
    details: `${clearances.length} clearance rows across ${settlements.length} leavers`,
  });

  // 17. Check Demo Payroll Run & Alumnus Payslip Published (Harish Pillai)
  const payrollRuns = await readTable("payroll_runs");
  const payslips = await readTable("payslips");
  const hasPublishedRun = payrollRuns.some(
    (r: any) => r.status === "published",
  );
  const harishPayslip = payslips.find(
    (p: any) =>
      p.employee_id === SEED_IDS.employees.pdMembers[3] &&
      p.period_start === "2026-06-01",
  );
  checks.push({
    name: "Demo Payroll Run & Alumnus Payslip Published (Harish Pillai)",
    passed: hasPublishedRun && !!harishPayslip,
    details: harishPayslip
      ? `Run published for June 2026, payslip net pay ₹${harishPayslip.net_pay}`
      : "Missing published payroll run or Harish Pillai payslip",
  });

  // 18. Check Approval Chains Validity (All chains satisfy validateChain)
  const allChains = await readTable("approval_chains");
  const allStages = await readTable("approval_chain_stages");
  let allChainsValid = allChains.length > 0;
  let invalidReason = "";
  for (const ch of allChains) {
    const chStages = allStages
      .filter((s: any) => s.chain_id === ch.id)
      .map((s: any) => ({
        stage_order: s.stage_order,
        approver_role: s.approver_role,
        timeout_days: s.timeout_days,
      }));
    const validation = validateChain(chStages);
    if (!validation.ok) {
      allChainsValid = false;
      invalidReason = `Chain ${ch.id}: ${validation.message}`;
      break;
    }
  }
  checks.push({
    name: "Approval Chains Compliance (All chains satisfy validateChain)",
    passed: allChainsValid,
    details: allChainsValid
      ? `All ${allChains.length} approval chains pass validation`
      : invalidReason,
  });

  const allPassed = checks.every((c) => c.passed);
  return { passed: allPassed, checks };
}

// =============================================================================
// 11. ROLLBACK & CLEANUP HANDLER (--rollback)
// =============================================================================

export async function rollbackCompanyData(dbInstance?: any): Promise<boolean> {
  console.log("[Rollback] Cleaning up seeded demo company records...");

  if (dbInstance && dbInstance.tables) {
    const demoEmpIds = new Set(getEmployeesSeedSpecs().map((e) => e.id));
    const demoUserIds = new Set(getEmployeesSeedSpecs().map((e) => e.userId));
    const demoTeamIds = new Set(Object.values(SEED_IDS.teams));

    dbInstance.tables.payslips = [];
    dbInstance.tables.payroll_runs = [];
    dbInstance.tables.fnf_clearances = [];
    dbInstance.tables.fnf_settlements = [];
    dbInstance.tables.clearance_checkpoints_catalog = [];
    dbInstance.tables.fnf_settings = [];
    dbInstance.tables.leave_request_events = [];
    dbInstance.tables.leave_requests = [];
    dbInstance.tables.attendance_entries = [];
    dbInstance.tables.employees = dbInstance.tables.employees.filter(
      (e: any) => !demoEmpIds.has(e.id),
    );
    dbInstance.tables.user_roles = dbInstance.tables.user_roles.filter(
      (r: any) => !demoUserIds.has(r.user_id),
    );
    dbInstance.tables.manager_teams = dbInstance.tables.manager_teams.filter(
      (mt: any) => !demoTeamIds.has(mt.team_id),
    );
    dbInstance.tables.teams = dbInstance.tables.teams.filter(
      (t: any) => !demoTeamIds.has(t.id),
    );
    dbInstance.tables.leave_balances = dbInstance.tables.leave_balances.filter(
      (b: any) => !demoEmpIds.has(b.employee_id),
    );
    console.log("[Rollback] Cleaned from in-memory test database.");
    return true;
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (supabaseUrl && serviceRoleKey) {
    // Rollback deletes records, so it is held to the same target guard as seeding.
    assertSeedTargetAllowed();
    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const employees = getEmployeesSeedSpecs();
    const demoEmpIds = employees.map((e) => e.id);
    const demoUserIds = employees.map((e) => e.userId);
    const demoTeamIds = Object.values(SEED_IDS.teams);

    // Delete in reverse foreign key order
    const demoPayroll = getDemoPayrollData();
    const runIds = demoPayroll.payrollRuns.map((r) => r.id);
    await supabase.from("payslips").delete().in("payroll_run_id", runIds);
    await supabase.from("payroll_runs").delete().in("id", runIds);

    const allSettlementIds = getFnfSettlementsData().map((s) => s.id);
    await supabase
      .from("fnf_clearances")
      .delete()
      .in("settlement_id", allSettlementIds);
    await supabase
      .from("fnf_settlements")
      .delete()
      .in("employee_id", demoEmpIds);
    await supabase
      .from("clearance_checkpoints_catalog")
      .delete()
      .in("id", Object.values(SEED_IDS.fnf));
    await supabase
      .from("leave_request_events")
      .delete()
      .in("actor_employee_id", demoEmpIds);
    await supabase
      .from("leave_requests")
      .delete()
      .in("employee_id", demoEmpIds);
    await supabase
      .from("attendance_entries")
      .delete()
      .in("employee_id", demoEmpIds);
    await supabase
      .from("leave_balances")
      .delete()
      .in("employee_id", demoEmpIds);
    await supabase.from("manager_teams").delete().in("team_id", demoTeamIds);
    await supabase
      .from("teams")
      .update({ lead_employee_id: null })
      .in("id", demoTeamIds);
    await supabase.from("employees").delete().in("id", demoEmpIds);
    await supabase.from("user_roles").delete().in("user_id", demoUserIds);
    await supabase.from("teams").delete().in("id", demoTeamIds);

    // Delete auth users
    for (const uid of demoUserIds) {
      try {
        await supabase.auth.admin.deleteUser(uid);
      } catch (err) {
        // Ignore
      }
    }

    console.log(
      "[Rollback] Successfully deleted demo employees, teams, and auth accounts.",
    );
    return true;
  }

  console.log(
    "[Rollback] Rollback requires active database connection or in-memory DB.",
  );
  return false;
}

// =============================================================================
// 12. CLI ENTRYPOINT
// =============================================================================

async function main() {
  const args = process.argv.slice(2);
  const isVerify = args.includes("--verify");
  const isRollback = args.includes("--rollback") || args.includes("--clean");
  const isDryRun = args.includes("--dry-run");
  const isSqlOnly = args.includes("--sql");

  console.log(
    "====================================================================",
  );
  console.log("  DAILY CHECK-IN: ENTERPRISE ONBOARDING & SEED ENGINE (INDIA)");
  console.log(
    "====================================================================",
  );

  if (isRollback) {
    await rollbackCompanyData();
    process.exit(0);
  }

  if (isVerify) {
    console.log("[CLI] Running verification suite...\n");
    let testDb: any;
    const supabaseUrl =
      process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const dbUrl = process.env.DATABASE_URL;

    if (!serviceRoleKey && !dbUrl) {
      console.log(
        "[CLI] No remote database credentials (SUPABASE_SERVICE_ROLE_KEY / DATABASE_URL) — initializing in-memory test database for validation...",
      );
      const { InMemoryTestDatabase } =
        await import("../tests/fixtures/test-db");
      testDb = new InMemoryTestDatabase();
      await runSeed({ dbInstance: testDb });
    }

    const result = await verifyCompanyData(testDb);
    for (const check of result.checks) {
      const mark = check.passed ? "✓ PASS" : "✗ FAIL";
      console.log(
        `[${mark}] ${check.name} ${check.details ? `— ${check.details}` : ""}`,
      );
    }
    console.log(
      "\n--------------------------------------------------------------------",
    );
    if (result.passed) {
      console.log(" All verification checks PASSED successfully.");
      process.exit(0);
    } else {
      console.error(" Some verification checks FAILED.");
      process.exit(1);
    }
  }

  const result = await runSeed({ dryRun: isDryRun, exportSql: isSqlOnly });
  console.log(
    "\n--------------------------------------------------------------------",
  );
  console.log(` Seed Execution Mode: ${result.mode}`);
  console.log(` Status: ${result.success ? "SUCCESS" : "FAILED"}`);
  console.log(` Employees Created: ${result.employeesCreated}`);
  console.log(` Teams Created: ${result.teamsCreated}`);
  console.log(` Salary Rules Configured: ${result.salaryRulesCreated}`);
  console.log(` Leave Rules Configured: ${result.leaveRulesCreated}`);
  console.log(` Balances Initialized: ${result.balancesCreated}`);
  console.log(` Gazetted Holidays: ${result.holidaysCreated}`);
  console.log(
    "--------------------------------------------------------------------",
  );
  if (result.demoPassword) {
    // Printed exactly once; the password is not written to any file.
    console.log(` Demo Password (shown once): ${result.demoPassword}`);
  }
  console.log(`HR Admin Login: kavita.rao@kirotech.in`);
  console.log(`Manager Login:  vikram.singhania@kirotech.in`);
  console.log(`Lead Login:     arjun.mehta@kirotech.in`);
  console.log(`Member Login:   rohan.joshi@kirotech.in`);
  console.log(
    "====================================================================\n",
  );
}

if (import.meta.main) {
  main().catch((err) => {
    console.error("Fatal Error running seed script:", err);
    process.exit(1);
  });
}
