import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SQL = readFileSync(
  join(
    process.cwd(),
    "drizzle/migrations/0153_payslip_path_and_holiday_read_scope.sql",
  ),
  "utf8",
);

describe("0153: payslip file access and holiday read scope", () => {
  it("accepts the stored pdf_url path and keeps the old employee/run path", () => {
    expect(SQL).toContain("_object_name = p.pdf_url");
    expect(SQL).toContain(
      "p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'",
    );
  });

  it("keeps the access helper locked down (no anon, search_path pinned)", () => {
    expect(SQL).toContain("SET search_path = public, storage");
    expect(SQL).toContain(
      "REVOKE ALL ON FUNCTION public.can_access_payslip_file(uuid, text) FROM PUBLIC, anon;",
    );
  });

  it("limits holiday reads to employees and HR admins", () => {
    expect(SQL).toContain(
      'DROP POLICY IF EXISTS "company holidays readable by all authenticated" ON public.company_holidays;',
    );
    expect(SQL).toContain(
      "USING (public.current_employee_id() IS NOT NULL OR public.has_role(auth.uid(), 'hr_admin'::app_role));",
    );
  });
});
