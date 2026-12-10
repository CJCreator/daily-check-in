import { StatusChip, type StatusTone } from "@/components/StatusChip";
import { expiryChipLabel, expiryStatus } from "@/lib/documents";

const TONE: Record<string, StatusTone> = {
  none: "neutral",
  valid: "success",
  expiring: "warning",
  expired: "destructive",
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
    <StatusChip tone={TONE[state]} label={expiryChipLabel(state, daysLeft)} />
  );
}
