/**
 * Time Control Fixture (Specification 2).
 *
 * Allows simulating "today" in Asia/Kolkata for same-day lockout tests, future-date
 * rejection, and holiday auto-credit without waiting on real calendar time.
 * Provides direct triggers for approval-timeout sweep and leave accrual/rollover.
 */

import { OPERATIONAL_TIMEZONE } from "@/lib/timezone";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

let simulatedNowMs: number | null = null;
const RealDate = globalThis.Date;

class MockDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) {
      super(simulatedNowMs !== null ? simulatedNowMs : Date.now());
    } else {
      // @ts-expect-error MockDate constructor args
      super(...args);
    }
  }

  static override now(): number {
    return simulatedNowMs !== null ? simulatedNowMs : RealDate.now();
  }
}

/**
 * Set the simulated date/time to a specific ISO date (e.g. "2026-09-17") or full ISO timestamp.
 */
export function setSimulatedTime(isoStringOrTimestamp: string | number) {
  if (typeof isoStringOrTimestamp === "number") {
    simulatedNowMs = isoStringOrTimestamp;
  } else {
    // If it's YYYY-MM-DD, anchor it to 12:00:00 UTC
    if (/^\d{4}-\d{2}-\d{2}$/.test(isoStringOrTimestamp)) {
      simulatedNowMs = new Date(`${isoStringOrTimestamp}T12:00:00Z`).getTime();
    } else {
      simulatedNowMs = new Date(isoStringOrTimestamp).getTime();
    }
  }

  // Hook global Date
  // @ts-expect-error MockDate global assignment
  globalThis.Date = MockDate;
}

/**
 * Advance simulated time by a given duration in days, hours, or milliseconds.
 */
export function advanceTime(duration: {
  days?: number;
  hours?: number;
  ms?: number;
}) {
  const current = simulatedNowMs !== null ? simulatedNowMs : RealDate.now();
  const addedMs =
    (duration.days ?? 0) * 86_400_000 +
    (duration.hours ?? 0) * 3_600_000 +
    (duration.ms ?? 0);
  setSimulatedTime(current + addedMs);
}

/**
 * Restores real system calendar time.
 */
export function restoreRealTime() {
  simulatedNowMs = null;
  globalThis.Date = RealDate;
}

/**
 * Formats the current simulated date as YYYY-MM-DD in Asia/Kolkata.
 */
export function getSimulatedTodayInIst(): string {
  const current =
    simulatedNowMs !== null ? new Date(simulatedNowMs) : new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: OPERATIONAL_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(current);
}

/**
 * Checks whether a given date is in the future relative to the simulated time.
 */
export function isSimulatedFutureDateInIst(dateStr: string): boolean {
  return dateStr > getSimulatedTodayInIst();
}

/**
 * Fast-forward / trigger the approval-timeout sweep directly with controlled timestamp.
 */
export async function triggerApprovalTimeoutSweep(
  db: AdminClient,
  options?: { simulatedNow?: string | number },
) {
  if (options?.simulatedNow) {
    setSimulatedTime(options.simulatedNow);
  }
  const { sweepApprovalTimeouts } = await import("@/lib/chain-flow.server");
  return sweepApprovalTimeouts(db);
}

/**
 * Fast-forward / trigger the annual leave accrual & rollover job directly with controlled inputs.
 */
export async function triggerLeaveAccrualAndRollover(
  db: AdminClient,
  fromYear: number,
  toYear: number,
) {
  const { rolloverAnnualBalances } = await import("@/lib/leave-balance.server");
  return rolloverAnnualBalances(db, fromYear, toYear);
}
