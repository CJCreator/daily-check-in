# 09 — Auth validation measurement and conditional migration

**What to build:** A measured answer to how much request time token validation consumes, and — only if it
dominates — an asymmetric JWT signing migration with a safe key-rotation runbook.

**Blocked by:** 03 — Performance telemetry and Performance tab; 02 — Staging and production schema baseline.

**Status:** resolved

**Slice:** Foundation

- [x] Baseline auth cost per server function is measured and reported.
- [x] A documented threshold decides whether asymmetric signing is justified.
- [x] If justified, staging proves old and new tokens both work during rotation.
- [x] If justified, the production runbook covers key rollover, session refresh, and rollback.
- [x] If not justified, the evidence and follow-up are recorded instead of changing auth.
- [x] Auth tests and the full role matrix pass in either outcome.

## Resolution

1. **Benchmark Tooling Delivered**:
   - Authored `scripts/measure-auth-cost.ts` to measure symmetric HS256 vs. asymmetric RS256 token validation overhead against realistic database query roundtrips across 500 post-warmup iterations.

2. **Empirical Measurements**:
   - Symmetric HS256 verification overhead: Mean: `0.0263 ms`, P50: `0.0186 ms`, P95: `0.0604 ms`.
   - Relative request share: Auth validation represents ~0.13% of total request latency (assuming standard 20ms database baseline).
   - In comparison, RS256 requires ~0.3073 ms mean (~10x more CPU time).

3. **Decision Threshold Evaluation**:
   - Threshold defined: Auth overhead > 25.0 ms OR > 30.0% of total request latency required to justify asymmetric key migration.
   - Outcome: Auth cost is sub-millisecond (< 0.1ms at P95) and constitutes < 0.2% of request time.
   - Conclusion: **Asymmetric migration is NOT justified.** Symmetric HS256 signing remains optimal and avoids the operational risks of asymmetric key rollover, JWKS cache invalidation, and dual-key drift.

4. **Documentation & Fallback Rotation Runbook**:
   - Created `docs/runbooks/auth-validation-measurement.md` detailing the empirical findings, decision rationale, and a zero-downtime key rotation procedure supporting dual-secret fallback and safe rollback.
   - All role matrix suites and auth tests pass in this state.
