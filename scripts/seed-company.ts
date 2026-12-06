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
 * 10. Phase 6 data (ISS-07): documents (one per type), assets and assignments, an issued
 *     HR letter, reimbursement claims, tax declarations, onboarding tasks and probation,
 *     work sessions, notifications, salary history, team departments, a second location
 *     with its holiday calendar. Dates that flows read as 'today' are relative to the seed day.
 *
 * Safety: seed, rollback and dry-run only touch localhost targets unless
 * ALLOW_SEED=1 is set. A random demo password is generated per run and printed
 * once; the production migration URL is never read.
 *
 * Usage:
 *   bun scripts/seed-company.ts              # Seed database (Supabase API / Postgres / Mock)
 *   bun scripts/seed-company.ts --verify     # Validate hierarchy, rules, balances and sign-ins
 *   bun scripts/seed-company.ts --rollback   # Cleanly rollback demo data (incl. test personas)
 *   bun scripts/seed-company.ts --sql        # Export raw SQL script to drizzle/seed.sql
 *   bun scripts/seed-company.ts --dry-run    # Simulate execution and output report
 *
 * Flags:
 *   --with-test-personas   Also seed an admin-only user and a second HR user (for the
 *                          two-person payroll publish and F&F settle steps).
 *   --allow-remote         Required to target anything other than a local stack. The seed
 *                          prints the target host and refuses non-local hosts otherwise.
 *
 * The demo password is a constant in this file and is never printed.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as fs from "node:fs";
import * as path from "node:path";
import { createHmac, randomInt } from "node:crypto";
import { type ChainStage, validateChain } from "../src/lib/approval";
import type { Role } from "../src/lib/roles";
import { buildDocumentPath } from "../src/lib/documents";
import {
  formatLetterDate,
  formatLetterNumber,
  LETTER_TYPE_INFO,
} from "../src/lib/letters";
import { formatClaimAmount } from "../src/lib/reimbursements";
import { financialYearOf } from "../src/lib/tax-declarations";

/**
 * One seeded row: a plain object keyed by column name. The seed builds rows as literals, so each
 * column is read as `unknown` and narrowed where it is used.
 */
type SeedRow = Record<string, unknown>;

/** The in-memory stand-in the seed writes into (tests/fixtures/test-db.ts). */
interface SeedDbStandIn {
  tables: Record<string, SeedRow[]>;
}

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

  payroll: {
    juneRun: "a0000000-0000-4000-8000-000000000001",
    junePayslipHarish: "a0000000-0000-4000-8000-000000000002",
  },

  // Optional test personas (--with-test-personas). Same id families as the base personas,
  // numbered 9xx so they never collide with departments 1xx-4xx.
  testPersonas: {
    users: {
      adminOnly: "30000000-0000-4000-8000-000000000901",
      hrSecond: "30000000-0000-4000-8000-000000000902",
    },
    employees: {
      adminOnly: "20000000-0000-4000-8000-000000000901",
      hrSecond: "20000000-0000-4000-8000-000000000902",
    },
  },

  // Phase 6 data (ISS-07). One id family per table (e1..ed) so nothing collides with the
  // families above. Rows keyed by a date (work sessions, tax years) derive their id from the
  // date instead, so a re-seed on another day adds rows rather than colliding (phase6RowId).
  phase6: {
    locationChennai: "e1000000-0000-4000-8000-000000000001",
    documents: {
      rohanIdProof: "e3000000-0000-4000-8000-000000000001",
      rohanAddressProof: "e3000000-0000-4000-8000-000000000002",
      rohanDegree: "e3000000-0000-4000-8000-000000000003",
      ananyaExperience: "e3000000-0000-4000-8000-000000000004",
      ananyaOffer: "e3000000-0000-4000-8000-000000000005",
      rohanAppointmentLetter: "e3000000-0000-4000-8000-000000000006",
      harishRelieving: "e3000000-0000-4000-8000-000000000007",
      tusharContract: "e3000000-0000-4000-8000-000000000008",
      tanyaNoDues: "e3000000-0000-4000-8000-000000000009",
      receiptSubmittedClaim: "e3000000-0000-4000-8000-000000000010",
      receiptApprovedClaim: "e3000000-0000-4000-8000-000000000011",
    },
    assets: {
      rohanLaptop: "e4000000-0000-4000-8000-000000000001",
      tanyaLaptop: "e4000000-0000-4000-8000-000000000002",
      spareMonitor: "e4000000-0000-4000-8000-000000000003",
    },
    assetAssignments: {
      rohanLaptop: "e4100000-0000-4000-8000-000000000001",
      tanyaLaptop: "e4100000-0000-4000-8000-000000000002",
    },
    letterRohanAppointment: "e5000000-0000-4000-8000-000000000001",
    claims: {
      submitted: "e6100000-0000-4000-8000-000000000001",
      approved: "e6100000-0000-4000-8000-000000000002",
    },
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

/** Teams with their department (teams.department, 0043); departments match src/lib/departments.ts. */
export function getTeamsData() {
  return [
    {
      id: SEED_IDS.teams.frontend,
      name: "Frontend Platform",
      lead_employee_id: SEED_IDS.employees.tlFrontend,
      department: "Engineering",
    },
    {
      id: SEED_IDS.teams.backend,
      name: "Backend Infrastructure",
      lead_employee_id: SEED_IDS.employees.tlBackend,
      department: "Engineering",
    },
    {
      id: SEED_IDS.teams.devops,
      name: "DevOps & QA",
      lead_employee_id: SEED_IDS.employees.tlDevops,
      department: "Engineering",
    },
    {
      id: SEED_IDS.teams.product,
      name: "Product & Design",
      lead_employee_id: SEED_IDS.employees.tlProduct,
      department: "Product & Design",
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
  role: "hr_admin" | "manager" | "team_lead" | "employee" | "admin";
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

/**
 * Optional test personas (--with-test-personas): an admin-only user (role `admin`, no HR
 * role) and a second HR user. They make the two-person steps reachable: payroll publish
 * (0082) and F&F settle (0084) both require a confirmer different from the preparer.
 * Both live in the kirotech.in domain and reuse the deterministic id families.
 */
export function getTestPersonaSeedSpecs(): EmployeeSeedSpec[] {
  const hrId = SEED_IDS.employees.hrAdmin;
  return [
    {
      id: SEED_IDS.testPersonas.employees.adminOnly,
      userId: SEED_IDS.testPersonas.users.adminOnly,
      name: "Imran Qureshi",
      email: "imran.qureshi@kirotech.in",
      employeeCode: "KRO-901",
      role: "admin",
      teamId: null,
      reportingManagerId: hrId,
      skipLevelManagerId: null,
      hrContactId: hrId,
      joinDate: "2024-09-02",
      baseSalary: 110000,
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 9000,
      pan: "AQTPQ9011M",
      uan: "101004561901",
      esiNumber: null,
      phoneNumber: "+91 9845012901",
      designation: "Systems Administrator",
    },
    {
      id: SEED_IDS.testPersonas.employees.hrSecond,
      userId: SEED_IDS.testPersonas.users.hrSecond,
      name: "Priya Natarajan",
      email: "priya.natarajan@kirotech.in",
      employeeCode: "KRO-902",
      role: "hr_admin",
      teamId: null,
      reportingManagerId: hrId,
      skipLevelManagerId: null,
      hrContactId: hrId,
      joinDate: "2024-10-01",
      baseSalary: 85000,
      isPfEligible: true,
      pfCapped: true,
      isEsiEligible: false,
      monthlyTds: 4500,
      pan: "BRTPN9022N",
      uan: "101004561902",
      esiNumber: null,
      phoneNumber: "+91 9845012902",
      designation: "HR Business Partner",
    },
  ];
}

/** Base personas plus, when requested, the test personas. */
export function getAllPersonaSpecs(
  withTestPersonas: boolean,
): EmployeeSeedSpec[] {
  return withTestPersonas
    ? [...getEmployeesSeedSpecs(), ...getTestPersonaSeedSpecs()]
    : getEmployeesSeedSpecs();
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
    alumni_portal_days: 90, // D6: 90-day alumni portal window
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

  const rows = [];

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

/**
 * Demo payroll: the June 2026 run is inserted as a DRAFT, then its payslips (with the
 * NOT NULL `deductions` and the itemised components), and only then is the run moved
 * through the allowed transitions (0082): draft -> finalized (preparer) -> published
 * (a different confirmer holding payroll.publish). Inserting a published run first makes
 * the payslip trigger refuse every payslip (ISS-02).
 */
export function getDemoPayrollData() {
  const runId = SEED_IDS.payroll.juneRun;
  const payslipId = SEED_IDS.payroll.junePayslipHarish;
  const harishId = SEED_IDS.employees.pdMembers[3];

  const payrollRuns = [
    {
      id: runId,
      period_start: "2026-06-01",
      period_end: "2026-06-30",
      status: "draft" as const,
      rule_snapshot: {},
      created_by: SEED_IDS.employees.hrAdmin,
      created_at: "2026-07-01T08:00:00Z",
    },
  ];

  // 50,000 gross = 25,000 basic (50%) + 10,000 HRA + 15,000 special allowance.
  // Deductions 3,800 = PF 1,800 (capped) + PT 200 + welfare 1,800; net 46,200.
  const deduction_pf = 1800;
  const deduction_esi = 0;
  const deduction_pt = 200;
  const deduction_tds = 0;
  const deduction_other = 1800;
  const total_deductions =
    deduction_pf +
    deduction_esi +
    deduction_pt +
    deduction_tds +
    deduction_other;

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
      basic_wage: 25000,
      hra: 10000,
      special_allowance: 15000,
      gross_pay: 50000,
      pan: "YMDHP8901K",
      uan: "101004561404",
      esi_number: null,
      deduction_pf,
      deduction_esi,
      deduction_pt,
      deduction_tds,
      deduction_other,
      total_deductions,
      deductions: total_deductions,
      net_pay: 50000 - total_deductions,
    },
  ];

  return { payrollRuns, payslips };
}

export interface PayrollTransition {
  runId: string;
  from: "draft" | "finalized";
  to: "finalized" | "published";
  /** The signed-in user the transition runs as (auth.uid()). */
  actorUserId: string;
  at: string;
}

/**
 * The allowed status transitions for the demo run. Finalize runs as the HR admin. Publish
 * needs a *different* user holding payroll.publish (0082), so it is only emitted when a
 * second HR user is seeded (--with-test-personas); otherwise the run stays finalized.
 */
export function getDemoPayrollTransitions(options: {
  withTestPersonas: boolean;
}): PayrollTransition[] {
  const runId = SEED_IDS.payroll.juneRun;
  const transitions: PayrollTransition[] = [
    {
      runId,
      from: "draft",
      to: "finalized",
      actorUserId: SEED_IDS.users.hrAdmin,
      at: "2026-07-01T09:00:00Z",
    },
  ];
  if (options.withTestPersonas) {
    transitions.push({
      runId,
      from: "finalized",
      to: "published",
      actorUserId: SEED_IDS.testPersonas.users.hrSecond,
      at: "2026-07-01T10:00:00Z",
    });
  }
  return transitions;
}

/** The status the demo run ends in after the allowed transitions. */
export function getDemoPayrollTargetStatus(options: {
  withTestPersonas: boolean;
}): "finalized" | "published" {
  const transitions = getDemoPayrollTransitions(options);
  return transitions[transitions.length - 1]!.to;
}

// =============================================================================
// 7b. PHASE 6 DATA (ISS-07): documents, assets, letters, claims, tax declarations,
//     onboarding and probation, work sessions, notifications, salary history,
//     a second location with its holiday calendar
// =============================================================================

/** Private bucket of migration 0090; objects live at <employee_id>/<uuid>-<filename>. */
export const DOCUMENT_BUCKET = "employee-documents";

/** Today in India Standard Time (YYYY-MM-DD), the clock every 'today' flow reads. */
export function seedTodayIst(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(),
  );
}

function addDaysToIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday, for a calendar date. */
function weekdayOfIso(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

/** A wall-clock time in IST on `iso` as a UTC timestamp ("2026-10-30T03:50:00.000Z"). */
function istTimestamp(iso: string, hhmm: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return new Date(
    Date.UTC(y!, m! - 1, d!, hh!, mm!) - 330 * 60_000,
  ).toISOString();
}

function minutesToHhmm(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Deterministic id for a row keyed by a date or a year: the family prefix (8 hex digits) plus a
 * 12-digit tail such as <person 2><yyyymmdd 8><seq 2>. Same row, same id, on every run.
 */
export function phase6RowId(family: string, tail: string): string {
  if (!/^[0-9a-f]{8}$/.test(family) || !/^[0-9]{12}$/.test(tail)) {
    throw new Error(`[Seed] Bad phase 6 id parts: ${family} / ${tail}`);
  }
  return `${family}-0000-4000-8000-${tail}`;
}

/**
 * The document type catalogue of migrations 0090 and 0096, one type per category. The ids are
 * fallbacks only: on a migrated stack the rows already exist and keep their own ids, which the
 * seed resolves by key.
 */
export function getDocumentTypesData() {
  return [
    {
      key: "id_proof",
      label: "ID proof",
      requires_expiry: false,
      sort_order: 10,
    },
    {
      key: "address_proof",
      label: "Address proof",
      requires_expiry: false,
      sort_order: 20,
    },
    {
      key: "education_certificate",
      label: "Education certificate",
      requires_expiry: false,
      sort_order: 30,
    },
    {
      key: "experience_certificate",
      label: "Experience certificate",
      requires_expiry: false,
      sort_order: 40,
    },
    {
      key: "offer_letter",
      label: "Offer letter",
      requires_expiry: false,
      sort_order: 50,
    },
    {
      key: "appointment_letter",
      label: "Appointment letter",
      requires_expiry: false,
      sort_order: 60,
    },
    {
      key: "relieving_letter",
      label: "Relieving letter",
      requires_expiry: false,
      sort_order: 70,
    },
    {
      key: "contract",
      label: "Contract",
      requires_expiry: true,
      sort_order: 80,
    },
    { key: "other", label: "Other", requires_expiry: false, sort_order: 90 },
    {
      key: "receipt",
      label: "Receipt",
      requires_expiry: false,
      sort_order: 95,
    },
  ].map((t, i) => ({
    id: phase6RowId("e2000000", String(i + 1).padStart(12, "0")),
    ...t,
  }));
}

/** Reimbursement categories of migration 0096 (same fallback-id rule as document types). */
export function getReimbursementCategoriesData() {
  return [
    { key: "travel", label: "Travel", sort_order: 10 },
    { key: "meals", label: "Meals", sort_order: 20 },
    { key: "internet_phone", label: "Internet and phone", sort_order: 30 },
    { key: "medical", label: "Medical", sort_order: 40 },
    { key: "office_supplies", label: "Office supplies", sort_order: 50 },
    { key: "other", label: "Other", sort_order: 90 },
  ].map((c, i) => ({
    id: phase6RowId("e6000000", String(i + 1).padStart(12, "0")),
    ...c,
  }));
}

/** The second office (0095). Everyone else stays on the default Head Office (HO). */
export function getSecondLocationData() {
  return {
    id: SEED_IDS.phase6.locationChennai,
    name: "Chennai Development Centre",
    code: "CHN",
    city: "Chennai",
    state: "Tamil Nadu",
    active: true,
  };
}

/** Holidays that apply to the Chennai office only (company_holidays.location_id = CHN). */
export function getLocationHolidaysData() {
  const locationId = SEED_IDS.phase6.locationChennai;
  return [
    { name: "Pongal", date: "2026-01-15" },
    { name: "Thiruvalluvar Day", date: "2026-01-16" },
    { name: "Tamil New Year (Puthandu)", date: "2026-04-14" },
    { name: "Ayudha Pooja", date: "2026-10-19" },
  ].map((h, i) => ({
    id: phase6RowId("e1100000", String(i + 1).padStart(12, "0")),
    name: h.name,
    date: h.date,
    is_optional: false,
    year: 2026,
    location_id: locationId,
  }));
}

/** Divya Menon and Amitav Das (Backend Infrastructure) work from the Chennai office. */
export const SECOND_LOCATION_EMPLOYEE_IDS = [
  SEED_IDS.employees.beMembers[3],
  SEED_IDS.employees.beMembers[4],
];

/** Onboarding templates of migration 0094, in their sort order. */
const ONBOARDING_TEMPLATES = [
  {
    key: "email_and_system_accounts",
    title: "Create email and system accounts",
    category: "accounts",
    owner: "hr",
  },
  {
    key: "laptop_and_access_card",
    title: "Issue laptop and access card",
    category: "equipment",
    owner: "hr",
  },
  {
    key: "id_proof_upload",
    title: "Upload your ID proof",
    category: "documents",
    owner: "employee",
  },
  {
    key: "bank_details",
    title: "Share your bank details",
    category: "documents",
    owner: "employee",
  },
  {
    key: "induction_meeting",
    title: "Hold the induction meeting",
    category: "induction",
    owner: "manager",
  },
  {
    key: "policy_acknowledgement",
    title: "Read and acknowledge company policies",
    category: "induction",
    owner: "employee",
  },
  {
    key: "thirty_day_check_in",
    title: "30-day check-in",
    category: "induction",
    owner: "manager",
  },
] as const;

/**
 * A small, valid one-page PDF (ASCII only, so its byte length is its string length). The seed
 * stores it in the bucket so a seeded document downloads like an uploaded one.
 */
export function buildPlaceholderPdf(lines: string[]): Uint8Array {
  const escapePdf = (s: string) =>
    s.replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1");
  const content = lines
    .map(
      (line, i) =>
        `BT /F1 ${i === 0 ? 16 : 11} Tf 72 ${770 - i * 24} Td (${escapePdf(line)}) Tj ET`,
    )
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/** The working days before `today` (Mon-Fri, not a mandatory all-location holiday), newest first. */
export function lastWorkingDays(today: string, count: number): string[] {
  const holidays = new Set(
    getCompanyHolidaysData()
      .filter((h) => !h.is_optional)
      .map((h) => h.date),
  );
  const days: string[] = [];
  for (let back = 1; days.length < count && back <= 60; back++) {
    const day = addDaysToIso(today, -back);
    const dow = weekdayOfIso(day);
    if (dow === 0 || dow === 6 || holidays.has(day)) continue;
    days.push(day);
  }
  return days;
}

/**
 * Every Phase 6 row the seed writes, as plain table rows (real columns only). Pure: the same
 * `today` gives the same rows. Dates that a flow reads as 'today' or 'recent' are relative to
 * `today` (work sessions, claims, notifications, onboarding due dates, probation end, the
 * contract expiry, the tax year); everything else is fixed.
 */
export function getPhase6SeedData(todayStr?: string) {
  const today = todayStr || seedTodayIst();
  const day = (n: number) => addDaysToIso(today, n);
  const E = SEED_IDS.employees;
  const U = SEED_IDS.users;
  const P = SEED_IDS.phase6;
  const D = P.documents;
  const specs = new Map(getEmployeesSeedSpecs().map((e) => [e.id, e]));
  const spec = (id: string) => specs.get(id)!;
  const company = getCompanyProfileData();
  const hrUser = U.hrAdmin;

  // --- document types and categories (fallback ids; resolved by key at seed time)
  const documentTypes = getDocumentTypesData();
  const typeId = (key: string) => documentTypes.find((t) => t.key === key)!.id;
  const reimbursementCategories = getReimbursementCategoriesData();
  const categoryId = (key: string) =>
    reimbursementCategories.find((c) => c.key === key)!.id;

  // --- claims (relative): one pending in the approver's queue, one approved and unpaid
  const submittedClaimCreated = istTimestamp(day(-2), "10:15");
  const submittedExpense = day(-3);
  const approvedClaimCreated = istTimestamp(day(-10), "09:40");
  const approvedExpense = day(-12);
  const approvedDecidedAt = istTimestamp(day(-8), "11:30");
  const approvalComment = "Within the monthly internet allowance.";

  // --- the issued HR letter: Rohan Joshi's appointment letter, numbered in its own year
  const rohan = spec(E.feMembers[0]);
  const letterYear = Number(rohan.joinDate.slice(0, 4));
  const letterNumber = formatLetterNumber("appointment", letterYear, 1);
  const letterInfo = LETTER_TYPE_INFO.appointment;

  // --- documents: at least one per document type
  type DocSpec = {
    id: string;
    employeeId: string;
    typeKey: string;
    title: string;
    fileName: string;
    issuedOn: string | null;
    expiresOn: string | null;
    uploadedBy: string;
    createdAt: string;
  };
  const docSpecs: DocSpec[] = [
    {
      id: D.rohanIdProof,
      employeeId: rohan.id,
      typeKey: "id_proof",
      title: "Aadhaar card",
      fileName: "aadhaar-card.pdf",
      issuedOn: "2016-03-14",
      expiresOn: null,
      uploadedBy: hrUser,
      createdAt: istTimestamp(rohan.joinDate, "11:00"),
    },
    {
      id: D.rohanAddressProof,
      employeeId: rohan.id,
      typeKey: "address_proof",
      title: "Rental agreement (Indiranagar)",
      fileName: "rental-agreement.pdf",
      issuedOn: "2025-06-01",
      expiresOn: null,
      uploadedBy: U.feMembers[0],
      createdAt: istTimestamp("2025-06-03", "18:20"),
    },
    {
      id: D.rohanDegree,
      employeeId: rohan.id,
      typeKey: "education_certificate",
      title: "B.E. Computer Science degree certificate",
      fileName: "be-degree-certificate.pdf",
      issuedOn: "2019-07-15",
      expiresOn: null,
      uploadedBy: hrUser,
      createdAt: istTimestamp(rohan.joinDate, "11:05"),
    },
    {
      id: D.ananyaExperience,
      employeeId: E.feMembers[1],
      typeKey: "experience_certificate",
      title: "Experience certificate (previous employer)",
      fileName: "experience-certificate.pdf",
      issuedOn: "2024-02-09",
      expiresOn: null,
      uploadedBy: hrUser,
      createdAt: istTimestamp("2024-02-15", "11:00"),
    },
    {
      id: D.ananyaOffer,
      employeeId: E.feMembers[1],
      typeKey: "offer_letter",
      title: "Offer letter",
      fileName: "offer-letter.pdf",
      issuedOn: "2024-01-22",
      expiresOn: null,
      uploadedBy: hrUser,
      createdAt: istTimestamp("2024-01-22", "16:00"),
    },
    {
      id: D.rohanAppointmentLetter,
      employeeId: rohan.id,
      typeKey: letterInfo.documentTypeKey,
      title: `${letterInfo.label} ${letterNumber}`,
      fileName: `${letterNumber.replace(/\//g, "-")}.pdf`,
      issuedOn: rohan.joinDate,
      expiresOn: null,
      uploadedBy: hrUser,
      createdAt: istTimestamp(rohan.joinDate, "11:00"),
    },
    {
      id: D.harishRelieving,
      employeeId: E.pdMembers[3],
      typeKey: "relieving_letter",
      title: "Relieving letter",
      fileName: "relieving-letter.pdf",
      issuedOn: "2026-06-30",
      expiresOn: null,
      uploadedBy: hrUser,
      createdAt: istTimestamp("2026-06-30", "17:30"),
    },
    // A contract inside the 30-day reminder window, so /documents shows it as expiring soon.
    {
      id: D.tusharContract,
      employeeId: E.feMembers[4],
      typeKey: "contract",
      title: "Graduate internship contract",
      fileName: "internship-contract.pdf",
      issuedOn: "2024-06-01",
      expiresOn: day(21),
      uploadedBy: hrUser,
      createdAt: istTimestamp("2024-06-01", "10:30"),
    },
    {
      id: D.tanyaNoDues,
      employeeId: E.pdMembers[2],
      typeKey: "other",
      title: "No-dues declaration",
      fileName: "no-dues-declaration.pdf",
      issuedOn: "2026-09-10",
      expiresOn: null,
      uploadedBy: hrUser,
      createdAt: istTimestamp("2026-09-10", "15:00"),
    },
    {
      id: D.receiptSubmittedClaim,
      employeeId: E.feMembers[1],
      typeKey: "receipt",
      title: `Receipt: Travel ${submittedExpense}`,
      fileName: "cab-receipt.pdf",
      issuedOn: submittedExpense,
      expiresOn: null,
      uploadedBy: U.feMembers[1],
      createdAt: submittedClaimCreated,
    },
    {
      id: D.receiptApprovedClaim,
      employeeId: E.feMembers[2],
      typeKey: "receipt",
      title: `Receipt: Internet and phone ${approvedExpense}`,
      fileName: "broadband-bill.pdf",
      issuedOn: approvedExpense,
      expiresOn: null,
      uploadedBy: U.feMembers[2],
      createdAt: approvedClaimCreated,
    },
  ];
  const documentFiles = docSpecs.map((d) => {
    const owner = spec(d.employeeId);
    const bytes = buildPlaceholderPdf([
      company.legal_name,
      d.title,
      `Employee: ${owner.name} (${owner.employeeCode})`,
      "Seeded demonstration document. Not a real record.",
    ]);
    return {
      document_id: d.id,
      storage_path: buildDocumentPath(d.employeeId, d.id, d.fileName),
      content_type: "application/pdf" as const,
      bytes,
    };
  });
  const documents = docSpecs.map((d, i) => ({
    id: d.id,
    employee_id: d.employeeId,
    type_id: typeId(d.typeKey),
    title: d.title,
    file_name: d.fileName,
    storage_path: documentFiles[i]!.storage_path,
    content_type: documentFiles[i]!.content_type,
    size_bytes: documentFiles[i]!.bytes.byteLength,
    issued_on: d.issuedOn,
    expires_on: d.expiresOn,
    uploaded_by: d.uploadedBy,
    created_at: d.createdAt,
  }));

  const letterCounters = [
    { letter_type: "appointment", year: letterYear, last_number: 1 },
  ];
  const issuedLetters = [
    {
      id: P.letterRohanAppointment,
      employee_id: rohan.id,
      template_key: "appointment",
      letter_number: letterNumber,
      // The appointment template's placeholders (0093); never salary values.
      variables: {
        employee_name: rohan.name,
        designation: rohan.designation,
        company_name: company.legal_name,
        join_date: formatLetterDate(rohan.joinDate),
        employee_code: rohan.employeeCode,
        signatory_name: company.signatory_name,
        signatory_designation: company.signatory_designation,
      },
      salary_included: false,
      document_id: D.rohanAppointmentLetter,
      issued_by: hrUser,
      issued_at: istTimestamp(rohan.joinDate, "11:00"),
    },
  ];

  // --- assets: Rohan's laptop and Tanya Kapoor's laptop are out; a spare monitor is in store.
  // Rows go in as 'available'; the assignment trigger (0091) marks them assigned and gives
  // Tanya's open F&F settlement a "Return <asset>" clearance checkpoint.
  const assets = [
    {
      id: P.assets.rohanLaptop,
      tag: "KIRO-LT-0101",
      name: "MacBook Pro 14 (M3 Pro)",
      category: "laptop",
      serial_number: "C02ZK1ABMD6T",
      purchase_date: "2024-01-05",
      status: "available",
      notes: "Engineering laptop, 18 GB / 512 GB.",
    },
    {
      id: P.assets.tanyaLaptop,
      tag: "KIRO-LT-0403",
      name: "Dell Latitude 7440",
      category: "laptop",
      serial_number: "5CG3420K7Q",
      purchase_date: "2024-03-01",
      status: "available",
      notes: "Design laptop with calibrated display.",
    },
    {
      id: P.assets.spareMonitor,
      tag: "KIRO-MN-0017",
      name: "LG 27UP850 27-inch monitor",
      category: "monitor",
      serial_number: "LG27UP850-0017",
      purchase_date: "2025-02-12",
      status: "available",
      notes: "Spare monitor in the Bengaluru IT store.",
    },
  ];
  const assetAssignments = [
    {
      id: P.assetAssignments.rohanLaptop,
      asset_id: P.assets.rohanLaptop,
      employee_id: rohan.id,
      assigned_on: rohan.joinDate,
      assigned_by: hrUser,
      notes: "Issued on joining.",
    },
    {
      id: P.assetAssignments.tanyaLaptop,
      asset_id: P.assets.tanyaLaptop,
      employee_id: E.pdMembers[2],
      assigned_on: spec(E.pdMembers[2]).joinDate,
      assigned_by: hrUser,
      notes: "Issued on joining. Must come back before the F&F settles.",
    },
  ];

  const reimbursementClaims = [
    {
      id: P.claims.submitted,
      employee_id: E.feMembers[1],
      category_id: categoryId("travel"),
      amount: 1850,
      expense_date: submittedExpense,
      description: "Cab fare to the client design workshop at Whitefield",
      receipt_document_id: D.receiptSubmittedClaim,
      status: "pending",
      decided_by: null,
      decided_at: null,
      decision_comment: null,
      forced: false,
      created_at: submittedClaimCreated,
    },
    {
      id: P.claims.approved,
      employee_id: E.feMembers[2],
      category_id: categoryId("internet_phone"),
      amount: 999,
      expense_date: approvedExpense,
      description: "Home broadband for the on-call week",
      receipt_document_id: D.receiptApprovedClaim,
      status: "approved",
      decided_by: E.tlFrontend,
      decided_at: approvedDecidedAt,
      decision_comment: approvalComment,
      forced: false,
      created_at: approvedClaimCreated,
    },
  ];
  // The filing trigger (0096) only writes the 'submitted' event for a claim filed in the last
  // five minutes, so the seeded (older) claims carry their history explicitly.
  const reimbursementEvents = [
    {
      id: phase6RowId("e6200000", "000000000001"),
      claim_id: P.claims.submitted,
      action: "submitted",
      actor_employee_id: E.feMembers[1],
      actor_role: null,
      comment: null,
      created_at: submittedClaimCreated,
    },
    {
      id: phase6RowId("e6200000", "000000000002"),
      claim_id: P.claims.approved,
      action: "submitted",
      actor_employee_id: E.feMembers[2],
      actor_role: null,
      comment: null,
      created_at: approvedClaimCreated,
    },
    {
      id: phase6RowId("e6200000", "000000000003"),
      claim_id: P.claims.approved,
      action: "approved",
      actor_employee_id: E.tlFrontend,
      actor_role: "team_lead",
      comment: approvalComment,
      created_at: approvedDecidedAt,
    },
  ];

  // --- tax declarations for the financial year that contains `today` (id carries the year)
  const financialYear = financialYearOf(today);
  const fyStart = financialYear.slice(0, 4);
  const taxRow = (n: number, row: Record<string, unknown>) => ({
    id: phase6RowId("ea000000", `${String(n).padStart(4, "0")}${fyStart}0000`),
    financial_year: financialYear,
    section_80c: 0,
    section_80d: 0,
    section_80ccd_1b: 0,
    section_80e: 0,
    section_80g: 0,
    section_80tta: 0,
    section_24b: 0,
    annual_rent_paid: 0,
    landlord_pan: null,
    metro_city: false,
    other_exemptions: 0,
    verified_by: null,
    verified_at: null,
    ...row,
  });
  const taxDeclarations = [
    taxRow(1, {
      employee_id: E.manager,
      regime: "old",
      section_80c: 150000,
      section_80d: 25000,
      section_80ccd_1b: 50000,
      section_24b: 200000,
      status: "verified",
      verified_by: E.hrAdmin,
      verified_at: istTimestamp(day(-5), "15:00"),
    }),
    taxRow(2, {
      employee_id: E.tlBackend,
      regime: "old",
      section_80c: 120000,
      section_80d: 15000,
      annual_rent_paid: 300000,
      landlord_pan: "AQKPR4821L",
      status: "submitted",
    }),
    taxRow(3, { employee_id: rohan.id, regime: "new", status: "submitted" }),
  ];

  // --- onboarding checklist and probation for Meenakshi Sundaram (relative due dates)
  const meenakshi = E.tlProduct;
  const taskPlan: Record<
    string,
    {
      due: number;
      status: "pending" | "done" | "waived";
      by?: string;
      at?: number;
      note?: string;
    }
  > = {
    email_and_system_accounts: { due: -6, status: "done", by: hrUser, at: -6 },
    laptop_and_access_card: { due: -6, status: "done", by: hrUser, at: -5 },
    id_proof_upload: { due: -3, status: "pending" },
    bank_details: {
      due: -3,
      status: "waived",
      by: hrUser,
      at: -2,
      note: "Bank details already on file from the payroll migration.",
    },
    induction_meeting: { due: -5, status: "done", by: U.manager, at: -5 },
    policy_acknowledgement: { due: 1, status: "pending" },
    thirty_day_check_in: { due: 24, status: "pending" },
  };
  const onboardingTasks = ONBOARDING_TEMPLATES.map((t, i) => {
    const plan = taskPlan[t.key]!;
    return {
      id: phase6RowId("eb000000", String(i + 1).padStart(12, "0")),
      employee_id: meenakshi,
      template_key: t.key,
      title: t.title,
      category: t.category,
      owner: t.owner,
      due_on: day(plan.due),
      required: true,
      status: plan.status,
      completed_by: plan.status === "pending" ? null : (plan.by ?? null),
      completed_at:
        plan.status === "pending"
          ? null
          : istTimestamp(day(plan.at ?? 0), "12:00"),
      note: plan.note ?? null,
    };
  });
  const probation = {
    employee_id: meenakshi,
    probation_end_date: day(7),
    probation_status: "on_probation",
    probation_confirmed_on: null,
  };

  // --- work sessions: Frontend Platform, the last 5 working days, office check-in, a lunch
  // break and check-out. Days the person is on leave (or has a demo entry) are skipped.
  const demoOps = getDemoAttendanceAndRequests(today);
  const busy = new Set<string>([
    ...demoOps.attendanceEntries.map((a) => `${a.employee_id}|${a.date}`),
    ...demoOps.leaveRequests
      .filter((r) => r.status === "pending" || r.status === "approved")
      .map((r) => `${r.employee_id}|${r.date}`),
  ]);
  const frontendTeam = [E.tlFrontend, ...E.feMembers];
  const workingDays = lastWorkingDays(today, 5);
  const workSessions = [];
  const workBreaks = [];
  const sessionAttendance = [];
  for (const [i, employeeId] of frontendTeam.entries()) {
    for (const [k, date] of workingDays.entries()) {
      if (busy.has(`${employeeId}|${date}`)) continue;
      const tail = `${String(i + 1).padStart(2, "0")}${date.replace(/-/g, "")}00`;
      const checkIn = 9 * 60 + 10 + ((i * 7 + k * 11) % 30);
      const breakStart = 13 * 60 + ((i * 5 + k * 3) % 20);
      const breakMinutes = 30 + ((i + k) % 3) * 10;
      const checkOut = 18 * 60 + 15 + ((i * 13 + k * 7) % 40);
      const sessionId = phase6RowId("e7000000", tail);
      workSessions.push({
        id: sessionId,
        employee_id: employeeId,
        date,
        check_in_at: istTimestamp(date, minutesToHhmm(checkIn)),
        check_out_at: istTimestamp(date, minutesToHhmm(checkOut)),
        auto_checked_out: false,
        worked_minutes: checkOut - checkIn - breakMinutes,
        break_minutes: breakMinutes,
        note: null,
      });
      workBreaks.push({
        id: phase6RowId("e8000000", tail),
        session_id: sessionId,
        employee_id: employeeId,
        kind: "lunch",
        started_at: istTimestamp(date, minutesToHhmm(breakStart)),
        ended_at: istTimestamp(date, minutesToHhmm(breakStart + breakMinutes)),
        minutes: breakMinutes,
        note: null,
      });
      sessionAttendance.push({
        id: phase6RowId("e9000000", tail),
        employee_id: employeeId,
        date,
        code_id: SEED_IDS.codes.present,
        approval_state: "approved",
        leave_request_id: null,
        note: "Office check-in",
      });
    }
  }

  // --- notifications (recent): the bell for an approver, a manager and the employees
  const R = SEED_IDS.requests;
  const rejectionComment =
    demoOps.leaveRequestEvents.find(
      (ev) => ev.request_id === R.rejected && ev.action === "rejected",
    )?.comment ?? "";
  const notification = (n: number, row: Record<string, unknown>) => ({
    id: phase6RowId("ec000000", String(n).padStart(12, "0")),
    read_at: null,
    ...row,
  });
  const notifications = [
    notification(1, {
      user_id: U.tlFrontend,
      type: "approval_waiting",
      related_entity_type: "leave_request",
      related_entity_id: R.pendingLead,
      message: `A leave request for ${day(5)} is waiting for your decision.`,
      created_at: istTimestamp(day(-1), "14:31"),
    }),
    notification(2, {
      user_id: U.manager,
      type: "approval_waiting",
      related_entity_type: "leave_request",
      related_entity_id: R.pendingMgr,
      message: `A leave request for ${day(5)} is waiting for your decision.`,
      created_at: istTimestamp(day(-1), "16:31"),
    }),
    notification(3, {
      user_id: U.feMembers[2],
      type: "request_rejected",
      related_entity_type: "leave_request",
      related_entity_id: R.rejected,
      message: `Your leave request for ${day(7)} was rejected: ${rejectionComment}`,
      read_at: istTimestamp(day(-2), "18:00"),
      created_at: istTimestamp(day(-2), "15:35"),
    }),
    notification(4, {
      user_id: U.feMembers[0],
      type: "request_approved",
      related_entity_type: "leave_request",
      related_entity_id: R.approvedRohan,
      message: `Your leave request for ${day(-1)} was approved.`,
      read_at: istTimestamp(day(-1), "19:00"),
      created_at: istTimestamp(day(-1), "17:31"),
    }),
    notification(5, {
      user_id: U.tlFrontend,
      type: "reimbursement_submitted",
      related_entity_type: "reimbursement_claim",
      related_entity_id: P.claims.submitted,
      message: `${spec(E.feMembers[1]).name} submitted a reimbursement claim of ${formatClaimAmount(1850)}. Review it in Approvals.`,
      created_at: submittedClaimCreated,
    }),
    notification(6, {
      user_id: U.feMembers[2],
      type: "reimbursement_approved",
      related_entity_type: "reimbursement_claim",
      related_entity_id: P.claims.approved,
      message: `Your reimbursement claim of ${formatClaimAmount(999)} was approved. It will be paid in the next payroll run.`,
      created_at: approvedDecidedAt,
    }),
  ];

  // --- salary history: joining salary, then the April 2026 annual revision to today's salary
  const revisionDate = "2026-04-01";
  const salaryHistory = getEmployeesSeedSpecs().flatMap((e) => {
    const tail = e.id.slice(-12);
    return [
      {
        id: phase6RowId("ed000000", tail),
        employee_id: e.id,
        effective_from: e.joinDate,
        effective_to: revisionDate,
        base_salary: Math.round((e.baseSalary * 0.9) / 500) * 500,
        reason: "Joining salary",
        revised_by: E.hrAdmin,
      },
      {
        id: phase6RowId("ed100000", tail),
        employee_id: e.id,
        effective_from: revisionDate,
        effective_to: null,
        base_salary: e.baseSalary,
        reason: "Annual Revision",
        revised_by: E.hrAdmin,
      },
    ];
  });

  return {
    today,
    teams: getTeamsData(),
    locations: [getSecondLocationData()],
    locationHolidays: getLocationHolidaysData(),
    locationEmployeeIds: SECOND_LOCATION_EMPLOYEE_IDS,
    probation,
    documentTypes,
    documents,
    documentFiles,
    letterCounters,
    issuedLetters,
    assets,
    assetAssignments,
    reimbursementCategories,
    reimbursementClaims,
    reimbursementEvents,
    taxDeclarations,
    onboardingTasks,
    workSessions,
    workBreaks,
    sessionAttendance,
    notifications,
    salaryHistory,
  };
}

export type Phase6SeedData = ReturnType<typeof getPhase6SeedData>;

/** Row counts the seed writes and seed:verify expects (REQ-029, ISS-07). */
export function expectedPhase6Counts() {
  return {
    teamsWithDepartment: getTeamsData().length,
    locationHolidays: getLocationHolidaysData().length,
    locationEmployees: SECOND_LOCATION_EMPLOYEE_IDS.length,
    documentTypes: getDocumentTypesData().length,
    documents: Object.keys(SEED_IDS.phase6.documents).length,
    assets: Object.keys(SEED_IDS.phase6.assets).length,
    openAssignments: Object.keys(SEED_IDS.phase6.assetAssignments).length,
    issuedLetters: 1,
    reimbursementCategories: getReimbursementCategoriesData().length,
    claims: Object.keys(SEED_IDS.phase6.claims).length,
    taxDeclarationEmployees: 3,
    onboardingTasks: ONBOARDING_TEMPLATES.length,
    workSessionDays: 5,
    workSessionPeople: 1 + SEED_IDS.employees.feMembers.length,
    notifications: 6,
    salaryHistory: getEmployeesSeedSpecs().length * 2,
  };
}

/** Counts actually generated for one seed day (work sessions skip leave days). */
export function phase6Counts(data: Phase6SeedData) {
  return {
    locations: data.locations.length,
    locationHolidays: data.locationHolidays.length,
    documents: data.documents.length,
    assets: data.assets.length,
    assetAssignments: data.assetAssignments.length,
    issuedLetters: data.issuedLetters.length,
    reimbursementClaims: data.reimbursementClaims.length,
    taxDeclarations: data.taxDeclarations.length,
    onboardingTasks: data.onboardingTasks.length,
    workSessions: data.workSessions.length,
    notifications: data.notifications.length,
    salaryHistory: data.salaryHistory.length,
  };
}

// =============================================================================
// 8. SQL SCRIPT GENERATOR (FOR DIRECT PSQL OR SUPABASE SQL EDITOR)
// =============================================================================

export function generateSqlScript(
  options: { withTestPersonas?: boolean } = {},
): string {
  const withTestPersonas = options.withTestPersonas === true;
  const comp = getCompanyProfileData();
  const teams = getTeamsData();
  const codes = getAttendanceCodesData();
  const employees = getAllPersonaSpecs(withTestPersonas);
  const baseEmployees = getEmployeesSeedSpecs();
  const sRules = getSalaryRulesData();
  const lRules = getLeaveRulesData();
  const chains = getApprovalChainsData();
  const stages = getApprovalChainStagesData();
  const holidays = getCompanyHolidaysData();
  const balances = getLeaveBalancesData(baseEmployees);
  const demoOps = getDemoAttendanceAndRequests();
  const demoPayroll = getDemoPayrollData();
  const payrollTransitions = getDemoPayrollTransitions({ withTestPersonas });

  const escapeStr = (val: string | null | undefined) =>
    val === null || val === undefined ? "NULL" : `'${val.replace(/'/g, "''")}'`;
  const jsonStr = (val: SeedRow) =>
    `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;

  const sql: string[] = [
    `-- =============================================================================`,
    `-- COMPLETE DEMO SEED SCRIPT: REALISTIC INDIAN COMPANY ONBOARDING FLOW`,
    `-- Generated automatically by scripts/seed-company.ts`,
    `-- =============================================================================`,
    `BEGIN;`,
    ``,
    `-- 0. Guard: this script writes public.* only. It cannot create logins (auth.users), so it`,
    `--    refuses to run unless every seeded persona already has its auth.users row (ISS-04).`,
    `--    Create the logins first with: bun run seed (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY).`,
    `DO $$`,
    `DECLARE`,
    `  v_expected uuid[] := ARRAY[${employees.map((e) => `'${e.userId}'::uuid`).join(", ")}];`,
    `  v_missing integer;`,
    `BEGIN`,
    `  SELECT count(*) INTO v_missing`,
    `  FROM unnest(v_expected) AS want(id)`,
    `  WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = want.id);`,
    `  IF v_missing > 0 THEN`,
    `    RAISE EXCEPTION 'Seed refused: % of % seeded personas have no auth.users row, so nobody could sign in. Run "bun run seed" against the local Supabase API (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) first.', v_missing, array_length(v_expected, 1);`,
    `  END IF;`,
    `END $$;`,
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

  sql.push(
    ``,
    `-- 3. Departments / Teams (lead_employee_id deferred; teams.department from 0043)`,
  );
  for (const t of teams) {
    sql.push(
      `INSERT INTO public.teams (id, name, lead_employee_id, department)`,
      `VALUES ('${t.id}', ${escapeStr(t.name)}, NULL, ${escapeStr(t.department)})`,
      `ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, department = EXCLUDED.department;`,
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

  sql.push(
    ``,
    `-- 11. Company Holidays (2026). Keyed by id: the date key is a partial index since 0095.`,
  );
  for (const h of holidays) {
    sql.push(
      `INSERT INTO public.company_holidays (id, name, date, is_optional, year)`,
      `VALUES ('${h.id}', ${escapeStr(h.name)}, '${h.date}', ${h.is_optional}, ${h.year})`,
      `ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;`,
    );
  }

  sql.push(``, `-- 12. Cumulative Leave Balances (2026)`);
  for (const b of balances) {
    sql.push(
      `INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)`,
      `VALUES ('${b.id}', '${b.employee_id}', ${b.year}, ${b.carried_forward_days}, ${b.accrued_days}, ${b.used_days}, '${b.code_id}')`,
      `ON CONFLICT (employee_id, code_id, year) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;`,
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
      `ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;`,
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
    `ON CONFLICT (id) DO UPDATE SET default_notice_days = EXCLUDED.default_notice_days, alumni_portal_days = EXCLUDED.alumni_portal_days, encashment_divisor = EXCLUDED.encashment_divisor;`,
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

  sql.push(
    ``,
    `-- 16. Demo Payroll: run inserted as DRAFT, then payslips, then allowed transitions (0082).`,
    `--     Locked (finalized/published) rows are never rewritten: DO NOTHING on conflict.`,
  );
  for (const pr of demoPayroll.payrollRuns) {
    sql.push(
      `INSERT INTO public.payroll_runs (id, period_start, period_end, status, rule_snapshot, created_by, created_at)`,
      `VALUES ('${pr.id}', '${pr.period_start}', '${pr.period_end}', '${pr.status}', ${jsonStr(pr.rule_snapshot)}, '${pr.created_by}', '${pr.created_at}')`,
      `ON CONFLICT (id) DO NOTHING;`,
    );
  }

  for (const ps of demoPayroll.payslips) {
    sql.push(
      `INSERT INTO public.payslips (`,
      `  id, payroll_run_id, employee_id, employee_name, period_start, period_end,`,
      `  present_days, paid_holidays, week_offs, on_duty_wfh_days, comp_off_days, casual_leave_days,`,
      `  late_arrivals, loss_of_pay_days, payable_days, base_salary, basic_wage, hra, special_allowance, gross_pay,`,
      `  pan, uan, esi_number, deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other,`,
      `  total_deductions, deductions, net_pay`,
      `) SELECT`,
      `  '${ps.id}', '${ps.payroll_run_id}', '${ps.employee_id}', ${escapeStr(ps.employee_name)}, '${ps.period_start}', '${ps.period_end}',`,
      `  ${ps.present_days}, ${ps.paid_holidays}, ${ps.week_offs}, ${ps.on_duty_wfh_days}, ${ps.comp_off_days}, ${ps.casual_leave_days},`,
      `  ${ps.late_arrivals}, ${ps.loss_of_pay_days}, ${ps.payable_days}, ${ps.base_salary}, ${ps.basic_wage}, ${ps.hra}, ${ps.special_allowance}, ${ps.gross_pay},`,
      `  ${escapeStr(ps.pan)}, ${escapeStr(ps.uan)}, ${escapeStr(ps.esi_number)}, ${ps.deduction_pf}, ${ps.deduction_esi}, ${ps.deduction_pt}, ${ps.deduction_tds}, ${ps.deduction_other},`,
      `  ${ps.total_deductions}, ${ps.deductions}, ${ps.net_pay}`,
      `WHERE (SELECT status FROM public.payroll_runs WHERE id = '${ps.payroll_run_id}') = 'draft'`,
      `ON CONFLICT (payroll_run_id, employee_id) DO NOTHING;`,
    );
  }

  // Transitions run as the acting user: auth.uid() reads request.jwt.claims / request.jwt.claim.sub,
  // which the guard trigger (0082) checks for payroll.run / payroll.publish and the two-person rule.
  sql.push(`DO $$`, `DECLARE`, `  v_status text;`, `BEGIN`);
  for (const t of payrollTransitions) {
    const claims = JSON.stringify({
      sub: t.actorUserId,
      role: "authenticated",
    });
    const extraCol = t.to === "finalized" ? "finalized_at" : "published_at";
    sql.push(
      `  SELECT status INTO v_status FROM public.payroll_runs WHERE id = '${t.runId}';`,
      `  IF v_status = '${t.from}' THEN`,
      `    PERFORM set_config('request.jwt.claims', ${escapeStr(claims)}, true);`,
      `    PERFORM set_config('request.jwt.claim.sub', '${t.actorUserId}', true);`,
      `    UPDATE public.payroll_runs SET status = '${t.to}', ${extraCol} = '${t.at}' WHERE id = '${t.runId}';`,
      `  END IF;`,
    );
  }
  sql.push(
    `  PERFORM set_config('request.jwt.claims', '', true);`,
    `  PERFORM set_config('request.jwt.claim.sub', '', true);`,
    `END $$;`,
  );

  sql.push(...generatePhase6Sql(getPhase6SeedData()));

  sql.push(``, `COMMIT;`, ``);
  return sql.join("\n");
}

/** A SQL literal for a seed value (strings quoted, objects as jsonb). Seed data only. */
function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
}

/**
 * INSERT for one row. `raw` replaces a column's literal with a SQL expression (a lookup by key);
 * `where` turns it into INSERT ... SELECT ... WHERE, so a row whose parent is missing (or that
 * exists already, where a BEFORE INSERT guard would refuse it) is simply not inserted.
 */
function sqlInsertRow(
  table: string,
  row: Record<string, unknown>,
  tail: string,
  options: { raw?: Record<string, string>; where?: string } = {},
): string {
  const cols = Object.keys(row);
  const values = cols.map((c) => options.raw?.[c] ?? sqlLiteral(row[c]));
  const head = `INSERT INTO public.${table} (${cols.join(", ")})`;
  return options.where
    ? `${head} SELECT ${values.join(", ")} WHERE ${options.where} ${tail};`
    : `${head} VALUES (${values.join(", ")}) ${tail};`;
}

/**
 * Phase 6 section of the SQL script (ISS-07). Lifecycle rows (claims, letters, assignments,
 * sessions, notifications, history) are insert-only: ON CONFLICT DO NOTHING, so a re-run never
 * rewrites what a user or a flow changed since. Catalogue rows are resolved by key.
 * Files are not uploaded in SQL mode; only supabase_client mode stores the placeholder PDFs.
 */
export function generatePhase6Sql(data: Phase6SeedData): string[] {
  const out: string[] = [
    ``,
    `-- 17. Phase 6 data (ISS-07). Relative dates are computed for seed day ${data.today} (IST).`,
    `-- 17a. Second location, its holiday calendar, who works there; probation for Meenakshi Sundaram`,
  ];
  for (const loc of data.locations) {
    out.push(
      sqlInsertRow(
        "locations",
        loc,
        `ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, city = EXCLUDED.city, state = EXCLUDED.state`,
      ),
    );
  }
  for (const h of data.locationHolidays) {
    out.push(
      sqlInsertRow("company_holidays", h, `ON CONFLICT (id) DO NOTHING`),
    );
  }
  out.push(
    `UPDATE public.employees SET location_id = ${sqlLiteral(data.locations[0]!.id)} WHERE id IN (${data.locationEmployeeIds.map(sqlLiteral).join(", ")});`,
    `UPDATE public.employees SET probation_end_date = ${sqlLiteral(data.probation.probation_end_date)}, probation_status = ${sqlLiteral(data.probation.probation_status)}, probation_confirmed_on = NULL WHERE id = ${sqlLiteral(data.probation.employee_id)};`,
    ``,
    `-- 17b. Document types (one per category; the 0090/0096 rows win) and employee documents`,
  );
  const typeKeyById = new Map(data.documentTypes.map((t) => [t.id, t.key]));
  for (const t of data.documentTypes) {
    out.push(sqlInsertRow("document_types", t, `ON CONFLICT (key) DO NOTHING`));
  }
  for (const d of data.documents) {
    out.push(
      sqlInsertRow("employee_documents", d, `ON CONFLICT (id) DO NOTHING`, {
        raw: {
          type_id: `(SELECT id FROM public.document_types WHERE key = ${sqlLiteral(typeKeyById.get(d.type_id))})`,
        },
      }),
    );
  }
  out.push(
    ``,
    `-- 17c. Issued HR letter; its number is reserved in letter_counters`,
  );
  for (const c of data.letterCounters) {
    out.push(
      sqlInsertRow(
        "letter_counters",
        c,
        `ON CONFLICT (letter_type, year) DO UPDATE SET last_number = GREATEST(public.letter_counters.last_number, EXCLUDED.last_number)`,
      ),
    );
  }
  for (const l of data.issuedLetters) {
    out.push(sqlInsertRow("issued_letters", l, `ON CONFLICT (id) DO NOTHING`));
  }
  out.push(
    ``,
    `-- 17d. Assets. The assignment guard (0091) refuses an asset that is already out, so an`,
    `--      assignment is inserted only when it does not exist yet.`,
  );
  for (const a of data.assets) {
    out.push(sqlInsertRow("assets", a, `ON CONFLICT (id) DO NOTHING`));
  }
  for (const a of data.assetAssignments) {
    out.push(
      sqlInsertRow("asset_assignments", a, `ON CONFLICT (id) DO NOTHING`, {
        where: `NOT EXISTS (SELECT 1 FROM public.asset_assignments WHERE id = ${sqlLiteral(a.id)})`,
      }),
    );
  }
  out.push(``, `-- 17e. Reimbursement categories, claims and their history`);
  const categoryKeyById = new Map(
    data.reimbursementCategories.map((c) => [c.id, c.key]),
  );
  for (const c of data.reimbursementCategories) {
    out.push(
      sqlInsertRow(
        "reimbursement_categories",
        c,
        `ON CONFLICT (key) DO NOTHING`,
      ),
    );
  }
  for (const c of data.reimbursementClaims) {
    out.push(
      sqlInsertRow("reimbursement_claims", c, `ON CONFLICT (id) DO NOTHING`, {
        raw: {
          category_id: `(SELECT id FROM public.reimbursement_categories WHERE key = ${sqlLiteral(categoryKeyById.get(c.category_id))})`,
        },
      }),
    );
  }
  for (const ev of data.reimbursementEvents) {
    out.push(
      sqlInsertRow("reimbursement_events", ev, `ON CONFLICT (id) DO NOTHING`),
    );
  }
  out.push(``, `-- 17f. Tax declarations and the onboarding checklist`);
  for (const t of data.taxDeclarations) {
    out.push(
      sqlInsertRow(
        "employee_tax_declarations",
        t,
        `ON CONFLICT (employee_id, financial_year) DO NOTHING`,
      ),
    );
  }
  for (const t of data.onboardingTasks) {
    out.push(
      sqlInsertRow(
        "onboarding_tasks",
        t,
        `ON CONFLICT (employee_id, template_key) DO NOTHING`,
      ),
    );
  }
  out.push(
    ``,
    `-- 17g. Work sessions (Frontend Platform, last 5 working days). A day that already has a`,
    `--      session keeps it; breaks and attendance follow only the seeded sessions.`,
  );
  for (const s of data.workSessions) {
    out.push(
      sqlInsertRow(
        "work_sessions",
        s,
        `ON CONFLICT (employee_id, date) DO NOTHING`,
      ),
    );
  }
  const sessionExists = (id: string) =>
    `EXISTS (SELECT 1 FROM public.work_sessions WHERE id = ${sqlLiteral(id)})`;
  for (const b of data.workBreaks) {
    out.push(
      sqlInsertRow("work_breaks", b, `ON CONFLICT (id) DO NOTHING`, {
        where: sessionExists(String(b.session_id)),
      }),
    );
  }
  data.sessionAttendance.forEach((a, i) => {
    out.push(
      sqlInsertRow(
        "attendance_entries",
        a,
        `ON CONFLICT (employee_id, date, slot) DO NOTHING`,
        { where: sessionExists(String(data.workSessions[i]!.id)) },
      ),
    );
  });
  out.push(``, `-- 17h. Notifications and salary history`);
  for (const n of data.notifications) {
    out.push(sqlInsertRow("notifications", n, `ON CONFLICT (id) DO NOTHING`));
  }
  for (const h of data.salaryHistory) {
    out.push(
      sqlInsertRow("employee_salary_history", h, `ON CONFLICT (id) DO NOTHING`),
    );
  }
  return out;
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
  /** Phase 6 rows written (ISS-07); absent for dry runs and SQL export. */
  phase6?: ReturnType<typeof phase6Counts>;
  mode: "supabase_client" | "postgres_direct" | "mock_in_memory" | "sql_export";
  message: string;
  /** Set only for supabase_client runs; shown once by the CLI, never stored. */
  demoPassword?: string;
}

export interface SeedOptions {
  dbInstance?: SeedDbStandIn;
  dryRun?: boolean;
  exportSql?: boolean;
  /** Also seed the admin-only and second-HR test personas (idempotent). */
  withTestPersonas?: boolean;
  /** Allow a non-local target host. Without it the seed refuses remote hosts (ISS-09). */
  allowRemote?: boolean | undefined;
  /** Test hook: the seed day for relative Phase 6 dates (defaults to today in IST). */
  today?: string | undefined;
}

/**
 * The three stage columns validateChain reads, taken from an untyped stand-in row. This is the one
 * place the stand-in's values are asserted to their column types.
 */
function toChainStage(s: SeedRow): ChainStage {
  return {
    stage_order: s.stage_order as number,
    approver_role: s.approver_role as Role,
    timeout_days: s.timeout_days as number | null,
  };
}

/**
 * Writes the Phase 6 rows into the in-memory stand-in and plays the database's part: the asset
 * assignment trigger (0091) marks assets assigned and gives Tanya Kapoor's open settlement its
 * "Return <asset>" checkpoint, and the employee columns (location, probation) are set.
 */
export function applyPhase6InMemory(
  db: SeedDbStandIn,
  data: Phase6SeedData,
): Phase6SeedData {
  const t = db.tables;
  const byId = <T extends SeedRow>(existing: T[] | undefined, rows: T[]) => {
    const ids = new Set(rows.map((r) => r.id));
    return [
      ...(existing ?? []).filter((r) => !ids.has(r.id)),
      ...rows.map((r) => ({ ...r })),
    ];
  };

  t.locations = byId(t.locations, data.locations);
  t.company_holidays = byId(t.company_holidays, data.locationHolidays);
  const locationEmployees = new Set<unknown>(data.locationEmployeeIds);
  for (const e of t.employees ?? []) {
    if (locationEmployees.has(e.id)) e.location_id = data.locations[0]!.id;
    if (e.id === data.probation.employee_id) {
      e.probation_end_date = data.probation.probation_end_date;
      e.probation_status = data.probation.probation_status;
      e.probation_confirmed_on = data.probation.probation_confirmed_on;
    }
  }

  t.document_types = byId(t.document_types, data.documentTypes);
  t.employee_documents = byId(t.employee_documents, data.documents);
  t.letter_counters = data.letterCounters.map((c) => ({ ...c }));
  t.issued_letters = byId(t.issued_letters, data.issuedLetters);

  t.assets = byId(t.assets, data.assets);
  t.asset_assignments = byId(t.asset_assignments, data.assetAssignments);
  const settlements = t.fnf_settlements ?? [];
  t.fnf_clearances = t.fnf_clearances ?? [];
  data.assetAssignments.forEach((a, i) => {
    const asset = t.assets.find((x: SeedRow) => x.id === a.asset_id);
    if (asset) asset.status = "assigned";
    const open = settlements.find(
      (s) => s.employee_id === a.employee_id && s.status !== "settled",
    );
    const linked = t.fnf_clearances.some(
      (c: SeedRow) => c.asset_assignment_id === a.id,
    );
    if (open && asset && !linked) {
      t.fnf_clearances.push({
        id: phase6RowId("e4200000", String(i + 1).padStart(12, "0")),
        settlement_id: open.id,
        checkpoint_name: `Return ${asset.name}`,
        department: "Assets",
        status: "pending",
        recovery_amount: 0,
        notes: null,
        asset_assignment_id: a.id,
      });
    }
  });

  t.reimbursement_categories = byId(
    t.reimbursement_categories,
    data.reimbursementCategories,
  );
  t.reimbursement_claims = byId(
    t.reimbursement_claims,
    data.reimbursementClaims,
  );
  t.reimbursement_events = byId(
    t.reimbursement_events,
    data.reimbursementEvents,
  );
  t.employee_tax_declarations = byId(
    t.employee_tax_declarations,
    data.taxDeclarations,
  );
  t.onboarding_tasks = byId(t.onboarding_tasks, data.onboardingTasks);
  t.work_sessions = byId(t.work_sessions, data.workSessions);
  t.work_breaks = byId(t.work_breaks, data.workBreaks);
  // attendance_entries is unique per (employee_id, date, slot); seeded rows are all "full_day"
  // (the default), so in effect one per day, and the seed inserts with DO NOTHING:
  // an entry that already exists for the day wins.
  const dayKey = (a: SeedRow) => `${a.employee_id}|${a.date}`;
  const seededIds = new Set<unknown>(data.sessionAttendance.map((a) => a.id));
  const existing = (t.attendance_entries ?? []).filter(
    (a: SeedRow) => !seededIds.has(a.id),
  );
  const taken = new Set(existing.map(dayKey));
  t.attendance_entries = [
    ...existing,
    ...data.sessionAttendance
      .filter((a) => !taken.has(dayKey(a)))
      .map((a) => ({ ...a })),
  ];
  t.notifications = byId(t.notifications, data.notifications);
  t.employee_salary_history = byId(
    t.employee_salary_history,
    data.salaryHistory,
  );
  return data;
}

// -----------------------------------------------------------------------------
// Target guard (ISS-09): print where we are about to write and refuse remote hosts.
// -----------------------------------------------------------------------------

const LOCAL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "0.0.0.0",
  "host.docker.internal",
]);

/** Hostname of a URL (http(s) or postgres connection string), never the credentials. */
export function targetHostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase() || null;
  } catch {
    // postgres://user:pw@host:port/db forms that URL() refuses (e.g. socket paths)
    const match = url.match(/@([^/:?]+)/);
    return match?.[1]?.toLowerCase() ?? null;
  }
}

export function isLocalHost(host: string | null): boolean {
  if (!host) return false;
  const h = host.replace(/^\[|\]$/g, "");
  if (LOCAL_HOSTS.has(h)) return true;
  if (h.endsWith(".localhost")) return true;
  if (/^127\.\d+\.\d+\.\d+$/.test(h)) return true;
  return false;
}

/**
 * Prints the target host and refuses a non-local one unless `allowRemote` is set.
 * Returns the host so callers can log it. Throws with a clear message otherwise.
 */
export function assertLocalTarget(
  label: string,
  url: string | undefined,
  options: { allowRemote?: boolean | undefined } = {},
): string {
  const host = targetHostOf(url);
  if (!host) {
    throw new Error(
      `[Seed] ${label}: could not determine the target host from the connection setting.`,
    );
  }
  const local = isLocalHost(host);
  console.log(
    `[Seed] Target (${label}): host=${host} (${local ? "local" : "REMOTE"})`,
  );
  if (!local && !options.allowRemote) {
    throw new Error(
      `[Seed] Refusing to touch non-local host "${host}" via ${label}. ` +
        `Point ${label} at the local stack, or pass --allow-remote if you really mean it.`,
    );
  }
  return host;
}

/** Environment lookups by variable name only (values are never logged). */
function readEnvTargets() {
  return {
    // Only DATABASE_URL: the production migration URL is never read (REM-014).
    dbUrl: process.env.DATABASE_URL,
    dbUrlVar: "DATABASE_URL",
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    // Password sign-in probes work with the publishable/anon key; the service key also works.
    signInKey:
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

// -----------------------------------------------------------------------------
// Upsert conflict targets (REQ-029 AC-2). Every client-mode upsert goes through
// upsertRows() and so always carries the table's real unique key.
// -----------------------------------------------------------------------------

export const UPSERT_CONFLICT_TARGETS: Record<string, string> = {
  company_profile: "id",
  teams: "id",
  employees: "id",
  manager_teams: "manager_employee_id,team_id",
  user_roles: "user_id,role",
  // date is only a partial unique index since 0095, so the primary key is the stable target
  company_holidays: "id",
  leave_balances: "employee_id,code_id,year",
  leave_requests: "id",
  leave_request_events: "id",
  // unique per (employee_id, date, slot) since 0110; seeded rows take the "full_day" default
  attendance_entries: "employee_id,date,slot",
  fnf_settings: "id",
  clearance_checkpoints_catalog: "id",
  fnf_settlements: "id",
  fnf_clearances: "id",
  payroll_runs: "id",
  payslips: "payroll_run_id,employee_id",
  // Phase 6 (ISS-07)
  locations: "id",
  document_types: "key",
  employee_documents: "id",
  letter_counters: "letter_type,year",
  issued_letters: "id",
  assets: "id",
  asset_assignments: "id",
  reimbursement_categories: "key",
  reimbursement_claims: "id",
  reimbursement_events: "id",
  employee_tax_declarations: "employee_id,financial_year",
  onboarding_tasks: "employee_id,template_key",
  work_sessions: "employee_id,date",
  work_breaks: "id",
  notifications: "id",
  employee_salary_history: "id",
};

function assertOkResult(
  operation: string,
  res: { error: { message?: string } | null },
) {
  if (res.error) {
    throw new Error(
      `[Seed Failed] ${operation}: ${res.error.message || JSON.stringify(res.error)}`,
    );
  }
}

export async function upsertRows(
  supabase: SupabaseClient,
  table: string,
  rows: SeedRow[] | SeedRow,
  options: { ignoreDuplicates?: boolean | undefined } = {},
) {
  const onConflict = UPSERT_CONFLICT_TARGETS[table];
  if (!onConflict) {
    throw new Error(
      `[Seed] No onConflict target registered for table "${table}". Add it to UPSERT_CONFLICT_TARGETS.`,
    );
  }
  const res = await supabase.from(table).upsert(rows, {
    onConflict,
    ...(options.ignoreDuplicates === undefined
      ? {}
      : { ignoreDuplicates: options.ignoreDuplicates }),
  });
  assertOkResult(table, res);
  return res;
}

/** GoTrue wording varies by version; all of these mean "this login already exists". */
export function isAlreadyRegisteredError(message: string | undefined): boolean {
  if (!message) return false;
  const m = message.toLowerCase();
  return (
    m.includes("already registered") ||
    m.includes("already been registered") ||
    m.includes("already exists") ||
    m.includes("duplicate")
  );
}

export async function runSeed(options: SeedOptions = {}): Promise<SeedResult> {
  const withTestPersonas = options.withTestPersonas === true;
  const sql = generateSqlScript({ withTestPersonas });
  const personaCount = getAllPersonaSpecs(withTestPersonas).length;

  if (options.exportSql) {
    const outPath = path.resolve(process.cwd(), "drizzle", "seed.sql");
    fs.writeFileSync(outPath, sql, "utf-8");
    console.log(`[Seed] SQL script successfully exported to: ${outPath}`);
    if (!options.dryRun && !options.dbInstance) {
      return {
        success: true,
        employeesCreated: personaCount,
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
    const employees = getAllPersonaSpecs(withTestPersonas);
    const teams = getTeamsData();
    const codes = getAttendanceCodesData();
    const salaryRules = getSalaryRulesData();
    const leaveRules = getLeaveRulesData();
    const approvalChains = getApprovalChainsData();
    const approvalChainStages = getApprovalChainStagesData();
    const holidays = getCompanyHolidaysData();
    const leaveBalances = getLeaveBalancesData(getEmployeesSeedSpecs());
    const demoOps = getDemoAttendanceAndRequests(options.today);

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

    // Payroll: draft run first, then payslips, then the allowed transitions (same order as
    // the real database so the lifecycle rules of 0082 hold in the stand-in too).
    const demoPayroll = getDemoPayrollData();
    db.tables.payroll_runs = demoPayroll.payrollRuns.map((r) => ({ ...r }));
    db.tables.payslips = demoPayroll.payslips.map((p) => ({ ...p }));
    for (const t of getDemoPayrollTransitions({ withTestPersonas })) {
      const run = db.tables.payroll_runs.find((r: SeedRow) => r.id === t.runId);
      if (run && run.status === t.from) {
        run.status = t.to;
        if (t.to === "finalized") {
          run.finalized_at = t.at;
          run.prepared_by_user_id = t.actorUserId;
        } else {
          run.published_at = t.at;
          run.confirmed_by_user_id = t.actorUserId;
        }
      }
    }

    const phase6 = applyPhase6InMemory(db, getPhase6SeedData(options.today));

    return {
      success: true,
      employeesCreated: employees.length,
      teamsCreated: teams.length,
      salaryRulesCreated: salaryRules.length,
      leaveRulesCreated: leaveRules.length,
      holidaysCreated: holidays.length,
      balancesCreated: leaveBalances.length,
      phase6: phase6Counts(phase6),
      mode: "mock_in_memory",
      message: "Seeded into in-memory test database successfully.",
    };
  }

  // Every remote target must be local, or ALLOW_SEED=1 must be set explicitly.
  assertSeedTargetAllowed();

  const env = readEnvTargets();

  // 2. Supabase Client Execution (preferred when available: it is the only mode that can
  //    create the auth.users logins). The target host is printed and must be local.
  if (env.supabaseUrl && env.serviceRoleKey) {
    assertSeedTargetAllowed();
    assertLocalTarget("SUPABASE_URL", env.supabaseUrl, {
      allowRemote: options.allowRemote,
    });
    console.log("[Seed] Connecting via Supabase Service Role client...");
    const supabase = createClient(env.supabaseUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (options.dryRun) {
      console.log("[Seed] Dry-run enabled with Supabase Service Role.");
      return {
        success: true,
        employeesCreated: personaCount,
        teamsCreated: 4,
        salaryRulesCreated: 2,
        leaveRulesCreated: 5,
        holidaysCreated: 11,
        balancesCreated: 26,
        mode: "supabase_client",
        message: "Dry run completed for Supabase client.",
      };
    }

    return seedWithSupabaseClient(supabase, {
      withTestPersonas,
      supabaseUrl: env.supabaseUrl,
      signInKey: env.signInKey,
    });
  }

  // 3. Direct PostgreSQL Execution (via DATABASE_URL).
  //    Writes public.* only; refuses when the seeded logins do not exist (ISS-04).
  if (env.dbUrl) {
    assertSeedTargetAllowed();
    assertLocalTarget(env.dbUrlVar, env.dbUrl, {
      allowRemote: options.allowRemote,
    });
    console.log(
      "[Seed] Connecting to PostgreSQL directly via connection string...",
    );
    const postgresMod = await import("postgres");
    const sqlClient = postgresMod.default(env.dbUrl, { max: 1 });

    try {
      if (options.dryRun) {
        console.log(
          "[Seed] Dry-run enabled — verifying connection without mutating.",
        );
        await sqlClient`SELECT 1 as connected`;
        return {
          success: true,
          employeesCreated: personaCount,
          teamsCreated: 4,
          salaryRulesCreated: 2,
          leaveRulesCreated: 5,
          holidaysCreated: 11,
          balancesCreated: 26,
          mode: "postgres_direct",
          message: "Dry-run validation successful against PostgreSQL.",
        };
      }

      const expectedUserIds = getAllPersonaSpecs(withTestPersonas).map(
        (e) => e.userId,
      );
      const present = await sqlClient<{ id: string }[]>`
        SELECT id FROM auth.users WHERE id = ANY(${expectedUserIds}::uuid[])`;
      const missing = expectedUserIds.length - present.length;
      if (missing > 0) {
        throw new Error(
          `[Seed] Refused: ${missing} of ${expectedUserIds.length} seeded personas have no auth.users row, ` +
            `so nobody could sign in afterwards. postgres_direct mode writes public.* only. ` +
            `Run "bun run seed" with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set (supabase_client mode) first.`,
        );
      }

      await sqlClient.unsafe(sql);
      console.log(
        "[Seed] PostgreSQL transactional seed completed successfully.",
      );

      return {
        success: true,
        employeesCreated: personaCount,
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
    employeesCreated: personaCount,
    teamsCreated: 4,
    salaryRulesCreated: 2,
    leaveRulesCreated: 5,
    holidaysCreated: 11,
    balancesCreated: 26,
    mode: "sql_export",
    message: `Generated SQL file at ${outPath}`,
  };
}

/** RFC 6238 TOTP code (SHA-1, 6 digits, 30 s) for a base32 secret. */
export function totpCode(
  base32Secret: string,
  now: number = Date.now(),
): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = base32Secret
    .replace(/=+$/g, "")
    .replace(/\s+/g, "")
    .toUpperCase();
  let bits = "";
  for (const ch of clean) {
    const v = alphabet.indexOf(ch);
    if (v < 0) throw new Error("[Seed] Authenticator secret is not base32.");
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const mac = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin =
    ((mac[offset]! & 0x7f) << 24) |
    (mac[offset + 1]! << 16) |
    (mac[offset + 2]! << 8) |
    mac[offset + 3]!;
  return String(bin % 1_000_000).padStart(6, "0");
}

/**
 * Migration 0141: finalize/publish refuse an HR or Admin session that has not passed Two-Step
 * Sign-In (token aal must be 'aal2'). The seed does a real step-up instead of bypassing the check:
 * it enrols a throwaway authenticator factor, answers its challenge with a computed code (giving
 * an aal2 token), then removes the factor so the persona signs in exactly as before. The aal2
 * token stays valid until it expires, which covers the transition calls. Nothing in the database
 * or the app is relaxed. Fails with a plain message when the persona already has its own
 * authenticator app (the seed cannot know that code): finish the run by hand in that case.
 */
async function stepUpToTwoStep(
  authClient: SupabaseClient,
): Promise<{ accessToken: string } | { error: string }> {
  const fail = (what: string, err: unknown) => ({
    error: `Two-Step Sign-In step-up failed (${what}): ${
      (err as { message?: string } | null)?.message ?? String(err)
    }. If this persona already has an authenticator app, finalize/publish the demo run by hand.`,
  });
  const { data: enrolled, error: enrolErr } = await authClient.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `seed-step-up-${Date.now()}`,
  });
  if (enrolErr || !enrolled) return fail("enrol", enrolErr);
  const factorId: string = enrolled.id;
  const { data: challenge, error: chErr } = await authClient.auth.mfa.challenge(
    { factorId },
  );
  if (chErr || !challenge) return fail("challenge", chErr);
  const { data: verified, error: vErr } = await authClient.auth.mfa.verify({
    factorId,
    challengeId: challenge.id,
    code: totpCode(enrolled.totp.secret),
  });
  if (vErr || !verified?.access_token) return fail("verify", vErr);
  const accessToken: string = verified.access_token;
  // Remove the throwaway factor so the persona's normal sign-in is unchanged.
  const { error: unErr } = await authClient.auth.mfa.unenroll({ factorId });
  if (unErr) {
    console.warn(
      `[Seed] Could not remove the temporary authenticator factor: ${unErr.message}. ` +
        "Remove it from Supabase Studio (Auth > Users) before using this persona.",
    );
  }
  return { accessToken };
}

/** Sign in as a persona and return a client bound to that user's session (never logs the password). */
async function signInPersonaClient(
  supabaseUrl: string,
  apiKey: string,
  email: string,
  password: string,
  options: { stepUpToTwoStep?: boolean } = {},
): Promise<{ client: SupabaseClient; userId: string } | { error: string }> {
  const authClient = createClient(supabaseUrl, apiKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await authClient.auth.signInWithPassword({
    email,
    password,
  });
  if (error || !data.session) {
    return { error: error?.message ?? "no session returned" };
  }
  let token = data.session.access_token;
  if (options.stepUpToTwoStep) {
    const stepped = await stepUpToTwoStep(authClient);
    if ("error" in stepped) return stepped;
    token = stepped.accessToken;
  }
  const client = createClient(supabaseUrl, apiKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return { client, userId: data.user?.id ?? "" };
}

/**
 * Moves the demo run through its allowed transitions by calling the transition RPCs as the
 * acting persona (finalize_payroll_run / publish_payroll_run, 0082). Idempotent: a run that is
 * already past a transition is left alone.
 */
async function applyPayrollTransitionsViaApi(
  supabase: SupabaseClient,
  transitions: PayrollTransition[],
  personas: EmployeeSeedSpec[],
  signIn: (email: string) => Promise<{ client: unknown } | { error: string }>,
) {
  for (const t of transitions) {
    const { data: run, error } = await supabase
      .from("payroll_runs")
      .select("id, status")
      .eq("id", t.runId)
      .maybeSingle();
    assertOkResult("select payroll_run", { error });
    if (!run || run.status !== t.from) continue;

    const actor = personas.find((p) => p.userId === t.actorUserId);
    if (!actor) {
      throw new Error(
        `[Seed] Payroll transition ${t.from} -> ${t.to} needs persona ${t.actorUserId}, which is not seeded.`,
      );
    }
    const session = await signIn(actor.email);
    if ("error" in session) {
      throw new Error(
        `[Seed] Could not sign in as ${actor.email} to ${t.to === "finalized" ? "finalize" : "publish"} the demo payroll run: ${session.error}`,
      );
    }
    const rpc =
      t.to === "finalized" ? "finalize_payroll_run" : "publish_payroll_run";
    const actorClient = session.client as SupabaseClient;
    const { error: rpcErr } = await actorClient.rpc(rpc, {
      _run_id: t.runId,
    });
    assertOkResult(`${rpc} as ${actor.email}`, { error: rpcErr });
  }
}

/**
 * Client-mode seeding. Exported so the unit tests can drive it with a recording client and
 * assert that every upsert carries its table's onConflict target (REQ-029 AC-2).
 */
export async function seedWithSupabaseClient(
  client: unknown,
  options: {
    withTestPersonas: boolean;
    /** Needed for the payroll transitions (sign-in as the acting persona). */
    supabaseUrl?: string;
    signInKey?: string | undefined;
    /** Test hook: replaces the real password sign-in. */
    signIn?: (
      email: string,
    ) => Promise<{ client: unknown } | { error: string }>;
    /** Test hook: the seed day for relative Phase 6 dates (defaults to today in IST). */
    today?: string | undefined;
  },
): Promise<SeedResult> {
  // The client is the real Supabase client, or a recording fake in the unit tests.
  const supabase = client as SupabaseClient;
  const withTestPersonas = options.withTestPersonas;
  const assertOk = assertOkResult;
  {
    // 1. Upsert company profile
    await upsertRows(supabase, "company_profile", getCompanyProfileData());

    // 2. Attendance codes: short_code is unique, so any pre-existing code wins its id.
    // Everything downstream is remapped onto the surviving ids.
    const seedCodes = getAttendanceCodesData();
    const { data: liveCodes, error: codesErr } = await supabase
      .from("attendance_codes")
      .select("id, short_code");
    assertOk("select attendance_codes", { error: codesErr });
    const byShortCode = new Map(
      (liveCodes ?? []).map((c: SeedRow) => [c.short_code, c.id]),
    );
    const codeIdMap = new Map<string, string>();
    for (const code of seedCodes) {
      const existingId = byShortCode.get(code.short_code) as string | undefined;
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
    await upsertRows(supabase, "teams", initialTeams);

    // 4. Pre-provision employees with pending status and user_id = null
    // This allows migration 0022 handle_new_user() trigger to link without "Sign-ups are closed" error
    // and ensures HR Admin employee gets the fixed deterministic seed id.
    // On a re-run the rows already carry their user_id; only new rows are inserted (ignoreDuplicates),
    // so a re-run never clears user_id or resets status to pending.
    const employees = getAllPersonaSpecs(withTestPersonas);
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
    await upsertRows(supabase, "employees", preEmployees, {
      ignoreDuplicates: true,
    });

    // 5. Provision auth users so every demo persona can immediately log in.
    //    GoTrue reports an existing login as "A user with this email address has already been
    //    registered" (wording varies by version); every such form counts as already-exists.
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
        if (error && !isAlreadyRegisteredError(error.message)) {
          throw new Error(
            `Failed to create auth user ${emp.email}: ${error.message}`,
          );
        }
      } catch (err) {
        if (
          !isAlreadyRegisteredError(
            (err as { message?: string } | null)?.message,
          )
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
    await upsertRows(supabase, "employees", employeeRows);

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
    await upsertRows(supabase, "manager_teams", managerTeams, {
      ignoreDuplicates: true,
    });

    // 9. User Roles. UNIQUE (user_id, role): on a clean stack the bootstrap trigger (0022) has
    //    already inserted (first user, hr_admin), so the conflict target must be the pair (ISS-01).
    const userRoleRows = employees.map((e) => ({
      user_id: e.userId,
      role: e.role,
    }));
    await upsertRows(supabase, "user_roles", userRoleRows, {
      ignoreDuplicates: true,
    });
    // The bootstrap trigger grants hr_admin to whichever login was created first. Only the
    // seeded HR users may hold it; drop it from anyone else so the role counts stay exact.
    const hrUserIds = employees
      .filter((e) => e.role === "hr_admin")
      .map((e) => e.userId);
    const nonHrSeedUserIds = employees
      .filter((e) => !hrUserIds.includes(e.userId))
      .map((e) => e.userId);
    assertOk(
      "user_roles (strip bootstrap hr_admin)",
      await supabase
        .from("user_roles")
        .delete()
        .eq("role", "hr_admin")
        .in("user_id", nonHrSeedUserIds),
    );

    // 10. Rules & Policies
    // team_id is unique on salary_rules; a pre-existing row keeps its id.
    for (const rule of getSalaryRulesData() as SeedRow[]) {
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
    const mergeByCodeAndTeam = async (table: string, rows: SeedRow[]) => {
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
          idMap.set(String(row.id), existing.id);
          assertOk(
            `update ${table}`,
            await supabase
              .from(table)
              .update({ ...row, id: existing.id })
              .eq("id", existing.id),
          );
        } else {
          idMap.set(String(row.id), String(row.id));
          assertOk(`insert ${table}`, await supabase.from(table).insert(row));
        }
      }
      return idMap;
    };

    await mergeByCodeAndTeam("leave_rules", remapCode(getLeaveRulesData()));
    const chainIdMap = await mergeByCodeAndTeam(
      "approval_chains",
      remapCode(getApprovalChainsData()),
    );
    const remapChain = (rows: SeedRow[]) =>
      rows.map((r) =>
        r.chain_id
          ? {
              ...r,
              chain_id: chainIdMap.get(String(r.chain_id)) ?? r.chain_id,
            }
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
        .insert(remapChain(getApprovalChainStagesData())),
    );
    await upsertRows(supabase, "company_holidays", getCompanyHolidaysData());
    await upsertRows(
      supabase,
      "leave_balances",
      remapCode(getLeaveBalancesData(getEmployeesSeedSpecs())),
    );

    // 11. Requests, Events, and Attendance (Requests inserted before Attendance for FK integrity)
    const demoOps = getDemoAttendanceAndRequests(options.today);
    await upsertRows(
      supabase,
      "leave_requests",
      remapChain(remapCode(demoOps.leaveRequests)),
    );
    await upsertRows(
      supabase,
      "leave_request_events",
      demoOps.leaveRequestEvents,
    );
    await upsertRows(
      supabase,
      "attendance_entries",
      remapCode(demoOps.attendanceEntries),
    );

    // 12. F&F Settings, Catalog, Settlements and Clearances
    await upsertRows(supabase, "fnf_settings", getFnfSettingsData());
    await upsertRows(
      supabase,
      "clearance_checkpoints_catalog",
      getClearanceCheckpointsCatalogData(),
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
        await upsertRows(supabase, "fnf_settlements", settlement);
      }
    }
    // Clearances of a settled record are locked with it; only unsettled ones are re-written.
    const settledIds = new Set<string>();
    for (const settlement of getFnfSettlementsData()) {
      const { data: settledRow, error: settledErr } = await supabase
        .from("fnf_settlements")
        .select("id, status")
        .eq("id", settlement.id)
        .maybeSingle();
      assertOk("check settled settlement", { error: settledErr });
      if (settledRow?.status === "settled") settledIds.add(settlement.id);
    }
    const { data: existingClearances, error: clErr } = await supabase
      .from("fnf_clearances")
      .select("id")
      .in(
        "id",
        getFnfClearancesData().map((c) => c.id),
      );
    assertOk("select fnf_clearances", { error: clErr });
    const existingClearanceIds = new Set(
      (existingClearances ?? []).map((c: SeedRow) => c.id),
    );
    const clearanceRows = getFnfClearancesData().filter(
      (c) =>
        !(settledIds.has(c.settlement_id) && existingClearanceIds.has(c.id)),
    );
    if (clearanceRows.length > 0) {
      await upsertRows(supabase, "fnf_clearances", clearanceRows);
    }

    // 13. Demo Payroll: draft run, then payslips (with deductions), then allowed transitions.
    //     Runs that already left draft are immutable (0082): never re-upsert them or their payslips.
    const demoPayroll = getDemoPayrollData();
    for (const run of demoPayroll.payrollRuns) {
      const { data: existingRun, error: runErr } = await supabase
        .from("payroll_runs")
        .select("id, status")
        .eq("id", run.id)
        .maybeSingle();
      assertOk("select payroll_run", { error: runErr });
      if (!existingRun) {
        await upsertRows(supabase, "payroll_runs", run, {
          ignoreDuplicates: true,
        });
      }
      const status = existingRun?.status ?? "draft";
      if (status === "draft") {
        await upsertRows(
          supabase,
          "payslips",
          demoPayroll.payslips.filter((p) => p.payroll_run_id === run.id),
        );
      }
    }

    const transitions = getDemoPayrollTransitions({ withTestPersonas });
    const signIn =
      options.signIn ??
      (async (email: string) => {
        if (!options.supabaseUrl || !options.signInKey) {
          return { error: "SUPABASE_URL / API key not available for sign-in" };
        }
        const persona = employees.find((e) => e.email === email);
        return signInPersonaClient(
          options.supabaseUrl,
          options.signInKey,
          email,
          demoPassword,
          {
            // 0141: HR and Admin need an aal2 session for finalize/publish.
            stepUpToTwoStep:
              persona?.role === "hr_admin" || persona?.role === "admin",
          },
        );
      });
    await applyPayrollTransitionsViaApi(
      supabase,
      transitions,
      employees,
      signIn,
    );

    // 14. Phase 6 data (ISS-07). Last, so the settlements, requests and codes it points at exist.
    const phase6 = await seedPhase6WithSupabaseClient(supabase, {
      today: options.today,
      remapCode,
    });

    return {
      success: true,
      employeesCreated: employees.length,
      teamsCreated: getTeamsData().length,
      salaryRulesCreated: getSalaryRulesData().length,
      leaveRulesCreated: getLeaveRulesData().length,
      holidaysCreated: getCompanyHolidaysData().length,
      balancesCreated: getEmployeesSeedSpecs().length,
      phase6: phase6Counts(phase6),
      mode: "supabase_client",
      message: `Seeded into Supabase successfully with ${employees.length} auth accounts${withTestPersonas ? " (incl. test personas)" : ""}. Accounts that already existed keep their previous password.`,
      demoPassword,
    };
  }
}

/** Live ids of catalogue rows (document types, categories) by key; seed id -> live id. */
async function resolveIdsByKey(
  supabase: SupabaseClient,
  table: string,
  rows: { id: string; key: string }[],
): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .from(table)
    .select("id, key")
    .in(
      "key",
      rows.map((r) => r.key),
    );
  assertOkResult(`select ${table}`, { error });
  const liveByKey = new Map<string, string>(
    (data ?? []).map((r: { key: string; id: string }) => [r.key, r.id]),
  );
  return new Map(rows.map((r) => [r.id, liveByKey.get(r.key) ?? r.id]));
}

/**
 * Stores the placeholder PDFs in the private bucket (service role). Skipped when the client has
 * no storage API (the unit-test recording client); the rows are written either way.
 */
async function uploadDocumentFiles(
  supabase: SupabaseClient,
  files: Phase6SeedData["documentFiles"],
): Promise<number> {
  const storage = supabase?.storage;
  if (!storage || typeof storage.from !== "function") return 0;
  for (const f of files) {
    const { error } = await storage
      .from(DOCUMENT_BUCKET)
      .upload(f.storage_path, f.bytes, {
        contentType: f.content_type,
        upsert: true,
      });
    assertOkResult(`upload ${DOCUMENT_BUCKET}/${f.storage_path}`, { error });
  }
  return files.length;
}

/**
 * Client-mode Phase 6 seeding (ISS-07). Catalogue and master rows are upserted; lifecycle rows
 * (documents, letters, assignments, claims, events, declarations, tasks, sessions, notifications,
 * salary history) are insert-only (ignoreDuplicates), so a re-run never rewrites what a flow or a
 * user changed since. Exported for the unit tests (recording client).
 */
export async function seedPhase6WithSupabaseClient(
  client: unknown,
  options: {
    today?: string | undefined;
    remapCode?: <T extends { code_id?: string | null }>(rows: T[]) => T[];
  } = {},
): Promise<Phase6SeedData> {
  // The client is the real Supabase client, or a recording fake in the unit tests.
  const supabase = client as SupabaseClient;
  const data = getPhase6SeedData(options.today);
  const remapCode = options.remapCode ?? (<T>(rows: T[]) => rows);

  // 1. Second location, its holidays, and the two people who work there.
  await upsertRows(supabase, "locations", data.locations);
  await upsertRows(supabase, "company_holidays", data.locationHolidays, {
    ignoreDuplicates: true,
  });
  assertOkResult(
    "employees (location)",
    await supabase
      .from("employees")
      .update({ location_id: data.locations[0]!.id })
      .in("id", data.locationEmployeeIds),
  );

  // 2. Probation end date for Meenakshi Sundaram (relative to the seed day).
  assertOkResult(
    "employees (probation)",
    await supabase
      .from("employees")
      .update({
        probation_end_date: data.probation.probation_end_date,
        probation_status: data.probation.probation_status,
        probation_confirmed_on: data.probation.probation_confirmed_on,
      })
      .eq("id", data.probation.employee_id),
  );

  // 3. Document types (the migration rows win, resolved by key), documents, files.
  await upsertRows(supabase, "document_types", data.documentTypes, {
    ignoreDuplicates: true,
  });
  const typeIds = await resolveIdsByKey(
    supabase,
    "document_types",
    data.documentTypes,
  );
  await upsertRows(
    supabase,
    "employee_documents",
    data.documents.map((d) => ({
      ...d,
      type_id: typeIds.get(d.type_id) ?? d.type_id,
    })),
    { ignoreDuplicates: true },
  );
  await uploadDocumentFiles(supabase, data.documentFiles);

  // 4. The issued letter. Its number is reserved first, never lowering a counter already past it.
  for (const counter of data.letterCounters) {
    const { data: live, error } = await supabase
      .from("letter_counters")
      .select("last_number")
      .eq("letter_type", counter.letter_type)
      .eq("year", counter.year)
      .maybeSingle();
    assertOkResult("select letter_counters", { error });
    if (!live || Number(live.last_number) < counter.last_number) {
      await upsertRows(supabase, "letter_counters", counter);
    }
  }
  await upsertRows(supabase, "issued_letters", data.issuedLetters, {
    ignoreDuplicates: true,
  });

  // 5. Assets, then assignments. The guard (0091) refuses an asset that is already out even when
  //    the row would be skipped as a duplicate, so only missing assignments are inserted.
  await upsertRows(supabase, "assets", data.assets, { ignoreDuplicates: true });
  const { data: liveAssignments, error: assignErr } = await supabase
    .from("asset_assignments")
    .select("id")
    .in(
      "id",
      data.assetAssignments.map((a) => a.id),
    );
  assertOkResult("select asset_assignments", { error: assignErr });
  const assigned = new Set((liveAssignments ?? []).map((a: SeedRow) => a.id));
  const newAssignments = data.assetAssignments.filter(
    (a) => !assigned.has(a.id),
  );
  if (newAssignments.length > 0) {
    await upsertRows(supabase, "asset_assignments", newAssignments, {
      ignoreDuplicates: true,
    });
  }

  // 6. Reimbursement categories (resolved by key), claims and their history.
  await upsertRows(
    supabase,
    "reimbursement_categories",
    data.reimbursementCategories,
    { ignoreDuplicates: true },
  );
  const categoryIds = await resolveIdsByKey(
    supabase,
    "reimbursement_categories",
    data.reimbursementCategories,
  );
  await upsertRows(
    supabase,
    "reimbursement_claims",
    data.reimbursementClaims.map((c) => ({
      ...c,
      category_id: categoryIds.get(c.category_id) ?? c.category_id,
    })),
    { ignoreDuplicates: true },
  );
  await upsertRows(supabase, "reimbursement_events", data.reimbursementEvents, {
    ignoreDuplicates: true,
  });

  // 7. Tax declarations and the onboarding checklist.
  await upsertRows(
    supabase,
    "employee_tax_declarations",
    data.taxDeclarations,
    {
      ignoreDuplicates: true,
    },
  );
  await upsertRows(supabase, "onboarding_tasks", data.onboardingTasks, {
    ignoreDuplicates: true,
  });

  // 8. Work sessions. A day that already has a session (a real check-in) keeps it; breaks and
  //    attendance are written only for the seeded sessions.
  const sessionKey = (r: SeedRow) => `${r.employee_id}|${r.date}`;
  const { data: liveSessions, error: sessErr } = await supabase
    .from("work_sessions")
    .select("id, employee_id, date")
    .in("employee_id", [
      ...new Set(data.workSessions.map((s) => s.employee_id)),
    ])
    .in("date", [...new Set(data.workSessions.map((s) => s.date))]);
  assertOkResult("select work_sessions", { error: sessErr });
  const liveByKey = new Map<string, string>(
    (liveSessions ?? []).map(
      (s: { employee_id: string; date: string; id: string }) => [
        sessionKey(s),
        s.id,
      ],
    ),
  );
  const sessions = data.workSessions.filter((s) => {
    const liveId = liveByKey.get(sessionKey(s));
    return liveId === undefined || liveId === s.id;
  });
  const sessionIds = new Set(sessions.map((s) => s.id));
  const sessionKeys = new Set(sessions.map(sessionKey));
  if (sessions.length > 0) {
    await upsertRows(supabase, "work_sessions", sessions, {
      ignoreDuplicates: true,
    });
    await upsertRows(
      supabase,
      "work_breaks",
      data.workBreaks.filter((b) => sessionIds.has(b.session_id)),
      { ignoreDuplicates: true },
    );
    await upsertRows(
      supabase,
      "attendance_entries",
      remapCode(
        data.sessionAttendance.filter((a) => sessionKeys.has(sessionKey(a))),
      ),
      { ignoreDuplicates: true },
    );
  }

  // 9. Notifications and salary history.
  await upsertRows(supabase, "notifications", data.notifications, {
    ignoreDuplicates: true,
  });
  await upsertRows(supabase, "employee_salary_history", data.salaryHistory, {
    ignoreDuplicates: true,
  });

  return data;
}

// =============================================================================
// 10. VALIDATION & VERIFICATION CHECKS (--verify)
// =============================================================================

export interface VerificationResult {
  passed: boolean;
  checks: { name: string; passed: boolean; details?: string }[];
}

export type SignInProbe = (
  email: string,
) => Promise<{ ok: boolean; error?: string }>;

export interface VerifyOptions {
  allowRemote?: boolean | undefined;
  /** Replaces the real password sign-in probe (tests, in-memory mode). */
  signInProbe?: SignInProbe;
}

/** Expected role counts (REQ-004 AC-2): base personas plus the test personas when present. */
export function expectedRoleCounts(withTestPersonas: boolean) {
  return {
    employee: 20,
    team_lead: 4,
    manager: 1,
    hr_admin: withTestPersonas ? 2 : 1,
    admin: withTestPersonas ? 1 : 0,
  };
}

/** Password sign-in probe against GoTrue. Reports success or the error text, never the password. */
export function makeSupabaseSignInProbe(
  supabaseUrl: string,
  apiKey: string,
  password: string | undefined,
): SignInProbe {
  return async (email: string) => {
    if (!password) {
      return {
        ok: false,
        error:
          "demo password unknown: set SEED_DEMO_PASSWORD to the password printed by the seed run",
      };
    }
    const client = createClient(supabaseUrl, apiKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
    });
    if (error || !data.session) {
      return { ok: false, error: error?.message ?? "no session" };
    }
    await client.auth.signOut().catch(() => undefined);
    return { ok: true };
  };
}

export async function verifyCompanyData(
  dbInstance?: SeedDbStandIn,
  options: VerifyOptions = {},
): Promise<VerificationResult> {
  const checks: { name: string; passed: boolean; details?: string }[] = [];
  const baseEmployees = getEmployeesSeedSpecs();
  const testPersonaSpecs = getTestPersonaSeedSpecs();

  // Helper reader across in-memory vs Supabase / Postgres
  let readTable: (table: string) => Promise<SeedRow[]>;
  let signInProbe: SignInProbe | undefined = options.signInProbe;

  if (dbInstance && dbInstance.tables) {
    readTable = async (table: string) => dbInstance.tables[table] || [];
    // The stand-in has no GoTrue: a persona "signs in" when its employee row carries its user id.
    signInProbe ??= async (email: string) => {
      const row = (dbInstance.tables.employees || []).find(
        (e: SeedRow) => e.email === email,
      );
      return row?.user_id
        ? { ok: true }
        : { ok: false, error: "no linked login" };
    };
  } else {
    const env = readEnvTargets();
    if (!env.supabaseUrl || !env.serviceRoleKey) {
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
    assertSeedTargetAllowed();
    assertLocalTarget("SUPABASE_URL", env.supabaseUrl, {
      allowRemote: options.allowRemote,
    });
    const supabase = createClient(env.supabaseUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    readTable = async (table: string) => {
      const { data } = await supabase.from(table).select("*");
      return data || [];
    };
    // The password is random per seed run (REM-014); the run prints it once.
    signInProbe ??= makeSupabaseSignInProbe(
      env.supabaseUrl,
      env.signInKey!,
      process.env.SEED_DEMO_PASSWORD,
    );
  }

  // 1. Check Company Profile
  const compRows = await readTable("company_profile");
  const comp = compRows.find((c: SeedRow) => c.id === 1);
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
    details: teams.map((t: SeedRow) => t.name).join(", "),
  });

  // 3. Check Employee Count (Exactly 26 base personas, by deterministic id)
  const empRows = await readTable("employees");
  const baseIds = new Set<unknown>(baseEmployees.map((e) => e.id));
  const testIds = new Set<unknown>(testPersonaSpecs.map((e) => e.id));
  const seededEmps = empRows.filter((e: SeedRow) => baseIds.has(e.id));
  const presentTestPersonas = empRows.filter((e: SeedRow) => testIds.has(e.id));
  const withTestPersonas = presentTestPersonas.length > 0;
  checks.push({
    name: "Total Headcount (1 HR + 1 Mgr + 4 TLs + 20 Members = 26)",
    passed: seededEmps.length === 26,
    details: `Found ${seededEmps.length} seeded employees${withTestPersonas ? ` + ${presentTestPersonas.length} test persona(s)` : ""}`,
  });

  // 4. Check Roles Distribution (REQ-004 AC-2): exact counts, test personas included when present
  const roles = await readTable("user_roles");
  const allSeeded = [...seededEmps, ...presentTestPersonas];
  const countRole = (role: string) =>
    allSeeded.filter((e: SeedRow) =>
      roles.some((r: SeedRow) => r.user_id === e.user_id && r.role === role),
    ).length;
  const expected = expectedRoleCounts(withTestPersonas);
  const actual = {
    employee: countRole("employee"),
    team_lead: countRole("team_lead"),
    manager: countRole("manager"),
    hr_admin: countRole("hr_admin"),
    admin: countRole("admin"),
  };
  const testPersonasComplete =
    !withTestPersonas || presentTestPersonas.length === testPersonaSpecs.length;
  checks.push({
    name: `Role Distribution (employee=${expected.employee}, team_lead=${expected.team_lead}, manager=${expected.manager}, hr_admin=${expected.hr_admin}, admin=${expected.admin})`,
    passed:
      testPersonasComplete &&
      actual.employee === expected.employee &&
      actual.team_lead === expected.team_lead &&
      actual.manager === expected.manager &&
      actual.hr_admin === expected.hr_admin &&
      actual.admin === expected.admin,
    details: `employee=${actual.employee}, team_lead=${actual.team_lead}, manager=${actual.manager}, hr_admin=${actual.hr_admin}, admin=${actual.admin}${withTestPersonas ? " (test personas present)" : ""}`,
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
    .filter((e) => SEED_IDS.employees.feMembers.includes(String(e.id)))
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
    (mt: SeedRow) => mt.manager_employee_id === SEED_IDS.employees.manager,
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
  const orgRule = sRules.find((r: SeedRow) => r.team_id === null);
  const devopsRule = sRules.find(
    (r: SeedRow) => r.team_id === SEED_IDS.teams.devops,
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
    allCodes.find((c: SeedRow) => c.short_code === "CL")?.id ??
    SEED_IDS.codes.casualLeave;
  const clChain = chains.find(
    (c: SeedRow) => c.code_id === clCodeId && c.team_id === null,
  );
  const clStages = stages
    .filter((s) => s.chain_id === clChain?.id)
    .sort((a, b) => Number(a.stage_order) - Number(b.stage_order));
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
  const seededBalances = balances.filter((b: SeedRow) =>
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
    (r: SeedRow) => r.current_stage === 1 && r.status === "pending",
  );
  const hasPendingMgr = leaveReqs.some(
    (r: SeedRow) =>
      r.current_stage === 2 &&
      r.status === "pending" &&
      leaveEvents.some(
        (ev: SeedRow) => ev.request_id === r.id && ev.action === "approved",
      ),
  );
  const hasRejected = leaveReqs.some(
    (r: SeedRow) =>
      r.status === "rejected" &&
      leaveEvents.some(
        (ev: SeedRow) =>
          ev.request_id === r.id && ev.action === "rejected" && ev.comment,
      ),
  );
  const hasWithdrawn = leaveReqs.some(
    (r: SeedRow) =>
      r.status === "withdrawn" &&
      leaveEvents.some(
        (ev: SeedRow) => ev.request_id === r.id && ev.action === "withdrawn",
      ),
  );
  const hasAutoEscalated = leaveReqs.some((r: SeedRow) =>
    leaveEvents.some(
      (ev: SeedRow) => ev.request_id === r.id && ev.action === "auto_approved",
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
    (e: SeedRow) => e.offboarding_status === "notice_period",
  ).length;
  const clearanceCount = seededEmps.filter(
    (e: SeedRow) => e.offboarding_status === "clearance_pending",
  ).length;
  const draftedCount = seededEmps.filter(
    (e: SeedRow) => e.offboarding_status === "settlement_drafted",
  ).length;
  const settledCount = seededEmps.filter(
    (e: SeedRow) => e.offboarding_status === "settled_and_archived",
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
    (s: SeedRow) =>
      Number(s.gratuity_amount) > 0 && Number(s.gratuity_years) >= 5,
  );
  const recoverySettlement = settlements.find(
    (s: SeedRow) =>
      Number(s.recovery_demand_amount) > 0 && Number(s.net_settlement) === 0,
  );
  const property4Holds = settlements.every(
    (s: SeedRow) =>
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
  const approvedReq = leaveReqs.find((r: SeedRow) => r.status === "approved");
  const linkedAttendance = attendance.find(
    (a: SeedRow) => approvedReq && a.leave_request_id === approvedReq.id,
  );
  checks.push({
    name: "Attendance & Leave Request Linkage (Approved Leaves Sync to Attendance)",
    passed: !!linkedAttendance,
    details: linkedAttendance
      ? `Attendance on ${linkedAttendance.date} linked to leave request ${linkedAttendance.leave_request_id}`
      : "No attendance entries found with leave_request_id set",
  });

  // 16. Check Offboarding Checkpoint Clearances (All 4 Leavers have 5 Checkpoints = 20 Rows).
  //     Catalogue checkpoints only: "Return <asset>" rows added by the asset trigger (0091) for an
  //     open assignment (Tanya Kapoor's laptop, ISS-07) are checked by verifyPhase6Data.
  const clearances = (await readTable("fnf_clearances")).filter(
    (c: SeedRow) => !c.asset_assignment_id,
  );
  const allFourLeaversHaveClearances =
    settlements.length >= 4 &&
    settlements.every((s: SeedRow) => {
      const cls = clearances.filter((c: SeedRow) => c.settlement_id === s.id);
      return cls.length === 5;
    });
  checks.push({
    name: "Offboarding Clearances (All 4 Leavers have 5 Checkpoints = 20 Rows)",
    passed: allFourLeaversHaveClearances && clearances.length >= 20,
    details: `${clearances.length} clearance rows across ${settlements.length} leavers`,
  });

  // 17. Check Demo Payroll Run reached its seeded status through allowed transitions, and the
  //     alumnus payslip (Harish Pillai) carries deductions whose components add up (ISS-02).
  const payrollRuns = await readTable("payroll_runs");
  const payslips = await readTable("payslips");
  const juneRun = payrollRuns.find(
    (r: SeedRow) => r.id === SEED_IDS.payroll.juneRun,
  );
  const expectedRunStatus = getDemoPayrollTargetStatus({ withTestPersonas });
  const harishPayslip = payslips.find(
    (p: SeedRow) =>
      p.employee_id === SEED_IDS.employees.pdMembers[3] &&
      p.period_start === "2026-06-01",
  );
  const componentSum = harishPayslip
    ? [
        "deduction_pf",
        "deduction_esi",
        "deduction_pt",
        "deduction_tds",
        "deduction_other",
      ]
        .map((k) => Number(harishPayslip[k] ?? 0))
        .reduce((a, b) => a + b, 0)
    : 0;
  const payslipDeductionsOk =
    !!harishPayslip &&
    Number(harishPayslip.deductions) > 0 &&
    Number(harishPayslip.deductions) ===
      Number(harishPayslip.total_deductions) &&
    componentSum === Number(harishPayslip.deductions) &&
    Number(harishPayslip.gross_pay) - Number(harishPayslip.deductions) ===
      Number(harishPayslip.net_pay);
  checks.push({
    name: `Demo Payroll Run (June 2026) is ${expectedRunStatus}; alumnus payslip carries itemised deductions`,
    passed: juneRun?.status === expectedRunStatus && payslipDeductionsOk,
    details: juneRun
      ? `Run status ${juneRun.status}; ${harishPayslip ? `Harish Pillai payslip deductions ₹${harishPayslip.deductions} (components ₹${componentSum}), net pay ₹${harishPayslip.net_pay}` : "Harish Pillai payslip missing"}`
      : "Missing June 2026 payroll run",
  });

  // 18. Check Approval Chains Validity (All chains satisfy validateChain)
  const allChains = await readTable("approval_chains");
  const allStages = await readTable("approval_chain_stages");
  let allChainsValid = allChains.length > 0;
  let invalidReason = "";
  for (const ch of allChains) {
    const chStages = allStages
      .filter((s: SeedRow) => s.chain_id === ch.id)
      .map(toChainStage);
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

  // 19. Alumni portal window is 90 days (D6, ISS-06)
  const fnfSettingsRows = await readTable("fnf_settings");
  const fnfSettings = fnfSettingsRows.find((s: SeedRow) => s.id === 1);
  checks.push({
    name: "Alumni Portal Window (fnf_settings.alumni_portal_days = 90)",
    passed: Number(fnfSettings?.alumni_portal_days) === 90,
    details: fnfSettings
      ? `alumni_portal_days = ${fnfSettings.alumni_portal_days}`
      : "fnf_settings row missing",
  });

  // 20. Sign-in probe for every seeded persona (REQ-004 AC-2). Only emails and outcomes are
  //     reported; the password never appears in the output.
  const personasToProbe = withTestPersonas
    ? [...baseEmployees, ...testPersonaSpecs]
    : baseEmployees;
  const failures: string[] = [];
  for (const persona of personasToProbe) {
    const result = await signInProbe!(persona.email);
    if (!result.ok) {
      failures.push(`${persona.email} (${result.error ?? "failed"})`);
    }
  }
  checks.push({
    name: `Sign-in Probe (${personasToProbe.length} personas can sign in)`,
    passed: failures.length === 0,
    details:
      failures.length === 0
        ? `${personasToProbe.length}/${personasToProbe.length} personas signed in`
        : `${failures.length} failed: ${failures.join("; ")}`,
  });

  const allPassed = checks.every((c) => c.passed);
  return { passed: allPassed, checks };
}

/**
 * Phase 6 checks for seed:verify (ISS-07): the counts the seed writes, by fixed id where the id is
 * fixed and by shape where it is derived from the seed day, so a verify on a later day still holds.
 */
export async function verifyPhase6Data(
  dbInstance?: SeedDbStandIn,
  options: { allowRemote?: boolean | undefined } = {},
): Promise<VerificationResult> {
  let readTable: (table: string) => Promise<SeedRow[]>;
  if (dbInstance && dbInstance.tables) {
    readTable = async (table: string) => dbInstance.tables[table] || [];
  } else {
    const env = readEnvTargets();
    if (!env.supabaseUrl || !env.serviceRoleKey) {
      return {
        passed: false,
        checks: [
          {
            name: "Phase 6 Database Access",
            passed: false,
            details: "Missing SUPABASE_SERVICE_ROLE_KEY",
          },
        ],
      };
    }
    assertSeedTargetAllowed();
    assertLocalTarget("SUPABASE_URL", env.supabaseUrl, {
      allowRemote: options.allowRemote,
    });
    const supabase = createClient(env.supabaseUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    readTable = async (table: string) => {
      const { data } = await supabase.from(table).select("*");
      return data || [];
    };
  }

  const expected = expectedPhase6Counts();
  const P = SEED_IDS.phase6;
  const E = SEED_IDS.employees;
  const checks: { name: string; passed: boolean; details?: string }[] = [];
  const idSet = (ids: Record<string, string>) =>
    new Set<unknown>(Object.values(ids));

  // 1. teams.department for all four teams
  const teams = await readTable("teams");
  const deptMismatches = getTeamsData().filter(
    (t) =>
      teams.find((x: SeedRow) => x.id === t.id)?.department !== t.department,
  );
  checks.push({
    name: `Team Departments (${expected.teamsWithDepartment} teams carry teams.department)`,
    passed: deptMismatches.length === 0,
    details:
      deptMismatches.length === 0
        ? getTeamsData()
            .map((t) => `${t.name}: ${t.department}`)
            .join(", ")
        : `Missing or wrong: ${deptMismatches.map((t) => t.name).join(", ")}`,
  });

  // 2. Second location, its calendar, and who works there
  const locations = await readTable("locations");
  const chennai = locations.find((l: SeedRow) => l.id === P.locationChennai);
  const holidays = (await readTable("company_holidays")).filter(
    (h: SeedRow) => h.location_id === P.locationChennai,
  );
  const employees = await readTable("employees");
  const atChennai = employees.filter(
    (e: SeedRow) =>
      e.location_id === P.locationChennai &&
      SECOND_LOCATION_EMPLOYEE_IDS.includes(String(e.id)),
  );
  checks.push({
    name: `Second Location (CHN) with its holiday calendar (${expected.locationHolidays} holidays, ${expected.locationEmployees} employees)`,
    passed:
      !!chennai &&
      chennai.active !== false &&
      holidays.length >= expected.locationHolidays &&
      atChennai.length === expected.locationEmployees,
    details: chennai
      ? `${chennai.name}: ${holidays.length} location holidays, ${atChennai.length} employees assigned`
      : "Chennai location missing",
  });

  // 3-4. Document types (one per category) and documents of every type
  const docTypes = await readTable("document_types");
  const missingTypes = getDocumentTypesData().filter(
    (t) => !docTypes.some((x: SeedRow) => x.key === t.key),
  );
  checks.push({
    name: `Document Types (${expected.documentTypes} types, one per category)`,
    passed: missingTypes.length === 0,
    details:
      missingTypes.length === 0
        ? `${docTypes.length} document types present`
        : `Missing: ${missingTypes.map((t) => t.key).join(", ")}`,
  });
  const seededDocIds = idSet(P.documents);
  const docs = (await readTable("employee_documents")).filter((d: SeedRow) =>
    seededDocIds.has(d.id),
  );
  const keyOfType = new Map(docTypes.map((t: SeedRow) => [t.id, t.key]));
  const typesUsed = new Set(docs.map((d: SeedRow) => keyOfType.get(d.type_id)));
  const unusedTypes = getDocumentTypesData().filter(
    (t) => !typesUsed.has(t.key),
  );
  checks.push({
    name: `Employee Documents (${expected.documents} seeded, every document type used)`,
    passed: docs.length === expected.documents && unusedTypes.length === 0,
    details: `${docs.length} seeded documents across ${typesUsed.size} types${unusedTypes.length ? `; no document of type ${unusedTypes.map((t) => t.key).join(", ")}` : ""}`,
  });

  // 5. Assets: two open assignments; Tanya Kapoor's open laptop blocks her clearance
  const assets = (await readTable("assets")).filter((a: SeedRow) =>
    idSet(P.assets).has(a.id),
  );
  const openAssignments = (await readTable("asset_assignments")).filter(
    (a: SeedRow) =>
      idSet(P.assetAssignments).has(a.id) && !a.returned_on && !a.recovered_on,
  );
  const tanyaCheckpoint = (await readTable("fnf_clearances")).find(
    (c: SeedRow) =>
      c.asset_assignment_id === P.assetAssignments.tanyaLaptop &&
      c.settlement_id === SEED_IDS.fnf.settlementClearance &&
      c.status === "pending",
  );
  checks.push({
    name: `Asset Register (${expected.assets} assets, ${expected.openAssignments} open assignments, Tanya Kapoor's laptop blocks her clearance)`,
    passed:
      assets.length === expected.assets &&
      openAssignments.length === expected.openAssignments &&
      !!tanyaCheckpoint,
    details: `${assets.length} assets, ${openAssignments.length} open assignments, Tanya's asset checkpoint ${tanyaCheckpoint ? `"${tanyaCheckpoint.checkpoint_name}" pending` : "missing"}`,
  });

  // 6. Issued HR letter with its filed document
  const letter = (await readTable("issued_letters")).find(
    (l: SeedRow) => l.id === P.letterRohanAppointment,
  );
  const letterDoc = letter
    ? docs.find((d: SeedRow) => d.id === letter.document_id)
    : undefined;
  checks.push({
    name: `HR Letters (${expected.issuedLetters} issued appointment letter with its filed document)`,
    passed: !!letter && !!letterDoc,
    details: letter
      ? `${letter.letter_number} for Rohan Joshi${letterDoc ? "" : " (document missing)"}`
      : "Issued letter missing",
  });

  // 7. Reimbursement categories, one submitted and one approved claim with receipts and history
  const categories = await readTable("reimbursement_categories");
  const claims = (await readTable("reimbursement_claims")).filter(
    (c: SeedRow) => idSet(P.claims).has(c.id),
  );
  const events = await readTable("reimbursement_events");
  const submitted = claims.find(
    (c: SeedRow) => c.id === P.claims.submitted && c.status === "pending",
  );
  const approved = claims.find(
    (c: SeedRow) => c.id === P.claims.approved && c.status === "approved",
  );
  const withReceipt = claims.filter((c: SeedRow) =>
    docs.some((d: SeedRow) => d.id === c.receipt_document_id),
  );
  const hasHistory = (id: string, n: number) =>
    events.filter((e: SeedRow) => e.claim_id === id).length >= n;
  checks.push({
    name: `Reimbursement Claims (${expected.reimbursementCategories} categories; 1 submitted + 1 approved, each with a receipt and history)`,
    passed:
      categories.length >= expected.reimbursementCategories &&
      !!submitted &&
      !!approved &&
      withReceipt.length === expected.claims &&
      hasHistory(P.claims.submitted, 1) &&
      hasHistory(P.claims.approved, 2),
    details: `${categories.length} categories; submitted ${submitted ? "present" : "missing"}, approved ${approved ? "present" : "missing"}, ${withReceipt.length} with receipts`,
  });

  // 8. Tax declarations for at least two employees (three are seeded)
  const declarants = new Set(
    (await readTable("employee_tax_declarations"))
      .filter((d: SeedRow) =>
        [E.manager, E.tlBackend, E.feMembers[0]].includes(
          String(d.employee_id),
        ),
      )
      .map((d: SeedRow) => d.employee_id),
  );
  checks.push({
    name: `Tax Declarations (${expected.taxDeclarationEmployees} employees declared)`,
    passed: declarants.size === expected.taxDeclarationEmployees,
    details: `${declarants.size} seeded employees have a declaration`,
  });

  // 9. Onboarding checklist and probation for Meenakshi Sundaram
  const tasks = (await readTable("onboarding_tasks")).filter(
    (t: SeedRow) => t.employee_id === E.tlProduct,
  );
  const taskKeys = new Set(tasks.map((t: SeedRow) => t.template_key));
  const meenakshi = employees.find((e: SeedRow) => e.id === E.tlProduct);
  const onProbation =
    !!meenakshi?.probation_end_date &&
    ["on_probation", "extended"].includes(String(meenakshi?.probation_status));
  checks.push({
    name: `Onboarding Checklist (${expected.onboardingTasks} tasks and a probation end date for Meenakshi Sundaram)`,
    passed:
      ONBOARDING_TEMPLATES.every((t) => taskKeys.has(t.key)) && onProbation,
    details: `${tasks.length} tasks; probation ends ${meenakshi?.probation_end_date ?? "(not set)"} (${meenakshi?.probation_status ?? "?"})`,
  });

  // 10. Work sessions: Frontend Platform, check-in/out with a break, over 5 working days
  const frontend = new Set<unknown>([E.tlFrontend, ...E.feMembers]);
  const sessions = (await readTable("work_sessions")).filter(
    (s: SeedRow) =>
      String(s.id).startsWith("e7000000-") && frontend.has(s.employee_id),
  );
  const breaks = await readTable("work_breaks");
  const complete = sessions.filter(
    (s: SeedRow) =>
      !!s.check_out_at &&
      Number(s.worked_minutes) > 0 &&
      breaks.some((b: SeedRow) => b.session_id === s.id && !!b.ended_at),
  );
  const days = new Set(sessions.map((s: SeedRow) => s.date));
  const people = new Set(sessions.map((s: SeedRow) => s.employee_id));
  checks.push({
    name: `Work Sessions (Frontend Platform, last ${expected.workSessionDays} working days, check-in/out with a break)`,
    passed:
      sessions.length > 0 &&
      complete.length === sessions.length &&
      days.size >= expected.workSessionDays &&
      people.size === expected.workSessionPeople,
    details: `${sessions.length} sessions over ${days.size} days for ${people.size} people; ${complete.length} closed with a break`,
  });

  // 11. Notifications
  const seededNotifications = (await readTable("notifications")).filter(
    (n: SeedRow) => String(n.id).startsWith("ec000000-"),
  );
  checks.push({
    name: `Notifications (${expected.notifications} seeded)`,
    passed: seededNotifications.length === expected.notifications,
    details: `${seededNotifications.length} seeded notifications`,
  });

  // 12. Salary history: joining salary and the April 2026 revision for every employee
  const history = (await readTable("employee_salary_history")).filter(
    (h: SeedRow) =>
      String(h.id).startsWith("ed000000-") ||
      String(h.id).startsWith("ed100000-"),
  );
  checks.push({
    name: `Salary History (${expected.salaryHistory} rows, 2 per employee)`,
    passed: history.length === expected.salaryHistory,
    details: `${history.length} seeded salary history rows`,
  });

  return { passed: checks.every((c) => c.passed), checks };
}

// =============================================================================
// 11. ROLLBACK & CLEANUP HANDLER (--rollback)
// =============================================================================

/**
 * SQL rollback for a direct (local) Postgres connection. Runs with triggers suppressed so the
 * locked demo rows (finalized/published payroll run, settled F&F record) can go too, and
 * removes the auth.users logins of every seeded persona, test personas included.
 */
export function generateRollbackSql(): string {
  const personas = getAllPersonaSpecs(true);
  const empIds = personas.map((e) => `'${e.id}'::uuid`).join(", ");
  const userIds = personas.map((e) => `'${e.userId}'::uuid`).join(", ");
  const teamIds = Object.values(SEED_IDS.teams)
    .map((id) => `'${id}'::uuid`)
    .join(", ");
  const runIds = getDemoPayrollData()
    .payrollRuns.map((r) => `'${r.id}'::uuid`)
    .join(", ");
  const settlementIds = getFnfSettlementsData()
    .map((s) => `'${s.id}'::uuid`)
    .join(", ");
  const catalogIds = Object.values(SEED_IDS.fnf)
    .map((id) => `'${id}'::uuid`)
    .join(", ");
  const uuidList = (ids: string[]) =>
    ids.map((id) => `'${id}'::uuid`).join(", ");
  const assetIds = uuidList(Object.values(SEED_IDS.phase6.assets));
  const locationIds = uuidList([SEED_IDS.phase6.locationChennai]);
  const locationHolidayIds = uuidList(
    getLocationHolidaysData().map((h) => h.id),
  );
  const empFolders = personas.map((e) => `'${e.id}'`).join(", ");
  // Replica mode suppresses triggers, including ON DELETE CASCADE, so every child table of a
  // seeded employee is cleared explicitly (Phase 6 tables first, ISS-07).
  const phase6 = [
    `DELETE FROM public.reimbursement_events WHERE claim_id IN (SELECT id FROM public.reimbursement_claims WHERE employee_id IN (${empIds}));`,
    `DELETE FROM public.reimbursement_claims WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.issued_letters WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.asset_assignments WHERE employee_id IN (${empIds}) OR asset_id IN (${assetIds});`,
    `DELETE FROM public.assets WHERE id IN (${assetIds});`,
    `DELETE FROM public.document_expiry_notices WHERE document_id IN (SELECT id FROM public.employee_documents WHERE employee_id IN (${empIds}));`,
    `DELETE FROM public.employee_documents WHERE employee_id IN (${empIds});`,
    `DO $$ BEGIN IF to_regclass('storage.objects') IS NOT NULL THEN DELETE FROM storage.objects WHERE bucket_id = '${DOCUMENT_BUCKET}' AND split_part(name, '/', 1) IN (${empFolders}); END IF; END $$;`,
    `DELETE FROM public.onboarding_task_reminders WHERE task_id IN (SELECT id FROM public.onboarding_tasks WHERE employee_id IN (${empIds}));`,
    `DELETE FROM public.onboarding_tasks WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.probation_review_notices WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.employee_tax_declarations WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.employee_salary_history WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.work_session_corrections WHERE session_id IN (SELECT id FROM public.work_sessions WHERE employee_id IN (${empIds}));`,
    `DELETE FROM public.work_breaks WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.work_sessions WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.notifications WHERE user_id IN (${userIds});`,
    `DELETE FROM public.company_holidays WHERE id IN (${locationHolidayIds}) OR location_id IN (${locationIds});`,
  ];
  return [
    `BEGIN;`,
    `SET LOCAL session_replication_role = replica;`,
    ...phase6,
    `DELETE FROM public.payslips WHERE payroll_run_id IN (${runIds});`,
    `DELETE FROM public.payroll_runs WHERE id IN (${runIds});`,
    `DELETE FROM public.fnf_clearances WHERE settlement_id IN (${settlementIds});`,
    `DELETE FROM public.fnf_settlements WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.clearance_checkpoints_catalog WHERE id IN (${catalogIds});`,
    `DELETE FROM public.leave_request_events WHERE request_id IN (SELECT id FROM public.leave_requests WHERE employee_id IN (${empIds}));`,
    `DELETE FROM public.leave_requests WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.attendance_entries WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.leave_balances WHERE employee_id IN (${empIds});`,
    `DELETE FROM public.manager_teams WHERE team_id IN (${teamIds});`,
    `UPDATE public.teams SET lead_employee_id = NULL WHERE id IN (${teamIds});`,
    `DELETE FROM public.employees WHERE id IN (${empIds});`,
    `DELETE FROM public.user_roles WHERE user_id IN (${userIds});`,
    `DELETE FROM public.teams WHERE id IN (${teamIds});`,
    `DELETE FROM public.locations l WHERE l.id IN (${locationIds}) AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.location_id = l.id);`,
    `DELETE FROM auth.users WHERE id IN (${userIds});`,
    `COMMIT;`,
    ``,
  ].join("\n");
}

export async function rollbackCompanyData(
  dbInstance?: SeedDbStandIn,
  options: { allowRemote?: boolean | undefined } = {},
): Promise<boolean> {
  console.log("[Rollback] Cleaning up seeded demo company records...");
  // Test personas are always part of the rollback set, whether or not they were seeded.
  const allPersonas = getAllPersonaSpecs(true);

  if (dbInstance && dbInstance.tables) {
    const demoEmpIds = new Set<unknown>(allPersonas.map((e) => e.id));
    const demoUserIds = new Set<unknown>(allPersonas.map((e) => e.userId));
    const demoTeamIds = new Set<unknown>(Object.values(SEED_IDS.teams));

    // Phase 6 (ISS-07): rows of the seeded people, and the seeded assets and location.
    const t = dbInstance.tables;
    const notDemo =
      (field: string) =>
      (r: SeedRow): boolean =>
        !demoEmpIds.has(r[field]);
    const seededClaimIds = new Set<unknown>(
      (t.reimbursement_claims ?? [])
        .filter((c: SeedRow) => demoEmpIds.has(c.employee_id))
        .map((c: SeedRow) => c.id),
    );
    const seededAssetIds = new Set<unknown>(
      Object.values(SEED_IDS.phase6.assets),
    );
    const chennai = SEED_IDS.phase6.locationChennai;
    t.reimbursement_events = (t.reimbursement_events ?? []).filter(
      (e: SeedRow) => !seededClaimIds.has(e.claim_id),
    );
    for (const [table, field] of [
      ["reimbursement_claims", "employee_id"],
      ["issued_letters", "employee_id"],
      ["asset_assignments", "employee_id"],
      ["employee_documents", "employee_id"],
      ["onboarding_tasks", "employee_id"],
      ["employee_tax_declarations", "employee_id"],
      ["employee_salary_history", "employee_id"],
      ["work_breaks", "employee_id"],
      ["work_sessions", "employee_id"],
    ] as const) {
      t[table] = (t[table] ?? []).filter(notDemo(field));
    }
    t.assets = (t.assets ?? []).filter(
      (a: SeedRow) => !seededAssetIds.has(a.id),
    );
    t.notifications = (t.notifications ?? []).filter(
      (n: SeedRow) => !demoUserIds.has(n.user_id),
    );
    t.company_holidays = (t.company_holidays ?? []).filter(
      (h: SeedRow) => h.location_id !== chennai,
    );
    t.locations = (t.locations ?? []).filter((l: SeedRow) => l.id !== chennai);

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
      (e: SeedRow) => !demoEmpIds.has(e.id),
    );
    dbInstance.tables.user_roles = dbInstance.tables.user_roles.filter(
      (r: SeedRow) => !demoUserIds.has(r.user_id),
    );
    dbInstance.tables.manager_teams = dbInstance.tables.manager_teams.filter(
      (mt: SeedRow) => !demoTeamIds.has(mt.team_id),
    );
    dbInstance.tables.teams = dbInstance.tables.teams.filter(
      (t: SeedRow) => !demoTeamIds.has(t.id),
    );
    dbInstance.tables.leave_balances = dbInstance.tables.leave_balances.filter(
      (b: SeedRow) => !demoEmpIds.has(b.employee_id),
    );
    console.log("[Rollback] Cleaned from in-memory test database.");
    return true;
  }

  const env = readEnvTargets();

  // Preferred: direct local Postgres. The locked demo rows (finalized/published payroll run,
  // settled F&F record) can only be removed with triggers suppressed, which the API cannot do.
  if (env.dbUrl) {
    assertSeedTargetAllowed();
    assertLocalTarget(env.dbUrlVar, env.dbUrl, {
      allowRemote: options.allowRemote,
    });
    const postgresMod = await import("postgres");
    const sqlClient = postgresMod.default(env.dbUrl, { max: 1 });
    try {
      await sqlClient.unsafe(generateRollbackSql());
      console.log(
        "[Rollback] Deleted demo employees, teams, payroll, F&F and auth logins (incl. test personas) via PostgreSQL.",
      );
      return true;
    } finally {
      await sqlClient.end();
    }
  }

  if (env.supabaseUrl && env.serviceRoleKey) {
    // Rollback deletes records, so it is held to the same target guard as seeding.
    assertSeedTargetAllowed();
    assertLocalTarget("SUPABASE_URL", env.supabaseUrl, {
      allowRemote: options.allowRemote,
    });
    const supabase = createClient(env.supabaseUrl, env.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const demoEmpIds = allPersonas.map((e) => e.id);
    const demoUserIds = allPersonas.map((e) => e.userId);
    const demoTeamIds = Object.values(SEED_IDS.teams);
    const problems: string[] = [];
    const step = async (
      label: string,
      promise: PromiseLike<{ error: { message?: string } | null }>,
    ) => {
      const { error } = await promise;
      if (error) problems.push(`${label}: ${error.message ?? String(error)}`);
    };

    // Delete in reverse foreign key order. Errors are collected, not hidden.
    // Phase 6 first (ISS-07). Reimbursement history is append-only and an approved claim cannot
    // be deleted (0096), so through the API those steps report a failure; use DATABASE_URL.
    const phase6Ids = SEED_IDS.phase6;
    await step(
      "reimbursement_events",
      supabase
        .from("reimbursement_events")
        .delete()
        .in("claim_id", Object.values(phase6Ids.claims)),
    );
    for (const [table, field] of [
      ["reimbursement_claims", "employee_id"],
      ["issued_letters", "employee_id"],
      ["asset_assignments", "employee_id"],
    ] as const) {
      await step(table, supabase.from(table).delete().in(field, demoEmpIds));
    }
    await step(
      "assets",
      supabase
        .from("assets")
        .delete()
        .in("id", Object.values(phase6Ids.assets)),
    );
    await step(
      "employee_documents",
      supabase
        .from("employee_documents")
        .delete()
        .in("employee_id", demoEmpIds),
    );
    const seededPaths = getPhase6SeedData().documentFiles.map(
      (f) => f.storage_path,
    );
    const { error: removeErr } = await supabase.storage
      .from(DOCUMENT_BUCKET)
      .remove(seededPaths);
    if (removeErr)
      problems.push(`storage ${DOCUMENT_BUCKET}: ${removeErr.message}`);
    for (const [table, field] of [
      ["onboarding_tasks", "employee_id"],
      ["employee_tax_declarations", "employee_id"],
      ["employee_salary_history", "employee_id"],
      ["work_sessions", "employee_id"],
    ] as const) {
      await step(table, supabase.from(table).delete().in(field, demoEmpIds));
    }
    await step(
      "notifications",
      supabase.from("notifications").delete().in("user_id", demoUserIds),
    );
    await step(
      "company_holidays (location)",
      supabase
        .from("company_holidays")
        .delete()
        .eq("location_id", phase6Ids.locationChennai),
    );

    const demoPayroll = getDemoPayrollData();
    const runIds = demoPayroll.payrollRuns.map((r) => r.id);
    await step(
      "payslips",
      supabase.from("payslips").delete().in("payroll_run_id", runIds),
    );
    await step(
      "payroll_runs",
      supabase.from("payroll_runs").delete().in("id", runIds),
    );

    const allSettlementIds = getFnfSettlementsData().map((s) => s.id);
    await step(
      "fnf_clearances",
      supabase
        .from("fnf_clearances")
        .delete()
        .in("settlement_id", allSettlementIds),
    );
    await step(
      "fnf_settlements",
      supabase.from("fnf_settlements").delete().in("employee_id", demoEmpIds),
    );
    await step(
      "clearance_checkpoints_catalog",
      supabase
        .from("clearance_checkpoints_catalog")
        .delete()
        .in("id", Object.values(SEED_IDS.fnf)),
    );
    await step(
      "leave_request_events",
      supabase
        .from("leave_request_events")
        .delete()
        .in("request_id", Object.values(SEED_IDS.requests)),
    );
    await step(
      "leave_requests",
      supabase.from("leave_requests").delete().in("employee_id", demoEmpIds),
    );
    await step(
      "attendance_entries",
      supabase
        .from("attendance_entries")
        .delete()
        .in("employee_id", demoEmpIds),
    );
    await step(
      "leave_balances",
      supabase.from("leave_balances").delete().in("employee_id", demoEmpIds),
    );
    await step(
      "manager_teams",
      supabase.from("manager_teams").delete().in("team_id", demoTeamIds),
    );
    await step(
      "teams (unlink leads)",
      supabase
        .from("teams")
        .update({ lead_employee_id: null })
        .in("id", demoTeamIds),
    );
    await step(
      "employees",
      supabase.from("employees").delete().in("id", demoEmpIds),
    );
    await step(
      "user_roles",
      supabase.from("user_roles").delete().in("user_id", demoUserIds),
    );
    await step("teams", supabase.from("teams").delete().in("id", demoTeamIds));
    await step(
      "locations",
      supabase
        .from("locations")
        .delete()
        .eq("id", SEED_IDS.phase6.locationChennai),
    );

    // Delete auth users (test personas included); "not found" is fine.
    for (const uid of demoUserIds) {
      const { error } = await supabase.auth.admin.deleteUser(uid);
      if (error && !/not found/i.test(error.message ?? "")) {
        problems.push(`auth user ${uid}: ${error.message}`);
      }
    }

    if (problems.length > 0) {
      console.error(
        `[Rollback] ${problems.length} step(s) failed. Locked rows (finalized/published payroll, settled F&F) ` +
          `cannot be deleted through the API; set DATABASE_URL to the local stack or run "supabase db reset".`,
      );
      for (const p of problems) console.error(`  - ${p}`);
      return false;
    }

    console.log(
      "[Rollback] Successfully deleted demo employees, teams, and auth accounts (incl. test personas).",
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

export function parseCliArgs(args: string[]) {
  return {
    isVerify: args.includes("--verify"),
    isRollback: args.includes("--rollback") || args.includes("--clean"),
    isDryRun: args.includes("--dry-run"),
    isSqlOnly: args.includes("--sql"),
    withTestPersonas: args.includes("--with-test-personas"),
    allowRemote: args.includes("--allow-remote"),
  };
}

async function main() {
  const flags = parseCliArgs(process.argv.slice(2));

  console.log(
    "====================================================================",
  );
  console.log("  DAILY CHECK-IN: ENTERPRISE ONBOARDING & SEED ENGINE (INDIA)");
  console.log(
    "====================================================================",
  );

  if (flags.isRollback) {
    const ok = await rollbackCompanyData(undefined, {
      allowRemote: flags.allowRemote,
    });
    process.exit(ok ? 0 : 1);
  }

  if (flags.isVerify) {
    console.log("[CLI] Running verification suite...\n");
    let testDb: SeedDbStandIn | undefined;
    const env = readEnvTargets();

    if (!env.serviceRoleKey) {
      console.log(
        "[CLI] No SUPABASE_SERVICE_ROLE_KEY — initializing in-memory test database for validation...",
      );
      const { InMemoryTestDatabase } =
        await import("../tests/fixtures/test-db");
      testDb = new InMemoryTestDatabase();
      await runSeed({
        dbInstance: testDb,
        withTestPersonas: flags.withTestPersonas,
      });
    }

    const core = await verifyCompanyData(testDb, {
      allowRemote: flags.allowRemote,
    });
    // Phase 6 data (ISS-07): documents, assets, letters, claims, tax, onboarding, work
    // sessions, notifications, salary history, departments and the second location.
    const phase6 = await verifyPhase6Data(testDb, {
      allowRemote: flags.allowRemote,
    });
    const result = {
      passed: core.passed && phase6.passed,
      checks: [...core.checks, ...phase6.checks],
    };
    for (const check of result.checks) {
      const mark = check.passed ? "✓ PASS" : "✗ FAIL";
      console.log(
        `[${mark}] ${check.name} ${check.details ? `— ${check.details}` : ""}`,
      );
    }
    console.log(
      "\n--------------------------------------------------------------------",
    );
    console.log(
      ` ${result.checks.length} checks (${core.checks.length} core + ${phase6.checks.length} Phase 6)`,
    );
    if (result.passed) {
      console.log(" All verification checks PASSED successfully.");
      process.exit(0);
    } else {
      console.error(" Some verification checks FAILED.");
      process.exit(1);
    }
  }

  const result = await runSeed({
    dryRun: flags.isDryRun,
    exportSql: flags.isSqlOnly,
    withTestPersonas: flags.withTestPersonas,
    allowRemote: flags.allowRemote,
  });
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
  if (result.phase6) {
    console.log(
      ` Phase 6 Data: ${Object.entries(result.phase6)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ")}`,
    );
  }
  console.log(
    ` Test Personas: ${flags.withTestPersonas ? "seeded (admin-only + second HR)" : "not seeded (pass --with-test-personas)"}`,
  );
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
  if (flags.withTestPersonas) {
    console.log(`Admin Login:    imran.qureshi@kirotech.in`);
    console.log(`HR #2 Login:    priya.natarajan@kirotech.in`);
  }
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
