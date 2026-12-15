import {
  CalendarCheck,
  Clock,
  FileText,
  LogOut,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";

/*
 * All public landing page copy lives here.
 * Anything marked PLACEHOLDER must be replaced with real content before launch.
 * Do not add product claims that are not in the docs (README, DESIGN.md).
 */

// PLACEHOLDER: replace with the real sales or info address before launch.
export const DEMO_EMAIL = "demo@example.com";

export const DEMO_MAILTO = `mailto:${DEMO_EMAIL}?subject=${encodeURIComponent(
  "Request a demo of CheckInDaily",
)}`;

export const SITE_TITLE = "CheckInDaily: attendance, leave and payroll";
export const SITE_DESCRIPTION =
  "CheckInDaily brings daily check-ins, leave approvals and statutory payroll for Indian companies into one system.";

export const HERO = {
  eyebrow: "Built for Indian companies",
  headline: "Daily check-ins, leave approvals and payroll, in one place.",
  body: "CheckInDaily records attendance, routes leave through your approval chain, and calculates payroll with PF, ESI, Professional Tax and TDS.",
};

export interface Feature {
  title: string;
  body: string;
  icon: LucideIcon;
}

export const FEATURES: Feature[] = [
  {
    title: "Attendance",
    body: "Check in and check out each day. Track breaks, and record work from home, on duty and late arrivals.",
    icon: Clock,
  },
  {
    title: "Leave and approvals",
    body: "Leave goes through a set chain: direct manager, department head, then HR. Earned, sick, casual and comp-off leave are all tracked.",
    icon: CalendarCheck,
  },
  {
    title: "Payroll with statutory deductions",
    body: "PF, ESI, Professional Tax and TDS are calculated for each run. Old and new tax regimes are both supported.",
    icon: Wallet,
  },
  {
    title: "Exits and final settlement",
    body: "Track resignations and clearances across departments. Gratuity, leave encashment and the final payslip are calculated in one place.",
    icon: LogOut,
  },
  {
    title: "Documents and letters",
    body: "Generate payslips and letters on your company letterhead. Former employees keep secure access to service certificates and tax forms.",
    icon: FileText,
  },
  {
    title: "Access you can trust",
    body: "Each person sees only what their role allows. Access is checked in the database, not just on the screen.",
    icon: ShieldCheck,
  },
];

export interface AudiencePath {
  id: "hr" | "team";
  heading: string;
  body: string;
  points: string[];
}

export const AUDIENCE_PATHS: AudiencePath[] = [
  {
    id: "hr",
    heading: "For HR and business owners",
    body: "Run payroll, approvals and exits from one system, with a record of every change.",
    points: [
      "Monthly payroll runs, reopened or published under your control",
      "Multi-stage leave approvals with a clear audit trail",
      "Full and final settlement for every exit",
    ],
  },
  {
    id: "team",
    heading: "For your team",
    body: "Everything a person needs day to day, without chasing HR.",
    points: [
      "Check in and check out in a few taps",
      "Request leave and see your balance",
      "Find your payslips and letters",
    ],
  },
];

export interface Testimonial {
  quote: string;
  name: string;
  role: string;
}

// PLACEHOLDER: these are not real customer quotes. Replace with approved testimonials or remove the section.
export const TESTIMONIALS: Testimonial[] = [
  {
    quote: "PLACEHOLDER quote about faster monthly payroll.",
    name: "PLACEHOLDER Name",
    role: "PLACEHOLDER Role, Company",
  },
  {
    quote: "PLACEHOLDER quote about leave approvals.",
    name: "PLACEHOLDER Name",
    role: "PLACEHOLDER Role, Company",
  },
];

export const CTA = {
  headline: "See CheckInDaily running for your company.",
  body: "Sign in if you already have an account. HR creates accounts for your team, so ask your HR team if you need access.",
};
