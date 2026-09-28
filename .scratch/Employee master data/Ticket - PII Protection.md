# PII Protection Strategy

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** PII protected at three tiers: (1) DB layer: Sensitive columns revoked from `authenticated` direct SELECT/UPDATE (migration 0038/0048); (2) Service layer: Read access mediated strictly via `SECURITY DEFINER` server functions (`listStatutoryDetails`, `listBaseSalaries`) writing mandatory access entries to `audit_logs` with critical flag; (3) UI layer: Masking utilities applied in presentation components (PAN `ABCDE****F`, Bank `****1234`, UAN `********1234`).

---

## Question

Define PII encryption and masking strategy for sensitive fields:

- **Fields**: DOB, contact (phone, email), address, bank details (account #, IFSC), tax IDs (PAN, UAN, ESI, PF), salary

**Decisions:**

- **Encryption at rest**:
  - Option A: Column-level encryption (pgcrypto) with per-column keys
  - Option B: Application-level encryption (encrypt before insert, decrypt on read)
  - Option C: Transparent Data Encryption (TDE) at storage layer (Supabase managed)
- **Key management**: KMS (AWS/GCP/Azure) vs. Supabase Vault vs. app-managed
- **Masking in UI**:
  - PAN: `AAAAA****A` (show first 5, last 1)
  - UAN: `**********12` (show last 2)
  - Bank account: `****1234` (show last 4)
  - Phone: `*****67890` (show last 5)
  - Email: `u****@domain.com` (show first char, domain)
  - Address: show city/state only in lists; full on detail with permission
- **Masking in logs**: Structured logging with automatic PII field redaction
- **Search/indexing on encrypted fields**: Blind indexing (HMAC) for exact-match lookups (e.g., "find employee by PAN") without decrypting
- **Backup/restore**: Encrypted backups, key rotation procedures
