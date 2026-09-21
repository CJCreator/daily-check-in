-- Migration 0033: stop exposing team structure and company tax identifiers to every signed-in user.
--
-- Backend scan findings:
--   * public.teams and public.manager_teams were readable by every authenticated user (USING (true)).
--   * public.company_profile (incl. GSTIN, PAN, CIN) was readable by every authenticated user.
--
-- Server functions use the service role and are unaffected. Browser reads keep working for
-- everything the UI needs: HR sees all; everyone else sees teams (and the managers linked to
-- them) that contain at least one employee they can already view.

-- 1. teams ---------------------------------------------------------------------------------
DROP POLICY IF EXISTS "teams readable by authenticated" ON public.teams;
DROP POLICY IF EXISTS "teams readable in scope" ON public.teams;
CREATE POLICY "teams readable in scope" ON public.teams
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR lead_employee_id = public.current_employee_id()
    OR EXISTS (SELECT 1 FROM public.employees e WHERE e.team_id = teams.id)
  );

-- 2. manager_teams -------------------------------------------------------------------------
DROP POLICY IF EXISTS "manager teams readable" ON public.manager_teams;
DROP POLICY IF EXISTS "manager teams readable in scope" ON public.manager_teams;
CREATE POLICY "manager teams readable in scope" ON public.manager_teams
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR manager_employee_id = public.current_employee_id()
    OR EXISTS (SELECT 1 FROM public.employees e WHERE e.team_id = manager_teams.team_id)
  );

-- 3. company_profile: hide statutory identifiers from the browser role ---------------------
-- Column-level grants: `SELECT *` from the browser now fails, so callers list the columns
-- they need (see companyProfileQuery). HR reads the full row through server functions.
REVOKE SELECT ON public.company_profile FROM authenticated;
GRANT SELECT (
  id, legal_name, brand_name, address_line1, address_line2, city, state, pincode,
  signatory_name, signatory_designation, logo_url, payslip_title, other_deductions_label,
  payslip_disclaimer, show_late_arrivals, show_comp_off, display_aliases, updated_at
) ON public.company_profile TO authenticated;
