import { StatusChip, type StatusIntent } from "@/components/StatusChip";
import { expiryChipLabel, expiryStatus } from "@/lib/documents";

const INTENT: Record<string, StatusIntent> = {
  none: "neutral",
  valid: "success",
  expiring: "warning",
  expired: "danger",
};

export function ExpiryChip({
  expiresOn,
  today,
}: {
  expiresOn: string | null;
  today: string;
}) {
  const { state, daysLeft } = expiryStatus(expiresOn, today);
  return (
    <StatusChip
      variant={INTENT[state]}
      label={expiryChipLabel(state, daysLeft)}
    />
  );
}
