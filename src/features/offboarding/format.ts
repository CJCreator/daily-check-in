/** 2026-06-15 -> "15 Jun 2026". The value is already an IST calendar date. */
export function formatIstDay(iso: string): string {
  const [y, m, d] = String(iso).split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!y || !m || !d) return String(iso);
  return `${Number(d)} ${months[Number(m) - 1] ?? m} ${y}`;
}

export function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}
