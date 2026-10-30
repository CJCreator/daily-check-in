/** Locations (WP 6.8): the offices a company runs. Pure helpers; the browser read query is in locations.queries.ts. */

export type Location = {
  id: string;
  name: string;
  code: string;
  city: string;
  state: string;
  active: boolean;
};

/** Upper-case, trimmed code as stored. */
export function normalizeLocationCode(code: string): string {
  return code.trim().toUpperCase();
}

export const LOCATION_CODE_PATTERN = /^[A-Z0-9_-]{1,20}$/;

/** First problem with a location's fields, or null when they are acceptable. */
export function validateLocationFields(input: {
  name: string;
  code: string;
}): string | null {
  if (!input.name.trim()) return "A location name is required.";
  if (input.name.trim().length > 100)
    return "A location name can be at most 100 characters.";
  if (!LOCATION_CODE_PATTERN.test(normalizeLocationCode(input.code)))
    return "Code must be 1 to 20 letters, digits, dashes or underscores.";
  return null;
}

/** The location a bulk-upload row names by code (case-insensitive); the default office when blank. */
export function resolveLocationByCode(
  code: string | null | undefined,
  locations: readonly Location[],
  defaultLocationId: string,
): { locationId: string } | { error: string } {
  const wanted = normalizeLocationCode(code ?? "");
  if (!wanted) return { locationId: defaultLocationId };
  const found = locations.find((l) => l.code === wanted);
  if (!found) return { error: `Unknown location code ${wanted}` };
  if (!found.active) return { error: `Location ${wanted} is inactive` };
  return { locationId: found.id };
}

/** Pick the default office: HO when present, else the first active location. */
export function defaultLocation(
  locations: readonly Location[],
): Location | undefined {
  return (
    locations.find((l) => l.code === "HO" && l.active) ??
    locations.find((l) => l.active)
  );
}
