// Relieving Letter text. Neutral by design: it states only the joining and
// relieving dates (no performance, conduct, reason or salary wording).
// It says "no outstanding liabilities" only when nothing is owed and no
// clearance was waived. Pure functions, no database access.

export type RelievingLetterInput = {
  employeeName: string;
  employeeCode?: string | null;
  companyName?: string | null | undefined;
  /** Joining date: "YYYY-MM-DD" or a Date. */
  joinDate: string | Date;
  /** Relieving date (last working day): "YYYY-MM-DD" or a Date. */
  relievingDate: string | Date;
  /** Company recovery demand on the settlement. Missing or invalid counts as owed. */
  recoveryDemandAmount: number | string | null | undefined;
  /** Status of every clearance row on the settlement. */
  clearanceStatuses: ReadonlyArray<string | null | undefined>;
};

export type RelievingLetterText = {
  heading: string;
  salutation: string;
  paragraphs: string[];
};

/** Formats a date in India time as "1 December 2026". */
export function formatLetterDate(value: string | Date): string {
  let date: Date;
  if (typeof value === "string") {
    // A plain calendar date is read as that day in India, so it never shifts.
    date = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00+05:30`)
      : new Date(value);
  } else {
    date = value;
  }
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

/** True only when nothing is owed and no clearance was waived. */
export function canStateNoLiabilities(
  recoveryDemandAmount: number | string | null | undefined,
  clearanceStatuses: ReadonlyArray<string | null | undefined>,
): boolean {
  const demand = Number(recoveryDemandAmount);
  if (
    recoveryDemandAmount === null ||
    recoveryDemandAmount === undefined ||
    !Number.isFinite(demand) ||
    demand !== 0
  )
    return false;
  return !clearanceStatuses.some((s) => s === "waived");
}

export function buildRelievingLetterText(
  input: RelievingLetterInput,
): RelievingLetterText {
  const company = input.companyName || "the Company";
  const relieved = formatLetterDate(input.relievingDate);
  const paragraphs = [
    `This is to certify that ${input.employeeName} (Employee Code: ${input.employeeCode || "N/A"}) was employed with ${company} from ${formatLetterDate(input.joinDate)} to ${relieved}.`,
    `They have been relieved of their duties with effect from the close of business hours on ${relieved}.`,
  ];
  if (
    canStateNoLiabilities(input.recoveryDemandAmount, input.clearanceStatuses)
  ) {
    paragraphs.push(
      "The employee holds no outstanding liabilities toward the company.",
    );
  }
  return {
    heading: "RELIEVING LETTER",
    salutation: "TO WHOMSOEVER IT MAY CONCERN",
    paragraphs,
  };
}
