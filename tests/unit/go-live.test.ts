import { describe, expect, it } from "bun:test";

import { getAllowedRoutesForRoles } from "@/lib/command-palette";
import {
  EXPECTED_CRON_SECRETS,
  GO_LIVE_JOBS,
  evaluateReadiness,
  isUsableBaseUrl,
  overallBanner,
  readinessToText,
  type ReadinessSnapshot,
} from "@/lib/go-live";
import { canReachPath, getNavForRole } from "@/lib/nav";

const NOW = "2026-10-30T06:00:00.000Z";

function healthy(): ReadinessSnapshot {
  return {
    today: "2026-10-30",
    year: 2026,
    now: NOW,
    access: {
      activeAdmins: ["Asha"],
      payrollConfirmers: ["Asha", "Ravi"],
      teamsWithoutLead: [],
      managersWithoutTeam: [],
      deactivatedWithElevatedRole: [],
    },
    people: {
      activeCount: 3,
      missingJoinDate: [],
      missingTeam: [],
      missingLocation: [],
      missingBaseSalary: [],
      missingTaxRegime: [],
      missingApprover: [],
    },
    company: {
      legalName: "Acme Pvt Ltd",
      address: "1 Main Road",
      pan: "ABCDE1234F",
      tan: "BLRA12345B",
      payslipTemplate: "Payslip",
      hasLogo: true,
    },
    calendar: {
      activeLocations: [{ id: "loc1", name: "Chennai" }],
      holidayLocationIds: ["loc1"],
      weekOffRuleCount: 1,
      leaveRuleCount: 2,
      approvalCodesWithoutChain: [],
      missingBalances: [],
    },
    operations: {
      cronSecretNames: [...EXPECTED_CRON_SECRETS],
      jobRuns: GO_LIVE_JOBS.map((j) => ({
        job_name: j.name,
        status: "success",
        started_at: "2026-10-30T05:30:00.000Z",
      })),
      appBaseUrl: "https://app.example.com",
      notificationTemplateCount: 4,
    },
    safety: { retentionPolicyCount: 5, runsWithoutPreparer: [] },
  };
}

function find(s: ReadinessSnapshot, id: string) {
  const c = evaluateReadiness(s).find((x) => x.id === id);
  if (!c) throw new Error(`no check ${id}`);
  return c;
}

describe("evaluateReadiness", () => {
  it("passes every check on a healthy snapshot, except the two the app cannot read", () => {
    const checks = evaluateReadiness(healthy());
    expect(checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(checks.filter((c) => c.status === "warn")).toEqual([]);
    expect(
      checks.filter((c) => c.status === "not_checked").map((c) => c.id),
    ).toEqual(["safety.audit_triggers", "safety.rls"]);
    expect(overallBanner(checks)).toBe("ready");
  });

  it("covers the six areas", () => {
    const areas = new Set(evaluateReadiness(healthy()).map((c) => c.area));
    expect([...areas].sort()).toEqual([
      "access",
      "calendar",
      "company",
      "operations",
      "people",
      "safety",
    ]);
  });

  describe("access", () => {
    it("fails with no active admin", () => {
      const s = healthy();
      s.access.activeAdmins = [];
      expect(find(s, "access.admin").status).toBe("fail");
    });
    it("fails when only one person can confirm payroll", () => {
      const s = healthy();
      s.access.payrollConfirmers = ["Asha"];
      const c = find(s, "access.second_person");
      expect(c.status).toBe("fail");
      expect(c.explanation).toContain("second-person");
      s.access.payrollConfirmers = [];
      expect(find(s, "access.second_person").status).toBe("fail");
    });
    it("warns on a team with no lead", () => {
      const s = healthy();
      s.access.teamsWithoutLead = ["Ops"];
      const c = find(s, "access.team_leads");
      expect(c.status).toBe("warn");
      expect(c.examples).toEqual(["Ops"]);
      expect(c.count).toBe(1);
    });
    it("warns on a manager with no team", () => {
      const s = healthy();
      s.access.managersWithoutTeam = ["Mani"];
      expect(find(s, "access.managers").status).toBe("warn");
    });
    it("warns when a deactivated employee keeps an elevated role", () => {
      const s = healthy();
      s.access.deactivatedWithElevatedRole = ["Old Hand"];
      expect(find(s, "access.deactivated").status).toBe("warn");
    });
  });

  describe("people", () => {
    it.each([
      ["people.join_date", "missingJoinDate", "fail"],
      ["people.team", "missingTeam", "fail"],
      ["people.location", "missingLocation", "warn"],
      ["people.salary", "missingBaseSalary", "warn"],
      ["people.tax_regime", "missingTaxRegime", "warn"],
      ["people.approver", "missingApprover", "warn"],
    ] as const)(
      "%s is %s when someone is listed",
      (
        id,
        field: Exclude<keyof ReadinessSnapshot["people"], "activeCount">,
        status,
      ) => {
        const s = healthy();
        s.people[field] = ["Kavi"];
        expect(find(s, id).status).toBe(status);
        expect(find(healthy(), id).status).toBe("pass");
      },
    );
    it("lists at most 10 examples but counts them all", () => {
      const s = healthy();
      s.people.missingJoinDate = Array.from({ length: 14 }, (_, i) => `E${i}`);
      const c = find(s, "people.join_date");
      expect(c.examples).toHaveLength(10);
      expect(c.count).toBe(14);
    });
  });

  describe("company", () => {
    it("fails without a name", () => {
      const s = healthy();
      s.company.legalName = " ";
      expect(find(s, "company.name").status).toBe("fail");
    });
    it("warns for missing address, PAN or TAN and names them", () => {
      const s = healthy();
      s.company.pan = null;
      s.company.tan = "";
      const c = find(s, "company.statutory");
      expect(c.status).toBe("warn");
      expect(c.examples).toEqual(["PAN", "TAN"]);
    });
    it("warns without a payslip template or logo", () => {
      const s = healthy();
      s.company.payslipTemplate = null;
      s.company.hasLogo = false;
      expect(find(s, "company.payslip").status).toBe("warn");
      expect(find(s, "company.logo").status).toBe("warn");
    });
  });

  describe("calendar and rules", () => {
    it("fails when an active location has no holidays this year", () => {
      const s = healthy();
      s.calendar.activeLocations.push({ id: "loc2", name: "Pune" });
      const c = find(s, "calendar.holidays");
      expect(c.status).toBe("fail");
      expect(c.examples).toEqual(["Pune"]);
    });
    it("accepts company-wide holidays for every location", () => {
      const s = healthy();
      s.calendar.activeLocations.push({ id: "loc2", name: "Pune" });
      s.calendar.holidayLocationIds = [null];
      expect(find(s, "calendar.holidays").status).toBe("pass");
    });
    it("warns without week-off rules and fails without leave rules", () => {
      const s = healthy();
      s.calendar.weekOffRuleCount = 0;
      s.calendar.leaveRuleCount = 0;
      expect(find(s, "calendar.week_offs").status).toBe("warn");
      expect(find(s, "calendar.leave_rules").status).toBe("fail");
    });
    it("fails for a code that needs approval but has no chain", () => {
      const s = healthy();
      s.calendar.approvalCodesWithoutChain = ["CL - Casual leave"];
      const c = find(s, "calendar.chains");
      expect(c.status).toBe("fail");
      expect(c.link?.to).toBe("/chains");
    });
    it("warns about missing balance rows", () => {
      const s = healthy();
      s.calendar.missingBalances = ["Kavi - CL"];
      expect(find(s, "calendar.balances").status).toBe("warn");
    });
  });

  describe("operations", () => {
    it("fails when a cron secret is missing", () => {
      const s = healthy();
      s.operations.cronSecretNames = EXPECTED_CRON_SECRETS.filter(
        (n) => n !== "retention",
      );
      const c = find(s, "operations.cron_secrets");
      expect(c.status).toBe("fail");
      expect(c.examples).toEqual(["retention"]);
    });
    it("fails when the last run of a job failed", () => {
      const s = healthy();
      s.operations.jobRuns.push({
        job_name: "work_sessions",
        status: "failure",
        started_at: "2026-10-30T05:45:00.000Z",
        error_message: "boom",
      });
      expect(find(s, "operations.jobs").status).toBe("fail");
    });
    it("warns when a job has never run", () => {
      const s = healthy();
      s.operations.jobRuns = s.operations.jobRuns.filter(
        (r) => r.job_name !== "retention",
      );
      const c = find(s, "operations.jobs");
      expect(c.status).toBe("warn");
      expect(c.examples[0]).toContain("Old data clean-up");
    });
    it("fails for a localhost, http or missing base URL", () => {
      for (const url of [
        "http://localhost:3000",
        "https://localhost",
        "http://app.example.com",
        null,
        "not a url",
      ]) {
        const s = healthy();
        s.operations.appBaseUrl = url;
        expect(find(s, "operations.base_url").status).toBe("fail");
      }
      expect(isUsableBaseUrl("https://app.example.com")).toBe(true);
    });
    it("warns without notification templates", () => {
      const s = healthy();
      s.operations.notificationTemplateCount = 0;
      expect(find(s, "operations.templates").status).toBe("warn");
    });
  });

  describe("safety", () => {
    it("warns without retention policies", () => {
      const s = healthy();
      s.safety.retentionPolicyCount = 0;
      expect(find(s, "safety.retention").status).toBe("warn");
    });
    it("warns about a run finalized before the two-person rule", () => {
      const s = healthy();
      s.safety.runsWithoutPreparer = ["2026-08-01 to 2026-08-31"];
      const c = find(s, "safety.pre_two_person");
      expect(c.status).toBe("warn");
      expect(c.explanation).toContain("re-run payroll");
    });
  });

  it("banner is not ready on any failure, with warnings on a warning only", () => {
    const s = healthy();
    s.people.missingBaseSalary = ["Kavi"];
    expect(overallBanner(evaluateReadiness(s))).toBe("ready_with_warnings");
    s.access.activeAdmins = [];
    expect(overallBanner(evaluateReadiness(s))).toBe("not_ready");
  });

  it("copies as plain text with the banner and the failing items", () => {
    const s = healthy();
    s.access.payrollConfirmers = ["Asha"];
    const text = readinessToText(evaluateReadiness(s), "30 Oct 2026");
    expect(text).toContain("Overall: Not ready");
    expect(text).toContain("[FAIL] Two people can confirm payroll and F&F");
    expect(text).toContain("Fix at /access");
  });
});

describe("go-live navigation", () => {
  it("only system.health holders reach /go-live", () => {
    expect(canReachPath(["admin"], "/go-live")).toBe(true);
    expect(canReachPath(["hr_admin"], "/go-live")).toBe(true);
    for (const roles of [
      ["employee"],
      ["team_lead"],
      ["manager"],
      ["manager", "team_lead"],
    ] as const) {
      expect(canReachPath([...roles], "/go-live")).toBe(false);
      expect(getNavForRole([...roles]).some((i) => i.to === "/go-live")).toBe(
        false,
      );
    }
  });

  it("lists the nav entry and palette route for admin and hr_admin only", () => {
    expect(getNavForRole(["admin"]).map((i) => i.to)).toContain("/go-live");
    expect(getNavForRole(["hr_admin"]).map((i) => i.to)).toContain("/go-live");
    expect(getAllowedRoutesForRoles(["admin"]).map((r) => r.path)).toContain(
      "/go-live",
    );
    expect(
      getAllowedRoutesForRoles(["manager"]).map((r) => r.path),
    ).not.toContain("/go-live");
  });
});
