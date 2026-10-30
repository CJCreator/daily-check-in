/**
 * Sanitizes CSV cell content against CSV injection formulas (=, +, -, @).
 */
export function sanitizeCsvField(value: string | number): string {
  let str = String(value ?? "").trim();
  // Formula injection prevention
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
