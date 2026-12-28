import type { VisibleStatus } from "@/lib/approval";
import type { AttendanceSlot } from "@/lib/attendance";

/** One attendance row of a day. A day can hold a first half and a second half. */
export type Cell = {
  codeId: string;
  slot: AttendanceSlot;
  state: VisibleStatus;
  leaveRequestId: string | null;
  createdBy: string | null;
};

export const ROW_HEIGHT = 38;
export const OVERSCAN = 12;
