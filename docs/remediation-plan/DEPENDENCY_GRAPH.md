# Dependency Graph

Directed acyclic graph of remediation tasks (generated; verified acyclic). Nodes are grouped by batch. Edges point from prerequisite to dependent. Critical-path nodes are highlighted.

```mermaid
flowchart LR
  subgraph B0["Batch 0: Investigation & Design"]
    REM_001["REM-001<br/>orchestrator"]
    REM_002["REM-002<br/>backend-remediation"]
    REM_003["REM-003<br/>database-integrity"]
    REM_004["REM-004<br/>frontend-remediation"]
    REM_005["REM-005<br/>database-integrity"]
    REM_006["REM-006<br/>architecture-debt"]
    REM_007["REM-007<br/>architecture-debt"]
    REM_008["REM-008<br/>database-integrity"]
    REM_009["REM-009<br/>devops-infrastructure"]
  end
  subgraph B1["Batch 1: Critical Fixes"]
    REM_010["REM-010<br/>database-integrity"]
    REM_011["REM-011<br/>database-integrity"]
    REM_012["REM-012<br/>backend-remediation"]
    REM_013["REM-013<br/>database-integrity"]
    REM_014["REM-014<br/>security-remediation"]
    REM_015["REM-015<br/>security-remediation"]
    REM_016["REM-016<br/>database-integrity"]
    REM_017["REM-017<br/>security-remediation"]
    REM_019["REM-019<br/>backend-remediation"]
    REM_020["REM-020<br/>frontend-remediation"]
    REM_021["REM-021<br/>frontend-remediation"]
    REM_022["REM-022<br/>frontend-remediation"]
    REM_023["REM-023<br/>devops-infrastructure"]
    REM_024["REM-024<br/>backend-remediation"]
    REM_025["REM-025<br/>database-integrity"]
  end
  subgraph B2["Batch 2: Stabilisation"]
    REM_026["REM-026<br/>devops-infrastructure"]
    REM_027["REM-027<br/>testing-qa"]
    REM_028["REM-028<br/>testing-qa"]
    REM_029["REM-029<br/>performance-optimization"]
    REM_030["REM-030<br/>devops-infrastructure"]
    REM_031["REM-031<br/>documentation-devex"]
    REM_032["REM-032<br/>devops-infrastructure"]
    REM_033["REM-033<br/>frontend-remediation"]
    REM_034["REM-034<br/>frontend-remediation"]
    REM_035["REM-035<br/>backend-remediation"]
    REM_036["REM-036<br/>backend-remediation"]
    REM_037["REM-037<br/>documentation-devex"]
    REM_038["REM-038<br/>database-integrity"]
    REM_042["REM-042<br/>backend-remediation"]
    REM_069["REM-069<br/>security-remediation"]
  end
  subgraph B3["Batch 3: Structural Improvements"]
    REM_041["REM-041<br/>database-integrity"]
    REM_043["REM-043<br/>security-remediation"]
    REM_044["REM-044<br/>database-integrity"]
    REM_045["REM-045<br/>database-integrity"]
    REM_046["REM-046<br/>backend-remediation"]
    REM_047["REM-047<br/>backend-remediation"]
    REM_048["REM-048<br/>database-integrity"]
    REM_049["REM-049<br/>backend-remediation"]
    REM_050["REM-050<br/>backend-remediation"]
    REM_051["REM-051<br/>architecture-debt"]
    REM_052["REM-052<br/>architecture-debt"]
    REM_053["REM-053<br/>architecture-debt"]
    REM_054["REM-054<br/>frontend-remediation"]
    REM_055["REM-055<br/>testing-qa"]
    REM_056["REM-056<br/>testing-qa"]
    REM_057["REM-057<br/>architecture-debt"]
    REM_084["REM-084<br/>architecture-debt"]
  end
  subgraph B4["Batch 4: Feature Completeness"]
    REM_018["REM-018<br/>devops-infrastructure"]
    REM_058["REM-058<br/>frontend-remediation"]
    REM_059["REM-059<br/>backend-remediation"]
    REM_060["REM-060<br/>database-integrity"]
    REM_061["REM-061<br/>frontend-remediation"]
    REM_062["REM-062<br/>backend-remediation"]
    REM_063["REM-063<br/>backend-remediation"]
    REM_064["REM-064<br/>database-integrity"]
    REM_065["REM-065<br/>frontend-remediation"]
    REM_067["REM-067<br/>database-integrity"]
    REM_068["REM-068<br/>security-remediation"]
    REM_070["REM-070<br/>database-integrity"]
    REM_072["REM-072<br/>performance-optimization"]
  end
  subgraph B5["Batch 5: Quality & Optimisation"]
    REM_066["REM-066<br/>frontend-remediation"]
    REM_071["REM-071<br/>backend-remediation"]
    REM_073["REM-073<br/>frontend-remediation"]
    REM_074["REM-074<br/>performance-optimization"]
    REM_075["REM-075<br/>devops-infrastructure"]
    REM_076["REM-076<br/>devops-infrastructure"]
    REM_077["REM-077<br/>devops-infrastructure"]
    REM_078["REM-078<br/>testing-qa"]
    REM_079["REM-079<br/>documentation-devex"]
    REM_080["REM-080<br/>backend-remediation"]
    REM_081["REM-081<br/>testing-qa"]
    REM_082["REM-082<br/>architecture-debt"]
  end
  subgraph B6["Batch 6: Final Validation"]
    REM_083["REM-083<br/>testing-qa"]
  end
  REM_001 --> REM_005
  REM_001 --> REM_006
  REM_008 --> REM_010
  REM_001 --> REM_011
  REM_005 --> REM_011
  REM_001 --> REM_012
  REM_003 --> REM_013
  REM_005 --> REM_013
  REM_005 --> REM_016
  REM_015 --> REM_016
  REM_023 --> REM_017
  REM_007 --> REM_019
  REM_021 --> REM_022
  REM_023 --> REM_026
  REM_024 --> REM_026
  REM_025 --> REM_026
  REM_027 --> REM_026
  REM_028 --> REM_026
  REM_029 --> REM_026
  REM_023 --> REM_031
  REM_005 --> REM_031
  REM_026 --> REM_031
  REM_020 --> REM_033
  REM_020 --> REM_034
  REM_033 --> REM_034
  REM_007 --> REM_035
  REM_030 --> REM_035
  REM_026 --> REM_037
  REM_029 --> REM_037
  REM_005 --> REM_038
  REM_003 --> REM_069
  REM_005 --> REM_041
  REM_042 --> REM_041
  REM_006 --> REM_043
  REM_046 --> REM_043
  REM_047 --> REM_043
  REM_049 --> REM_043
  REM_050 --> REM_043
  REM_019 --> REM_043
  REM_006 --> REM_044
  REM_011 --> REM_044
  REM_001 --> REM_045
  REM_005 --> REM_045
  REM_025 --> REM_045
  REM_007 --> REM_046
  REM_035 --> REM_046
  REM_007 --> REM_047
  REM_035 --> REM_047
  REM_048 --> REM_047
  REM_005 --> REM_048
  REM_007 --> REM_049
  REM_035 --> REM_049
  REM_005 --> REM_049
  REM_007 --> REM_050
  REM_035 --> REM_050
  REM_049 --> REM_050
  REM_030 --> REM_051
  REM_035 --> REM_051
  REM_051 --> REM_052
  REM_053 --> REM_052
  REM_054 --> REM_052
  REM_057 --> REM_052
  REM_034 --> REM_053
  REM_054 --> REM_053
  REM_033 --> REM_054
  REM_034 --> REM_054
  REM_026 --> REM_055
  REM_051 --> REM_055
  REM_019 --> REM_056
  REM_046 --> REM_056
  REM_047 --> REM_056
  REM_049 --> REM_056
  REM_050 --> REM_056
  REM_053 --> REM_057
  REM_054 --> REM_057
  REM_023 --> REM_057
  REM_046 --> REM_084
  REM_047 --> REM_084
  REM_057 --> REM_018
  REM_053 --> REM_058
  REM_002 --> REM_059
  REM_001 --> REM_059
  REM_001 --> REM_060
  REM_019 --> REM_060
  REM_005 --> REM_060
  REM_054 --> REM_061
  REM_053 --> REM_061
  REM_036 --> REM_062
  REM_005 --> REM_062
  REM_050 --> REM_063
  REM_052 --> REM_063
  REM_005 --> REM_064
  REM_050 --> REM_064
  REM_054 --> REM_065
  REM_058 --> REM_065
  REM_072 --> REM_065
  REM_004 --> REM_065
  REM_005 --> REM_067
  REM_032 --> REM_067
  REM_010 --> REM_067
  REM_054 --> REM_068
  REM_045 --> REM_070
  REM_035 --> REM_066
  REM_065 --> REM_066
  REM_061 --> REM_066
  REM_004 --> REM_066
  REM_053 --> REM_071
  REM_005 --> REM_071
  REM_004 --> REM_072
  REM_049 --> REM_073
  REM_053 --> REM_073
  REM_053 --> REM_074
  REM_054 --> REM_074
  REM_032 --> REM_075
  REM_068 --> REM_075
  REM_026 --> REM_076
  REM_057 --> REM_076
  REM_010 --> REM_077
  REM_001 --> REM_077
  REM_026 --> REM_078
  REM_031 --> REM_078
  REM_046 --> REM_078
  REM_044 --> REM_079
  REM_045 --> REM_079
  REM_010 --> REM_079
  REM_046 --> REM_080
  REM_047 --> REM_080
  REM_049 --> REM_080
  REM_050 --> REM_080
  REM_066 --> REM_080
  REM_037 --> REM_081
  REM_046 --> REM_082
  REM_047 --> REM_082
  REM_049 --> REM_082
  REM_050 --> REM_082
  REM_076 --> REM_082
  REM_026 --> REM_083
  REM_056 --> REM_083
  REM_066 --> REM_083
  REM_080 --> REM_083
  REM_079 --> REM_083
  classDef crit fill:#fde68a,stroke:#b45309,stroke-width:2px;
  class REM_007,REM_019,REM_043,REM_046,REM_047,REM_049,REM_050,REM_056,REM_083 crit;
```

## Critical path

`REM-007 → REM-019 → REM-046 / REM-047 / REM-049 → REM-050 → REM-043 → REM-056 → REM-083`

## Tasks with no prerequisites (can start immediately once Batch 0 opens)

- REM-001 (orchestrator, batch 0): Owner decision pack (authority split, late approvals, ledger, backup primary, encashment, FY tax, ESI, gratuity, negative balances, alumni, vendored skills)
- REM-002 (backend-remediation, batch 0): Investigate statutory and policy hypotheses (FY slabs, basic/HRA annualisation, gratuity 240-day, ESI contribution period, joiner proration)
- REM-003 (database-integrity, batch 0): Investigate database hypotheses (negative balances, alumni has_role, overlap constraint presence, sign-up exploitability vs Auth settings, invite redirect allow-list)
- REM-004 (frontend-remediation, batch 0): Investigate frontend hypotheses (notification panel width, grid viewport measurement, /auth enumeration copy, month input and popup-blocked downloads)
- REM-007 (architecture-debt, batch 0): Testable-handler extraction pattern and shared server utilities design (admin() fail-fast, fetchAll, dbError(), parseInput conventions)
- REM-008 (database-integrity, batch 0): Restore-path design: choose status-deferral vs replica-mode restore; drill plan on a 0098 schema with finalized run, assigned asset, settled F&F
- REM-009 (devops-infrastructure, batch 0): Swarm enablement: create .claude/agents/*.md Haiku definitions, remediation branch and worktree conventions, report template
- REM-014 (security-remediation, batch 1): Harden seed-company.ts: ALLOW_SEED guard and local-host allow-list, random password printed once, never read LOVABLE_DB_MIGRATION_URL; remove password from docs
- REM-015 (security-remediation, batch 1): Fix grant-admin.ts break-glass: additive admin + hr_admin grant, pagination, audit row, respect offboarding lifecycle; update ADR-0005 and runbook
- REM-020 (frontend-remediation, batch 1): Scope leaveBalancesQuery to the current employee and fix consumers
- REM-021 (frontend-remediation, batch 1): Approvals keyboard shortcuts: ignore modifier chords, require explicit focus, respect open dialogs
- REM-023 (devops-infrastructure, batch 1): Regenerate bun.lock against registry.npmjs.org with identical versions and integrity hashes
- REM-024 (backend-remediation, batch 1): Deterministic audit CSV timestamp format (explicit pattern) and test fix
- REM-025 (database-integrity, batch 1): Regenerate the production catch-up kit so the committed file matches the generator
- REM-027 (testing-qa, batch 2): Playwright fixture routes /api/public/health; landing a11y spec retargeted to /auth with mocked session
- REM-028 (testing-qa, batch 2): Raise coverage of chain-flow.server.ts, approval.ts and leave-balance.server.ts to the 90% gate
- REM-029 (performance-optimization, batch 2): Fix budget harness (entry-chunk pattern, remove constant latencies) and reduce QueryState chunk below 150 KB
- REM-030 (devops-infrastructure, batch 2): Configuration and repository hygiene: complete .env.example, untrack .env, remove dangling gitlink, delete unused logo assets, move UX report, fix ignores, normalise .scratch notes
- REM-032 (devops-infrastructure, batch 2): Scheduled jobs: heartbeat on all nine cron routes with timeout; short-circuit unauthenticated probes; production configuration checklist
- REM-036 (backend-remediation, batch 2): Zoho Cliq webhook timeout and off-critical-path dispatch
- REM-042 (backend-remediation, batch 2): Move shift policy save to a server function with permission check and audit

## Highest fan-out prerequisites (bottlenecks)

| Task | Dependents |
|---|---|
| REM-005 | 14: REM-011, REM-013, REM-016, REM-031, REM-038, REM-041, REM-045, REM-048, REM-049, REM-060, REM-062, REM-064, REM-067, REM-071 |
| REM-001 | 8: REM-005, REM-006, REM-011, REM-012, REM-045, REM-059, REM-060, REM-077 |
| REM-053 | 7: REM-052, REM-057, REM-058, REM-061, REM-071, REM-073, REM-074 |
| REM-054 | 7: REM-052, REM-053, REM-057, REM-061, REM-065, REM-068, REM-074 |
| REM-007 | 6: REM-019, REM-035, REM-046, REM-047, REM-049, REM-050 |
| REM-026 | 6: REM-031, REM-037, REM-055, REM-076, REM-078, REM-083 |
| REM-046 | 6: REM-043, REM-056, REM-078, REM-080, REM-082, REM-084 |
| REM-049 | 6: REM-043, REM-050, REM-056, REM-073, REM-080, REM-082 |
| REM-050 | 6: REM-043, REM-056, REM-063, REM-064, REM-080, REM-082 |
| REM-035 | 6: REM-046, REM-047, REM-049, REM-050, REM-051, REM-066 |
| REM-047 | 5: REM-043, REM-056, REM-080, REM-082, REM-084 |
| REM-023 | 4: REM-017, REM-026, REM-031, REM-057 |

## Integration checkpoints

A checkpoint closes each batch (see EXECUTION_BATCHES.md). Additional mid-batch checkpoints are required after: REM-011 (first behaviour-changing migration), REM-041 (grant revocation), REM-043/REM-044 (authority consolidation), REM-053/REM-054 (every route file touched).
