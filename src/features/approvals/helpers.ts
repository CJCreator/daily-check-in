import type React from "react";

import type { requestsAwaiting } from "@/lib/approval";
import type { RequestWithEvents } from "@/lib/data";
import type { describeStages } from "@/lib/stage-view";

export const REJECTION_PRESET_REASONS = [
  "Team coverage conflict",
  "Project milestone crunch",
  "Insufficient leave balance",
  "Short notice / policy non-compliance",
  "Other",
] as const;

export interface DeferredCommit {
  requestId: string;
  isOverride: boolean;
  requestData: RequestWithEvents;
  empName: string;
  date: string;
  comment?: string | null | undefined;
  convertToLwp?: boolean | undefined;
  timeoutId: ReturnType<typeof setTimeout>;
}

export type Setter<T> = React.Dispatch<React.SetStateAction<T>>;

export type WaitingItem = ReturnType<
  typeof requestsAwaiting<RequestWithEvents>
>[number];

export type StageViews = ReturnType<typeof describeStages>;

export interface RejectDialogTarget {
  requestId: string;
  employeeName: string;
  date: string;
  isOverride?: boolean;
  isCancellation?: boolean;
}

/** The rejection comment: the preset alone, "preset: note", or the note when the preset is "Other". */
export function buildRejectionReason(
  selectedPresetReason: string,
  singleRejectReason: string,
): string {
  return selectedPresetReason === "Other"
    ? singleRejectReason.trim()
    : singleRejectReason.trim()
      ? `${selectedPresetReason}: ${singleRejectReason.trim()}`
      : selectedPresetReason;
}
