import { LeaveRequestSheet } from "./LeaveRequestSheet";
import { closeLeaveSheet, useLeaveSheetState } from "./useLeaveSheet";

/** Mounted once in AppShell; opened through `useLeaveSheet()`. */
export function LeaveSheetHost() {
  const s = useLeaveSheetState();
  return (
    <LeaveRequestSheet
      open={s.open}
      onOpenChange={(o) => {
        if (!o) closeLeaveSheet();
      }}
      initialStartDate={s.startDate}
      initialEndDate={s.endDate}
      initialCodeId={s.codeId}
      onSuccess={s.onSuccess}
    />
  );
}
