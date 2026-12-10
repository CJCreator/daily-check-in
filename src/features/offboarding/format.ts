import { formatInr } from "@/lib/format";

/** 2026-06-15 -> "15 Jun 2026". The value is already an IST calendar date. */
export function formatIstDay(iso: string): string {
  const [y, m, d] = String(iso).split("-");
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  if (!y || !m || !d) return String(iso);
  return `${Number(d)} ${months[Number(m) - 1] ?? m} ${y}`;
}

/**
 * Settlement money, paise only when there are any (owner's choice): 1234.5 -> "₹1,234.50",
 * 25000 -> "₹25,000", missing -> "—". Uses the shared INR formatter.
 */
export function formatMoney(
  amount: number | string | null | undefined,
): string {
  return formatInr(amount, { decimals: "auto" });
}

/**
 * EMP-07: why a typed clearance recovery amount can't be saved, or null when it can. Empty is an
 * error, not zero, so clearing the box never silently saves ₹0.
 */
export function recoveryAmountError(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "") return "Enter an amount. Use 0 if nothing is recovered.";
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return "Enter an amount of ₹0 or more.";
  return null;
}

/** True when a valid typed amount differs from the stored one (compared to the paisa). */
export function recoveryAmountChanged(
  value: string,
  stored: number | string | null | undefined,
): boolean {
  if (recoveryAmountError(value) !== null) return false;
  return (
    Math.round(Number(value.trim()) * 100) !==
    Math.round(Number(stored ?? 0) * 100)
  );
}

/** An ISO timestamp shown as an IST date and time, e.g. "15 Jun 2026, 4:05 pm IST". */
export function formatIstDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return `${new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date)} IST`;
}
