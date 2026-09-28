# HRIS Integration Research

## Automated Provisioning & De-Provisioning Patterns for the Indian Market

**Research date:** September 2026
**Target codebase context:** TanStack Start + Supabase (PostgreSQL with RLS), Drizzle ORM, Zod validation, `@tanstack/react-start` server functions, Asia/Kolkata timezone, INR currency, statutory compliance (PF, ESI, PT, TDS, gratuity).

---

## 1. Codebase Employee Data Model (reference)

The existing `employees` table (migrations `0000`–`0007`, reflected in `src/integrations/supabase/types.ts`) stores:

| Column                                                                      | Type              | Source-of-truth context                                                                          |
| --------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| `id` (uuid, pk)                                                             | system-generated  | internal row id                                                                                  |
| `user_id` (uuid, unique)                                                    | Supabase Auth UID | links to auth user                                                                               |
| `email`                                                                     | text              | login / SSO                                                                                      |
| `name`                                                                      | text              | display name                                                                                     |
| `employee_code`                                                             | text              | HRIS employee number; unique partial index                                                       |
| `phone_number`                                                              | text              | contact                                                                                          |
| `team_id` → `teams(id)`                                                     | uuid              | org assignment                                                                                   |
| `join_date`                                                                 | date              | hire date                                                                                        |
| `exit_date`                                                                 | date              | termination effective date                                                                       |
| `last_working_day`                                                          | date              | LWD                                                                                              |
| `resignation_date`                                                          | date              | notice start                                                                                     |
| `notice_period_days`                                                        | int               | computed/derived                                                                                 |
| `active`                                                                    | boolean           | quick active flag                                                                                |
| `status`                                                                    | text              | `pending` / `active` / `notice_period` / `exited`                                                |
| `offboarding_status`                                                        | text              | `active` → `notice_period` → `clearance_pending` → `settlement_drafted` → `settled_and_archived` |
| `base_salary`                                                               | numeric(12,2)     | **column-level restricted** to hr_admin                                                          |
| `pan`                                                                       | text              | **masked**; unique index                                                                         |
| `uan`                                                                       | text              | **masked**; unique index                                                                         |
| `esi_number`                                                                | text              | **masked**                                                                                       |
| `bank_name`, `bank_account_number`, `bank_ifsc`, `bank_account_holder_name` | text              | **masked**                                                                                       |
| `reporting_manager_id`, `skip_level_manager_id`, `hr_contact_id`            | uuid → employees  | hierarchy                                                                                        |
| `is_pf_eligible`, `is_esi_eligible`, `pf_capped`                            | boolean           | statutory flags                                                                                  |
| `monthly_tds`                                                               | numeric           | statutory                                                                                        |
| `shift_start_time`, `shift_end_time`                                        | time              | attendance                                                                                       |
| `created_at`, `updated_at`                                                  | timestamptz       | audit                                                                                            |

**Key constraints for integration:**

- `employee_code` has a case-insensitive unique partial index — HRIS employee number must de-dup against this.
- `pan` and `uan` use **column-level RLS privilege separation** (migration `0005`) — the service-role bypass is needed to write these.
- `base_salary` is **column-level restricted** to `hr_admin` — integration must use the service-role client (`supabaseAdmin`).
- `status` and `offboarding_status` are free-text but controlled by known enum values.
- Onboarding flow: `createPendingAccount()` creates the employee row, invites via Supabase Auth `inviteUserByEmail()`, assigns a role in `user_roles`. Offboarding sets `exit_date`, `last_working_day`, `status`, `offboarding_status`, and eventually deactivates the auth user.

---

## 2. Platform Comparison Matrix

### 2.1 Summary table

| Platform               | HQ                 | Market focus               | Primary auth                                     | Webhook support                                      | Default sync cadence                                       | Rate limits                                | API doc quality                       | Notes                                                                    |
| ---------------------- | ------------------ | -------------------------- | ------------------------------------------------ | ---------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------ |
| **Darwinbox**          | Hyderabad / SF     | Enterprise (1000+)         | Basic Auth + API key **or** OAuth 2.0            | Yes, via **Studio**                                  | Batch pull via API; webhooks via Studio recipes            | Not documented                             | Good; Postman collection              | API access is request-only; needs Studio or account-manager provisioning |
| **Keka**               | Hyderabad          | Mid-market to Enterprise   | OAuth 2.0 (client credentials)                   | Yes, **Event Triggers**                              | Configurable triggers; real-time push                      | 429 `rateLimitExceeded`; 100 req/s typical | Excellent; interactive docs + Postman | Sandbox available; clearest webhook event model in Indian market         |
| **greytHR**            | Bangalore          | SMB to Mid-market (India)  | OAuth 2.0                                        | **Limited** (no native employee webhooks documented) | Periodic batch pull only                                   | Not documented                             | Moderate                              | Strongest compliance (PF/ESI/PT/TDS/LWF) auto-computed; SFTP for bulk    |
| **PeopleStrong**       | Gurugram           | Enterprise (500+)          | API key (legacy `mesh-web-api`) **or** OAuth 2.0 | Yes, **configurable** but **hourly** cadence         | 1-hour webhook interval; 24h for integrations              | ~1,000 records/day via API; SFTP for >1k   | Moderate                              | Outbound API is the push direction; SFTP preferred for scale             |
| **Zoho People**        | Chennai (Zoho)     | SMB to Mid-market (global) | OAuth 2.0                                        | Yes, workflow-based webhooks                         | Real-time push                                             | Not documented                             | Good                                  | Part of Zoho One ecosystem; unified field mapping via Apideck            |
| **SAP SuccessFactors** | Walldorf (Germany) | Global Enterprise          | OAuth 2.0 (SAML/OIDC)                            | **No native webhooks**                               | Poll via Compound/ODATA; or Event Notification             | Not documented                             | Comprehensive but dense               | Pre-built Okta/SCIM flows; EC-as-Source pattern                          |
| **Workday**            | Pleasanton (US)    | Global Enterprise          | OAuth 2.0 Client Credentials **or** HTTP Basic   | **No native webhooks**                               | Poll SCIM/SOAP; or Business Process notifications + Studio | Not documented                             | Dense; SOAP is primary surface        | Termination ≠ account disable; requires separate API call                |

### 2.2 Platform-by-platform detail

#### Darwinbox

**Market position:** Series D, Gartner MQ Leader, 1,400+ customers, 4.5M employees, 130+ countries. Strong enterprise presence in India.

**Authentication:** Two mechanisms:

1. **Basic Auth** — username + password + `api_key` pair, generated server-side. All endpoints secured by dual-factor auth + endpoint authorization.
2. **OAuth 2.0** — dynamic key config in the UI yields Authorization Code, Client ID, Client Secret. Token generated via Auth Token API, then used for business APIs.

**API surface:**

- Base: `https://{subdomain}.darwinbox.in/masterapi/employee` (Employee Master API)
- `/importapi/add` — create pending employees (bulk)
- `/payrollapi/ctcbreakup` — compensation/CTC data
- `/JobsApiv2/Joblist` — recruitment/job data

**Webhooks / real-time:** Webhooks are exposed through **Darwinbox Studio** (a no-code/low-code integration module). Studio provides:

- Pre-packaged integrations (zero-config connector catalog)
- Custom integration "recipes" (no-code workflows)
- **Integration Tracker** — monitoring/analytics
- Event triggers configurable per integration. Standard employee lifecycle events available as trigger conditions, but the exact event names (`employee.created` etc.) are configured via the Studio UI rather than being a fixed public schema.

**Data payload:** The import API accepts a rich employee object (see Postman: `Firstname`, `Lastname`, `Email`, `Employee ID`, `Date of Joining`, `Date of Birth`, `Employee Type`, `Designation Code`, `Cost Center`, `Shift Name`, `Attendance Policy Name`, etc.). The GET master API returns full employee records.

**Sync pattern:** Darwinbox documentation describes primarily **polling/pull** — "All data at our endpoints are secured by a dual-factor auth." Webhooks via Studio are an add-on. **Recommendation:** use scheduled nightly pull for master data + Studio webhook for real-time lifecycle events if the customer has Studio licensed.

**Rate limits:** Not documented in public docs. Monthly API enhancements.

**Integration complexity:** **High** — API access is "request-only basis" (needs Darwinbox Studio or escalation to the account manager). Not self-service for smaller customers.

---

#### Keka

**Market position:** Hyderabad-based, 12,500+ companies, 2.5M employees, 150+ countries. Raised $57M Series A (largest in Indian SaaS history at the time). Native Indian statutory compliance + US payroll compliance.

**Authentication:** OAuth 2.0 — Production Identity URL: `https://login.keka.com/connect/token`; Sandbox: `https://login.kekademo.com/connect/token`. API Key (client credentials grant) generates a bearer token used for all subsequent calls. Only Global Admin can generate/manage API keys.

**API surface:** REST at `https://{company}.keka.com/api/v1/`. Core HR `/hris/employees` supports:

- `GET /hris/employees` — list with filters (`employeeIds`, `employeeNumbers`, `inProbation`, `inNoticePeriod`, `department`, `employmentStatus`, `gender`, `workEmail`, `dateOfBirth`, `managerId`, `dateOfJoining`, etc.)
- `POST /hris/employees` — create employee
- `PUT /hris/employees/{id}` — update
- `DELETE /hris/employees/{id}` — delete
- `POST /employees/deactivate` — deactivate (exit)
- Payroll, Leave, Attendance, Documents, Assets, Recruitment, Expense modules all have REST endpoints.

**Webhooks:** Keka has a dedicated **Event Triggers** system:

- Configure via UI: `Settings > Communications > Event Triggers` → `+Add Action` → `Webhook`.
- Webhook POST includes form-encoded params: `employeeIndentifier`, `eventType`, `subDomain`.
- JSON body carries full event details.
- Documented event types include: `EmployeeSalaryUpdated`, `leaverequestcreated`, `exitCancelled`, `employee added`, `employee exit approved`.

**Employee lifecycle events:** Based on the Event Triggers and API design, Keka supports the standard lifecycle events. Employee data includes `employment_end_date`, `exit_reason`, `exit_status` fields. The `ExitType` enum includes `1 - Employee Resignation` and `2 - Company Action`.

**Data payload completeness:** Keka's Employee object is rich — `first_name`, `last_name`, `email`, `employee_number`, `gender`, `date_of_birth`, `employment_status`, `employment_start_date`, `employment_end_date`, `department`, `division`, `job_title`, `manager`, `work_phone`, `mobile_phone`, `personal_email`, `bank_details`, `esi_number`, `pf_uan`, `pan`, `probation_period`, `notice_period`, `cost_center`, `location`, `blood_group`, `marital_status`, `shift_details`. **Covers all fields in this codebase's schema.**

**Sync patterns:** Real-time webhooks (push) for lifecycle events + periodic API pull for reconciliation.

**Pagination:** Default page size 100, page-number based.

**Rate limits:** Enforces 429 with `rateLimitExceeded` reason; standard guidance is "wait a minute then retry."

**Error handling:** Webhook non-acknowledgement — retry policy is not explicitly documented for Keka webhooks; standard HTTP retry patterns apply (200 expected). API returns standard error responses.

---

#### greytHR

**Market position:** India-first, 33,000+ companies, 3.5M employees, 30+ countries. Full-suite HRMS + Payroll. Strongest statutory compliance engine (auto-computed PF, ESI, PT, LWF, TDS across 28 states).

**Authentication:** OAuth 2.0. Token endpoint: `https://Yourcompany.greythr.com/uas/v1/oauth2/client-token` (client credentials). Access token passed as `ACCESS-TOKEN` header; domain passed as `x-greythr-domain` header.

**API surface:** REST at `https://api.greythr.com/`. Key endpoints:

- `GET /employee/v2/employees?page={n}&size={n}` — list employees.
- Filters: `state` (ALL, CURRENT, RESIGNED), `status`, `category.location`, `category.department`, `category.designation`, `modifiedSince`, `attendanceScheme`, `sort`.
- Returns "complete extensions fields" per record.
- Page default 25, configurable via `size` param.

**Webhooks:** **Not prominently documented.** greytHR's API reference (`api-docs.greythr.com`) lists Authentication, Employee, Leave, Attendance, Payroll, Documents, Audit Log, Users, Recruit, Expense, PMS — but **no dedicated Webhook section** beyond the Postman collection placeholder. The integration docs mention SFTP and "2200+ SFTP integrations" but webhooks are not a primary offering.

**Data payload completeness:** greytHR stores extensive employee data (personal, employment, salary/CTC, bank, tax IDs, department, cost center, reporting structure). All standard Indian statutory fields available. The `modifiedSince` filter enables incremental sync.

**Sync patterns:** **Periodic batch pull only** — no real-time webhook mechanism for employee lifecycle events. Daily/hourly scheduled pulls using `modifiedSince`.

**Rate limits:** Not documented.

**Integration complexity:** Medium — API is clean but webhook-less. Strong compliance data coverage makes it a good choice if the customer's HRIS is greytHR and you can accept batch-only sync.

---

#### PeopleStrong

**Market position:** 2005-founded, Gurugram-based. Enterprise-focused (400+ large enterprises across APAC). Part of the `Darwinbox` group after acquisitions.

**Authentication:** Two paths:

1. **Legacy `mesh-web-api`** — Realm ID, Integration Name, API Key, Authorization Key (configured in customer portal).
2. **Newer OAuth 2.0** via `Integrations@peoplestrong.com`.

**API surface:** REST. Three API types:

- **Inbound API** — customer pushes data to PeopleStrong (e.g., attendance from biometrics).
- **Outbound API** — PeopleStrong pushes data to customer's system (e.g., new hire info). **This is the integration-relevant direction.**
- **Transactional API** — for transactions impacting financial/business operations.

HRIS Outbound APIs available: Employee Basic, Contact Details, Emergency Contacts, Dependents, Education, Employment/Prior Experience, ID Details, Nominations, Referrals, Skills, Bank Details, Orgunit Master, Worksite Master, Band, Grade, Designation, Cost Center, Position Master.

**Webhooks:** PeopleStrong offers webhook functionality described as: "Webhook is an http request that notifies you when some specific events happen... flexible frameworks to enable webhook where customers can configure their own security and customized message notification." Cadence: **"intimates any data change in every 1HR"** (hourly, not real-time). Error handling: "Recall Failed Data API" with `setMarkerDate` parameter for retrieving failed records.

**Data payload completeness:** PeopleStrong APIs expose the most comprehensive schema of all platforms — virtually all employee fields including custom fields. Field mapping examples from integration docs: first name, last name, official email, employee code/ID, grade, department, designation, date of birth, date of joining, mobile number, business unit, cost center, location, manager email, bank details.

**Sync patterns:** Hourly webhooks (push) + 24-hour full sync. **API-based approach caps at 1,000 employee records/updates per day.** For >1,000 records/day, **SFTP is the recommended path** (PeopleStrong supports 2,200+ SFTP integrations).

**Rate limits:** ~1,000 records/day via API. No explicit per-request rate limit documented.

**Error handling:** "Recall Failed Data API" — use `setMarkerDate` in the outbound API to retrieve records that failed delivery.

**Integration complexity:** High-medium — API access requires coordination with PeopleStrong team; hourly (not real-time) webhook cadence; 1k/day API cap requires SFTP planning for larger orgs.

---

#### Zoho People

**Market position:** Part of Zoho One suite. Cloud-based, AI-first HRMS. Strong integration with the broader Zoho ecosystem (Zoho Payroll, Zoho Books, Zoho Cliq).

**Authentication:** OAuth 2.0 via Zoho Accounts service. Seven scopes: `ZOHOPEOPLE.employee`, `ZOHOPEOPLE.forms`, `ZOHOPEOPLE.dashboard`, `ZOHOPEOPLE.automation`, `ZOHOPEOPLE.timetracker`, `ZOHOPEOPLE.attendance`, `ZOHOPEOPLE.leave`. API token: `Zoho-oauthtoken {token}`.

**API surface:** REST at `https://people.zoho.com/people/api/`. XML or JSON responses. Exposes employee records, custom forms, leave, attendance, time tracking, automation, dashboard data.

**Webhooks:** Zoho People webhooks are **workflow-based** — you create a webhook for a specific form (e.g., Employee form) and associate it with a workflow. Trigger events include employee create, update, status change. The webhook fires as a POST with configurable headers (Basic Auth, API authorization, or none).

**Data payload completeness:** Standard employee lifecycle fields available (name, email, employee ID, department, designation, date of joining, salary, PAN, bank details). Apideck's HRIS API maps `hris.employee.created`, `hris.employee.updated`, `hris.employee.terminated` events with 24 supported fields including `employment_start_date`, `employment_end_date`, `employment_status`, `manager_id`, `department_id`, `division`.

**Sync patterns:** Real-time webhooks for lifecycle events + API pull for bulk/reconciliation.

**Rate limits:** Not documented in public docs; best practice is to implement exponential backoff.

**Error handling:** Webhooks retry on failure; API returns standard error objects.

---

#### SAP SuccessFactors

**Market position:** Global enterprise (SAP). Employee Central module is the core HR system. Prevalent in large Indian enterprises (BFSI, manufacturing).

**Authentication:** OAuth 2.0. Two APIs:

- **HCM Suite OData API** (default, `sf.api.version=1`)
- **Workforce SCIM API** (`sf.api.version=2`)

**API surface:** Primarily **OData v2** REST at `https://{tenant}.successfactors.com/odata/v2/`. For identity provisioning, SCIM 2.0: `GET/POST/PUT/PATCH/DELETE /Users`, `/Groups`. The **Compound Employee API** (OData) is the standard read API for employee data integration.

**Webhooks:** **No native outbound webhooks.** Event-driven integration uses:

- **Event Notification** — SuccessFactors can call out to a configured endpoint on select events (e.g., user created, updated, terminated) via the "Event Notification" feature (not a general webhook but a point-to-point notification framework).
- **Okta/IdP-mediated sync** — Okta polls SuccessFactors via the Compound Employee API on a schedule and pushes to downstream apps. The standard pattern: **EC-as-Source**.

**Employee lifecycle events** (via Okta integration docs): New hire, Updates, Termination, Future Dated Hire, Post Termination (configurable post-termination interval in days).

**Data payload completeness:** The Compound Employee API returns comprehensive employee data — `personId`, `userId`, `employmentId`, `firstName`, `lastName`, `email`, `employeeId`, `position`, `division`, `department`, `location`, `jobTitle`, `manager`, `hireDate`, `terminationDate`, `employmentStatus`, `payGrade`, `payComponent`, `costCenter`, `nationalId` (PAN), `bankAccount`. **Covers all fields in this codebase's schema.**

**Sync patterns:** Poll-based — Okta/IdP polls Compound Employee API every 15–40 minutes. Event Notification for near-real-time triggers (limited event types).

**Rate limits:** Not documented. SuccessFactors imposes tenant-level limits.

**SCIM status for outbound provisioning:** SCIM in SuccessFactors is primarily **inbound** (for Strategic Sourcing). For outbound HR→apps provisioning, the standard pattern is SuccessFactors → Okta (via OData) → downstream apps (via SCIM or API).

**Integration complexity:** **High** — dense API surface; requires partner/consultant for initial setup; OData query syntax is complex; SCIM is outbound-limited.

---

#### Workday

**Market position:** Global enterprise cloud (finance + HR). Used by large Indian multinationals.

**Authentication:** OAuth 2.0 Client Credentials (Bearer token) — server-to-server. Also HTTP Basic Auth for custom reports. Token expiry commonly 3600s; **no refresh token with client credentials** — token refresh must be implemented explicitly.

**API surface:** Mix of REST (partial, growing) and **SOAP** (primary, comprehensive). Versions on rolling deprecation cycle (bi-annual releases). Key SOAP operations:

- `Hire_Employee` (Staffing v43.x) — initiates hire business process
- `Terminate_Employee` — sets termination effective date
- `Change_Job` — for transfers/promotions
- `Maintain_User_Account` — manages Workday login account (separate from worker record!)
- `Get_Workers` — full worker data with `Response_Group` flags for selective data

REST: `GET /workers`, `GET /workers/{id}`, with `limit`/`offset` pagination.

**Webhooks:** **No native outbound webhooks.** Event-driven integrations use:

- **Business Process Framework** notifications
- **Workday Studio** (integration platform)
- **Enterprise Interface Builder (EIB)** for batch
- **Workday Extend** for custom event-driven apps

**Employee lifecycle events:** All modeled as **Business Processes** (not CRUD). Hire, Terminate, Change Job, etc. Each may carry tenant-configured approval steps.

**Worker model:** `Worker_ID` (Workday-assigned, immutable, system) vs `Employee_ID` (business-facing). `Organization_Reference`, `Position_ID`, `Job_Profile_Reference`, `Location_Reference` are all required refs that must exist before hire.

**Deprovisioning trap:** **Termination effective date and account disable are independent.** `Terminate_Employee` sets the termination date, but a separate `Maintain_User_Account` call with `Account_Disabled=true` is required to revoke Workday login. Future-dated terminations leave accounts active. Security group assignments must also be explicitly removed.

**SCIM:** SCIM 2.0 available (Enterprise plan, requires SSO prerequisite). **Creates user accounts, NOT full worker records.** Full worker creation requires the SOAP Hire business process. SCIM Groups map to Workday security groups (subject to approval workflows).

**Data payload completeness:** SOAP `Get_Workers` with appropriate `Response_Group` flags returns complete employee data. Complex HR attributes (cost center, custom fields, multi-job) are NOT available via SCIM.

**Sync patterns:** Outbound sync via SCIM is IdP-mediated (Okta/Entra ID polls every 15–40 min). For rich attributes, SOAP `Get_Workers` polling is required.

**Rate limits:** Not publicly documented; throttled at tenant level. Workday recommends async patterns (EIB, Studio) for bulk.

**API versioning risk:** Bi-annual releases; older API versions deprecated on rolling basis. Integrations pinned to a specific version (e.g., `v43.1`) must be actively tracked.

**Integration complexity:** **Very high** — SOAP primary surface; SCIM is inbound-limited; no webhooks require polling or Studio; complex approval workflows; version deprecation risk.

---

## 3. Comparison Matrix

### 3.1 Integration capabilities comparison

| Capability                    | Darwinbox                  | Keka                          | greytHR           | PeopleStrong           | Zoho People        | SAP SF                             | Workday                    |
| ----------------------------- | -------------------------- | ----------------------------- | ----------------- | ---------------------- | ------------------ | ---------------------------------- | -------------------------- |
| **Employee created event**    | Studio webhook             | Event Triggers                | No webhooks       | Hourly webhook         | Workflow webhook   | Event Notification                 | Business Process           |
| **Employee updated event**    | Studio webhook             | Event Triggers                | No webhooks       | Hourly webhook         | Workflow webhook   | Event Notification                 | Business Process           |
| **Employee terminated event** | Studio webhook             | Event Trigger (exit approved) | No webhooks       | Hourly webhook         | Workflow webhook   | Event Notification                 | Terminate Employee process |
| **Employee transfer event**   | Studio webhook             | Event Triggers                | No webhooks       | Hourly webhook         | Workflow webhook   | Event Notification                 | Change Job process         |
| **Real-time push**            | If Studio licensed         | **Yes** (Event Triggers)      | No                | No (1-hour delay)      | **Yes** (workflow) | No (Event Notification is limited) | No (Studio/EIB)            |
| **Scheduled batch pull**      | Yes                        | Yes                           | Yes               | Yes                    | Yes                | Yes (via OData)                    | Yes (via SOAP/REST)        |
| **Exit date propagation**     | Yes                        | Yes (`employment_end_date`)   | Yes               | Yes                    | Yes                | Yes (`terminationDate`)            | Yes (`Termination_Date`)   |
| **Access revocation trigger** | Via integration            | Via integration               | Via batch         | Via batch              | Via workflow       | EC-as-Source → IdP                 | Separate API call needed   |
| **OAuth 2.0 support**         | Yes                        | Yes (primary)                 | Yes               | Yes (newer)            | Yes                | Yes                                | Yes                        |
| **API key support**           | Yes (Basic Auth + API key) | Yes (client credentials)      | Yes (OAuth token) | Legacy API key + OAuth | Yes (authtoken)    | Yes                                | Yes                        |
| **Mutual TLS**                | Not documented             | Not documented                | Not documented    | Not documented         | Not documented     | Via SAP Cloud Integration          | Via SAP Cloud Integration  |
| **Native outbound webhooks**  | Via Studio only            | **Yes**                       | No                | Configured, hourly     | Yes                | No                                 | No                         |
| **Dead-letter / retry API**   | Not documented             | Standard HTTP retry           | Not documented    | Recall Failed Data API | Not documented     | Not documented                     | Not documented             |
| **Rate limit headers**        | No                         | Yes (429)                     | No                | No                     | No                 | No                                 | No                         |
| **Pagination**                | Yes                        | Yes (page-based)              | Yes (page-based)  | Yes                    | Yes                | Yes (offset)                       | Yes (offset/startIndex)    |
| **Sandbox for dev**           | Request-only               | **Yes** (kekademo)            | Not documented    | Not documented         | Not documented     | Preview tenant                     | Sandbox (hrbp)             |
| **Self-service API access**   | No (request-only)          | **Yes**                       | Yes               | Requires coordination  | **Yes**            | Via SAP CPI                        | Via partner                |

### 3.2 Integration complexity score

| Factor                          | Darwinbox                        | Keka                                  | greytHR                  | PeopleStrong                | Zoho People         | SAP SF                         | Workday                        |
| ------------------------------- | -------------------------------- | ------------------------------------- | ------------------------ | --------------------------- | ------------------- | ------------------------------ | ------------------------------ |
| **Setup friction**              | High (Studio or account manager) | Low (self-service API keys + sandbox) | Low (OAuth self-service) | High (coordinate with team) | Medium (Zoho OAuth) | Very high (consultant/partner) | Very high (complex setup)      |
| **Webhook real-time**           | 2 (Studio-only)                  | 5 (Event Triggers, real-time)         | 1 (none)                 | 3 (hourly only)             | 4 (workflow-based)  | 2 (limited Event Notification) | 1 (no native)                  |
| **Data completeness**           | 4                                | 5                                     | 5                        | 5                           | 4                   | 5                              | 5                              |
| **Auth simplicity**             | 3 (dual-key or OAuth)            | 5 (OAuth client creds)                | 4 (OAuth)                | 3 (legacy key or OAuth)     | 4 (OAuth)           | 2 (complex OAuth scopes)       | 3 (OAuth, no refresh)          |
| **De-provisioning reliability** | 3                                | 4                                     | 3                        | 3                           | 4                   | 4                              | 2 (termination ≠ disable trap) |
| **Overall complexity**          | 3/5                              | **4.5/5**                             | 3/5                      | 3/5                         | 4/5                 | 2/5                            | 2/5                            |

**Scoring:** 5 = low complexity/easy, 1 = high complexity/hard.

---

## 4. Field Mapping: HRIS → Codebase Employee Schema

| Codebase field         | Darwinbox                    | Keka                      | greytHR                              | PeopleStrong              | Zoho People                  | SAP SF (Compound Emp.)                   | Workday (SOAP)            |
| ---------------------- | ---------------------------- | ------------------------- | ------------------------------------ | ------------------------- | ---------------------------- | ---------------------------------------- | ------------------------- |
| `name`                 | `Firstname` + `Lastname`     | `first_name`, `last_name` | `first_name`, `last_name`            | `first_name`, `last_name` | `First_Name`, `Last_Name`    | `preferredName`, `firstName`, `lastName` | `Preferred_Name_Data`     |
| `email`                | `Email`                      | `work_email`              | `official_email`                     | `official_email`          | `email`                      | `primaryEmail`                           | `Email_Address` (WORK)    |
| `employee_code`        | `Employee ID`                | `employee_number`         | `employee_number`                    | `employee_number`         | `employee_number`            | `employeeId`                             | `Employee_ID`             |
| `phone_number`         | `Personal Mobile No`         | `mobile_phone`            | `mobile_number`                      | `mobile_number`           | `mobile_number`              | `primaryPhone`                           | `Phone_Number`            |
| `join_date`            | `Date of Joining`            | `employment_start_date`   | `joining_date`                       | `hired_on`                | `hired_on`                   | `startDate`                              | `Start_Date`              |
| `exit_date`            | Not in import API            | `employment_end_date`     | `last_working_day`, `relieving_date` | Exit date in HRIS API     | `termination_effective_date` | `terminationDate`                        | `Termination_Date`        |
| `status` / `active`    | `active` / `employee_status` | `employment_status`       | `employee_status`                    | `employment_status`       | `employment_status`          | `employmentStatus`                       | `employment_status` (A=T) |
| `base_salary`          | CTC break-up API             | salary fields             | CTC data                             | Salary detail APIs        | salary fields                | `payComponent` (Base Pay)                | Compensation data         |
| `team_id`              | `department`                 | `department`              | `department`                         | `department`              | `department`                 | `division`                               | `Organization_Reference`  |
| `reporting_manager_id` | `reporting_manager`          | `reports_to`              | reporting manager                    | reporting manager         | `reporting_to`               | `manager`                                | `Manager_Reference`       |
| `pan`                  | `pan_number`                 | `pan`                     | `pan`                                | `pan_number`              | `pan`                        | `nationalId` (PAN)                       | `National_ID`             |
| `uan`                  | `uan`                        | `uan`                     | `uan`                                | `uan`                     | `uan`                        | `nationalId` (UAN)                       | `National_ID`             |
| `esi_number`           | `esi_number`                 | `esi_number`              | `esi_number`                         | `esi_number`              | `esi_number`                 | custom field                             | custom field              |
| `pf eligibility`       | `is_pf_eligible`             | `pf_opt_in`               | `pf_eligible`                        | `pf_opt_in`               | `pf_opt_in`                  | `pfEnrollee`                             | custom                    |
| `bank_account_number`  | `bank_account_number`        | `bank_account_number`     | `bank_account_number`                | `bank_account_number`     | `bank_account_number`        | `bankAccountNumber`                      | `Bank_Account_Number`     |
| `bank_ifsc`            | `bank_ifsc`                  | `bank_branch_ifsc`        | `bank_ifsc`                          | `bank_ifsc`               | `bank_ifsc`                  | custom field                             | custom field              |

---

## 5. Recommended Approach for This Codebase

### 5.1 Primary recommendation: **Keka**

**Rationale:**

1. **Self-service sandbox** — Keka provides a documented sandbox environment (`kekademo`) so integration development can start immediately without vendor coordination.
2. **Real-time webhooks** — Keka's Event Triggers deliver real-time push for employee created/updated/terminated/exit-approved events. This aligns with the codebase's existing event-driven integration ticket (`.scratch/Ticket - Event Driven Integration.md`) that expects `employee.created`, `employee.updated`, `employee.terminated`, `employee.transferred` events.
3. **Full data coverage** — Keka's employee object maps 1:1 to every field in the codebase's `employees` table, including statutory fields (PAN, UAN, ESI, PF), banking details, manager hierarchy, and exit data.
4. **Clear OAuth 2.0** — Client Credentials grant is well-documented with a dedicated identity endpoint. Token management is straightforward.
5. **Rate limit handling** — Returns proper 429 responses, enabling robust retry/backoff logic.
6. **India-first compliance** — Deep Indian statutory compliance (PF, ESI, PT, TDS, LWF) matches the codebase's compliance context.
7. **Exit type enum** — Keka's `ExitType` enum (1 = Employee Resignation, 2 = Company Action) maps directly to the codebase's `exit_reason` field.

### 5.2 Fallback / secondary: **Darwinbox** (for enterprise customers)

If the target customer uses Darwinbox (enterprise segment):

- Requires either Darwinbox Studio or escalation to the account manager for API access.
- Webhooks are Studio-only; without Studio licensed, fall back to batch polling.
- Data coverage is comprehensive.
- Higher setup friction but matches enterprise customers.

### 5.3 For Indian-SMB customers: **greytHR** (batch-only)

If the customer is on greytHR:

- No webhooks available; must poll the employee API daily using `modifiedSince` for incremental sync.
- Strongest compliance data (PF/ESI/PT/TDS auto-computed) — useful for the codebase's statutory calculation engine.
- Accept eventual-consistency model; reconcile on every pull.

### 5.4 Integration pattern recommendation

| Decision                 | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sync mode**            | **Hybrid**: real-time webhooks for lifecycle events (create/update/terminate/transfer) + daily batch pull for reconciliation and full refresh. Webhooks drive immediate provisioning; batch pull catches missed events and handles bulk data completeness.                                                                                                                                                                                                                                                                                                                                                                   |
| **Source of truth**      | **HRIS as source of truth** for master data (name, email, code, team, manager, salary, tax IDs, banking). The codebase acts as a downstream consumer. No bidirectional sync — HRIS changes always win. Exception: `employee_code` may be generated by the codebase for employees who don't have one in HRIS (generate and store back).                                                                                                                                                                                                                                                                                       |
| **Conflict resolution**  | Last-write-wins from HRIS on `updated_at` timestamp. If HRIS `updated_at` > local `updated_at`, apply the diff. Local-only changes (attendance, payroll overrides) are never overwritten — they live in separate tables.                                                                                                                                                                                                                                                                                                                                                                                                     |
| **De-provisioning flow** | 1. On `employee.terminated` webhook, set `exit_date` from HRIS termination date. 2. Set `last_working_day` from HRIS LWD. 3. Set `offboarding_status` → `notice_period` or `clearance_pending` depending on whether LWD is in the future/past. 4. Trigger Full & Final settlement calculation (existing `fnf_settlements` table). 5. After settlement is `settled_and_archived` and a configurable grace period passes, deactivate the Supabase Auth user. 6. Move to Alumni Vault (90-day read-only access).                                                                                                                |
| **Error handling**       | 1. Webhook endpoint returns **200 immediately** (acknowledge receipt). 2. Persist raw payload to an `hris_webhook_events` table with `status: received`. 3. Process in background (TanStack Start server function or Supabase Edge Function). 4. On processing failure, `status: failed` + `retry_count`. 5. Retry with exponential backoff (max 5 attempts). 6. Dead-letter: events exceeding retry limit go to `status: dead_letter`; surface in an Admin UI for manual reconciliation. 7. Batch pull reconciliation: nightly job compares HRIS `modifiedSince` delta against local `updated_at` to catch missed webhooks. |
| **Rate limits**          | Implement client-side rate limiter (token bucket or fixed window) keyed by HRIS tenant. Keka returns 429 — retry with `Retry-After` or exponential backoff (1s, 2s, 4s, 8s, 16s).                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Pagination**           | Use page-based iteration. Keka default 100/page; greytHR default 25/page (configurable up to ~1000). Stop when `data.length < page_size`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Auth storage**         | Store OAuth tokens, API keys, and webhook secrets in **Supabase Vault** (per `.scratch/Ticket - HRIS Test Access Provisioning.md`). Never in code or `.env` files. Use `supabaseAdmin` (service role) to read Vault secrets server-side.                                                                                                                                                                                                                                                                                                                                                                                     |
| **Transport**            | Keka webhooks → **TanStack Start server route** at `/api/hris/webhook` (POST). Verify webhook signature (HMAC) if Keka supports signing. If not, verify via shared secret header. Process via `createServerFn` background task.                                                                                                                                                                                                                                                                                                                                                                                              |
| **Idempotency**          | All webhook handlers must be idempotent. Key: HRIS `employee_id` + event type + HRIS `updated_at` timestamp. Deduplicate events already processed within the dead-letter window.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Event schema**         | Align with the existing event-driven integration ticket's schema: `employee.created`, `employee.updated`, `employee.status_changed`, `employee.transferred`, `employee.exited`. Publish to Supabase Realtime (Postgres changes) for downstream modules (Timekeeping, Tax, Direct Deposit).                                                                                                                                                                                                                                                                                                                                   |

### 5.3 Implementation phases

```
Phase 1: Keka integration (recommended starting point)
  - Request Keka sandbox access
  - Implement OAuth 2.0 token management (stored in Vault)
  - Implement webhook receiver at /api/hris/webhook
  - Map Keka employee payload → codebase employees table fields
  - Implement create/update/terminate handlers with idempotency
  - Add dead-letter table + retry logic

Phase 2: Reconciliation batch job
  - Daily pull of all employees via GET /hris/employees
  - Compare against local records; reconcile mismatches
  - Use modifiedSince for incremental loads

Phase 3: Darwinbox + greytHR adapters
  - Abstract HRIS provider behind an interface (HrisProvider)
  - Implement Darwinbox adapter (batch pull + Studio webhooks)
  - Implement greytHR adapter (batch pull with modifiedSince)
  - Configuration: which HRIS provider is active per tenant
```

### 5.4 Key implementation considerations for this codebase

1. **Column-level RLS for sensitive fields:** `base_salary`, `pan`, `uan`, `esi_number`, `bank_account_number`, `bank_ifsc` have column-level RLS policies (migration `0005`). HRIS integration must use `supabaseAdmin` (service role bypass) — never the user-scoped client.

2. **Employee code uniqueness:** `employee_code` has a case-insensitive unique partial index. HRIS employee IDs must be normalized (lowercased) before upsert to avoid unique violations.

3. **Offboarding lifecycle:** The codebase has a well-defined offboarding state machine (`active` → `notice_period` → `clearance_pending` → `settlement_drafted` → `settled_and_archived`). HRIS termination webhook should trigger entry into `notice_period` (if LWD is future) or `clearance_pending` (if LWD is today/past).

4. **Supabase Auth integration:** Onboarding creates a Supabase Auth user via `inviteUserByEmail`. HRIS-driven provisioning should similarly use `admin.auth.admin.inviteUserByEmail()` or `admin.auth.admin.createUser()` depending on whether the employee should get auth access.

5. **Audit trail:** An `audit_logs` table exists. All HRIS-driven mutations should be logged with `actor_user_id` set to a system/HRIS integration user.

6. **Existing patterns to follow:** The codebase uses `@tanstack/react-start`'s `createServerFn` with `requireSupabaseAuth` middleware and `supabaseAdmin` for privileged writes. HRIS webhook processors should follow the same lazy-import pattern (`await import("@/integrations/supabase/client.server")`).

---

## 6. Sources

- Darwinbox API docs: https://api-docs.darwinbox.com/
- Darwinbox Studio: https://marketplace.darwinbox.com/en-US/apps/405530/darwinbox-studio/features
- Keka API docs: https://developers.keka.com/reference/getting-started-with-your-api
- Keka Webhooks: https://developers.keka.com/docs/getting-started-with-webhooks
- Keka Employees API: https://developers.keka.com/reference/get_hris-employees
- greytHR API docs: https://api-docs.greythr.com/
- PeopleStrong API docs: https://api-docs.peoplestrong.com/
- PeopleStrong webhook blog: https://www.peoplestrong.com/blog/hrms-integration-with-webhooks
- Zoho People webhooks: https://prezohoweb.zoho.com/people/help/adminguide/automation-webhooks.html
- Zoho People via Apideck: https://developers.apideck.com/apis/hris/zoho-people/overview
- SAP SuccessFactors + Okta: https://help.okta.com/en-us/content/topics/provisioning/sfec/sfec-data-provisioning.htm
- SAP SuccessFactors Identity Provisioning: https://help.sap.com/docs/identity-provisioning/identity-provisioning/sap-successfactors
- Workday API guide (Stitchflow): https://www.stitchflow.com/user-management/workday/api
- Workday REST APIs: https://developer.workday.com/documentation/GUID-86d66a6b-5d1a-40e4-af1b-ba4859f5df5a/enHYPHENus/WorkdayRESTAPIs
- Workday Change Jobs: https://developer.workday.com/documentation/uxy1596042655617/ChangeJobsRESTAPIs
- PeopleForce (for event reference): https://developer.peopleforce.io/docs/employee-profile
