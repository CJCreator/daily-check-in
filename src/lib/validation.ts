import { z } from "zod";

/**
 * Shared input validation for server functions. Define the rules once as a zod schema and
 * pass `parseInput(schema)` to `.validator(...)`, instead of hand-writing `if` checks per
 * action — new fields then can't silently skip validation.
 */

/** Reusable field rules. */
export const fields = {
  id: (label = "ID") =>
    z
      .string({ required_error: `${label} is required.` })
      .min(1, `${label} is required.`),
  isoDate: (label = "Date") =>
    z
      .string({ required_error: `${label} is required.` })
      .trim()
      .regex(
        /^\d{4}-\d{2}-\d{2}$/,
        `${label} must be a valid date (YYYY-MM-DD).`,
      ),
  requiredText: (label: string) =>
    z
      .string({ required_error: `${label} is required.` })
      .trim()
      .min(1, `${label} is required.`),
};

/**
 * Build a validator function from a schema. Throws an `Error` whose message is the first
 * issue, so the existing UI error handling (which shows `error.message`) keeps working.
 */
export function parseInput<S extends z.ZodTypeAny>(schema: S) {
  return (input: unknown): z.output<S> => {
    const result = schema.safeParse(input);
    if (!result.success) {
      const issue = result.error.issues[0];
      throw new Error(issue?.message ?? "Invalid input.");
    }
    return result.data;
  };
}
