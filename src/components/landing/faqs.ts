export const LANDING_FAQS = [
  {
    question: "What does CheckInDaily replace?",
    answer:
      "The daily attendance sheet, the leave register, the approvals thread, and the month-end payroll reconciliation. Attendance, leave, approvals, reports, and payroll inputs are worked from one daily record.",
  },
  {
    question: "Can we keep our own leave and attendance policy?",
    answer:
      "Yes. Working hours, breaks, weekly offs, holidays, and leave policy are configurable. Manual corrections and overrides are available with a recorded reason rather than silent edits.",
  },
  {
    question: "Does it calculate payroll?",
    answer:
      "CheckInDaily prepares payroll inputs from attendance, leave, overtime, and approved overrides. It is not a statutory tax-filing service; your payroll team remains responsible for final review and compliance.",
  },
  {
    question: "Do we need biometric hardware?",
    answer:
      "No. The product is browser-based and does not require biometric devices. Teams can record attendance without adding another hardware dependency.",
  },
  {
    question: "What happens after payroll is published?",
    answer:
      "Published payroll is immutable. That keeps the record stable for review and audit. Later corrections are handled as explicit adjustments rather than rewriting the published month.",
  },
  {
    question: "Can we import historical attendance?",
    answer:
      "Not currently. CheckInDaily is designed to start cleanly with the current cycle, so the first payroll month is built from live records instead of a migration of old spreadsheets.",
  },
  {
    question: "How is access controlled?",
    answer:
      "Every table uses row-level security. Role and path guards limit what employees, managers, and admins can reach, and payslip files are kept in private storage.",
  },
  {
    question: "How do we start?",
    answer:
      "Request a demo. We will walk through the daily flow, confirm your leave and payroll setup, and help you decide whether to start a workspace.",
  },
] as const;
