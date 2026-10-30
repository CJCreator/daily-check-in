import type { VisibleStatus } from "@/lib/approval";

export type Cell = {
  codeId: string;
  state: VisibleStatus;
  leaveRequestId: string | null;
  createdBy: string | null;
};

export interface PendingCellCommit {
  employeeId: string;
  employeeName: string;
  date: string;
  previousCodeId: string | null;
  newCodeId: string | null;
  leaveRequestId: string | null;
  reason: string;
  timeoutId: ReturnType<typeof setTimeout>;
}

export const ROW_HEIGHT = 38;
export const OVERSCAN = 12;
