import { weightOf } from "./attendance";

/**
 * Leave balance effect of an attendance override.
 *
 * Only a changed cell moves balance. A leave code that is replaced gives its
 * weight back; a leave code that is written consumes its weight. Re-saving the
 * same code returns no move, so it never deducts twice.
 */

/** An attendance code as the balance rule sees it. Null means no code. */
export type OverrideCodeRef = {
  id: string;
  shortCode: string;
  requiresApproval: boolean;
};

export type BalanceMove = { codeId: string; days: number };

export type OverrideBalanceDelta = {
  restore: BalanceMove | null;
  consume: BalanceMove | null;
};

const NO_MOVE: OverrideBalanceDelta = { restore: null, consume: null };

/** A code moves balance only when it is a leave code with a positive weight. */
function moveFor(code: OverrideCodeRef | null): BalanceMove | null {
  if (!code || !code.requiresApproval) return null;
  const days = weightOf(code.shortCode);
  return days > 0 ? { codeId: code.id, days } : null;
}

/**
 * Balance moves for changing a cell from `oldCode` to `newCode`.
 *
 * `alreadyRestoredCodeId` is the code whose balance a superseded approved
 * leave request already gave back. That restore is skipped so it is not
 * counted twice.
 */
export function balanceDeltaForOverride(
  oldCode: OverrideCodeRef | null,
  newCode: OverrideCodeRef | null,
  alreadyRestoredCodeId: string | null = null,
): OverrideBalanceDelta {
  if ((oldCode?.id ?? null) === (newCode?.id ?? null)) return NO_MOVE;

  const restore = moveFor(oldCode);
  return {
    restore:
      restore && restore.codeId !== alreadyRestoredCodeId ? restore : null,
    consume: moveFor(newCode),
  };
}
