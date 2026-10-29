# Runbook & Technical Report: Auth Validation Measurement and Decision

## Executive Summary

This report establishes empirical performance baselines for Supabase JWT token validation in CheckInDaily server functions. It benchmarks symmetric (HS256) token validation against asymmetric (RS256) alternatives, evaluates the results against our architectural decision threshold, and provides the operational key-rotation runbook.

---

## 1. Empirical Benchmark Findings

Benchmarking was conducted via `scripts/measure-auth-cost.ts` across 500 post-warmup iterations on Bun runtime:

| Metric | Symmetric HS256 (Current) | Asymmetric RS256 (Candidate) | Database Query Baseline |
| :--- | :--- | :--- | :--- |
| **Minimum** | `0.0095 ms` | `0.0633 ms` | `~15.0 ms` |
| **P50 (Median)**| `0.0186 ms` | `0.1175 ms` | `~20.0 ms` |
| **Mean** | `0.0263 ms` | `0.3073 ms` | `~20.0 ms` |
| **P95** | `0.0604 ms` | `0.5392 ms` | `~35.0 ms` |
| **P99** | `0.1706 ms` | `1.8491 ms` | `~45.0 ms` |
| **Max** | `0.5659 ms` | `35.8148 ms` | `~75.0 ms` |
| **Request Share**| **0.13%** | **1.51%** | **98.5% – 99.8%** |

### Key Findings
1. **Sub-millisecond Symmetric Overhead**: Current Supabase HS256 token verification completes in **0.026ms on average** and **<0.07ms at P95**.
2. **Dominant Database Overhead**: In typical authenticated server functions, database queries and network roundtrips consume 15ms–45ms (>98% of total latency). Token parsing and signature verification account for less than **0.2%** of total request time.
3. **Asymmetric Verification is Actually Slower**: Local RS256 public-key cryptographic verification requires ~10x more CPU time than symmetric HMAC-SHA256, without considering potential JWKS network discovery delays.

---

## 2. Decision Threshold & Evaluation

To prevent speculative architecture refactoring, the engineering team defined strict criteria:

> [!IMPORTANT]
> **Decision Gate**: Migration to asymmetric key signing (e.g. RS256/EdDSA with JWKS) is **only** justified if:
> 1. Token validation overhead exceeds **25.0 ms** at P95, OR
> 2. Token validation consumes **> 30.0%** of total server function request latency, OR
> 3. Third-party microservices outside the Supabase trust boundary require independent signature verification without access to the shared secret.

### Threshold Evaluation
- **Measured P95 Auth Overhead**: `0.0604 ms` (Threshold: `> 25.0 ms`) -> **FAIL (Below Threshold)**
- **Measured Request Fraction**: `0.13%` (Threshold: `> 30.0%`) -> **FAIL (Below Threshold)**
- **Architecture Footprint**: Monolithic Vite + TanStack Start backend interacting directly with Supabase Postgres. No external microservices require decoupled token verification.

### Verdict
**MIGRATION TO ASYMMETRIC SIGNING IS NOT JUSTIFIED.**
Symmetric HS256 verification provides superior speed and lower operational risk. Remaining on symmetric signing avoids the complex failure modes of asymmetric cryptography:
- Stale JWKS key-cache downtime during emergency rotations.
- Dual-key signing synchronization across Supabase GoTrue auth and edge proxies.
- Asymmetric key generation, PKCS8 storage, and memory overhead.

---

## 3. Fallback Operational Runbook: Key Rotation Procedure

While asymmetric migration is declined, standard compliance and security practices require a documented operational procedure for rotating the shared symmetric JWT secret with zero downtime.

### Pre-requisites
- Access to Supabase Project Dashboard (`Project Settings` > `API`).
- Production environment variable control via hosting provider (e.g., Vercel / Lovable).

### Step 1: Pre-Rotation Window (Grace Period)
1. Generate new high-entropy 256-bit secret:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Configure application server functions to accept dual verification:
   - Verify incoming JWT against `SUPABASE_JWT_SECRET_NEW`.
   - If verification fails with `invalid signature`, attempt verification against `SUPABASE_JWT_SECRET_OLD`.
   - Deploy backend code update.

### Step 2: Supabase GoTrue Secret Rollover
1. In the Supabase Dashboard, update the JWT Secret to the new secret:
   - Go to `Settings` > `API` > `JWT Settings` > `Generate / Enter new secret`.
   - Save changes.
2. At this point:
   - Newly issued user sessions and refreshes will be signed with the **new** secret.
   - Existing active sessions will continue functioning because the backend accepts the **old** secret as fallback.

### Step 3: Session Refresh & Deprecation
1. Standard user access tokens expire within 3,600 seconds (1 hour).
2. Allow a 2-hour transition window for active client tokens to naturally refresh via the Supabase client SDK.
3. Monitor server logs for fallback secret hit rates:
   - When requests using `SUPABASE_JWT_SECRET_OLD` drop to zero (or after 2 hours), remove `SUPABASE_JWT_SECRET_OLD` from server environment variables.
4. Redeploy backend with single-secret verification.

### Emergency Rollback
If token decoding errors spike following a secret change:
1. Re-enter the prior secret into Supabase Dashboard `JWT Settings`.
2. Supabase GoTrue immediately resumes signing with the prior secret.
3. Active clients continue with zero logout events.
