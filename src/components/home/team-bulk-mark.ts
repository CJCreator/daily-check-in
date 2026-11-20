import type { BulkMarkPerson } from "@/lib/home-team";

/**
 * Pure selection and confirmation-summary logic for bulk marking in the home "Team today" block.
 * Nothing here touches React or the server; TeamBlock renders what these functions return.
 *
 * Safety rules (REQ-029, REQ-010 AC-5, REQ-024 AC-6):
 * - nobody is selected on load; the approver opts people in (one by one or "select all");
 * - the summary names every selected person with the code that will be written, before any write;
 * - the whole job is three actions: select, review (opens the confirmation, where the code
 *   defaults to Present and can be changed in place), confirm.
 */

export const BULK_MARK_ACTIONS = ["select", "review", "confirm"] as const;
export const MAX_BULK_MARK_ACTIONS = 3;

/** The initial selection: empty, so nothing is marked by accident. */
export function emptyBulkSelection(): ReadonlySet<string> {
  return new Set();
}

export function toggleBulkSelection(
  selected: ReadonlySet<string>,
  id: string,
): ReadonlySet<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Select (`on = true`) or clear (`on = false`) every id in `ids`, leaving other ids untouched. */
export function setAllBulkSelection(
  selected: ReadonlySet<string>,
  ids: readonly string[],
  on: boolean,
): ReadonlySet<string> {
  const next = new Set(selected);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** Keep only ids that are still eligible (still unmarked), so a stale tick never marks anyone. */
export function pruneBulkSelection(
  selected: ReadonlySet<string>,
  eligibleIds: readonly string[],
): ReadonlySet<string> {
  const eligible = new Set(eligibleIds);
  return new Set([...selected].filter((id) => eligible.has(id)));
}

export type BulkSelectionState = "none" | "some" | "all";

/** How much of the eligible list is selected; drives the "select all" checkbox. */
export function bulkSelectionState(
  selected: ReadonlySet<string>,
  eligibleIds: readonly string[],
): BulkSelectionState {
  if (eligibleIds.length === 0) return "none";
  const picked = eligibleIds.filter((id) => selected.has(id)).length;
  if (picked === 0) return "none";
  return picked === eligibleIds.length ? "all" : "some";
}

export interface BulkMarkCode {
  id: string;
  short_code: string;
  label: string;
  archived?: boolean;
}

/** The code a bulk mark starts on: Present when it exists, else the first active code. */
export function defaultBulkCodeId(codes: readonly BulkMarkCode[]): string {
  const active = codes.filter((c) => !c.archived);
  return (
    active.find((c) => c.short_code.toUpperCase() === "P")?.id ??
    active[0]?.id ??
    ""
  );
}

export interface BulkMarkSummaryRow {
  id: string;
  name: string;
  code: string;
}

export interface BulkMarkSummary {
  /** Who will be written, each with the code that will be written, in roster order. */
  rows: BulkMarkSummaryRow[];
  code: BulkMarkCode | null;
  count: number;
  /** "Mark 3 people as P?" */
  title: string;
  /** Plain sentence naming the code and the date. */
  description: string;
  /** True only when there is something to write. */
  ready: boolean;
}

/**
 * What the confirmation shows before anything is written. Only people who are still unmarked AND
 * selected appear; the code is resolved from the active codes so a stale or archived id yields
 * a not-ready summary rather than a silent write.
 */
export function buildBulkMarkSummary(input: {
  unmarked: readonly BulkMarkPerson[];
  selected: ReadonlySet<string>;
  codes: readonly BulkMarkCode[];
  codeId: string | null | undefined;
  date: string;
}): BulkMarkSummary {
  const code =
    input.codes.find((c) => c.id === input.codeId && !c.archived) ?? null;
  const people = input.unmarked.filter((p) => input.selected.has(p.id));
  const codeText = code?.short_code ?? "…";
  const rows = people.map((p) => ({ id: p.id, name: p.name, code: codeText }));
  const count = rows.length;
  const peopleWord = count === 1 ? "person" : "people";
  return {
    rows,
    code,
    count,
    title: `Mark ${count} ${peopleWord} as ${codeText}?`,
    description: `This records ${code ? `${code.label} (${code.short_code})` : "the chosen code"} for ${input.date} for the ${peopleWord} below. Nothing is written until you confirm.`,
    ready: count > 0 && code !== null,
  };
}
