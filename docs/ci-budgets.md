# CI bundle budgets

Reference for the merge-blocking bundle checks enforced by `scripts/check-budgets.ts` (`bun run test:budgets`).

## Build layouts

`scripts/check-budgets.ts` checks `BUILD_LAYOUTS` in order and uses the first matching directory:

| Preset                     | Assets directory               | Server manifest directory                |
| -------------------------- | ------------------------------ | ---------------------------------------- |
| Vercel (default in CI)     | `.vercel/output/static/assets` | `.vercel/output/functions/__server.func` |
| `NITRO_PRESET=node-server` | `.output/public/assets`        | `.output/server`                         |

Run the Vercel layout check locally with:

```bash
VERCEL=1 bun run build
bun run test:budgets
```

The command exits `1` if neither build directory exists.

## Entry chunk resolution

The script resolves the initial entry chunk from the TanStack Start server manifest (`_tanstack-start-manifest_v-*.mjs`) by reading the first `src: "/assets/*.js"` entry under `__root__: {`. It does not guess the entry chunk by filename. Missing manifests, missing `__root__` routes, or missing asset files fail the check.

## Merge-blocking budgets (`PRODUCTION_BUDGETS`)

| Key                   | Limit (KB) | Scope and matching rule                                                              | Notes                                                                                                                                 |
| --------------------- | ---------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `maxInitialJsKb`      | `321`      | Entry JS chunk resolved from `__root__` in `_tanstack-start-manifest_v-*.mjs`        | Original limit was `250`. Raised to `311.1` on 2026-11-09, then to `321` on 2026-12-15. Compared unrounded: `stat.size / 1024 > 321`. |
| `maxCoreRouteChunkKb` | `180`      | Any JS chunk not matched by entry, vendor, `exceljs`, landing, or `KNOWN_EXCEPTIONS` | Original limit was `150`.                                                                                                             |
| `maxVendorChunkKb`    | `450`      | Vendor chunks matching `dist-*`, `supabase-*`, or `xlsx-*`                           | Checked per file, rounded to one decimal (`sizeKb`).                                                                                  |
| `maxExceljsChunkKb`   | `0`        | Any chunk matching `exceljs*`                                                        | Fails unconditionally. Workbook generation runs server-side (Ticket 19).                                                              |
| `maxLandingChunkKb`   | `350`      | Public landing chunks matching `index-*` (when not the resolved entry chunk)         | Checked per file, rounded to one decimal (`sizeKb`).                                                                                  |
| `maxTotalJsKb`        | `2200`     | Sum of all `.js` files in the assets directory                                       | Rounded to one decimal (`totalJsKb`).                                                                                                 |
| `maxCssKb`            | `250`      | Sum of all `.css` files in the assets directory                                      | Rounded to one decimal (`totalCssKb`).                                                                                                |

## Known chunk exceptions (`KNOWN_EXCEPTIONS`)

These per-chunk ceilings override `maxCoreRouteChunkKb` (`180` KB) so regressions still fail while tracking follow-up decomposition:

| Name               | Pattern                               | `maxKb` | Ticket    |
| ------------------ | ------------------------------------- | ------- | --------- |
| `data.ts chunk`    | `/^data-[A-Za-z0-9_-]{8}\.js$/`       | `80`    | `PERF-02` |
| `QueryState chunk` | `/^QueryState-[A-Za-z0-9_-]{8}\.js$/` | `190`   | `PERF-02` |

## Click-count attachment points (informational only)

`CLICK_COUNT_ATTACHMENT_POINTS` in `scripts/check-budgets.ts` prints to stdout during `bun run test:budgets`. These entries are **not enforced** and do not fail CI.

| Job                    | Allowed actions | Listed selector in script                                             | Status in `src/` and `tests/`                                                                               |
| ---------------------- | --------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Check-in               | `<= 1`          | `[data-testid='quick-punch-today'], [data-testid='btn-start-day']`    | Neither selector exists yet                                                                                 |
| Apply for leave        | `<= 3`          | `[data-testid='leave-preset-chip'], [data-testid='btn-submit-leave']` | Neither selector exists yet; `btn-apply-leave` exists in `src/features/home/ScheduleRail.tsx`               |
| Approve one request    | `<= 1`          | `[data-testid='btn-approve-single'], key: 'A'`                        | `btn-approve-single` does not exist yet; `btn-review-request` exists in `src/components/home/TeamBlock.tsx` |
| Fix missing attendance | `<= 3`          | `[data-testid='calendar-day-cell'], [data-testid='code-select']`      | Neither selector exists yet                                                                                 |
| Complete a payroll run | `<= 5`          | `[data-testid='btn-create-draft'], [data-testid='btn-finalize-run']`  | Neither selector exists yet                                                                                 |

### Selectors present in `src/` but not in `CLICK_COUNT_ATTACHMENT_POINTS`

- `btn-apply-leave` (`src/features/home/ScheduleRail.tsx`)
- `btn-review-request` (`src/components/home/TeamBlock.tsx`)
- `btn-bulk-mark` (`src/components/home/TeamBlock.tsx`)
- `btn-confirm-bulk-mark` (`src/components/home/TeamBlock.tsx`)

The "Bulk mark unmarked team members" flow is not listed in `CLICK_COUNT_ATTACHMENT_POINTS` in `scripts/check-budgets.ts`.
