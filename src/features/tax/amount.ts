/** Turns "1,50,000" or "₹ 50000" into a number. NaN when it is not a number. */
export function parseAmountText(text: string | number | boolean): number {
  if (typeof text === "number") return text;
  const cleaned = String(text).replace(/[₹,\s]/g, "");
  if (cleaned === "") return 0;
  return /^-?\d*\.?\d+$|^-?\d+\.$/.test(cleaned) ? Number(cleaned) : NaN;
}

/** Why an amount cannot be saved, or null when it is fine. */
export function amountProblem(text: string | number | boolean): string | null {
  const n = parseAmountText(text);
  if (Number.isNaN(n)) return "Enter a number, for example 50,000.";
  if (n < 0) return "Enter zero or more.";
  return null;
}
