/** Pure helpers for the asset register. The database enforces the same rules (migration 0091). */

export const ASSET_STATUSES = [
  "available",
  "assigned",
  "lost",
  "retired",
] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const ASSET_CATEGORIES = [
  "laptop",
  "phone",
  "monitor",
  "peripheral",
  "access_badge",
  "other",
] as const;

export const ASSET_CATEGORY_LABELS: Record<string, string> = {
  laptop: "Laptop",
  phone: "Phone",
  monitor: "Monitor",
  peripheral: "Peripheral",
  access_badge: "Access badge",
  other: "Other",
};

export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  available: "Available",
  assigned: "Assigned",
  lost: "Lost",
  retired: "Retired",
};

export type AssignmentLike = {
  returned_on: string | null;
  recovered_on: string | null;
};

/** An assignment is open until the asset is returned or recorded as recovered. */
export function isOpenAssignment(a: AssignmentLike): boolean {
  return a.returned_on == null && a.recovered_on == null;
}

/** Only an available asset can be assigned. */
export function canAssign(status: AssetStatus): boolean {
  return status === "available";
}

/** Why an asset cannot be assigned, or null when it can. */
export function assignBlockedReason(status: AssetStatus): string | null {
  if (status === "available") return null;
  if (status === "assigned") return "Already assigned. Return it first.";
  return `A ${status} asset cannot be assigned.`;
}

/** Status HR may set by hand. Assigned and the return of an asset are never set by hand. */
export function manualStatusOptions(current: AssetStatus): AssetStatus[] {
  if (current === "assigned") return [];
  return (["available", "lost", "retired"] as const).filter(
    (s) => s !== current,
  );
}

/** Name of the F&F checkpoint for an unreturned asset. */
export function returnCheckpointName(assetName: string): string {
  return `Return ${assetName}`;
}

/** Parse a rupee amount: finite, not negative, two decimals. Throws on anything else. */
export function parseRecoveredValue(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw.trim()) : Number(raw);
  if (raw === "" || raw == null || !Number.isFinite(n) || n < 0) {
    throw new Error("Enter the recovered amount in rupees (0 or more).");
  }
  return Math.round(n * 100) / 100;
}
