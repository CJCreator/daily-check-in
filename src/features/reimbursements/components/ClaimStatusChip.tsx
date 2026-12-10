import { StatusChip, type StatusTone } from "@/components/StatusChip";
import { CLAIM_STATUS_LABEL, type ClaimStatus } from "@/lib/reimbursements";

const TONE: Record<ClaimStatus, StatusTone> = {
  pending: "warning",
  approved: "info",
  rejected: "destructive",
  withdrawn: "neutral",
  paid: "success",
};

export function ClaimStatusChip({ status }: { status: string }) {
  const known = status in CLAIM_STATUS_LABEL;
  return (
    <StatusChip
      status={status}
      tone={known ? TONE[status as ClaimStatus] : "neutral"}
      label={known ? CLAIM_STATUS_LABEL[status as ClaimStatus] : status}
    />
  );
}
