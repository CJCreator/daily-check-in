import { StatusChip, type StatusIntent } from "@/components/StatusChip";
import { CLAIM_STATUS_LABEL, type ClaimStatus } from "@/lib/reimbursements";

const INTENT: Record<ClaimStatus, StatusIntent> = {
  pending: "warning",
  approved: "info",
  rejected: "danger",
  withdrawn: "neutral",
  paid: "success",
};

export function ClaimStatusChip({ status }: { status: string }) {
  const known = status in CLAIM_STATUS_LABEL;
  return (
    <StatusChip
      status={status}
      variant={known ? INTENT[status as ClaimStatus] : "neutral"}
      label={known ? CLAIM_STATUS_LABEL[status as ClaimStatus] : status}
    />
  );
}
