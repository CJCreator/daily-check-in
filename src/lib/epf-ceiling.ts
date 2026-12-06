/**
 * The statutory EPF wage ceiling, by date.
 *
 * Ministry of Labour & Employment notification S.O. 5109(E), 17 September 2026, raised the EPF
 * wage ceiling from ₹15,000 to ₹25,000 a month from 17 September 2026. The ceiling caps EPS and
 * EDLI wages by law; it also caps EPF wages unless the company pays PF on higher wages.
 *
 * For a pay period that spans 17 September 2026 the ceiling is weighted by calendar days:
 * September 2026 (1-30) = 15,000 x 16/30 + 25,000 x 14/30 = ₹19,666.67.
 *
 * No imports on purpose: payroll.ts and the reports both use this module. Dates are yyyy-mm-dd
 * and the maths is in UTC days, like dayCount in payroll.ts.
 */

/** The ceiling before 17 September 2026. */
export const EPF_CEILING_BEFORE_2026 = 15_000;
/** The ceiling from 17 September 2026 (S.O. 5109(E)). */
export const EPF_CEILING_FROM_2026 = 25_000;
/** First day the ₹25,000 ceiling applies. */
export const EPF_CEILING_2026_EFFECTIVE = "2026-09-17";

/**
 * Configured `pf_wage_ceiling` values that mean "follow the law" rather than a ceiling HR picked:
 * the old default (15,000) and the new statutory figure (25,000). Anything else (except 0, which
 * means no EPF ceiling) is a deliberate company choice and is honoured for EPF wages.
 */
export const STATUTORY_CEILING_MARKERS: readonly number[] = [
  EPF_CEILING_BEFORE_2026,
  EPF_CEILING_FROM_2026,
];

const DAY_MS = 86_400_000;

function utcDay(iso: string): number {
  const t = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? Math.round(t / DAY_MS) : NaN;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * The statutory EPF wage ceiling for a pay period: ₹15,000 for a period ending before
 * 17 September 2026, ₹25,000 for one starting on or after it, and a calendar-day weighted blend
 * for a period that spans it. `periodEnd` defaults to `periodStart` (a single day).
 */
export function epfWageCeilingFor(
  periodStart: string,
  periodEnd?: string,
): number {
  const start = utcDay(periodStart);
  const end = utcDay(periodEnd ?? periodStart);
  const effective = utcDay(EPF_CEILING_2026_EFFECTIVE);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    // Unreadable period: use the ceiling for whichever date we can read, else the new one.
    const known = Number.isFinite(end) ? end : start;
    return Number.isFinite(known) && known < effective
      ? EPF_CEILING_BEFORE_2026
      : EPF_CEILING_FROM_2026;
  }
  if (end < effective) return EPF_CEILING_BEFORE_2026;
  if (start >= effective) return EPF_CEILING_FROM_2026;
  const total = end - start + 1;
  const before = effective - start;
  const after = total - before;
  return round2(
    (EPF_CEILING_BEFORE_2026 * before + EPF_CEILING_FROM_2026 * after) / total,
  );
}

/** True when a configured ceiling means "follow the statutory ceiling by date". */
export function followsStatutoryCeiling(
  configured: number | null | undefined,
): boolean {
  if (configured === null || configured === undefined) return true;
  const n = Number(configured);
  if (!Number.isFinite(n)) return true;
  return STATUTORY_CEILING_MARKERS.includes(n);
}

export type ResolvedPfCeiling = {
  /** Ceiling on EPF wages (the 12% employee and employer PF). Infinity = no ceiling. */
  epf: number;
  /** Ceiling on EPS and EDLI wages, never above the statutory ceiling for the period. */
  eps: number;
};

/**
 * The ceilings that apply to one person's pay period.
 *
 * - `byDate` false (a run created before this rule existed, so its frozen snapshot holds the
 *   ceiling it was calculated with), or no period known: the configured value is used as it
 *   stands (0 = no EPF ceiling), so already-calculated runs never change. EPS follows the same
 *   figure, capped at the statutory ceiling for the period when the period is known.
 * - `byDate` true: 15,000 / 25,000 / not set follow the statutory ceiling for the period; 0 means
 *   PF on full basic; any other figure is honoured for EPF wages. EPS and EDLI are always capped
 *   at the statutory ceiling for the period.
 */
export function resolvePfWageCeiling(args: {
  configured: number | null | undefined;
  byDate?: boolean | undefined;
  periodStart?: string | null | undefined;
  periodEnd?: string | null | undefined;
}): ResolvedPfCeiling {
  const configured = Number(args.configured ?? 0);
  const hasPeriod = Boolean(args.periodStart);
  const statutory = hasPeriod
    ? epfWageCeilingFor(String(args.periodStart), args.periodEnd ?? undefined)
    : null;

  if (!args.byDate || statutory === null) {
    const epf = configured > 0 ? configured : Infinity;
    return { epf, eps: statutory === null ? epf : Math.min(epf, statutory) };
  }

  if (followsStatutoryCeiling(args.configured)) {
    return { epf: statutory, eps: statutory };
  }
  const epf = configured > 0 ? configured : Infinity;
  return { epf, eps: Math.min(epf, statutory) };
}

/**
 * True when PF membership is compulsory for this wage in this period: EPF wages (basic) at or
 * below the statutory ceiling. Above it, membership is optional.
 */
export function pfCoverageMandatory(args: {
  monthlyPfWage: number;
  periodStart: string;
  periodEnd?: string;
}): boolean {
  return (
    Number(args.monthlyPfWage || 0) <=
    epfWageCeilingFor(args.periodStart, args.periodEnd)
  );
}
