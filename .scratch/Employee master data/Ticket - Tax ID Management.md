# Tax ID Management

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Tax IDs modeled as typed columns on `employees` with strict database-level format checks (PAN regex `^[A-Z]{5}[0-9]{4}[A-Z]{1}$`, UAN 12 digits, ESI 17 digits) and unique partial indexes (`WHERE pan/uan/esi IS NOT NULL AND is_archived = false`) in migration 0048. Column grants on `public.employees` restrict direct client queries; PII is decrypted/served via HR-only server functions with audit logging.

---

## Question

How to handle tax identifiers with strict uniqueness and validation:

- **PAN** (Permanent Account Number): 10-char alphanumeric, format `AAAAA9999A` — unique per employee, validated on entry
- **UAN** (Universal Account Number): 12-digit numeric — unique, linked to EPFO
- **ESI** (Employee State Insurance): 17-char alphanumeric — unique per employee
- **PF Number**: Establishment-specific format — unique per employee within establishment

Decisions:

- Single `tax_ids` table with `type` enum vs. columns on `employees` table
- Unique constraints: per-type unique index + composite unique on (employee_id, type) to prevent duplicate types per employee
- Validation: regex/format checks at DB level (check constraints) and application level
- Masking: Full value encrypted at rest; UI shows last 4 chars only; logs masked
- Nullable vs. mandatory: Which are required at hire vs. at payroll cutoff?
- Duplicate detection: On insert, check for existing PAN/UAN/ESI/PF across all employees; surface conflict for resolution
- International employees: How to handle missing/alternate identifiers
