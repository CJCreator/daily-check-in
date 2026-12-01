interface Props {
  needsRecalc: boolean | null | undefined;
  status?: string | null;
}

/** Warning shown on a draft run's screen while attendance changed after it was calculated. */
export function RecalcBanner({ needsRecalc, status }: Props) {
  if (!needsRecalc || (status && status !== "draft")) return null;
  return (
    <div
      role="alert"
      className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground"
    >
      <p className="font-semibold">
        Attendance changed after this run was calculated
      </p>
      <p className="mt-1">
        Recalculate the run before finalizing so payslips match the corrected
        attendance.
      </p>
    </div>
  );
}
